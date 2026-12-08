/**
 * Card operations for PLANKA API.
 */
import { plankaClient } from "../client.js";
import { assertSafeId } from "../ids.js";
import { withContext } from "../errors.js";
import { Card, TaskList, Task, Label, CardLabel, Attachment } from "../schemas/entities.js";
import {
  CreateCardSchema,
  UpdateCardSchema,
  MoveCardSchema,
  CreateCardInput,
  UpdateCardInput,
  MoveCardInput,
} from "../schemas/requests.js";
import { CardResponse, CardIncludedSchema } from "../schemas/responses.js";

/**
 * Card details with all related entities.
 */
export interface CardDetails {
  card: Card;
  taskLists: TaskList[];
  tasks: Task[];
  labels: Label[];
  cardLabels: CardLabel[];
  attachments: Attachment[];
}

/**
 * Create a new card in a list.
 */
export async function createCard(input: CreateCardInput): Promise<Card> {
  assertSafeId("listId", input.listId);
  const validated = CreateCardSchema.parse(input);

  const response = await withContext("creating card", "List", validated.listId, () =>
    plankaClient.post<unknown>(`/api/lists/${validated.listId}/cards`, {
      name: validated.name,
      description: validated.description,
      position: validated.position,
      type: validated.type, // Required for PLANKA 2.0
      dueDate: validated.dueDate,
    })
  );

  const parsed = CardResponse.parse(response);
  return parsed.item;
}

/**
 * Get a card by ID with all related entities.
 */
export async function getCard(cardId: string): Promise<CardDetails> {
  assertSafeId("cardId", cardId);
  const response = await withContext("reading card", "Card", cardId, () =>
    plankaClient.get<unknown>(`/api/cards/${cardId}`)
  );
  const parsed = CardResponse.parse(response);
  const included = CardIncludedSchema.parse(
    (response as Record<string, unknown>).included || {}
  );

  return {
    card: parsed.item,
    taskLists: (included.taskLists || []).sort((a, b) => a.position - b.position),
    tasks: (included.tasks || []).sort((a, b) => a.position - b.position),
    labels: included.labels || [],
    cardLabels: included.cardLabels || [],
    attachments: included.attachments || [],
  };
}

/**
 * Update a card's properties.
 */
export async function updateCard(
  cardId: string,
  input: UpdateCardInput
): Promise<Card> {
  assertSafeId("cardId", cardId);
  if (input.listId !== undefined) assertSafeId("listId", input.listId);
  if (input.boardId !== undefined) assertSafeId("boardId", input.boardId);
  const validated = UpdateCardSchema.parse(input);

  const response = await withContext("updating card", "Card", cardId, () =>
    plankaClient.patch<unknown>(`/api/cards/${cardId}`, validated)
  );

  const parsed = CardResponse.parse(response);
  return parsed.item;
}

/**
 * Move a card to a different list/position.
 */
export async function moveCard(input: MoveCardInput): Promise<Card> {
  assertSafeId("cardId", input.cardId);
  assertSafeId("listId", input.listId);
  if (input.boardId !== undefined) assertSafeId("boardId", input.boardId);
  const validated = MoveCardSchema.parse(input);

  const updatePayload: Record<string, unknown> = {
    listId: validated.listId,
    position: validated.position,
  };

  if (validated.boardId) {
    updatePayload.boardId = validated.boardId;
  }

  const response = await withContext("moving card", "Card", validated.cardId, () =>
    plankaClient.patch<unknown>(`/api/cards/${validated.cardId}`, updatePayload)
  );

  const parsed = CardResponse.parse(response);
  return parsed.item;
}

/**
 * Delete a card.
 */
export async function deleteCard(cardId: string): Promise<void> {
  assertSafeId("cardId", cardId);
  await withContext("deleting card", "Card", cardId, () =>
    plankaClient.delete(`/api/cards/${cardId}`)
  );
}
