/**
 * Validation of caller-supplied IDs and request path segments.
 */
import { PlankaValidationError } from "./errors.js";

export const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * Validates a caller-supplied ID early, with a message naming the parameter.
 */
export function assertSafeId(kind: string, id: string): void {
  if (typeof id !== "string" || !SAFE_SEGMENT.test(id)) {
    throw new PlankaValidationError(`Invalid ${kind}: ${JSON.stringify(id)}`);
  }
}
