import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../client.js", () => ({
  plankaClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { plankaClient } from "../client.js";
import { getStructureTool } from "./navigation.js";

const mocked = plankaClient as unknown as {
  get: ReturnType<typeof vi.fn>;
};

const NOW = "2026-01-01T00:00:00.000Z";
const board = (id: string, name: string, position: number) => ({
  id,
  projectId: "1",
  name,
  position,
  createdAt: NOW,
});
const list = (id: string, boardId: string, name: string | null, position: number | null) => ({
  id,
  boardId,
  name,
  position,
  createdAt: NOW,
});

function mockApi(lists: ReturnType<typeof list>[]) {
  mocked.get.mockImplementation(async (path: string) => {
    if (path === "/api/projects") {
      return {
        items: [{ id: "1", name: "Home Tech", createdAt: NOW }],
        included: { boards: [board("10", "Backlog", 65536), board("11", "Ideas", 131072)] },
      };
    }
    if (path === "/api/boards/10") return { item: board("10", "Backlog", 65536), included: { lists } };
    if (path === "/api/boards/11") return { item: board("11", "Ideas", 131072), included: { lists: [] } };
    throw new Error(`unexpected path ${path}`);
  });
}

describe("planka_get_structure positions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders pos= on boards and lists", async () => {
    mockApi([list("100", "10", "To Do", 65536), list("101", "10", "Done", 131072)]);
    const result = await getStructureTool.handler({});
    expect(result.content[0].text).toBe(
      [
        "project Home Tech [1]",
        "  board Backlog [10] pos=65536",
        "    lists: To Do [100] pos=65536, Done [101] pos=131072",
        "  board Ideas [11] pos=131072",
      ].join("\n")
    );
  });

  it("omits pos= for a list with null position and filters null-named lists", async () => {
    mockApi([list("100", "10", "To Do", null), list("102", "10", null, null)]);
    const result = await getStructureTool.handler({});
    expect(result.content[0].text).toContain("    lists: To Do [100]\n");
    expect(result.content[0].text).not.toContain("102");
  });
});
