import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { manageProjectsTool } from "./projects.js";
import { manageBoardsTool } from "./boards.js";
import { deleteCardTool } from "./cards.js";

// Deliberately does NOT mock the client: proves unsafe IDs never reach fetch.
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("PLANKA_BASE_URL", "https://planka.example.test");
  vi.stubEnv("PLANKA_AGENT_EMAIL", "a@example.test");
  vi.stubEnv("PLANKA_AGENT_PASSWORD", "dummy");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("unsafe IDs are refused without any network call", () => {
  it("planka_manage_projects delete with a traversal projectId", async () => {
    const result = await manageProjectsTool.handler({
      action: "delete",
      projectId: "../boards/5",
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Invalid projectId: "../boards/5"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("planka_manage_projects update with a traversal projectId", async () => {
    const result = await manageProjectsTool.handler({
      action: "update",
      projectId: "../boards/5",
      name: "x",
    });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("planka_manage_boards delete with a traversal boardId", async () => {
    const result = await manageBoardsTool.handler({
      action: "delete",
      boardId: "../projects/5",
      confirm: true,
    });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("planka_manage_boards create with a bad templateBoardId", async () => {
    const result = await manageBoardsTool.handler({
      action: "create",
      projectId: "7",
      name: "x",
      templateBoardId: "5?x=1",
    });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("planka_delete_card with a traversal cardId (client-level guard)", async () => {
    const result = await deleteCardTool.handler({ cardId: "../projects/5" });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
