/**
 * Browser-side preparation for the resumable contact import API.
 *
 * The API accepts at most 250 data rows and 256 KiB per batch, and every batch
 * must repeat the header row. Splitting here keeps that contract in one place
 * instead of scattering magic numbers through a component.
 *
 * Nothing in this module decides which contacts are eligible, whether consent
 * was granted, or whether a contact may be called. The server owns those rules;
 * the import API in particular records that a CSV "consented" value is **not**
 * consent evidence.
 */

export const MAX_IMPORT_BATCH_ROWS = 250;
export const MAX_IMPORT_BATCH_BYTES = 256 * 1024;

/** The API's import summary. */
export interface ContactImportSummary {
  readonly importId: string;
  readonly status: 'OPEN' | 'COMPLETED';
  readonly nextBatchNumber: number;
  readonly rowsProcessed: number;
  readonly created: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly rejected: number;
  readonly warnings: number;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export interface ContactImportBatchResult {
  readonly rows: readonly {
    readonly rowNumber: number;
    readonly outcome: 'CREATED' | 'UPDATED' | 'UNCHANGED' | 'REJECTED';
    readonly code?: string;
    readonly warningCodes: readonly string[];
  }[];
  readonly summary: ContactImportSummary;
}

/**
 * Splits CSV text into raw rows while respecting quoted fields and quoted
 * newlines. The returned rows keep their original quoting so a batch can be
 * sent back without re-encoding.
 */
export function splitCsvRows(text: string): string[] {
  const rows: string[] = [];
  let row = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] as string;

    if (character === '"') {
      // A doubled quote inside a quoted field is an escaped quote, not the end
      // of the field.
      if (quoted && text[index + 1] === '"') {
        row += '""';
        index += 1;
        continue;
      }
      quoted = !quoted;
      row += character;
      continue;
    }

    if (!quoted && (character === '\n' || character === '\r')) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      rows.push(row);
      row = '';
      continue;
    }

    row += character;
  }

  if (quoted) throw new Error('The CSV has an unterminated quoted value.');
  if (row.length > 0) rows.push(row);

  // Trailing blank lines are not data rows.
  while (rows.length > 0 && (rows.at(-1) ?? '').trim() === '') rows.pop();
  return rows;
}

