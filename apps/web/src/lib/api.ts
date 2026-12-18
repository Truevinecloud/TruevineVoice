'use client';

/**
 * Browser-side API client.
 *
 * Every call goes to the same-origin proxy, so the session cookie travels as a
 * cookie and is never read here. The one piece of state this module handles is
 * the CSRF token, which is read from a **deliberately non-HTTP-only** cookie and
 * echoed in a header. That is the whole double-submit pattern; skipping it, or
 * letting the server synthesise the header, would make every mutation forgeable
 * from another origin.
 *
 * A 401 is surfaced as a typed result rather than thrown, so a screen can send the
 * user to sign-in instead of showing a generic failure.
 */

import { browserApiUrl } from './api-target';

const CSRF_COOKIE = 'tv_csrf';
const CSRF_HEADER = 'x-truevine-csrf';

/** The API's error body. */
interface ErrorBody {
  readonly error?: { readonly code?: string; readonly message?: string };
}

/** A failed API call. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  /** True when the caller must sign in again. */
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }

  /** True when the caller is authenticated but not allowed. */
  get isForbidden(): boolean {
    return this.status === 403;
  }
}

function parseJson(text: string): unknown {
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Builds a stable, human-readable error from a JSON or non-JSON response. */
export function parseApiError(status: number, text: string): ApiError {
  const payload = parseJson(text);
  const body = payload && typeof payload === 'object' ? (payload as ErrorBody) : undefined;

  let message = body?.error?.message ?? 'Something went wrong. Please try again.';
  if (!body?.error?.message) {
    if (status === 413) {
      message = 'The file is too large for the server. Record a shorter audio or choose a smaller file.';
    } else if (status === 429) {
      message = 'Too many requests. Wait a moment and try again.';
    } else if (status >= 500) {
      message = 'The server could not complete the request. Please try again.';
    }
  }

  return new ApiError(
    status,
    body?.error?.code ?? 'unexpected_error',
    message,
  );
}

/** Reads the CSRF cookie the API issued. */
export function readCsrfToken(): string | undefined {
  if (typeof document === 'undefined') return undefined;

  for (const part of document.cookie.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === CSRF_COOKIE) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }

  return undefined;
}

/** Fetches a CSRF cookie to exist, without reading a secret. */
export async function ensureCsrfToken(): Promise<void> {
  if (readCsrfToken() !== undefined) return;

  // Any GET causes the API's middleware to set the cookie. `/auth/terms` needs
  // no session and returns nothing sensitive.
  await fetch(browserApiUrl('/auth/terms'), { credentials: 'same-origin' }).catch(() => undefined);
}

/** Options for {@link request}. */
interface RequestOptions {
  readonly signal?: AbortSignal;
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Calls the API.
 *
 * Throws {@link ApiError} on any non-2xx response, with the API's own stable code
 * so a screen can branch on it rather than matching on message text.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';

  const headers: Record<string, string> = { accept: 'application/json' };
  Object.assign(headers, options.headers ?? {});

  if (options.body !== undefined) headers['content-type'] = 'application/json';

  if (method !== 'GET') {
    const csrf = readCsrfToken();

    if (!csrf) {
      // Failing loudly here is better than sending a mutation the server will
      // reject with an opaque 403.
      await ensureCsrfToken();
      throw new ApiError(
        0,
        'csrf_token_missing',
        'Could not establish a secure session. Reload and try again.',
      );
    }

    headers[CSRF_HEADER] = csrf;
  }

  const response = await fetch(browserApiUrl(path), {
    signal: options.signal,
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload = parseJson(text);

  if (!response.ok) {
    throw parseApiError(response.status, text);
  }

  if (text.length > 0 && payload === undefined) {
    throw new ApiError(response.status, 'invalid_json', 'The server returned an unreadable response. Please try again.');
  }

  return payload as T;
}

/** Options for {@link upload}. */
interface UploadOptions {
  readonly onProgress?: (loaded: number, total: number) => void;
  readonly description?: string | null;
}

/** Uploads browser-recorded media without replacing the multipart boundary. */
export async function upload<T>(
  path: string,
  file: Blob,
  name: string,
  idempotencyKey: string,
  options: UploadOptions = {},
): Promise<T> {
  await ensureCsrfToken();
  const csrf = readCsrfToken();
  if (!csrf)
    throw new ApiError(
      0,
      'csrf_token_missing',
      'Could not establish a secure session. Reload and try again.',
    );
  const { onProgress, description } = options;
  const form = new FormData();
  form.set('name', name);
  if (description) form.set('description', description);
  form.set('file', file, name);
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', browserApiUrl(path), true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('accept', 'application/json');
    xhr.setRequestHeader(CSRF_HEADER, csrf);
    xhr.setRequestHeader('idempotency-key', idempotencyKey);
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(event.loaded, event.total);
      };
    }
    xhr.onload = () => {
      const text = xhr.responseText;
      const payload = parseJson(text);

      if (xhr.status >= 200 && xhr.status < 300) {
        if (text.length > 0 && payload === undefined) {
          reject(
            new ApiError(
              xhr.status,
              'invalid_json',
              'The server returned an unreadable response. Please try again.',
            ),
          );
          return;
        }
        resolve(payload as T);
        return;
      }

      reject(parseApiError(xhr.status, text));
    };
    xhr.onerror = () =>
      reject(
        new ApiError(0, 'network_error', 'The upload could not be completed. Check your connection and try again.'),
      );
    xhr.ontimeout = () =>
      reject(
        new ApiError(0, 'request_timeout', 'The upload timed out. Try again with a shorter recording.'),
      );
    xhr.timeout = 300_000;
    xhr.send(form);
  });
}

/** Turns any thrown value into a message safe to render. */
export function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message;

  return 'Something went wrong. Please try again.';
}
