import { describe, expect, it } from 'vitest';

import {
  MAX_IMPORT_BATCH_ROWS,
  buildContactImportTemplate,
  buildCsv,
  filterImportIssues,
  formatRejectedRows,
  importRejectionLabel,
  importValidationLabel,
  importWarningLabel,
  normalizeImportPhone,
  paginateImportIssues,
  parseCsvCells,
  reconcileImportSummary,
  spreadsheetSafeCell,
  splitCsvBatches,
  splitCsvRows,
  summariseImport,
  validateImportRows,
} from './contact-import';

describe('contact import batching', () => {
  it('keeps quoted commas and newlines inside one row', () => {
    const rows = splitCsvRows(
      'phone,name\n+256772000001,"Ada, Lovelace"\n+256772000002,"Line\nbreak"',
    );

    expect(rows).toEqual([
      'phone,name',
      '+256772000001,"Ada, Lovelace"',
      '+256772000002,"Line\nbreak"',
    ]);
    expect(splitCsvBatches(rows.join('\n')).dataRows).toBe(2);
  });

  it('splits at the API row limit and repeats the header', () => {
    const data = Array.from(
      { length: MAX_IMPORT_BATCH_ROWS + 3 },
      (_, index) => `+2567720${String(index).padStart(5, '0')}`,
    );
    const csv = ['phone', ...data].join('\n');

    const result = splitCsvBatches(csv);

    expect(result.dataRows).toBe(MAX_IMPORT_BATCH_ROWS + 3);
    expect(result.batches).toHaveLength(2);
    for (const batch of result.batches) {
      const lines = batch.split('\n');
      expect(lines[0]).toBe('phone');
      expect(lines.length).toBeLessThanOrEqual(MAX_IMPORT_BATCH_ROWS + 1);
    }
    expect(result.batches[1]!.split('\n')).toHaveLength(4);
  });

  it('splits on the byte limit before the row limit', () => {
    const csv = ['phone,note', '+1,aaaaaaaaaa', '+2,bbbbbbbbbb', '+3,cccccccccc'].join('\n');

    const result = splitCsvBatches(csv, { maxBytes: 30 });

    expect(result.batches.length).toBeGreaterThan(1);
    for (const batch of result.batches) {
      expect(new TextEncoder().encode(batch).length).toBeLessThanOrEqual(30);
      expect(batch.split('\n')[0]).toBe('phone,note');
    }
  });

  it('rejects a file without data, an unterminated quote, or an oversized row', () => {
    expect(() => splitCsvBatches('phone')).toThrow(/no contact rows/i);
    expect(() => splitCsvBatches('')).toThrow(/no header row/i);
    expect(() => splitCsvRows('phone\n"+1')).toThrow(/unterminated/i);
    expect(() =>
      splitCsvBatches('phone\n+1,aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { maxBytes: 20 }),
    ).toThrow(/single contact row is too large/i);
  });

  it('strips a byte-order mark from the header', () => {
    const result = splitCsvBatches('\uFEFFphone,name\n+256772000001,Ada');

    expect(result.header).toBe('phone,name');
  });

  it('explains known warning codes and summarizes a completed import', () => {
    expect(importWarningLabel('consent_not_granted_from_import')).toContain(
      'never records voice consent',
    );
    expect(importWarningLabel('invalid_group_name')).toContain('group names were ignored');
    expect(importWarningLabel('unknown_code')).toContain('server reported');

    expect(
      summariseImport({
        importId: 'import-1',
        status: 'COMPLETED',
        nextBatchNumber: 1,
        rowsProcessed: 10,
        created: 6,
        updated: 2,
        unchanged: 1,
        rejected: 1,
        warnings: 3,
        createdAt: '2026-10-27T00:00:00.000Z',
        completedAt: '2026-10-27T00:01:00.000Z',
      }),
    ).toBe('10 rows processed, 6 created, 2 updated, 1 unchanged, 1 rejected, 3 warnings');
    expect(
      summariseImport({
        importId: 'import-2',
        status: 'COMPLETED',
        nextBatchNumber: 1,
        rowsProcessed: 1,
        created: 1,
        updated: 0,
        unchanged: 0,
        rejected: 0,
        warnings: 1,
        createdAt: '2026-10-27T00:00:00.000Z',
        completedAt: '2026-10-27T00:01:00.000Z',
      }),
    ).toBe('1 row processed, 1 created, 0 updated, 0 unchanged, 0 rejected, 1 warning');
  });

  it('reports how many data rows each batch carries', () => {
    const data = Array.from(
      { length: MAX_IMPORT_BATCH_ROWS + 3 },
      (_, index) => `+2567720${String(index).padStart(5, '0')}`,
    );

    const result = splitCsvBatches(['phone', ...data].join('\n'));

    expect(result.rowsPerBatch).toEqual([MAX_IMPORT_BATCH_ROWS, 3]);
    expect(result.rowsPerBatch.reduce((total, count) => total + count, 0)).toBe(result.dataRows);
  });

  it('maps multiline records and blank lines to original file lines across byte-sized batches', () => {
    const result = splitCsvBatches(
      'phone,name\r\n+1,"First\r\nSecond"\r\n\r\n+2,Valid\r\n+3,Invalid',
      { maxBytes: 35 },
    );

    expect(result.rowsPerBatch).toEqual([2, 2]);
    expect(result.fileRowsPerBatch).toEqual([
      [2, 4],
      [5, 6],
    ]);
    expect(result.batches[1]).toBe('phone,name\n+2,Valid\n+3,Invalid');
  });

  it('describes rejected rows by file row and caps a long list', () => {
    expect(
      formatRejectedRows([
        { rowNumber: 12, code: 'invalid_phone' },
        { rowNumber: 3, code: 'duplicate_phone_in_batch' },
        { rowNumber: 40 },
      ]),
    ).toBe(
      'row 3 (duplicate phone number in the file), row 12 (phone number not recognised), row 40',
    );

    expect(formatRejectedRows([])).toBe('');
    expect(importRejectionLabel(undefined)).toBe('rejected');
    expect(importRejectionLabel('something_new')).toBe('rejected');

    const many = Array.from({ length: 25 }, (_, index) => ({ rowNumber: index + 2 }));
    expect(formatRejectedRows(many)).toMatch(/ and 5 more$/);
  });
});

describe('contact import wizard helpers', () => {
  it('parses quoted cells for preview and mapping', () => {
    expect(parseCsvCells('phone,Full Name\n+256772000001,"Ada, ""A"" Lovelace"')).toEqual([
      ['phone', 'Full Name'],
      ['+256772000001', 'Ada, "A" Lovelace'],
    ]);
  });

  it('builds a header-only template and remapped batches round-trip', () => {
    expect(buildCsv(['phone', 'name', 'email'], [])).toBe('phone,name,email\n');
    const remapped = buildCsv(
      ['phone', 'name', 'email'],
      [['+256772000001', 'Ada, A', 'ada@example.invalid']],
    );
    expect(parseCsvCells(remapped)).toEqual([
      ['phone', 'name', 'email'],
      ['+256772000001', 'Ada, A', 'ada@example.invalid'],
    ]);
    expect(splitCsvBatches(remapped).dataRows).toBe(1);
  });

  it('neutralizes spreadsheet formula injection in downloaded reports', () => {
    expect(spreadsheetSafeCell('=2+5')).toBe("'=2+5");
    expect(spreadsheetSafeCell('+256772000001')).toBe("'+256772000001");
    expect(spreadsheetSafeCell('  -cmd')).toBe("'  -cmd");
    expect(spreadsheetSafeCell('ordinary text')).toBe('ordinary text');
    expect(buildCsv(['row', 'reason'], [['2', '=SUM(A1:A9)']], { guardFormulas: true })).toBe(
      "row,reason\n2,'=SUM(A1:A9)\n",
    );
  });
});

describe('contact import preview validation', () => {
  it('normalizes Uganda-local and international phones like the server', () => {
    expect(normalizeImportPhone('0700777001')).toBe('+256700777001');
    expect(normalizeImportPhone('00256700777001')).toBe('+256700777001');
    expect(normalizeImportPhone('+256 700 777 001')).toBe('+256700777001');
    expect(normalizeImportPhone('+14155552671')).toBe('+14155552671');
    expect(normalizeImportPhone('+256100000000')).toBeUndefined();
    expect(normalizeImportPhone('123')).toBeUndefined();
    expect(normalizeImportPhone('')).toBeUndefined();
  });

  it('counts missing, invalid, duplicate, email and long-name issues accurately', () => {
    const longName = 'N'.repeat(201);
    const result = validateImportRows(
      [
        ['0700777001', 'Alpha', 'alpha@example.invalid'],
        ['+256700777001', 'Beta Duplicate', 'beta@example.invalid'],
        ['', 'Missing Phone', 'missing@example.invalid'],
        ['not-a-phone', 'Invalid Phone', 'invalid@example.invalid'],
        ['+256700888002', 'Gamma', 'not-an-email'],
        ['+256700888003', longName, 'long@example.invalid'],
        ['+256700888004', 'Clean Row', 'clean@example.invalid'],
      ],
      { phone: 0, name: 1, email: 2 },
    );

    expect(result.summary).toEqual({
      total: 7,
      missingPhone: 1,
      invalidPhone: 1,
      invalidEmail: 1,
      duplicatePhones: 1,
      nameTooLong: 1,
      rowsWithIssues: 5,
      validRows: 2,
    });
    expect(result.issues.map((issue) => [issue.rowNumber, issue.kind])).toEqual([
      [3, 'duplicate_phone'],
      [4, 'missing_phone'],
      [5, 'invalid_phone'],
      [6, 'invalid_email'],
      [7, 'name_too_long'],
    ]);
    expect(importValidationLabel('duplicate_phone')).toBe('Duplicate phone number in file');
  });

  it('filters by row, phone digits and label, and paginates with clamping', () => {
    const { issues } = validateImportRows(
      [
        ['0700777001', 'Alpha', ''],
        ['+256700777001', 'Duplicate', ''],
        ['', 'Missing', ''],
        ['+256700888002', 'Gamma', 'bad-email'],
      ],
      { phone: 0, name: 1, email: 2 },
    );

    expect(filterImportIssues(issues, 'duplicate').map((issue) => issue.rowNumber)).toEqual([3]);
    expect(filterImportIssues(issues, '888002').map((issue) => issue.rowNumber)).toEqual([5]);
    expect(filterImportIssues(issues, '5').map((issue) => issue.kind)).toContain('invalid_email');
    expect(filterImportIssues(issues, '')).toHaveLength(issues.length);

    const page = paginateImportIssues(issues, 99, 2);
    expect(page.page).toBe(2);
    expect(page.pageCount).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(paginateImportIssues([], 3, 10)).toEqual({ items: [], page: 1, pageCount: 1, total: 0 });
  });

  it('builds a template with canonical headers and one example row', () => {
    expect(parseCsvCells(buildContactImportTemplate())).toEqual([
      ['phone', 'name', 'email', 'groups', 'consent', 'suppressed'],
      ['+256700000000', 'Example Person', 'person@example.com', 'Customers', 'no', 'no'],
    ]);
  });

  it('reconciles a completed summary against its processed row count', () => {
    const base = {
      importId: 'imp-1',
      status: 'COMPLETED' as const,
      nextBatchNumber: 1,
      rowsProcessed: 10,
      created: 6,
      updated: 2,
      unchanged: 1,
      rejected: 1,
      warnings: 0,
      createdAt: '2026-10-27T00:00:00.000Z',
      completedAt: '2026-10-27T00:01:00.000Z',
    };
    expect(reconcileImportSummary(base)).toEqual({ accounted: 10, matches: true, difference: 0 });
    expect(reconcileImportSummary({ ...base, created: 5 })).toEqual({
      accounted: 9,
      matches: false,
      difference: 1,
    });
  });

  it('validates and splits a large synthetic file efficiently', () => {
    const rows = Array.from({ length: 20_000 }, (_, index) => [
      `+2567${String(index).padStart(8, '0')}`,
      `Person ${index}`,
      `person${index}@example.invalid`,
    ]);
    const started = performance.now();
    const result = validateImportRows(rows, { phone: 0, name: 1, email: 2 });
    const batches = splitCsvBatches(buildCsv(['phone', 'name', 'email'], rows));
    const elapsed = performance.now() - started;

    expect(result.summary.validRows).toBe(20_000);
    expect(result.summary.rowsWithIssues).toBe(0);
    expect(batches.batches).toHaveLength(80);
    expect(batches.dataRows).toBe(20_000);
    expect(elapsed).toBeLessThan(5_000);
  });
});
