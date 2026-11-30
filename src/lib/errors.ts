// Error types used across the API.
// Controllers throw these, and the error handler turns them into the right HTTP response.

/**
 * An error that carries an error code, an HTTP status and optional details.
 * Controllers throw it once and the error handler maps it to the correct HTTP code.
 */
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** 400: the request is not valid. */
export const BadRequest = (message: string, details?: unknown) =>
  new AppError('BAD_REQUEST', message, 400, details);
/** 401: the caller is not logged in, or the token is bad. */
export const Unauthorized = (message = 'Unauthorized') => new AppError('UNAUTHORIZED', message, 401);
/** 403: the caller is logged in but is not allowed to do this. */
export const Forbidden = (message = 'Forbidden') => new AppError('FORBIDDEN', message, 403);
/** 404: the thing being asked for does not exist. */
export const NotFound = (message = 'Not found') => new AppError('NOT_FOUND', message, 404);
/** 409: the request clashes with data that already exists. */
export const Conflict = (message: string) => new AppError('CONFLICT', message, 409);
/** 429: the caller is sending too many requests. */
export const TooMany = (message = 'Too many requests') => new AppError('RATE_LIMITED', message, 429);
/** 500: something went wrong on our side. */
export const ServerError = (message = 'Internal server error') => new AppError('SERVER_ERROR', message, 500);
