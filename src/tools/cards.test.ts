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
import { createCardTool } from "./cards.js";

const mocked = plankaClient as unknown as {
  post: ReturnType<typeof vi.fn>;
};

const NOW = "2026-01-01T00:00:00.000Z";
const cardResponse = (position: number) => ({
  item: {
    id: "C1",
    boardId: "B1",
    listId: "L",
    name: "Card",
    position,
    type: "project",
    createdAt: NOW,
  },
});

describe("planka_create_card position", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends the given position and returns it in the result", async () => {
    mocked.post.mockResolvedValue(cardResponse(100));
    const result = await createCardTool.handler({ listId: "L", name: "Card", position: 100 });
    expect(mocked.post).toHaveBeenCalledTimes(1);
    expect(mocked.post.mock.calls[0][0]).toBe("/api/lists/L/cards");
    expect(mocked.post.mock.calls[0][1]).toMatchObject({ position: 100 });
    expect(result.content[0].text).toContain("100");
    expect(result.content[0].text).toContain("position");
  });

  it("defaults to 65536 when position is omitted", async () => {
    mocked.post.mockResolvedValue(cardResponse(65536));
    await createCardTool.handler({ listId: "L", name: "Card" });
    expect(mocked.post.mock.calls[0][1]).toMatchObject({ position: 65536 });
  });

  it("sends position 0 as 0 rather than the default", async () => {
    mocked.post.mockResolvedValue(cardResponse(0));
    const result = await createCardTool.handler({ listId: "L", name: "Card", position: 0 });
    expect(mocked.post.mock.calls[0][1]).toMatchObject({ position: 0 });
    expect(result.content[0].text).toContain("position");
  });

  it.each([-5, Number.NaN, Infinity])(
    "returns an error naming position and sends no request for %s",
    async (position) => {
      const result = (await createCardTool.handler({ listId: "L", name: "Card", position })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("position");
      expect(mocked.post).not.toHaveBeenCalled();
    }
  );
});
