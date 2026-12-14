// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ContactImportPanel } from './contact-import-panel';

interface Recorded {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

let root: Root;
let host: HTMLDivElement;
let requests: Recorded[];
let batchShouldFail: (attempt: number, batchNumber: number) => boolean;
interface BatchRow {
  readonly rowNumber: number;
  readonly outcome: 'CREATED' | 'UPDATED' | 'UNCHANGED' | 'REJECTED';
  readonly code?: string;
  readonly warningCodes: readonly string[];
}
let batchRowsFor: (batchNumber: number) => readonly BatchRow[];
const onImported = vi.fn();
const onClose = vi.fn();

const summary = {
  importId: 'imp-1',
  status: 'COMPLETED',
  nextBatchNumber: 2,
  rowsProcessed: 251,
  created: 200,
  updated: 40,
  unchanged: 8,
  rejected: 3,
  warnings: 1,
  createdAt: '2026-10-27T00:00:00.000Z',
  completedAt: '2026-10-27T00:01:00.000Z',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function button(label: string): HTMLButtonElement {
  const element = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}

async function click(label: string): Promise<void> {
  await act(async () => {
    button(label).click();
  });
}

/** The confirmation dialog portals outside the panel host element. */
async function clickConfirm(label: string): Promise<void> {
  const dialog = document.querySelector('section[aria-labelledby="confirm-dialog-title"]');
  if (!dialog) throw new Error('Missing confirmation dialog');
  const element = [...dialog.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing confirm button: ${label}`);
  await act(async () => {
    element.click();
  });
}

/** Map -> Validate -> Review -> accessible confirmation dialog. */
  async function startImport(total: number): Promise<void> {
    const label = `Import ${total} ${total === 1 ? 'contact' : 'contacts'}`;
    await click('Continue to validation');
    await click('Continue to review');
    await click(label);
    await clickConfirm(label);
  }

async function typeInto(selector: string, value: string): Promise<void> {
  const element = host.querySelector<HTMLInputElement>(selector);
  if (!element) throw new Error(`Missing input: ${selector}`);
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** 251 data rows become two batches at the API limit of 250. */
function csvWith(rows: number): string {
  return [
    'phone,name',
    ...Array.from({ length: rows }, (_, i) => `+256772${String(i).padStart(6, '0')},Person ${i}`),
  ].join('\n');
}

async function chooseFile(text: string, name = 'contacts.csv'): Promise<void> {
  const file = new File([text], name, { type: 'text/csv' });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="CSV file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // File.text() resolves asynchronously.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  requests = [];
  batchShouldFail = () => false;
  batchRowsFor = () => [];
  onImported.mockReset();
  onClose.mockReset();
  const batchAttempts = new Map<number, number>();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      requests.push({ url, method, body });

      if (method === 'POST' && /\/contact-imports$/.test(url)) {
        return json({ id: 'imp-1' }, 201);
      }
      if (method === 'POST' && url.endsWith('/batches')) {
        const batchNumber = (body as { batchNumber: number }).batchNumber;
        const attempt = (batchAttempts.get(batchNumber) ?? 0) + 1;
        batchAttempts.set(batchNumber, attempt);
        if (batchShouldFail(attempt, batchNumber)) {
          return json({ error: { code: 'unexpected_error', message: 'Batch write failed.' } }, 500);
        }
        return json({ rows: batchRowsFor(batchNumber), summary });
      }
      if (method === 'POST' && url.endsWith('/complete')) return json(summary);
      return json({});
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

describe('ContactImportPanel', () => {
  it('states that imported consent is not consent evidence', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });

    expect(host.textContent).toContain('An import never records voice consent');
    expect(host.textContent).toContain('record consent evidence separately');
    expect(host.textContent).toContain('250 rows');
  });

  it('drives start, every batch and completion in order', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile(csvWith(251));
    await click('Continue to validation');

    expect(host.textContent).toContain('Step 3 of 5: Validate rows');
    expect(host.textContent).toContain('Total rows');
    expect(host.textContent).toContain('251');
    expect(host.textContent).toContain('No issues found');

    await click('Continue to review');
    expect(host.textContent).toContain('Step 4 of 5: Review and confirm');
    await click('Import 251 contacts');
    // Nothing is sent until the confirmation dialog is confirmed.
    expect(requests).toHaveLength(0);
    await clickConfirm('Import 251 contacts');

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/organizations/org-a/contact-imports',
      'POST /api/organizations/org-a/contact-imports/imp-1/batches',
      'POST /api/organizations/org-a/contact-imports/imp-1/batches',
      'POST /api/organizations/org-a/contact-imports/imp-1/complete',
    ]);
    expect((requests[1]!.body as { batchNumber: number }).batchNumber).toBe(0);
    expect((requests[2]!.body as { batchNumber: number }).batchNumber).toBe(1);
    // Every batch repeats the remapped canonical header row.
    expect((requests[1]!.body as { csv: string }).csv.split('\n')[0]).toBe('phone,name,email');
    expect((requests[2]!.body as { csv: string }).csv.split('\n')[0]).toBe('phone,name,email');

    expect(host.textContent).toContain('Import complete');
    expect(host.textContent).toContain('251 rows processed');
    expect(host.textContent).toContain('Rows processed');
    expect(host.textContent).toContain('Report check: 251 of 251 processed rows are accounted for');
    expect(host.textContent).toContain('Warnings include CSV consent values');
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('resumes the same import after a failed batch instead of starting a new one', async () => {
    batchShouldFail = (attempt, batchNumber) => batchNumber === 1 && attempt === 1;
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile(csvWith(251));
    await startImport(251);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Batch write failed.');
    expect(host.textContent).toContain('Resume import');

    await click('Resume import');

    const starts = requests.filter(
      (request) => request.method === 'POST' && /\/contact-imports$/.test(request.url),
    );
    expect(starts).toHaveLength(1);
    const batchNumbers = requests
      .filter((request) => request.url.endsWith('/batches'))
      .map((request) => (request.body as { batchNumber: number }).batchNumber);
    // Batch 0 was not resent; only the failed batch 1 ran again.
    expect(batchNumbers).toEqual([0, 1, 1]);
    expect(host.textContent).toContain('Import complete');
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('lists rejected rows by their position in the uploaded file', async () => {
    batchRowsFor = (batchNumber) =>
      batchNumber === 0
        ? [
            { rowNumber: 3, outcome: 'REJECTED', code: 'invalid_phone', warningCodes: [] },
            {
              rowNumber: 250,
              outcome: 'REJECTED',
              code: 'duplicate_phone_in_batch',
              warningCodes: [],
            },
            { rowNumber: 4, outcome: 'CREATED', warningCodes: [] },
          ]
        : [
            // The API numbers rows inside the batch it received; this is the
            // 251st data row of the file, so it must be reported as row 252.
            { rowNumber: 2, outcome: 'REJECTED', code: 'invalid_email', warningCodes: [] },
          ];

    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile(csvWith(251));
    await startImport(251);

    expect(host.textContent).toContain('Rejected rows were not imported');
    expect(host.textContent).toContain('row 3 (phone number not recognised)');
    expect(host.textContent).toContain('row 250 (duplicate phone number in the file)');
    expect(host.textContent).toContain('row 252 (email address not recognised)');
    // Nothing about the contacts themselves is repeated in the report.
    expect(host.textContent).not.toContain('Person 250');
  });

  it('preserves original multiline file positions and rejection reports when resuming a batch', async () => {
    batchShouldFail = (attempt, batchNumber) => batchNumber === 1 && attempt === 1;
    batchRowsFor = () => [
      { rowNumber: 2, outcome: 'REJECTED', code: 'invalid_phone', warningCodes: [] },
    ];
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    const csv = csvWith(251).replace('Person 0', '"Person\nzero"');
    await chooseFile(csv);
    await startImport(251);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Batch write failed.');
    await click('Resume import');

    expect(host.textContent).toContain('row 2 (phone number not recognised)');
    expect(host.textContent).toContain('row 253 (phone number not recognised)');
    expect(host.textContent?.match(/row 2 \(phone number not recognised\)/g)).toHaveLength(1);
    expect(
      requests
        .filter((request) => request.url.endsWith('/batches'))
        .map((request) => (request.body as { batchNumber: number }).batchNumber),
    ).toEqual([0, 1, 1]);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('rejects a file that has no contact rows before any request', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile('phone\n');

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'The file has a header but no contact rows.',
    );
    expect(requests).toHaveLength(0);
  });

  it('shows searchable, paginated validation issues with duplicate management guidance', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    const lines = [
      'phone,name,email',
      '0700777001,Alpha,alpha@example.invalid',
      '+256700777001,Beta Duplicate,beta@example.invalid',
      ...Array.from({ length: 11 }, (_, i) => `,Missing ${i},missing${i}@example.invalid`),
      '+256700888002,Gamma,not-an-email',
    ];
    await chooseFile(lines.join('\n'));
    await click('Continue to validation');

    expect(host.textContent).toContain('Search validation results');
    expect(host.textContent).toContain('Duplicate phone numbers in file');
    expect(host.textContent).toContain('Page 1 of 2');
    expect(host.textContent).toContain('of 13 issues');

    await click('Next issues');
    expect(host.textContent).toContain('Page 2 of 2');

    await typeInto('#import-issue-search', 'duplicate');
    expect(host.textContent).toContain('Duplicate phone number in file');
    expect(host.textContent).toContain('of 1 issues');
    expect(host.querySelector('.contact-import-table')?.textContent).not.toContain(
      'Missing phone number',
    );

    await typeInto('#import-issue-search', '888002');
    expect(host.textContent).toContain('Email address not recognised');
    expect(requests).toHaveLength(0);
  });

  it('cancelling the confirmation dialog sends no import requests', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile('phone,name\n+256700000001,Ada\n+256700000002,Bob');
    await click('Continue to validation');
    await click('Continue to review');
    await click('Import 2 contacts');

    expect(
      document.querySelector('section[aria-labelledby="confirm-dialog-title"]')?.textContent,
    ).toContain('Import contacts?');
    await clickConfirm('Cancel');

    expect(requests).toHaveLength(0);
    expect(host.textContent).toContain('Estimated batches');
  });

  it('prevents mapping one column to two fields and reports completion to the toast callback', async () => {
    const onCompleted = vi.fn();
    await act(async () => {
      root.render(
        <ContactImportPanel
          organizationId="org-a"
          onImported={onImported}
          onCompleted={onCompleted}
          onClose={onClose}
        />,
      );
    });
    await chooseFile('phone,name,email\n+256700000001,Ada,ada@example.invalid');

    const emailPhoneOption = host.querySelector<HTMLOptionElement>(
      '#import-map-email option[value="0"]',
    );
    expect(emailPhoneOption?.disabled).toBe(true);

    await startImport(1);
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onCompleted.mock.calls[0]![0]).toMatchObject({ importId: 'imp-1', created: 200 });
    expect(host.textContent).toContain('Step 5 of 5: Import complete');
  });

  it('maps groups and suppression columns, previews samples, and reports file and reference', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile(
      'mobile,full name,email,group,opted_in,do_not_contact\n+256700000001,Ada,ada@example.invalid,Customers;VIP,yes,no',
      'grouped.csv',
    );

    // Sample preview shows the file's own values under its own headers.
    expect(host.textContent).toContain('Sample of the first 1 row');
    expect(host.textContent).toContain('Ada');

    await startImport(1);

    const csv = (requests[1]!.body as { csv: string }).csv;
    expect(csv.split('\n')[0]).toBe('phone,name,email,groups,consent,suppressed');
    expect(csv).toContain('Customers;VIP');
    expect(host.textContent).toContain('grouped.csv');
    expect(host.textContent).toContain('Import reference');
    expect(host.textContent).toContain('imp-1');
    expect(host.textContent).toContain('COMPLETED');
  });

  it('rejects unsupported file formats and empty files with a clear message', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile('phone,name\n+256700000001,Ada', 'contacts.xlsx');
    expect(host.textContent).toContain('Only CSV files can be imported');
    expect(host.textContent).toContain('Drag a CSV file here');

    await chooseFile('', 'empty.csv');
    expect(host.textContent).toContain('no header row');
  });

  it('reports partial success with a copyable reference and imports another file', async () => {
    await act(async () => {
      root.render(<ContactImportPanel organizationId="org-a" onImported={onImported} onClose={onClose} />);
    });
    await chooseFile(csvWith(1), 'people.csv');
    await startImport(1);

    expect(host.textContent).toContain('partial success, some rows were rejected');
    expect(host.textContent).toContain('Copy');
    expect(host.textContent).toContain('3 rows.');

    await click('Import another file');
    expect(host.textContent).toContain('Drag a CSV file here');
    expect(host.textContent).toContain('Step 1 of 5: Choose a CSV file');
  });
});