/** Parses one raw CSV row into unquoted cell values. */
export function parseCsvRowCells(row: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index] as string;
    if (quoted) {
      if (character === '"') {
        if (row[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
      continue;
    }
    if (character === ',') {
      cells.push(cell);
      cell = '';
      continue;
    }
    cell += character;
  }
  cells.push(cell);
  return cells;
}

/** Parses CSV text into rows of cell values for preview and column mapping. */
export function parseCsvCells(text: string): string[][] {
  return splitCsvRows(text.replace(/^\uFEFF/, '')).map((row) => parseCsvRowCells(row));
}

export function escapeCsvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Neutralizes spreadsheet formula injection: a cell starting with =, +, -,
 * @, | or % (after optional whitespace) is executed as a formula by common
 * spreadsheet applications, so downloaded reports prefix it with a quote.
 */
export function spreadsheetSafeCell(value: string): string {
  return /^\s*[=+\-@|%]/.test(value) ? `'${value}` : value;
}

/** Serializes header + rows to CSV text. Optionally guards spreadsheet formulas. */
export function buildCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  options: { readonly guardFormulas?: boolean } = {},
): string {
  const render = (cells: readonly string[]) =>
    cells
      .map((cell) => escapeCsvCell(options.guardFormulas ? spreadsheetSafeCell(cell) : cell))
      .join(',');
  return [render(headers), ...rows.map(render)].join('\n') + '\n';
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export interface ContactImportBatches {
  /** The header row, repeated on every batch. */
  readonly header: string;
  /** Batches of `header + data rows`, each within the API limits. */
  readonly batches: readonly string[];
  /** The number of data rows in each batch, in the same order as `batches`. */
  readonly rowsPerBatch: readonly number[];
  /** Original starting line of each data record in each batch. */
  readonly fileRowsPerBatch: readonly (readonly number[])[];
  readonly dataRows: number;
}

/**
 * Splits a CSV file into API-sized batches.
 *
 * A file with no data row is rejected here rather than after a round trip, and
 * a single row too large for one batch is reported instead of being silently
 * truncated.
 */
export function splitCsvBatches(
  text: string,
  limits: { readonly maxRows?: number; readonly maxBytes?: number } = {},
): ContactImportBatches {
  const maxRows = limits.maxRows ?? MAX_IMPORT_BATCH_ROWS;
  const maxBytes = limits.maxBytes ?? MAX_IMPORT_BATCH_BYTES;
  const rows = splitCsvRows(text.replace(/^\uFEFF/, ''));

  if (rows.length === 0 || (rows[0] ?? '').trim() === '') {
    throw new Error('The file has no header row. Export contacts as CSV with a phone column.');
  }

  const header = rows[0] as string;
  const dataRows = rows.slice(1);
  if (dataRows.length === 0) {
    throw new Error('The file has a header but no contact rows.');
  }

  const headerBytes = byteLength(`${header}\n`);
  if (headerBytes > maxBytes) {
    throw new Error(
      'The CSV header is too large for an import batch. Use fewer or shorter columns.',
    );
  }

  const batches: string[] = [];
  const rowsPerBatch: number[] = [];
  const fileRowsPerBatch: number[][] = [];
  let currentFileRows: number[] = [];
  let fileRow = 2 + (header.match(/\r\n|\r|\n/g)?.length ?? 0);
  let current: string[] = [];
  let currentBytes = headerBytes;

  const flush = (): void => {
    if (current.length === 0) return;
    batches.push([header, ...current].join('\n'));
    rowsPerBatch.push(current.length);
    fileRowsPerBatch.push(currentFileRows);
    currentFileRows = [];
    current = [];
    currentBytes = headerBytes;
  };

  for (const row of dataRows) {
    const rowBytes = byteLength(`${row}\n`);

    if (headerBytes + rowBytes > maxBytes) {
      throw new Error(
        'A single contact row is too large for one import batch. Shorten the row and try again.',
      );
    }

    if (current.length >= maxRows || currentBytes + rowBytes > maxBytes) flush();

    current.push(row);
    currentFileRows.push(fileRow);
    fileRow += 1 + (row.match(/\r\n|\r|\n/g)?.length ?? 0);
    currentBytes += rowBytes;
  }

  flush();
  return { header, batches, rowsPerBatch, fileRowsPerBatch, dataRows: dataRows.length };
}

/** Operator-facing explanations for the warning codes the API can return. */
export const IMPORT_WARNING_LABELS: Readonly<Record<string, string>> = {
  consent_not_granted_from_import:
    'A “consented” CSV value never records voice consent. Record consent evidence separately for each contact.',
  unrecognized_consent_value:
    'Some consent values were not recognised. Those rows were imported without adding consent.',
  unrecognized_suppression_value:
    'Some suppression values were not recognised. Those contacts were not suppressed by the value.',
  invalid_group_name:
    'Some group names were ignored because they are not valid group names. The contacts were still imported.',
};

export function importWarningLabel(code: string): string {
  return IMPORT_WARNING_LABELS[code] ?? 'The server reported an import warning for this code.';
}

/** One rejected CSV row, as the import API reports it. It carries no contact data. */
export interface RejectedImportRow {
  /**
   * The row's position in the uploaded file, counting the header as row 1.
   *
   * The API numbers logical records inside each batch; `fileRowsPerBatch`
   * maps them to starting lines, including newlines inside quoted fields.
   */
  readonly rowNumber: number;
  readonly code?: string;
}

/** Operator-facing explanations for the rejection codes the API can return. */
export const IMPORT_ROW_REJECTION_LABELS: Readonly<Record<string, string>> = {
  column_count_mismatch: 'wrong number of columns',
  invalid_phone: 'phone number not recognised',
  duplicate_phone_in_batch: 'duplicate phone number in the file',
  name_too_long: 'name is too long',
  invalid_email: 'email address not recognised',
  too_many_groups: 'too many groups in one row',
  ambiguous_existing_duplicate: 'matches more than one existing contact',
};

export function importRejectionLabel(code: string | undefined): string {
  if (!code) return 'rejected';
  return IMPORT_ROW_REJECTION_LABELS[code] ?? 'rejected';
}

/**
 * A readable list of rejected row numbers, e.g. `row 3 (invalid phone), row 17`.
 *
 * Row numbers are enough to find the row in the operator's own file, and they do
 * not repeat any imported contact data. The list is capped so a badly formed
 * file cannot flood the page.
 */
export function formatRejectedRows(rows: readonly RejectedImportRow[], limit = 20): string {
  if (rows.length === 0) return '';

  const ordered = [...rows].sort((left, right) => left.rowNumber - right.rowNumber);
  const shown = ordered.slice(0, limit).map((row) => {
    return row.code
      ? `row ${row.rowNumber} (${importRejectionLabel(row.code)})`
      : `row ${row.rowNumber}`;
  });

  const remaining = ordered.length - shown.length;
  return remaining > 0 ? `${shown.join(', ')} and ${remaining} more` : shown.join(', ');
}

/**
 * Preview phone normalization mirroring the API import parser
 * (`normalizePhoneE164` in apps/api): Uganda-local numbers become E.164,
 * international E.164 is retained, and unrecognised shapes return undefined.
 * Preview only — the server re-validates every row during import.
 */
export function normalizeImportPhone(value: string): string | undefined {
  let compact = value.trim().replace(/[\s().-]/g, '');
  if (compact.startsWith('00')) compact = `+${compact.slice(2)}`;
  if (/^0\d{9}$/.test(compact)) compact = `+256${compact.slice(1)}`;
  else if (/^256\d{9}$/.test(compact)) compact = `+${compact}`;

  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return undefined;
  if (compact.startsWith('+256') && !/^\+256[27]\d{8}$/.test(compact)) return undefined;
  return compact;
}

export type ImportValidationIssueKind =
  | 'missing_phone'
  | 'invalid_phone'
  | 'invalid_email'
  | 'duplicate_phone'
  | 'name_too_long';

export const IMPORT_VALIDATION_LABELS: Readonly<Record<ImportValidationIssueKind, string>> = {
  missing_phone: 'Missing phone number',
  invalid_phone: 'Phone number not recognised',
  invalid_email: 'Email address not recognised',
  duplicate_phone: 'Duplicate phone number in file',
  name_too_long: 'Name is too long',
};

export function importValidationLabel(kind: ImportValidationIssueKind): string {
  return IMPORT_VALIDATION_LABELS[kind];
}

export interface ImportValidationIssue {
  /** Position in the uploaded file, counting the header as row 1. */
  readonly rowNumber: number;
  readonly kind: ImportValidationIssueKind;
  /** The mapped phone cell as written in the user's own file (preview only). */
  readonly phone: string;
}

export interface ImportValidationSummary {
  readonly total: number;
  readonly missingPhone: number;
  readonly invalidPhone: number;
  readonly invalidEmail: number;
  readonly duplicatePhones: number;
  readonly nameTooLong: number;
  /** Rows with at least one issue. */
  readonly rowsWithIssues: number;
  readonly validRows: number;
}

export interface ImportValidationResult {
  readonly summary: ImportValidationSummary;
  readonly issues: readonly ImportValidationIssue[];
}

/**
 * Validates parsed preview rows against the chosen column mapping.
 * A row can carry several issues; `validRows` counts rows carrying none.
 * Duplicate detection uses the same E.164 normalization as the server, so
 * `0700…` and `+256700…` are recognised as the same number.
 */
export function validateImportRows(
  rows: readonly (readonly string[])[],
  mapping: {
    readonly phone: number;
    readonly name: number;
    readonly email: number;
  },
): ImportValidationResult {
  const issues: ImportValidationIssue[] = [];
  let missingPhone = 0;
  let invalidPhone = 0;
  let invalidEmail = 0;
  let duplicatePhones = 0;
  let nameTooLong = 0;
  const seenPhones = new Set<string>();
  let rowsWithIssues = 0;

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const before = issues.length;
    const phone = (mapping.phone >= 0 ? (row[mapping.phone] ?? '') : '').trim();
    if (!phone) {
      missingPhone += 1;
      issues.push({ rowNumber, kind: 'missing_phone', phone });
    } else {
      const normalized = normalizeImportPhone(phone);
      if (!normalized) {
        invalidPhone += 1;
        issues.push({ rowNumber, kind: 'invalid_phone', phone });
      } else if (seenPhones.has(normalized)) {
        duplicatePhones += 1;
        issues.push({ rowNumber, kind: 'duplicate_phone', phone });
      } else {
        seenPhones.add(normalized);
      }
    }
    if (mapping.email >= 0) {
      const email = (row[mapping.email] ?? '').trim();
      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        invalidEmail += 1;
        issues.push({ rowNumber, kind: 'invalid_email', phone });
      }
    }
    if (mapping.name >= 0) {
      const name = (row[mapping.name] ?? '').trim();
      if (name.length > 200) {
        nameTooLong += 1;
        issues.push({ rowNumber, kind: 'name_too_long', phone });
      }
    }
    if (issues.length > before) rowsWithIssues += 1;
  });

  return {
    summary: {
      total: rows.length,
      missingPhone,
      invalidPhone,
      invalidEmail,
      duplicatePhones,
      nameTooLong,
      rowsWithIssues,
      validRows: rows.length - rowsWithIssues,
    },
    issues,
  };
}

