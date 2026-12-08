import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client.js")>()),
  plankaClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { plankaClient } from "../client.js";
import { PlankaNotFoundError, PlankaError } from "../errors.js";
import { manageBoardsTool } from "./boards.js";
import { allTools } from "./index.js";

const mocked = plankaClient as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
};

const NOW = "2026-01-01T00:00:00.000Z";
const board = (id: string, name: string, position: number, projectId = "7") => ({
  id,
  projectId,
  name,
  position,
  createdAt: NOW,
});

function projectsList(boards: ReturnType<typeof board>[]) {
  return { items: [{ id: "7", name: "Home Tech", createdAt: NOW }], included: { boards } };
}

function textOf(result: { content: Array<{ text: string }> }) {
  return result.content[0].text;
}

const templateResponse = {
  item: board("T", "Template", 1),
  included: {
    lists: [
      { id: "l1", boardId: "T", name: "Todo", position: 65536, createdAt: NOW },
      { id: "l2", boardId: "T", name: "Done", position: 131072, createdAt: NOW },
      { id: "l3", boardId: "T", name: null, position: null, createdAt: NOW },
      { id: "l4", boardId: "T", name: null, position: null, createdAt: NOW },
    ],
    labels: [
      { id: "a", boardId: "T", name: "Bug", color: "berry-red", position: 1, createdAt: NOW },
      { id: "b", boardId: "T", name: null, color: "lagoon-blue", position: 2, createdAt: NOW },
      { id: "c", boardId: "T", name: "Idea", color: "egg-yellow", position: 3, createdAt: NOW },
    ],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("planka_manage_boards", () => {
  it("is registered in allTools", () => {
    expect(allTools.some((t) => t.name === "planka_manage_boards")).toBe(true);
  });

  it("create posts position 65536 when the project has no boards", async () => {
    mocked.get.mockResolvedValue(projectsList([]));
    mocked.post.mockResolvedValue({ item: board("5", "Backlog", 65536), included: {} });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Backlog",
    });
    expect(mocked.post).toHaveBeenCalledWith("/api/projects/7/boards", {
      name: "Backlog",
      position: 65536,
    });
    const body = JSON.parse(textOf(result));
    expect(body.success).toBe(true);
    expect(body.board).toEqual({ id: "5", name: "Backlog", projectId: "7", position: 65536 });
    expect(body.copied).toBeUndefined();
  });

  it("create defaults to last board position + 65536", async () => {
    mocked.get.mockResolvedValue(
      projectsList([
        board("b1", "A", 1),
        board("b2", "B", 131072),
        board("o1", "Other project board", 999999, "8"),
      ])
    );
    mocked.post.mockResolvedValue({ item: board("5", "Backlog", 196608), included: {} });
    await manageBoardsTool.handler({ action: "create", projectId: "7", name: "Backlog" });
    expect(mocked.post).toHaveBeenCalledWith("/api/projects/7/boards", {
      name: "Backlog",
      position: 131072 + 65536,
    });
  });

  it("create sends an explicit position as given and does not list boards", async () => {
    mocked.post.mockResolvedValue({ item: board("5", "Backlog", 100), included: {} });
    await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Backlog",
      position: 100,
    });
    expect(mocked.post).toHaveBeenCalledWith("/api/projects/7/boards", {
      name: "Backlog",
      position: 100,
    });
    expect(mocked.get).not.toHaveBeenCalled();
  });

  it("create reports agentIsMember from included boardMemberships", async () => {
    mocked.get.mockResolvedValue(projectsList([]));
    mocked.post.mockResolvedValue({
      item: board("5", "Backlog", 65536),
      included: { boardMemberships: [{ id: "m1" }] },
    });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Backlog",
    });
    expect(JSON.parse(textOf(result)).agentIsMember).toBe(true);
  });

  it.each([
    ["projectId", { name: "Backlog" }],
    ["name", { projectId: "7" }],
    ["name", { projectId: "7", name: "   " }],
    ["position", { projectId: "7", name: "Backlog", position: -1 }],
    ["position", { projectId: "7", name: "Backlog", position: Number.NaN }],
    ["position", { projectId: "7", name: "Backlog", position: "5" as never }],
  ])("create with invalid %s is rejected naming the field", async (field, extra) => {
    const result = await manageBoardsTool.handler({ action: "create", ...extra });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(field);
    expect(mocked.post).not.toHaveBeenCalled();
  });

  it("create with a template reads it before creating the board, then copies lists and labels", async () => {
    mocked.get.mockImplementation(async (url: string) =>
      url === "/api/boards/T" ? templateResponse : projectsList([])
    );
    mocked.post.mockImplementation(async (url: string, body: Record<string, unknown>) => {
      if (url === "/api/projects/7/boards") return { item: board("N", "Copy", 65536), included: {} };
      if (url.endsWith("/lists"))
        return { item: { id: "x", boardId: "N", name: body.name, position: body.position, createdAt: NOW } };
      return {
        item: { id: "y", boardId: "N", name: body.name, color: body.color, position: body.position, createdAt: NOW },
      };
    });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Copy",
      templateBoardId: "T",
    });
    expect(mocked.get.mock.calls[0][0]).toBe("/api/boards/T");
    const posts = mocked.post.mock.calls;
    expect(posts[0][0]).toBe("/api/projects/7/boards");
    expect(posts.filter((c) => c[0] === "/api/boards/N/lists").map((c) => c[1])).toEqual([
      { name: "Todo", position: 65536, type: "active" },
      { name: "Done", position: 131072, type: "active" },
    ]);
    const labelPosts = posts.filter((c) => c[0] === "/api/boards/N/labels").map((c) => c[1]);
    expect(labelPosts).toEqual([
      { name: "Bug", color: "berry-red", position: 1 },
      { name: null, color: "lagoon-blue", position: 2 },
      { name: "Idea", color: "egg-yellow", position: 3 },
    ]);
    expect(JSON.parse(textOf(result)).copied).toEqual({ lists: 2, labels: 3 });
  });

  it("create with an unreadable template fails before any board is created", async () => {
    mocked.get.mockRejectedValue(new PlankaNotFoundError("Board", "T"));
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Copy",
      templateBoardId: "T",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "Error: Board not found or not accessible: T (reading template board)"
    );
    expect(mocked.post).not.toHaveBeenCalled();
  });

  it("copy failure after create says the board was created, its id and what was copied", async () => {
    mocked.get.mockImplementation(async (url: string) =>
      url === "/api/boards/T" ? templateResponse : projectsList([])
    );
    let listPosts = 0;
    mocked.post.mockImplementation(async (url: string, body: Record<string, unknown>) => {
      if (url === "/api/projects/7/boards") return { item: board("N", "Copy", 65536), included: {} };
      if (url.endsWith("/lists")) {
        listPosts++;
        if (listPosts === 2) throw new PlankaError("boom", "API_ERROR", 500);
        return { item: { id: "x", boardId: "N", name: body.name, position: body.position, createdAt: NOW } };
      }
      throw new Error("unexpected");
    });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Copy",
      templateBoardId: "T",
    });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain("WAS created");
    expect(text).toContain("N");
    expect(text).toContain("boom");
    expect(text).toMatch(/1 list/);
    expect(text).toMatch(/0 label/);
    expect(mocked.delete).not.toHaveBeenCalled();
  });

  it("create whose response cannot be parsed says the board WAS created, with its id, and not to retry", async () => {
    mocked.get.mockResolvedValue(projectsList([]));
    mocked.post.mockResolvedValue({ item: { id: "99" } });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Backlog",
    });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain("99");
    expect(text).toContain("created");
    expect(text).toContain("Do not retry");
    expect(text).toContain("planka_get_structure");
    expect(text).not.toContain("template");
  });

  it("create with a template and an unparseable response also says the template was not copied", async () => {
    mocked.get.mockImplementation(async (url: string) =>
      url === "/api/boards/T" ? templateResponse : projectsList([])
    );
    mocked.post.mockResolvedValue({ item: { id: "99" } });
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Copy",
      templateBoardId: "T",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("99");
    expect(textOf(result)).toContain("template (T) was not copied");
    expect(mocked.post).toHaveBeenCalledTimes(1);
  });

  it("create with a closed template list creates it as closed", async () => {
    const closed = {
      item: board("T", "Template", 1),
      included: {
        lists: [
          { id: "l1", boardId: "T", name: "Todo", position: 1, type: "active", createdAt: NOW },
          { id: "l2", boardId: "T", name: "Done", position: 2, type: "closed", createdAt: NOW },
        ],
        labels: [],
      },
    };
    mocked.get.mockImplementation(async (url: string) =>
      url === "/api/boards/T" ? closed : projectsList([])
    );
    mocked.post.mockImplementation(async (url: string, body: Record<string, unknown>) => {
      if (url === "/api/projects/7/boards") return { item: board("N", "Copy", 65536), included: {} };
      return { item: { id: "x", boardId: "N", name: body.name, position: body.position, createdAt: NOW } };
    });
    await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "Copy",
      templateBoardId: "T",
    });
    const listPosts = mocked.post.mock.calls
      .filter((c) => c[0] === "/api/boards/N/lists")
      .map((c) => c[1]);
    expect(listPosts).toEqual([
      { name: "Todo", position: 1, type: "active" },
      { name: "Done", position: 2, type: "closed" },
    ]);
  });

  it.each([
    ["create", { action: "create" as const, projectId: "7" }],
    ["update", { action: "update" as const, boardId: "5" }],
  ])("%s with a non-string name says name must be a string", async (_l, extra) => {
    const result = await manageBoardsTool.handler({ ...extra, name: 123 as never });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error: name must be a string");
    expect(mocked.post).not.toHaveBeenCalled();
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it("update with only boardId reports nothing to update", async () => {
    const result = await manageBoardsTool.handler({ action: "update", boardId: "5" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error: nothing to update (give name and/or position)");
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it("update without boardId is an error", async () => {
    const result = await manageBoardsTool.handler({ action: "update", name: "X" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("boardId");
  });

  it("update patches only the name when only name is given", async () => {
    mocked.patch.mockResolvedValue({ item: board("5", "New", 1) });
    const result = await manageBoardsTool.handler({ action: "update", boardId: "5", name: " New " });
    expect(mocked.patch).toHaveBeenCalledWith("/api/boards/5", { name: "New" });
    expect(JSON.parse(textOf(result)).board).toEqual({
      id: "5",
      name: "New",
      projectId: "7",
      position: 1,
    });
  });

  it("update patches only the position when only position is given", async () => {
    mocked.patch.mockResolvedValue({ item: board("5", "New", 0) });
    await manageBoardsTool.handler({ action: "update", boardId: "5", position: 0 });
    expect(mocked.patch).toHaveBeenCalledWith("/api/boards/5", { position: 0 });
  });

  it("update with an invalid position is rejected naming the field", async () => {
    const result = await manageBoardsTool.handler({ action: "update", boardId: "5", position: -3 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("position");
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it("update 404 uses the renaming action when only the name changes", async () => {
    mocked.patch.mockRejectedValue(new PlankaNotFoundError("Board", "5"));
    const result = await manageBoardsTool.handler({ action: "update", boardId: "5", name: "X" });
    expect(textOf(result)).toBe("Error: Board not found or not accessible: 5 (renaming board)");
  });

  it("update 404 uses the updating action when position is involved", async () => {
    mocked.patch.mockRejectedValue(new PlankaNotFoundError("Board", "5"));
    const result = await manageBoardsTool.handler({ action: "update", boardId: "5", position: 2 });
    expect(textOf(result)).toBe("Error: Board not found or not accessible: 5 (updating board)");
  });

  it("delete without confirm is refused", async () => {
    const result = await manageBoardsTool.handler({ action: "delete", boardId: "5" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("confirm: true");
    expect(mocked.delete).not.toHaveBeenCalled();
  });

  it('delete with confirm "true" (string) is refused', async () => {
    const result = await manageBoardsTool.handler({
      action: "delete",
      boardId: "5",
      confirm: "true" as never,
    });
    expect(result.isError).toBe(true);
    expect(mocked.delete).not.toHaveBeenCalled();
  });

  it("delete with confirm true deletes the board", async () => {
    mocked.delete.mockResolvedValue(undefined);
    const result = await manageBoardsTool.handler({
      action: "delete",
      boardId: "5",
      confirm: true,
    });
    expect(mocked.delete).toHaveBeenCalledWith("/api/boards/5");
    expect(JSON.parse(textOf(result))).toEqual({ success: true, message: "Board 5 deleted" });
  });

  it("delete 404 names the board and action", async () => {
    mocked.delete.mockRejectedValue(new PlankaNotFoundError("Board", "5"));
    const result = await manageBoardsTool.handler({
      action: "delete",
      boardId: "5",
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error: Board not found or not accessible: 5 (deleting board)");
  });

  it("unknown action is an error", async () => {
    const result = await manageBoardsTool.handler({ action: "nope" as never });
    expect(result.isError).toBe(true);
  });
});
