import type { ErrorRequestHandler } from 'express';
import type { ErrorResponse } from '@talentflow/shared';
import type { Logger } from 'pino';
import { AppError } from '../lib/app-error.js';
import { requestId } from './request-context.js';

function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof URIError && 'status' in error && error.status === 400)
    return new AppError(400, 'INVALID_REQUEST', 'Invalid request path.');
  if (
    error instanceof Error &&
    (/^Mongo(Network|ServerSelection|TopologyClosed|NotConnected|OperationTimeout|PoolCleared|WaitQueueTimeout)/.test(
      error.name,
    ) ||
      error.name === 'MongooseServerSelectionError' ||
      (error.name === 'MongoServerError' &&
        'code' in error &&
        [50, 91, 11600, 10107, 13435].includes(Number(error.code))))
  ) {
    return new AppError(503, 'DATABASE_UNAVAILABLE', 'Database temporarily unavailable.');
  }
  if (typeof error === 'object' && error !== null && 'type' in error) {
    if (error.type === 'entity.too.large') {
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds the 32 KB limit.');
    }
    if (error.type === 'entity.parse.failed') {
      return new AppError(400, 'INVALID_JSON', 'Request body must contain valid JSON.');
    }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      return new AppError(415, 'UNSUPPORTED_ENCODING', 'Request encoding is not supported.');
    }
    if (error.type === 'request.aborted' || error.type === 'request.size.invalid') {
      return new AppError(400, 'INVALID_REQUEST', 'Request body could not be read.');
    }
  }
  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    const appError = normalizeError(error);
    const id = requestId(response);
    const log = appError.statusCode >= 500 ? logger.error.bind(logger) : logger.warn.bind(logger);
    log({
      event: 'request_failed',
      requestId: id,
      code: appError.code,
      statusCode: appError.statusCode,
    });
    const body: ErrorResponse = {
      success: false,
      error: { code: appError.code, message: appError.message },
      meta: { requestId: id },
    };
    response.status(appError.statusCode).json(body);
  };
}
