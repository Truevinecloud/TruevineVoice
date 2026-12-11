'use client';

import { useMemo, useRef, useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import {
  MAX_IMPORT_BATCH_BYTES,
  MAX_IMPORT_BATCH_ROWS,
  buildCsv,
  formatRejectedRows,
  importRejectionLabel,
  parseCsvCells,
  splitCsvBatches,
  summariseImport,
  type ContactImportBatchResult,
  type ContactImportSummary,
  type RejectedImportRow,
} from '../../../lib/contact-import';
import { ContactIcon, DialogShell } from './contact-overlays';

type Step = 'upload' | 'map' | 'validate' | 'running' | 'done';

interface ParsedFile {
  readonly name: string;
  readonly size: number;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

interface ColumnMapping {
  readonly phone: number;
  readonly name: number;
  readonly email: number;
  readonly consent: number;
}

function detectColumn(headers: readonly string[], needles: readonly string[]): number {
  return headers.findIndex((header) =>
    needles.some((needle) => header.trim().toLowerCase().includes(needle)),
  );
}

function defaultMapping(headers: readonly string[]): ColumnMapping {
  return {
    phone: detectColumn(headers, ['phone', 'mobile', 'tel']),
    name: detectColumn(headers, ['name']),
    email: detectColumn(headers, ['email', 'e-mail', 'mail']),
    consent: detectColumn(headers, ['consent', 'opt']),
  };
}

function downloadCsv(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * CSV import wizard: upload, column mapping, preview validation, resumable
 * batch import, and a results report.
 *
 * The browser only prepares and splits the file. It never decides
 * eligibility, never records consent, and never writes a contact directly;
 * the server re-validates every row and reports consent-column values as
 * warnings rather than evidence.
 */
export function ContactImportPanel({
  organizationId,
  onImported,
  onClose,
}: {
  readonly organizationId: string;
  readonly onImported: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({ phone: -1, name: -1, email: -1, consent: -1 });
  const [dragging, setDragging] = useState(false);
  const [batchCount, setBatchCount] = useState(0);
  const [processedBatches, setProcessedBatches] = useState(0);
  /**
   * The API's resumable import id. A retry after a failed batch must reuse it,
   * because the same import can only accept each batch number once and the
   * earlier batches already changed contact records.
   */
  const [startedImportId, setStartedImportId] = useState<string | null>(null);
  const [summary, setSummary] = useState<ContactImportSummary | null>(null);
  /**
   * Row numbers the API rejected, accumulated across batches. Only the row
   * number and the rejection code are kept; the API returns no contact data for
   * a rejected row and none is displayed.
   */
  const [rejectedRows, setRejectedRows] = useState<readonly RejectedImportRow[]>([]);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const validation = useMemo(() => {
    if (!file || mapping.phone < 0) return null;
    let missingPhone = 0;
    let invalidEmail = 0;
    let duplicatePhones = 0;
    const seenPhones = new Set<string>();
    for (const row of file.rows) {
      const phone = (row[mapping.phone] ?? '').trim();
      if (!phone) {
        missingPhone += 1;
      } else {
        const key = phone.replace(/\D/g, '');
        if (key.length >= 7) {
          if (seenPhones.has(key)) duplicatePhones += 1;
          seenPhones.add(key);
        }
      }
      if (mapping.email >= 0) {
        const email = (row[mapping.email] ?? '').trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalidEmail += 1;
      }
    }
    return {
      total: file.rows.length,
      missingPhone,
      invalidEmail,
      duplicatePhones,
      valid: file.rows.length - missingPhone,
    };
  }, [file, mapping]);

  function reset(): void {
    setStep('upload');
    setFile(null);
    setMapping({ phone: -1, name: -1, email: -1, consent: -1 });
    setBatchCount(0);
    setProcessedBatches(0);
    setStartedImportId(null);
    setSummary(null);
    setRejectedRows([]);
    setError('');
    if (input.current) input.current.value = '';
  }

  async function choose(candidate: File | undefined): Promise<void> {
    if (!candidate) return;
    setError('');
    try {
      if (candidate.size > MAX_IMPORT_BATCH_BYTES * 40) {
        throw new Error('This file is too large to import in one session. Split it and try again.');
      }
      const parsed = parseCsvCells(await candidate.text());
      const [headers = [], ...rows] = parsed;
      if (headers.length === 0 || headers.every((header) => header.trim() === '')) {
        throw new Error('The file has no header row. Export contacts as CSV with a phone column.');
      }
      if (rows.length === 0) throw new Error('The file has a header but no contact rows.');
      setFile({ name: candidate.name, size: candidate.size, headers, rows });
      setMapping(defaultMapping(headers));
      setStartedImportId(null);
      setRejectedRows([]);
      setSummary(null);
      setStep('map');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : messageFor(cause));
      setStep('upload');
    }
  }

  function remappedCsv(): string {
    if (!file) throw new Error('Choose a file first.');
    const headers = ['phone', 'name', 'email', ...(mapping.consent >= 0 ? ['consent'] : [])];
    const rows = file.rows.map((row) => [
      row[mapping.phone] ?? '',
      mapping.name >= 0 ? (row[mapping.name] ?? '') : '',
      mapping.email >= 0 ? (row[mapping.email] ?? '') : '',
      ...(mapping.consent >= 0 ? [row[mapping.consent] ?? ''] : []),
    ]);
    return buildCsv(headers, rows);
  }

  async function run(): Promise<void> {
    setStep('running');
    setError('');
    try {
      const batches = splitCsvBatches(remappedCsv());
      setBatchCount(batches.batches.length);
      const base = `/organizations/${encodeURIComponent(organizationId)}/contact-imports`;

      let importId = startedImportId;
      if (importId === null) {
        const started = await request<{ readonly id: string }>(base, {
          method: 'POST',
          body: { importId: crypto.randomUUID() },
        });
        importId = started.id;
        setStartedImportId(importId);
      }

      for (let index = processedBatches; index < batches.batches.length; index += 1) {
        const csv = batches.batches[index] as string;
        const batch = await request<ContactImportBatchResult>(
          `${base}/${encodeURIComponent(importId)}/batches`,
          { method: 'POST', body: { batchNumber: index, csv } },
        );
        const rejected = batch.rows
          .filter((row) => row.outcome === 'REJECTED')
          .map((row) => ({
            rowNumber: batches.fileRowsPerBatch[index]![row.rowNumber - 2]!,
            ...(row.code === undefined ? {} : { code: row.code }),
          }));
        if (rejected.length > 0) {
          setRejectedRows((previous) => [...previous, ...rejected]);
        }
        setProcessedBatches(index + 1);
      }

      const completed = await request<ContactImportSummary>(
        `${base}/${encodeURIComponent(importId)}/complete`,
        { method: 'POST' },
      );
      setSummary(completed);
      setStep('done');
      onImported();
    } catch (cause) {
      setError(messageFor(cause));
      setStep('validate');
    }
  }

  function downloadTemplate() {
    downloadCsv('truevine-contacts-template.csv', buildCsv(['phone', 'name', 'email'], []));
  }

  function downloadErrorReport() {
    downloadCsv(
      'truevine-import-errors.csv',
      buildCsv(
        ['row', 'reason'],
        rejectedRows.map((row) => [`${row.rowNumber}`, importRejectionLabel(row.code)]),
        { guardFormulas: true },
      ),
    );
  }

  const stepLabel =
    step === 'upload'
      ? 'Step 1 of 4: Choose a CSV file'
      : step === 'map'
        ? 'Step 2 of 4: Map columns'
        : step === 'validate'
          ? 'Step 3 of 4: Review and confirm'
          : step === 'running'
            ? 'Step 4 of 4: Importing'
            : 'Import complete';

  return (
    <DialogShell
      title="Import contacts"
      description={stepLabel}
      onClose={onClose}
      labelledBy="contact-import"
      className="contact-import-dialog"
    >
      <p className="notice notice-info">
        An import never records voice consent. A “consent” or “opted in” column is stored as a
        warning only; record consent evidence separately for each contact before it can be
        called.
      </p>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {step === 'upload' && (
        <div>
          <div
            className={`contact-dropzone${dragging ? ' is-dragging' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void choose(event.dataTransfer.files?.[0]);
            }}
          >
            <ContactIcon name="upload" size={22} />
            <p>Drag a CSV file here, or</p>
            <button
              type="button"
              className="button-secondary"
              onClick={() => input.current?.click()}
            >
              Browse files
            </button>
            <input
              ref={input}
              className="visually-hidden"
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file"
              onChange={(event) => void choose(event.target.files?.[0])}
            />
            {file && (
              <p className="contact-dropzone__file" role="status">
                {file.name} · {(file.size / 1024).toFixed(1)} KiB
              </p>
            )}
          </div>
          <p className="field-hint">
            Up to {MAX_IMPORT_BATCH_ROWS} rows and 256 KiB per batch. Larger files are split
            automatically in this browser. The first row must name the columns; a phone column is
            required.
          </p>
          <div className="button-row">
            <button type="button" className="button-secondary" onClick={downloadTemplate}>
              <ContactIcon name="download" size={15} /> Download CSV template
            </button>
            <button type="button" className="button-secondary" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === 'map' && file && (
        <div>
          <p className="field-hint">
            {file.name} · {file.rows.length} rows detected. Columns you do not map are ignored.
          </p>
          {(
            [
              ['phone', 'Phone number', true],
              ['name', 'Full name', false],
              ['email', 'Email address', false],
              ['consent', 'Consent column (warning only)', false],
            ] as const
          ).map(([field, label, required]) => (
            <div className="field" key={field}>
              <label htmlFor={`import-map-${field}`}>
                {label} {required ? <span className="required-mark" aria-hidden="true">*</span> : <span className="field-optional">(optional)</span>}
              </label>
              <select
                id={`import-map-${field}`}
                value={mapping[field]}
                onChange={(event) =>
                  setMapping((previous) => ({ ...previous, [field]: Number(event.target.value) }))
                }
              >
                <option value={-1}>{required ? 'Select a column' : '— None —'}</option>
                {file.headers.map((header, index) => (
                  <option key={`${field}-${index}`} value={index}>
                    {header.trim() || `Column ${index + 1}`}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {mapping.phone < 0 && (
            <p className="notice notice-warning" role="alert">
              Map a phone-number column to continue.
            </p>
          )}
          <div className="button-row">
            <button
              type="button"
              className="button-primary"
              disabled={mapping.phone < 0}
              onClick={() => setStep('validate')}
            >
              Continue to review
            </button>
            <button type="button" className="button-secondary" onClick={reset}>
              Choose another file
            </button>
          </div>
        </div>
      )}

      {step === 'validate' && file && validation && (
        <div>
          <dl className="contact-import-summary">
            <div>
              <dt>Total rows</dt>
              <dd>{validation.total}</dd>
            </div>
            <div>
              <dt>Rows with a phone number</dt>
              <dd>{validation.valid}</dd>
            </div>
            <div>
              <dt>Missing phone number</dt>
              <dd>{validation.missingPhone}</dd>
            </div>
            <div>
              <dt>Invalid email address</dt>
              <dd>{validation.invalidEmail}</dd>
            </div>
            <div>
              <dt>Duplicate phone numbers in file</dt>
              <dd>{validation.duplicatePhones}</dd>
            </div>
          </dl>
          <p className="field-hint">
            Preview only — the server validates every row again during import. Rows that already
            exist are updated; a rejected row does not stop the rest of the file.
          </p>
          {mapping.consent >= 0 && (
            <p className="notice notice-warning">
              Your file has a consent column. It is imported as a warning only and is not consent
              evidence.
            </p>
          )}
          <div className="button-row">
            <button type="button" className="button-primary" onClick={() => void run()}>
              {startedImportId ? 'Resume import' : `Import ${validation.total} contacts`}
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => setStep('map')}
            >
              Back to mapping
            </button>
          </div>
        </div>
      )}

      {step === 'running' && (
        <div>
          <p role="status">
            Importing batch {Math.min(processedBatches + 1, Math.max(batchCount, 1))} of{' '}
            {Math.max(batchCount, 1)}…
          </p>
          <div
            className="contact-import-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={Math.max(batchCount, 1)}
            aria-valuenow={processedBatches}
            aria-label="Import progress"
          >
            <span
              style={{
                width: `${batchCount ? Math.round((processedBatches / batchCount) * 100) : 0}%`,
              }}
            />
          </div>
          {error && (
            <button type="button" className="button-primary" onClick={() => void run()}>
              Resume import
            </button>
          )}
        </div>
      )}

      {step === 'done' && summary && (
        <div role="status">
          <h3>Import complete</h3>
          <p>{summariseImport(summary)}</p>
          {summary.rejected > 0 && (
            <>
              <p>
                Rejected rows were not imported:{' '}
                {rejectedRows.length > 0
                  ? `${formatRejectedRows(rejectedRows)}.`
                  : `${summary.rejected} rows.`}
              </p>
              {rejectedRows.length > 0 && (
                <button type="button" className="button-secondary" onClick={downloadErrorReport}>
                  <ContactIcon name="download" size={15} /> Download error report
                </button>
              )}
            </>
          )}
          {summary.warnings > 0 && (
            <p>
              Review warnings before using these contacts. Warnings include CSV consent values,
              which are not consent evidence.
            </p>
          )}
          <p className="field-hint">
            Contacts are now in the directory. Consent and suppression still determine who can be
            called.
          </p>
          <div className="button-row">
            <button type="button" className="button-primary" onClick={onClose}>
              Return to Contacts
            </button>
            <button type="button" className="button-secondary" onClick={reset}>
              Import another file
            </button>
          </div>
        </div>
      )}
    </DialogShell>
  );
}
