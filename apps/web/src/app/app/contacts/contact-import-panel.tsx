'use client';

import { useMemo, useRef, useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import {
  MAX_IMPORT_BATCH_BYTES,
  MAX_IMPORT_BATCH_ROWS,
  buildContactImportTemplate,
  buildCsv,
  filterImportIssues,
  formatRejectedRows,
  importRejectionLabel,
  importValidationLabel,
  paginateImportIssues,
  parseCsvCells,
  reconcileImportSummary,
  splitCsvBatches,
  summariseImport,
  validateImportRows,
  type ContactImportBatchResult,
  type ContactImportSummary,
  type RejectedImportRow,
} from '../../../lib/contact-import';
import { ConfirmDialog } from '../ConfirmDialog';
import { ContactIcon, DialogShell } from './contact-overlays';

type Step = 'upload' | 'map' | 'validate' | 'review' | 'running' | 'done';

const WIZARD_STEPS = [
  { id: 'upload', label: 'Upload' },
  { id: 'map', label: 'Map columns' },
  { id: 'validate', label: 'Validate' },
  { id: 'review', label: 'Review' },
  { id: 'running', label: 'Import' },
] as const;

const ISSUES_PER_PAGE = 10;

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
  readonly groups: number;
  readonly consent: number;
  readonly suppressed: number;
}

type MappingField = keyof ColumnMapping;

function detectColumn(headers: readonly string[], needles: readonly string[]): number {
  return headers.findIndex((header) =>
    needles.some((needle) => header.trim().toLowerCase().includes(needle)),
  );
}

function defaultMapping(headers: readonly string[]): ColumnMapping {
  return {
    phone: detectColumn(headers, ['phone_number', 'phone', 'mobile', 'msisdn', 'tel']),
    name: detectColumn(headers, ['full_name', 'name']),
    email: detectColumn(headers, ['email_address', 'email', 'e-mail', 'mail']),
    groups: detectColumn(headers, ['groups', 'group']),
    consent: detectColumn(headers, ['consent', 'opted_in', 'opt_in', 'opt']),
    suppressed: detectColumn(headers, ['suppressed', 'do_not_contact', 'opt_out']),
  };
}

/** Canonical fields in the order they are sent to the resumable import API. */
const CANONICAL_FIELDS = ['phone', 'name', 'email', 'groups', 'consent', 'suppressed'] as const;

/**
 * Rebuilds the user's file with canonical headers the API recognises.
 * `phone`/`name`/`email` are always sent (blank when unmapped); the optional
 * `groups`, `consent` and `suppressed` columns are sent only when mapped, so
 * group memberships and opt-outs from the file are not silently dropped.
 */
function buildCanonicalCsv(
  rows: readonly (readonly string[])[],
  mapping: ColumnMapping,
): string {
  const included = CANONICAL_FIELDS.filter(
    (field) => field === 'phone' || field === 'name' || field === 'email' || mapping[field] >= 0,
  );
  const body = rows.map((row) =>
    included.map((field) => (mapping[field] >= 0 ? (row[mapping[field]] ?? '') : '')),
  );
  return buildCsv(included, body);
}

