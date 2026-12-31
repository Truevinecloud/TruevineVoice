/**
 * Express middleware for correlation ID propagation.
 *
 * Extracts or generates a correlation ID for each incoming request and makes
 * it available through the shared `CorrelationIdContext` so downstream code can
 * include it in log entries. The correlation ID is also echoed in the
 * `X-Correlation-Id` response header for client-side tracing.
 *
 * Never logs request bodies, headers, or query parameters that may contain
 * credentials, tokens, payment secrets, or customer information.
 */

import { type RequestHandler } from 'express';

import { CorrelationIdContext, generateCorrelationId } from '@truevine/shared';

/**
 * Header name used to propagate correlation IDs across service boundaries.
 */
export const CORRELATION_ID_HEADER = 'x-correlation-id';

/**
 * Untrusted incoming header values must be safe in both HTTP headers and
 * single-line JSON log entries. Anything outside this lettermark/ASCII token
 * shape (including CR/LF, quotes and control characters) is replaced with a
 * generated UUID so callers cannot inject log lines or forged audit metadata.
 */
const SAFE_CORRELATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;

/**
 * Creates an Express middleware that assigns a correlation ID to each request.
 *
 * The context uses an async-local scope so concurrent requests keep their
 * correlation IDs separate. Code that calls `buildLogEntry` during request
 * handling automatically includes the current ID.
 */
export function correlationIdMiddleware(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.headers[CORRELATION_ID_HEADER];
    const correlationId =
      typeof incoming === 'string' && SAFE_CORRELATION_ID.test(incoming)
        ? incoming
        : generateCorrelationId();

    res.setHeader(CORRELATION_ID_HEADER, correlationId);

    // Clear the context after the response finishes so the ID does not leak
    // into the next request handled by the same process.
    res.on('finish', () => {
      CorrelationIdContext.instance.clear();
    });

    CorrelationIdContext.instance.run(correlationId, next);
  };
}
