// CSV for Excel and accountants.
//
// - Starts with a UTF-8 byte-order mark so Excel shows ₹ and Tamil names
//   correctly instead of guessing a legacy code page.
// - CRLF line endings, every text cell quoted when it needs to be.
// - Text that starts with = + - @ (or a tab / carriage return) is prefixed with
//   an apostrophe so a customer named "=HYPERLINK(...)" cannot run as a formula
//   when the file is opened. Real numbers are written as numbers, so negative
//   refunds stay negative.

export type CsvCell = string | number | null | undefined | boolean;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}
