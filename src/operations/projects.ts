/**
 * Project operations for PLANKA API.
 */
import { quoteName } from "../format.js";
import { plankaClient } from "../client.js";
import { assertSafeId } from "../ids.js";
import { withContext, PlankaError, PlankaNotFoundError } from "../errors.js";
import { Project, Board, List } from "../schemas/entities.js";
import {
  ProjectsResponse,
  ProjectResponse,
  ProjectsIncludedSchema,
} from "../schemas/responses.js";
import { z } from "zod";

/**
 * Full project structure with boards and lists.
 */
export interface ProjectStructure {
  project: Project;
  boards: Array<{
    board: Board;
    lists: List[];
  }>;
}

/**
 * Get all projects with their boards.
 */
export async function getProjects(): Promise<{
  projects: Project[];
  boards: Board[];
}> {
  const response = await withContext("listing projects", "Projects", "all", () =>
    plankaClient.get<unknown>("/api/projects")
  );
  const parsed = ProjectsResponse.parse(response);
  const included = ProjectsIncludedSchema.parse(
    (response as Record<string, unknown>).included || {}
  );

  return {
    projects: parsed.items,
    boards: included.boards || [],
  };
}

/**
 * Get the full structure: projects -> boards -> lists.
 */
export async function getStructure(projectId?: string): Promise<ProjectStructure[]> {
  if (projectId !== undefined) assertSafeId("projectId", projectId);
  const { projects, boards } = await getProjects();

  // Filter to specific project if requested
  const targetProjects = projectId
    ? projects.filter((p) => p.id === projectId)
    : projects;

  const structures: ProjectStructure[] = [];

  for (const project of targetProjects) {
    const projectBoards = boards.filter((b) => b.projectId === project.id);
    const boardsWithLists: ProjectStructure["boards"] = [];

    for (const board of projectBoards) {
      // Get board details to get lists
      const boardResponse = await withContext(
        "reading board",
        "Board",
        board.id,
        () => plankaClient.get<unknown>(`/api/boards/${board.id}`)
      );
      const included = (boardResponse as Record<string, unknown>).included as
        | Record<string, unknown>
        | undefined;
      const lists = included?.lists
        ? z.array(z.object({
            id: z.string(),
            boardId: z.string(),
            name: z.string().nullable(),
            position: z.number().nullable(),
            createdAt: z.string(),
            updatedAt: z.string().nullable().optional(),
          })).parse(included.lists)
        : [];

      boardsWithLists.push({
        board,
        lists: lists.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
      });
    }

    structures.push({
      project,
      boards: boardsWithLists.sort(
        (a, b) => a.board.position - b.board.position
      ),
    });
  }

  return structures;
}

/** ", id X" when the raw create response carries a string item.id, else ", id unknown". */
export function createdIdText(response: unknown): string {
  const item = (response as { item?: { id?: unknown } } | null)?.item;
  return typeof item?.id === "string" ? ` (id ${item.id})` : " (id unknown)";
}

/**
 * Create a shared project. The agent becomes a project manager only if
 * Planka reports it in the included projectManagers.
 */
export async function createProject(input: {
  name: string;
}): Promise<{ project: Project; agentIsManager: boolean }> {
  const response = await withContext("creating project", "Project", input.name, () =>
    plankaClient.post<unknown>("/api/projects", {
      type: "shared",
      name: input.name,
    })
  );
  let parsed: ReturnType<typeof ProjectResponse.parse>;
  try {
    parsed = ProjectResponse.parse(response);
  } catch (error) {
    throw new PlankaError(
      `Project ${quoteName(input.name)} WAS created${createdIdText(response)} but Planka's response could not be read ` +
        `(${error instanceof Error ? error.message : String(error)}). ` +
        "Do not retry the create; check planka_get_structure to see the project.",
      "RESPONSE_PARSE_ERROR",
      0
    );
  }
  const managers = parsed.included?.projectManagers;
  return {
    project: parsed.item,
    agentIsManager: Array.isArray(managers) && managers.length > 0,
  };
}

/**
 * Rename a project.
 */
export async function updateProject(
  projectId: string,
  input: { name: string }
): Promise<Project> {
  assertSafeId("projectId", projectId);
  const response = await withContext("renaming project", "Project", projectId, () =>
    plankaClient.patch<unknown>(`/api/projects/${projectId}`, input)
  );
  return ProjectResponse.parse(response).item;
}

/**
 * Delete a project.
 */
export async function deleteProject(projectId: string): Promise<void> {
  assertSafeId("projectId", projectId);
  await withContext("deleting project", "Project", projectId, () =>
    plankaClient.delete(`/api/projects/${projectId}`)
  );
}

/**
 * Get a project's boards sorted by position.
 * Throws PlankaNotFoundError if the project is not in the accessible list.
 */
export async function getProjectBoards(projectId: string): Promise<Board[]> {
  assertSafeId("projectId", projectId);
  const { projects, boards } = await getProjects();
  if (!projects.some((p) => p.id === projectId)) {
    throw new PlankaNotFoundError("Project", projectId, "reading project");
  }
  return boards
    .filter((b) => b.projectId === projectId)
    .sort((a, b) => a.position - b.position);
}
