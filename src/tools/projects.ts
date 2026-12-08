/**
 * Project tools for PLANKA MCP server.
 */
import {
  createProject,
  updateProject,
  deleteProject,
  getProjectBoards,
} from "../operations/projects.js";
import { deleteBoard } from "../operations/boards.js";
import { PlankaError, PlankaNotFoundError, PlankaPermissionError } from "../errors.js";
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

/**
 * Tool: planka_manage_projects
 * Create, rename, or delete projects.
 */
export const manageProjectsTool = {
  name: "planka_manage_projects",
  description:
    "Create, rename, or delete projects. Projects are always created as shared. " +
    "Delete is destructive and requires confirm: true. A project that still has " +
    "boards is only deleted when force: true is also given, which deletes every " +
    "board in it (and their lists and cards) first.",
  inputSchema: {
    type: "object" as const,
    properties: {
      action: {
        type: "string",
        enum: ["create", "update", "delete"],
        description: "Action to perform",
      },
      projectId: {
        type: "string",
        description: "Project ID (required for update/delete)",
      },
      name: {
        type: "string",
        description: "Project name, 1-128 characters (required for create/update)",
      },
      confirm: {
        type: "boolean",
        description: "Must be true to delete a project",
      },
      force: {
        type: "boolean",
        description:
          "Must be true, along with confirm, to delete a project that still has boards",
      },
    },
    required: ["action"],
  },
  handler: async (params: {
    action: "create" | "update" | "delete";
    projectId?: string;
    name?: string;
    confirm?: boolean;
    force?: boolean;
  }) => {
    try {
      if (params.projectId !== undefined) assertSafeId("projectId", params.projectId);
      switch (params.action) {
        case "create": {
          const n = parseName(params.name);
          if ("error" in n) return fail(n.error);

          let created: Awaited<ReturnType<typeof createProject>>;
          try {
            created = await createProject({ name: n.name });
          } catch (error) {
            if (error instanceof PlankaNotFoundError || error instanceof PlankaPermissionError) {
              return fail(
                `${error.message} — creating projects requires the agent's Planka account to be an admin or project owner`
              );
            }
            throw error;
          }
          const { project, agentIsManager } = created;
          return ok({
            success: true,
            project: { id: project.id, name: project.name },
            agentIsManager,
          });
        }

        case "update": {
          if (!params.projectId) {
            return fail("projectId is required for update action");
          }
          if (params.name === undefined) {
            return fail("nothing to update (name is required for update)");
          }
          const n = parseName(params.name);
          if ("error" in n) return fail(n.error);

          const project = await updateProject(params.projectId, { name: n.name });
          return ok({
            success: true,
            project: { id: project.id, name: project.name },
          });
        }

        case "delete": {
          if (!params.projectId) {
            return fail("projectId is required for delete action");
          }
          if (params.confirm !== true) {
            return fail(
              "deleting a project is destructive; pass confirm: true to proceed"
            );
          }

          const boards = await getProjectBoards(params.projectId);
          if (boards.length > 0 && params.force !== true) {
            const names = boards.map((b) => quoteName(b.name)).join(", ");
            return fail(
              `project ${params.projectId} still has ${boards.length} board(s): ${names}. ` +
                "Deleting it would delete them and everything in them; pass force: true as well to proceed"
            );
          }

          const boardsDeleted: Array<{ id: string; name: string }> = [];
          for (const board of boards) {
            try {
              await deleteBoard(board.id);
            } catch (error) {
              if (!(error instanceof PlankaError)) throw error;
              const done = boardsDeleted.length
                ? boardsDeleted.map((b) => `${quoteName(b.name)} (${b.id})`).join(", ")
                : "none";
              return fail(
                `failed deleting board ${quoteName(board.name)} (${board.id}): ${error.message}. ` +
                  `Boards already deleted: ${done}. Project ${params.projectId} was not deleted.`
              );
            }
            boardsDeleted.push({ id: board.id, name: board.name });
          }

          try {
            await deleteProject(params.projectId);
          } catch (error) {
            if (!(error instanceof PlankaError) || boardsDeleted.length === 0) throw error;
            const done = boardsDeleted.map((b) => `${quoteName(b.name)} (${b.id})`).join(", ");
            return fail(
              `failed deleting project ${params.projectId}: ${error.message}. ` +
                `Boards already deleted: ${done}. Project ${params.projectId} still exists.`
            );
          }
          return ok({
            success: true,
            message: `Project ${params.projectId} deleted`,
            boardsDeleted,
          });
        }

        default:
          return fail(`Unknown action '${params.action}'`);
      }
    } catch (error) {
      if (error instanceof PlankaError) {
        return fail(error.message);
      }
      throw error;
    }
  },
};

export const projectTools = [manageProjectsTool];
