import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { assertSafePath, assertSafeId, plankaClient } from "./client.js";
import { PlankaValidationError } from "./errors.js";

describe("assertSafePath", () => {
  it.each([
    "/api/cards/1357158568008091264",
    "/api/projects/7/boards",
    "/api/access-tokens",
  ])("accepts %s", (path) => {
    expect(() => assertSafePath(path)).not.toThrow();
  });

  it.each([
    ["/api/cards/../projects/5", ".."],
    ["/api/cards/.", "."],
    ["/api/cards//5", ""],
    ["/api/cards/5?x=1", "5?x=1"],
    ["/api/cards/5#x", "5#x"],
    ["/api/cards/%2e%2e", "%2e%2e"],
    ["/api/cards/5\\6", "5\\6"],
    ["/api/cards/5 6", "5 6"],
    ["/api/cards/5\n6", "5\n6"],
    ["/api/cards/", ""],
    ["api/cards/5", "api"],
    ["", ""],
  ])("rejects %j", (path, segment) => {
    expect(() => assertSafePath(path)).toThrow(PlankaValidationError);
    expect(() => assertSafePath(path)).toThrow(JSON.stringify(segment));
  });
});

describe("assertSafeId", () => {
  it("accepts a normal ID", () => {
    expect(() => assertSafeId("projectId", "1357158568008091264")).not.toThrow();
  });

  it.each(["../boards/5", "5/6", "", "5?x", "a b"])("rejects %j", (id) => {
    expect(() => assertSafeId("projectId", id)).toThrow(PlankaValidationError);
    expect(() => assertSafeId("projectId", id)).toThrow(
      `Invalid projectId: ${JSON.stringify(id)}`
    );
  });
});

describe("plankaClient path guard", () => {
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

  it("delete with a traversal path rejects before any network call", async () => {
    await expect(plankaClient.delete("/api/cards/../projects/5")).rejects.toThrow(
      PlankaValidationError
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
