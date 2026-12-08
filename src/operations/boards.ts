/**
 * Board operations for PLANKA API.
 */
import { quoteName } from "../format.js";
import { plankaClient } from "../client.js";
import { assertSafeId } from "../ids.js";
import { withContext, PlankaError } from "../errors.js";
import { getProjectBoards, createdIdText } from "./projects.js";
import { createList } from "./lists.js";
import { createLabel } from "./labels.js";
import {
  Board,
  List,
  Card,
  Label,
  CardLabel,
  TaskList,
  Task,
} from "../schemas/entities.js";
import { BoardResponse, BoardIncludedSchema } from "../schemas/responses.js";

/**
 * Full board details with all included entities.
 */
export interface BoardDetails {
  board: Board;
  lists: List[];
  cards: Card[];
  labels: Label[];
  cardLabels: CardLabel[];
  taskLists: TaskList[];
  tasks: Task[];
}

/**
 * Card with computed task counts.
 */
export interface CardWithTaskCounts extends Card {
  taskCount: number;
  completedTaskCount: number;
}

/**
 * Get a board by ID with all included entities.
 */
export async function getBoard(
  boardId: string,
  action = "reading board"
): Promise<BoardDetails> {
  assertSafeId("boardId", boardId);
  const response = await withContext(action, "Board", boardId, () =>
    plankaClient.get<unknown>(`/api/boards/${boardId}`)
  );
  const parsed = BoardResponse.parse(response);
  const included = BoardIncludedSchema.parse(
    (response as Record<string, unknown>).included || {}
  );

  return {
    board: parsed.item,
    lists: (included.lists || []).sort(
      (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity)
    ),
    cards: included.cards || [],
    labels: (included.labels || []).sort((a, b) => a.position - b.position),
    cardLabels: included.cardLabels || [],
    taskLists: (included.taskLists || []).sort((a, b) => a.position - b.position),
    tasks: included.tasks || [],
  };
}

/**
 * Get a board with cards enriched with task counts.
 */
export async function getBoardWithTaskCounts(
  boardId: string
): Promise<{
  board: Board;
  lists: List[];
  cards: CardWithTaskCounts[];
  labels: Label[];
  cardLabels: CardLabel[];
}> {
  assertSafeId("boardId", boardId);
  const details = await getBoard(boardId);

  // Build taskList -> cardId mapping (PLANKA 2.0: tasks belong to taskLists, not cards directly)
  const taskListToCard = new Map<string, string>();
  for (const taskList of details.taskLists) {
    taskListToCard.set(taskList.id, taskList.cardId);
  }

  // Build task count map by card
  const taskCountsByCard = new Map<
    string,
    { total: number; completed: number }
  >();

  for (const task of details.tasks) {
    // Get cardId via the taskList
    const cardId = taskListToCard.get(task.taskListId);
    if (!cardId) continue;

    const counts = taskCountsByCard.get(cardId) || {
      total: 0,
      completed: 0,
    };
    counts.total++;
    if (task.isCompleted) {
      counts.completed++;
    }
    taskCountsByCard.set(cardId, counts);
  }

  // Enrich cards with task counts
  const cardsWithCounts: CardWithTaskCounts[] = details.cards.map((card) => {
    const counts = taskCountsByCard.get(card.id) || { total: 0, completed: 0 };
    return {
      ...card,
      taskCount: counts.total,
      completedTaskCount: counts.completed,
    };
  });

  return {
    board: details.board,
    lists: details.lists,
    cards: cardsWithCounts,
    labels: details.labels,
    cardLabels: details.cardLabels,
  };
}

/**
 * Get cards for a specific list on a board.
 */
export async function getCardsForList(
  boardId: string,
  listId: string
): Promise<Card[]> {
  assertSafeId("boardId", boardId);
  assertSafeId("listId", listId);
  const details = await getBoard(boardId);
  return details.cards
    .filter((card) => card.listId === listId)
    .sort((a, b) => a.position - b.position);
}

/**
 * Create a board in a project. When position is omitted it goes after the
 * last existing board (last position + 65536, or 65536 for the first).
 */
export async function createBoard(input: {
  projectId: string;
  name: string;
  position?: number;
}): Promise<{ board: Board; agentIsMember: boolean }> {
  assertSafeId("projectId", input.projectId);
  let position = input.position;
  if (position === undefined) {
    const existing = await getProjectBoards(input.projectId);
    const last = existing[existing.length - 1];
    position = last ? last.position + 65536 : 65536;
  }

  const response = await withContext("creating board", "Project", input.projectId, () =>
    plankaClient.post<unknown>(`/api/projects/${input.projectId}/boards`, {
      name: input.name,
      position,
    })
  );
  let parsed: ReturnType<typeof BoardResponse.parse>;
  try {
    parsed = BoardResponse.parse(response);
  } catch (error) {
    throw new PlankaError(
      `Board ${quoteName(input.name)} WAS created${createdIdText(response)} but Planka's response could not be read ` +
        `(${error instanceof Error ? error.message : String(error)}). ` +
        "Do not retry the create; check planka_get_structure to see the board.",
      "RESPONSE_PARSE_ERROR",
      0
    );
  }
  const included = (response as Record<string, unknown>).included as
    | Record<string, unknown>
    | undefined;
  const memberships = included?.boardMemberships;
  return {
    board: parsed.item,
    agentIsMember: Array.isArray(memberships) && memberships.length > 0,
  };
}

/**
 * Rename and/or reposition a board.
 */
export async function updateBoard(
  boardId: string,
  input: { name?: string; position?: number }
): Promise<Board> {
  assertSafeId("boardId", boardId);
  const action = input.position === undefined ? "renaming board" : "updating board";
  const response = await withContext(action, "Board", boardId, () =>
    plankaClient.patch<unknown>(`/api/boards/${boardId}`, input)
  );
  return BoardResponse.parse(response).item;
}

/**
 * Delete a board.
 */
export async function deleteBoard(boardId: string): Promise<void> {
  assertSafeId("boardId", boardId);
  await withContext("deleting board", "Board", boardId, () =>
    plankaClient.delete(`/api/boards/${boardId}`)
  );
}

/** Thrown by copyBoardLayout when a create fails; carries what was copied before it. */
export class CopyLayoutError extends Error {
  constructor(
    cause: unknown,
    public readonly copied: { lists: number; labels: number }
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "CopyLayoutError";
  }
}

/**
 * Copy a template board's named lists (keeping active/closed type) and all
 * labels onto a target board. Archive/trash lists (null name) are skipped.
 * Throws a CopyLayoutError carrying the partial counts if a create fails.
 */
export async function copyBoardLayout(
  template: BoardDetails,
  targetBoardId: string
): Promise<{ lists: number; labels: number }> {
  const copied = { lists: 0, labels: 0 };
  try {
    for (const list of template.lists) {
      if (list.name === null) continue;
      await createList({
        boardId: targetBoardId,
        name: list.name,
        position: list.position ?? undefined,
        ...(list.type === "active" || list.type === "closed" ? { type: list.type } : {}),
      });
      copied.lists++;
    }
    for (const label of template.labels) {
      await createLabel({
        boardId: targetBoardId,
        name: label.name,
        color: label.color,
        position: label.position,
      });
      copied.labels++;
    }
  } catch (error) {
    throw new CopyLayoutError(error, { ...copied });
  }
  return copied;
}
