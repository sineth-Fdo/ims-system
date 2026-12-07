import { z } from "zod";

/**
 * Application errors. Services throw these; the API wrapper (lib/api/handler.ts) turns them
 * into a consistent JSON response: { error: { code, message, details? } }.
 * Anything that is not an AppError becomes a generic 500, so internals never leak.
 */
export type ErrorDetails = Record<string, unknown>;

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "You need to sign in to continue.") {
    super(401, "UNAUTHORIZED", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.", details?: ErrorDetails) {
    super(403, "FORBIDDEN", message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(entity = "Record") {
    super(404, "NOT_FOUND", `${entity} not found.`);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: ErrorDetails) {
    super(409, "CONFLICT", message, details);
  }
}

/** Input that is well-formed but breaks a business rule (e.g. deactivating the last owner). */
export class BusinessRuleError extends AppError {
  constructor(code: string, message: string, details?: ErrorDetails) {
    super(422, code, message, details);
  }
}

export class ValidationError extends AppError {
  constructor(
    message: string,
    public readonly fieldErrors: Record<string, string[]> = {},
    formErrors: string[] = [],
  ) {
    super(422, "VALIDATION_ERROR", message, { fieldErrors, formErrors });
  }
}

export class RateLimitError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super(429, "RATE_LIMITED", "Too many attempts. Please wait and try again.", { retryAfterSeconds });
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/** Convert a zod failure into our 422 ValidationError with per-field messages. */
export function zodToValidationError(error: z.ZodError): ValidationError {
  const flat = z.flattenError(error);
  return new ValidationError(
    "Please correct the highlighted fields.",
    flat.fieldErrors as Record<string, string[]>,
    flat.formErrors,
  );
}

export function fieldConflict(field: string, message: string, details?: ErrorDetails): AppError {
  return new AppError(409, "DUPLICATE", message, { ...details, fieldErrors: { [field]: [message] } });
}
