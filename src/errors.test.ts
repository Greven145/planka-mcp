import { describe, it, expect } from "vitest";
import {
  createPlankaError,
  withContext,
  PlankaNotFoundError,
  PlankaPermissionError,
  PlankaValidationError,
} from "./errors.js";

describe("withContext", () => {
  it("rewrites 404 with resource, id and action", async () => {
    await expect(
      withContext("deleting board", "Board", "123", async () => {
        throw createPlankaError(404, { message: "Board not found" }, "DELETE /api/boards/123");
      })
    ).rejects.toMatchObject({
      name: "PlankaNotFoundError",
      message: "Board not found or not accessible: 123 (deleting board)",
    });
  });

  it("rewrites 403 the same way, keeping PlankaPermissionError", async () => {
    const promise = withContext("deleting board", "Board", "123", async () => {
      throw createPlankaError(403, { message: "Forbidden" }, "DELETE /api/boards/123");
    });
    await expect(promise).rejects.toBeInstanceOf(PlankaPermissionError);
    await expect(promise).rejects.toMatchObject({
      message: "Permission denied for Board 123 (deleting board)",
      code: "PERMISSION_DENIED",
      status: 403,
    });
  });

  it("appends context to other PlankaErrors, keeping class, code, status", async () => {
    const details = { message: "Must not have boards" };
    const promise = withContext("deleting project", "Project", "9", async () => {
      throw createPlankaError(422, details, "DELETE /api/projects/9");
    });
    await expect(promise).rejects.toBeInstanceOf(PlankaValidationError);
    await expect(promise).rejects.toMatchObject({
      message: "Must not have boards (deleting project 9)",
      code: "VALIDATION_ERROR",
      status: 422,
      details,
    });
  });

  it("passes non-Planka errors through untouched", async () => {
    const original = new TypeError("boom");
    await expect(
      withContext("reading board", "Board", "1", async () => {
        throw original;
      })
    ).rejects.toBe(original);
  });

  it("returns the value when fn succeeds", async () => {
    await expect(
      withContext("reading board", "Board", "1", async () => 42)
    ).resolves.toBe(42);
  });

  it("keeps two-argument PlankaNotFoundError working", () => {
    expect(new PlankaNotFoundError("Card", "5").message).toBe("Card not found: 5");
  });
});
