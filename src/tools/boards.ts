/**
 * Board tools for PLANKA MCP server.
 */
import {
  getBoard,
  createBoard,
  updateBoard,
  deleteBoard,
  copyBoardLayout,
  CopyLayoutError,
} from "../operations/boards.js";
import { PlankaError } from "../errors.js";
import { ProjectNameSchema } from "../schemas/requests.js";
import { assertSafeId } from "../ids.js";
import { toText, stripNulls, quoteName } from "../format.js";

function fail(message: string) {
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true,
  };
}

function ok(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: toText(stripNulls(payload)) }],
  };
}

function parseName(name: unknown): { name: string } | { error: string } {
  if (name !== undefined && typeof name !== "string") {
    return { error: "name must be a string" };
  }
  const parsed = ProjectNameSchema.safeParse(name);
  if (parsed.success) return { name: parsed.data };
  if (name === undefined) return { error: "name is required" };
  return { error: parsed.error.issues[0]?.message ?? "name is invalid" };
}

function parsePosition(position: unknown): { error: string } | null {
  if (typeof position !== "number" || !Number.isFinite(position) || position < 0) {
    return { error: "position must be a finite number >= 0" };
  }
  return null;
}

function boardSummary(b: { id: string; name: string; projectId: string; position: number }) {
  return { id: b.id, name: b.name, projectId: b.projectId, position: b.position };
}

/**
 * Tool: planka_manage_boards
 * Create, rename/reposition, or delete boards.
 */
export const manageBoardsTool = {
  name: "planka_manage_boards",
  description:
    "Create, update, or delete boards. Create can copy the lists and labels (not cards) " +
    "of a template board via templateBoardId. Positions are Planka's raw numbers " +
    "(lower = further left); when omitted on create the board goes last. " +
    "Delete is destructive (removes the board's lists and cards) and requires confirm: true.",
  inputSchema: {
    type: "object" as const,
    properties: {
      action: {
        type: "string",
        enum: ["create", "update", "delete"],
        description: "Action to perform",
      },
      projectId: { type: "string", description: "Project ID (required for create)" },
      boardId: { type: "string", description: "Board ID (required for update/delete)" },
      name: {
        type: "string",
        description: "Board name, 1-128 characters (required for create)",
      },
      position: {
        type: "number",
        minimum: 0,
        description: "Position among the project's boards (number >= 0, lower = earlier)",
      },
      templateBoardId: {
        type: "string",
        description: "Create only: board whose lists and labels are copied to the new board",
      },
      confirm: { type: "boolean", description: "Must be true to delete a board" },
    },
    required: ["action"],
  },
  handler: async (params: {
    action: "create" | "update" | "delete";
    projectId?: string;
    boardId?: string;
    name?: string;
    position?: number;
    templateBoardId?: string;
    confirm?: boolean;
  }) => {
    try {
      if (params.projectId !== undefined) assertSafeId("projectId", params.projectId);
      if (params.boardId !== undefined) assertSafeId("boardId", params.boardId);
      if (params.templateBoardId !== undefined) {
        assertSafeId("templateBoardId", params.templateBoardId);
      }
      switch (params.action) {
        case "create": {
          if (!params.projectId) return fail("projectId is required for create action");
          const n = parseName(params.name);
          if ("error" in n) return fail(n.error);
          if (params.position !== undefined) {
            const bad = parsePosition(params.position);
            if (bad) return fail(bad.error);
          }

          // Read the template first so a bad ID fails before any board exists.
          const template = params.templateBoardId
            ? await getBoard(params.templateBoardId, "reading template board")
            : undefined;

          let created: Awaited<ReturnType<typeof createBoard>>;
          try {
            created = await createBoard({
              projectId: params.projectId,
              name: n.name,
              position: params.position,
            });
          } catch (error) {
            if (
              template &&
              error instanceof PlankaError &&
              error.code === "RESPONSE_PARSE_ERROR"
            ) {
              return fail(
                `${error.message} The template (${params.templateBoardId}) was not copied.`
              );
            }
            throw error;
          }
          const { board, agentIsMember } = created;

          let copied: { lists: number; labels: number } | undefined;
          if (template) {
            try {
              copied = await copyBoardLayout(template, board.id);
            } catch (error) {
              if (!(error instanceof CopyLayoutError)) throw error;
              return fail(
                `board ${quoteName(board.name)} WAS created (id ${board.id}) but copying the template failed: ` +
                  `${error.message}. Copied so far: ${error.copied.lists} list(s), ` +
                  `${error.copied.labels} label(s). The board was not deleted.`
              );
            }
          }

          return ok({
            success: true,
            board: boardSummary(board),
            agentIsMember,
            ...(copied ? { copied } : {}),
          });
        }

        case "update": {
          if (!params.boardId) return fail("boardId is required for update action");
          if (params.name === undefined && params.position === undefined) {
            return fail("nothing to update (give name and/or position)");
          }
          const input: { name?: string; position?: number } = {};
          if (params.name !== undefined) {
            const n = parseName(params.name);
            if ("error" in n) return fail(n.error);
            input.name = n.name;
          }
          if (params.position !== undefined) {
            const bad = parsePosition(params.position);
            if (bad) return fail(bad.error);
            input.position = params.position;
          }
          const board = await updateBoard(params.boardId, input);
          return ok({ success: true, board: boardSummary(board) });
        }

        case "delete": {
          if (!params.boardId) return fail("boardId is required for delete action");
          if (params.confirm !== true) {
            return fail("deleting a board is destructive; pass confirm: true to proceed");
          }
          await deleteBoard(params.boardId);
          return ok({ success: true, message: `Board ${params.boardId} deleted` });
        }

        default:
          return fail(`Unknown action '${params.action}'`);
      }
    } catch (error) {
      if (error instanceof PlankaError) return fail(error.message);
      throw error;
    }
  },
};

export const boardTools = [manageBoardsTool];