/** Filters validation issues by row number, phone digits/text, or issue label. */
export function filterImportIssues(
  issues: readonly ImportValidationIssue[],
  query: string,
): readonly ImportValidationIssue[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return issues;
  const digits = needle.replace(/\D/g, '');
  return issues.filter((issue) => {
    if (String(issue.rowNumber).includes(needle)) return true;
    if (importValidationLabel(issue.kind).toLowerCase().includes(needle)) return true;
    if (issue.phone.toLowerCase().includes(needle)) return true;
    return digits.length > 0 && issue.phone.replace(/\D/g, '').includes(digits);
  });
}

export interface ImportIssuePage {
  readonly items: readonly ImportValidationIssue[];
  readonly page: number;
  readonly pageCount: number;
  readonly total: number;
}

/** One clamped page of validation issues (1-based pages). */
export function paginateImportIssues(
  issues: readonly ImportValidationIssue[],
  page: number,
  pageSize: number,
): ImportIssuePage {
  const size = Math.max(1, pageSize);
  const pageCount = Math.max(1, Math.ceil(issues.length / size));
  const current = Math.min(Math.max(1, page), pageCount);
  const start = (current - 1) * size;
  return {
    items: issues.slice(start, start + size),
    page: current,
    pageCount,
    total: issues.length,
  };
}

