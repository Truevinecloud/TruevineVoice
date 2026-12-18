import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseApiError, upload } from './api';

class MockXhr {
  status = 0;
  responseText = '';
  withCredentials = false;
  upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  timeout = 0;
  private method = '';
  private url = '';

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(_header: string, _value: string): void {
    // Header assertions are not needed for the failure-path test.
  }

  send(): void {
    this.status = 413;
    this.responseText = '<html><body>Request Entity Too Large</body></html>';
    this.onload?.();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseApiError', () => {
  it('explains a non-JSON 413 instead of leaving the upload pending', () => {
    const error = parseApiError(413, '<html><body>Request Entity Too Large</body></html>');

    expect(error.status).toBe(413);
    expect(error.code).toBe('unexpected_error');
    expect(error.message).toContain('too large');
  });

  it('preserves the API quota error when the response is JSON', () => {
    const error = parseApiError(
      413,
      JSON.stringify({ error: { code: 'audio_quota_exceeded', message: 'The organization audio storage quota is full.' } }),
    );

    expect(error.status).toBe(413);
    expect(error.code).toBe('audio_quota_exceeded');
    expect(error.message).toBe('The organization audio storage quota is full.');
  });

  it('uses a server message for non-JSON 500 responses', () => {
    const error = parseApiError(500, 'Internal Server Error');

    expect(error.status).toBe(500);
    expect(error.code).toBe('unexpected_error');
    expect(error.message).toContain('could not complete');
  });

  it('rejects a non-JSON 413 upload instead of leaving the promise pending', async () => {
    vi.stubGlobal('XMLHttpRequest', MockXhr as unknown as typeof XMLHttpRequest);
    vi.stubGlobal('document', { cookie: 'tv_csrf=test' } as unknown as Document);

    await expect(
      upload('/organizations/test/audio-assets/recordings', new Blob(['x']), 'name', 'key', {}),
    ).rejects.toMatchObject({
      status: 413,
      code: 'unexpected_error',
      message: expect.stringContaining('too large'),
    });
  });
});