function downloadCsv(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function stepIndex(step: Step): number {
  if (step === 'done') return WIZARD_STEPS.length - 1;
  return WIZARD_STEPS.findIndex((entry) => entry.id === step);
}

/**
 * CSV import wizard: upload, column mapping, preview validation, review and
 * confirmation, resumable batch import, and a results report.
 *
 * The browser only prepares and splits the file. It never decides
 * eligibility, never records consent, and never writes a contact directly;
 * the server re-validates every row and reports consent-column values as
 * warnings rather than evidence.
 */
export function ContactImportPanel({
  organizationId,
  onImported,
  onCompleted,
  onClose,
}: {
  readonly organizationId: string;
  readonly onImported: () => void;
  readonly onCompleted?: (summary: ContactImportSummary) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({
    phone: -1,
    name: -1,
    email: -1,
    groups: -1,
    consent: -1,
    suppressed: -1,
  });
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [issueQuery, setIssueQuery] = useState('');
  const [issuePage, setIssuePage] = useState(1);
  const input = useRef<HTMLInputElement>(null);

  const validation = useMemo(() => {
    if (!file || mapping.phone < 0) return null;
    return validateImportRows(file.rows, mapping);
  }, [file, mapping]);

  const filteredIssues = useMemo(
    () => (validation ? filterImportIssues(validation.issues, issueQuery) : []),
    [validation, issueQuery],
  );
  const issuesPage = useMemo(
    () => paginateImportIssues(filteredIssues, issuePage, ISSUES_PER_PAGE),
    [filteredIssues, issuePage],
  );

  const estimatedBatches = useMemo(() => {
    if (!file || mapping.phone < 0) return 0;
    try {
      return splitCsvBatches(buildCanonicalCsv(file.rows, mapping)).batches.length;
    } catch {
      return 0;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, mapping.phone, mapping.name, mapping.email, mapping.groups, mapping.consent, mapping.suppressed]);

  function reset(): void {
    setStep('upload');
    setFile(null);
    setMapping({ phone: -1, name: -1, email: -1, groups: -1, consent: -1, suppressed: -1 });
    setBatchCount(0);
    setProcessedBatches(0);
    setStartedImportId(null);
    setSummary(null);
    setRejectedRows([]);
    setError('');
    setConfirmOpen(false);
    setIssueQuery('');
    setIssuePage(1);
    if (input.current) input.current.value = '';
  }

  async function choose(candidate: File | undefined): Promise<void> {
    if (!candidate) return;
    setError('');
    try {
      if (!candidate.name.toLowerCase().endsWith('.csv')) {
        throw new Error('Only CSV files can be imported. Save or export the file as .csv and try again.');
      }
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
      setIssueQuery('');
      setIssuePage(1);
      setProcessedBatches(0);
      setStep('map');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : messageFor(cause));
      setStep('upload');
    }
  }

  function changeMapping(field: MappingField, value: number): void {
    setMapping((previous) => ({ ...previous, [field]: value }));
    setIssueQuery('');
    setIssuePage(1);
    setStartedImportId(null);
    setProcessedBatches(0);
  }

  function takenColumns(except: MappingField): ReadonlySet<number> {
    const taken = new Set<number>();
    for (const field of Object.keys(mapping) as MappingField[]) {
      if (field !== except && mapping[field] >= 0) taken.add(mapping[field]);
    }
    return taken;
  }

  function remappedCsv(): string {
    if (!file) throw new Error('Choose a file first.');
    return buildCanonicalCsv(file.rows, mapping);
  }

  async function run(): Promise<void> {
    setConfirmOpen(false);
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
      onCompleted?.(completed);
    } catch (cause) {
      setError(messageFor(cause));
      setStep('review');
    }
  }

  function downloadTemplate() {
    downloadCsv('truevine-contacts-template.csv', buildContactImportTemplate());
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

  const currentStep = stepIndex(step);
  const stepLabel =
    step === 'upload'
      ? 'Step 1 of 5: Choose a CSV file'
      : step === 'map'
        ? 'Step 2 of 5: Map columns'
        : step === 'validate'
          ? 'Step 3 of 5: Validate rows'
          : step === 'review'
            ? 'Step 4 of 5: Review and confirm'
            : step === 'running'
              ? 'Step 5 of 5: Importing'
              : 'Step 5 of 5: Import complete';

  const reconciliation = summary ? reconcileImportSummary(summary) : null;
  const progressPercent = batchCount ? Math.round((processedBatches / batchCount) * 100) : 0;
  const totalRows = validation?.summary.total ?? 0;
  const importNoun = totalRows === 1 ? 'contact' : 'contacts';
  const rowNoun = totalRows === 1 ? 'row' : 'rows';
  const reportOutcome = !summary
    ? null
    : summary.rejected === 0 && summary.created + summary.updated + summary.unchanged > 0
      ? 'success'
      : summary.created + summary.updated > 0
        ? 'partial'
        : 'failure';

  function copyImportReference(): void {
    if (!summary) return;
    try {
      void navigator.clipboard?.writeText(summary.importId);
    } catch {
      // Clipboard access is optional; the reference stays visible to copy manually.
    }
  }

  return (
    <DialogShell
      title="Import contacts"
      description={stepLabel}
      onClose={() => {
        // Closing mid-import would strand the resumable import id, and while
        // the confirmation dialog is open Escape belongs to that dialog.
        if (step !== 'running' && !confirmOpen) onClose();
      }}
      labelledBy="contact-import"
      className={`contact-import-dialog${
        step === 'upload' || step === 'running' ? ' contact-import-dialog--compact' : ''
      }`}
    >
      <div className="contact-import-shell">
        <div className="contact-import-fixed-top">
          <ol className="contact-import-stepper" aria-label="Import steps">
            {WIZARD_STEPS.map((entry, index) => (
              <li
                key={entry.id}
                className={
                  index < currentStep
                    ? 'is-complete'
                    : index === currentStep
                      ? 'is-current'
                      : undefined
                }
                aria-current={index === currentStep ? 'step' : undefined}
              >
                <span className="contact-import-stepper__number" aria-hidden="true">
                  {index < currentStep ? '✓' : index + 1}
                </span>
                <span className="contact-import-stepper__label">{entry.label}</span>
              </li>
            ))}
          </ol>
          <p className="contact-import-stepper__progress" role="status">
            Step {currentStep + 1} of 5: {WIZARD_STEPS[currentStep]?.label}
          </p>
          <p className="notice notice-info contact-import-consent-notice">
            An import never records voice consent. A “consent” or “opted in” column is stored as a
            warning only; record consent evidence separately for each contact before it can be
            called.
          </p>
          {error && (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="contact-import-body">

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
          <p className="field-hint" id="contact-import-file-hint">
            CSV files only. Up to {MAX_IMPORT_BATCH_ROWS} rows and 256 KiB per batch. Larger
            files are split automatically in this browser. The first row must name the columns;
            a phone column is required.
          </p>
        </div>
      )}

      {step === 'map' && file && (
        <div>
          <p className="field-hint">
            {file.name} · {file.rows.length} {file.rows.length === 1 ? 'row' : 'rows'} detected. Columns you do not map are ignored.
            A column can be mapped to only one field; the phone column is auto-detected where
            possible and can always be changed here.
          </p>
          {(
            [
              ['phone', 'Phone number', true],
              ['name', 'Full name', false],
              ['email', 'Email address', false],
              ['groups', 'Contact groups (separated by ; or |)', false],
              ['consent', 'Consent column (warning only)', false],
              ['suppressed', 'Suppressed / do not contact', false],
            ] as const
          ).map(([field, label, required]) => (
            <div className="field" key={field}>
              <label htmlFor={`import-map-${field}`}>
                {label} {required ? <span className="required-mark" aria-hidden="true">*</span> : <span className="field-optional">(optional)</span>}
              </label>
              <select
                id={`import-map-${field}`}
                value={mapping[field]}
                onChange={(event) => changeMapping(field, Number(event.target.value))}
              >
                <option value={-1}>{required ? 'Select a column' : '— None —'}</option>
                {file.headers.map((header, index) => (
                  <option
                    key={`${field}-${index}`}
                    value={index}
                    disabled={takenColumns(field).has(index)}
                  >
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
          <div className="contact-import-table-wrap">
            <table className="table contact-import-table contact-import-table--sample">
              <caption className="visually-hidden">
                Sample data from {file.name} (first {Math.min(3, file.rows.length)} rows)
              </caption>
              <thead>
                <tr>
                  {file.headers.map((header, index) => (
                    <th scope="col" key={`sample-head-${index}`}>
                      {header.trim() || `Column ${index + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {file.rows.slice(0, 3).map((row, rowIndex) => (
                  <tr key={`sample-${rowIndex}`}>
                    {file.headers.map((_, columnIndex) => (
                      <td
                        key={`sample-${rowIndex}-${columnIndex}`}
                        data-label={file.headers[columnIndex]?.trim() || `Column ${columnIndex + 1}`}
                      >
                        {row[columnIndex] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="field-hint">
            Sample of the first {Math.min(3, file.rows.length)}{' '}
            {Math.min(3, file.rows.length) === 1 ? 'row' : 'rows'} in your file. Check the
            mapping against these values before continuing.
          </p>
        </div>
      )}

      {step === 'validate' && file && validation && (
        <div>
          <dl className="contact-import-summary">
            <div>
              <dt>Total rows</dt>
              <dd>{validation.summary.total}</dd>
            </div>
            <div>
              <dt>Ready to import</dt>
              <dd>{validation.summary.validRows}</dd>
            </div>
            <div>
              <dt>Rows with issues</dt>
              <dd>{validation.summary.rowsWithIssues}</dd>
            </div>
            <div>
              <dt>Missing phone number</dt>
              <dd>{validation.summary.missingPhone}</dd>
            </div>
            <div>
              <dt>Invalid phone number</dt>
              <dd>{validation.summary.invalidPhone}</dd>
            </div>
            <div>
              <dt>Invalid email address</dt>
              <dd>{validation.summary.invalidEmail}</dd>
            </div>
            <div>
              <dt>Duplicate phone numbers in file</dt>
              <dd>{validation.summary.duplicatePhones}</dd>
            </div>
            <div>
              <dt>Name too long</dt>
              <dd>{validation.summary.nameTooLong}</dd>
            </div>
          </dl>
          {validation.issues.length === 0 ? (
            <p className="notice notice-success" role="status">
              No issues found. Every row has a usable phone number and no duplicates were
              detected in this preview.
            </p>
          ) : (
            <div className="contact-import-issues">
              <div className="field">
                <label htmlFor="import-issue-search">Search validation results</label>
                <input
                  id="import-issue-search"
                  type="search"
                  value={issueQuery}
                  onChange={(event) => {
                    setIssueQuery(event.target.value);
                    setIssuePage(1);
                  }}
                  placeholder="Row number, phone number or issue"
                />
                <span className="field-hint">
                  Search by row number, the phone number as written in your file, or the issue.
                </span>
              </div>
              {filteredIssues.length === 0 ? (
                <p className="notice notice-info" role="status">
                  No validation issues match your search.{' '}
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => {
                      setIssueQuery('');
                      setIssuePage(1);
                    }}
                  >
                    Clear search
                  </button>
                </p>
              ) : (
                <>
                  <div className="contact-import-table-wrap">
                    <table className="table contact-import-table">
                      <caption className="visually-hidden">
                        Validation issues in {file.name}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Row</th>
                          <th scope="col">Issue</th>
                          <th scope="col">Phone in file</th>
                        </tr>
                      </thead>
                      <tbody>
                        {issuesPage.items.map((issue, index) => (
                          <tr key={`${issue.rowNumber}-${issue.kind}-${index}`}>
                            <td data-label="Row">{issue.rowNumber}</td>
                            <td data-label="Issue">{importValidationLabel(issue.kind)}</td>
                            <td data-label="Phone in file">{issue.phone || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="contact-import-issues__pagination">
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={issuesPage.page <= 1}
                      onClick={() => setIssuePage(issuesPage.page - 1)}
                    >
                      Previous issues
                    </button>
                    <span role="status">
                      Page {issuesPage.page} of {issuesPage.pageCount} · showing{' '}
                      {(issuesPage.page - 1) * ISSUES_PER_PAGE + 1}–
                      {(issuesPage.page - 1) * ISSUES_PER_PAGE + issuesPage.items.length} of{' '}
                      {issuesPage.total} issues
                    </span>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={issuesPage.page >= issuesPage.pageCount}
                      onClick={() => setIssuePage(issuesPage.page + 1)}
                    >
                      Next issues
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          <p className="field-hint">
            Preview only — the server validates every row again during import. Rows that already
            exist are updated. A duplicate phone number later in the same batch is rejected by
            the server; a rejected row does not stop the rest of the file.
          </p>
        </div>
      )}

      {step === 'review' && file && validation && (
        <div>
          <dl className="contact-import-summary">
            <div>
              <dt>File</dt>
              <dd className="contact-import-summary__file">{file.name}</dd>
            </div>
            <div>
              <dt>Total rows</dt>
              <dd>{validation.summary.total}</dd>
            </div>
            <div>
              <dt>Ready to import</dt>
              <dd>{validation.summary.validRows}</dd>
            </div>
            <div>
              <dt>Rows with preview issues</dt>
              <dd>{validation.summary.rowsWithIssues}</dd>
            </div>
            <div>
              <dt>Estimated batches</dt>
              <dd>{estimatedBatches}</dd>
            </div>
          </dl>
          <p className="field-hint">
            Contacts that already exist with the same phone number will be updated. Rows the
            server rejects are reported after the import and can be downloaded as an error
            report. Preview counts are guidance only — the server result is the final report.
          </p>
          {mapping.consent >= 0 && (
            <p className="notice notice-warning contact-import-consent-notice">
              Your file has a consent column. It is imported as a warning only and is not consent
              evidence.
            </p>
          )}
        </div>
      )}

      {confirmOpen && file && validation && (
        <ConfirmDialog
          title="Import contacts?"
          confirmLabel={`Import ${validation.summary.total} ${importNoun}`}
          message={
            <>
              Import {validation.summary.total} {rowNoun} from {file.name}?{' '}
              {validation.summary.validRows} {validation.summary.validRows === 1 ? 'row looks' : 'rows look'} ready and{' '}
              {validation.summary.rowsWithIssues} {validation.summary.rowsWithIssues === 1 ? 'row has' : 'rows have'} preview issues that the server may
              reject. Existing contacts with the same phone number will be updated. An import
              never records voice consent.
            </>
          }
          onConfirm={() => void run()}
          onCancel={() => setConfirmOpen(false)}
        />
      )}

      {step === 'running' && (
        <div>
          <p role="status">
            Importing batch {Math.min(processedBatches + 1, Math.max(batchCount, 1))} of{' '}
            {Math.max(batchCount, 1)}… {progressPercent}%
          </p>
          <div
            className="contact-import-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={Math.max(batchCount, 1)}
            aria-valuenow={processedBatches}
            aria-valuetext={`${progressPercent}% complete`}
            aria-label="Import progress"
          >
            <span
              style={{
                width: `${progressPercent}%`,
              }}
            />
          </div>
          <p className="field-hint">Keep this dialog open until the import finishes.</p>
        </div>
      )}

      {step === 'done' && summary && (
        <div className="contact-import-result" role="status">
          <h3 className="contact-import-result__heading">
            <span
              className={`contact-import-result__icon contact-import-result__icon--${reportOutcome}`}
              aria-hidden="true"
            >
              {reportOutcome === 'success' ? '✓' : reportOutcome === 'partial' ? '!' : '×'}
            </span>
            Import complete
            <span className="visually-hidden">
              {' '}
              (
              {reportOutcome === 'success'
                ? 'successful'
                : reportOutcome === 'partial'
                  ? 'partial success, some rows were rejected'
                  : 'failed, no contacts were created or updated'}
              )
            </span>
          </h3>
          <dl className="contact-import-summary contact-import-summary--result">
            <div>
              <dt>File</dt>
              <dd className="contact-import-summary__file">{file?.name ?? '—'}</dd>
            </div>
            <div>
              <dt>Import reference</dt>
              <dd className="contact-import-summary__file">
                {summary.importId}{' '}
                <button
                  type="button"
                  className="button-secondary contact-import-copy"
                  onClick={copyImportReference}
                  aria-label="Copy import reference"
                >
                  Copy
                </button>
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{summary.status}</dd>
            </div>
            <div>
              <dt>Rows processed</dt>
              <dd>{summary.rowsProcessed}</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{summary.created}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>{summary.updated}</dd>
            </div>
            <div>
              <dt>Unchanged</dt>
              <dd>{summary.unchanged}</dd>
            </div>
            <div>
              <dt>Rejected</dt>
              <dd>{summary.rejected}</dd>
            </div>
            <div>
              <dt>Warnings</dt>
              <dd>{summary.warnings}</dd>
            </div>
          </dl>
          <p>{summariseImport(summary)}</p>
          {reconciliation &&
            (reconciliation.matches ? (
              <p className="field-hint" role="status">
                Report check: {reconciliation.accounted} of {summary.rowsProcessed} processed
                rows are accounted for as created, updated, unchanged or rejected.
              </p>
            ) : (
              <p className="notice notice-warning" role="alert">
                Report check: the counts account for {reconciliation.accounted} of{' '}
                {summary.rowsProcessed} processed rows (difference of{' '}
                {Math.abs(reconciliation.difference)}). Treat this report with caution and
                contact support before relying on it.
              </p>
            ))}
          {summary.rejected > 0 && (
            <>
              <p>
                Rejected rows were not imported:{' '}
                {rejectedRows.length > 0
                  ? `${formatRejectedRows(rejectedRows)}.`
                  : `${summary.rejected} ${summary.rejected === 1 ? 'row' : 'rows'}.`}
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
        </div>
      )}
        </div>
        <div className="contact-import-footer">
          {step === 'upload' && (
            <>
              <button type="button" className="button-secondary" onClick={downloadTemplate}>
                <ContactIcon name="download" size={15} /> Download CSV template
              </button>
              <span className="contact-import-footer__spacer" />
              <button type="button" className="button-secondary" onClick={onClose}>
                Cancel
              </button>
            </>
          )}
          {step === 'map' && (
            <>
              <button type="button" className="button-secondary" onClick={reset}>
                Choose another file
              </button>
              <span className="contact-import-footer__spacer" />
              <button
                type="button"
                className="button-primary"
                disabled={mapping.phone < 0}
                onClick={() => setStep('validate')}
              >
                Continue to validation
              </button>
            </>
          )}
          {step === 'validate' && (
            <>
              <button type="button" className="button-secondary" onClick={() => setStep('map')}>
                Back to mapping
              </button>
              <span className="contact-import-footer__spacer" />
              <button type="button" className="button-primary" onClick={() => setStep('review')}>
                Continue to review
              </button>
            </>
          )}
          {step === 'review' && validation && (
            <>
              <button
                type="button"
                className="button-secondary"
                onClick={() => setStep('validate')}
              >
                Back to validation
              </button>
              <span className="contact-import-footer__spacer" />
              <button
                type="button"
                className="button-primary"
                onClick={() => (startedImportId ? void run() : setConfirmOpen(true))}
              >
                {startedImportId ? 'Resume import' : `Import ${totalRows} ${importNoun}`}
              </button>
            </>
          )}
          {step === 'running' && error && (
            <button type="button" className="button-primary" onClick={() => void run()}>
              Resume import
            </button>
          )}
          {step === 'done' && (
            <>
              <button type="button" className="button-secondary" onClick={reset}>
                Import another file
              </button>
              <span className="contact-import-footer__spacer" />
              <button type="button" className="button-primary" onClick={onClose}>
                Return to Contacts
              </button>
            </>
          )}
        </div>
      </div>
    </DialogShell>
  );
}