/** Downloadable template: canonical headers plus one synthetic example row. */
export function buildContactImportTemplate(): string {
  return buildCsv(
    ['phone', 'name', 'email', 'groups', 'consent', 'suppressed'],
    [['+256700000000', 'Example Person', 'person@example.com', 'Customers', 'no', 'no']],
  );
}

/**
 * Reconciles a completed import summary: every processed row must be
 * accounted for exactly once as created, updated, unchanged or rejected.
 */
export function reconcileImportSummary(summary: ContactImportSummary): {
  readonly accounted: number;
  readonly matches: boolean;
  readonly difference: number;
} {
  const accounted = summary.created + summary.updated + summary.unchanged + summary.rejected;
  return {
    accounted,
    matches: accounted === summary.rowsProcessed,
    difference: summary.rowsProcessed - accounted,
  };
}

/** A short, safe description of a finished import. */
export function summariseImport(summary: ContactImportSummary): string {
  return [
    `${summary.rowsProcessed} ${summary.rowsProcessed === 1 ? 'row' : 'rows'} processed`,
    `${summary.created} created`,
    `${summary.updated} updated`,
    `${summary.unchanged} unchanged`,
    `${summary.rejected} rejected`,
    `${summary.warnings} ${summary.warnings === 1 ? 'warning' : 'warnings'}`,
  ].join(', ');
}
