import { describe, expect, it } from 'vitest';
import { allocateTaxable, DEFAULT_HSN, hsnFor, splitGst } from '@/app/lib/admin/gst';
import { csvCell, toCsv } from '@/app/lib/admin/csv';

describe('splitGst', () => {
  it('shows a 5% GST as 2.5% CGST and 2.5% SGST', () => {
    expect(splitGst(50, 5)).toEqual({ cgst: 25, sgst: 25, halfRate: 2.5 });
  });

  it('never loses an odd paisa: the halves add back to the bill tax', () => {
    const { cgst, sgst } = splitGst(10.01, 12);
    expect(cgst + sgst).toBeCloseTo(10.01, 2);
    expect(Math.abs(cgst - sgst)).toBeCloseTo(0.01, 2);
  });

  it('reads DECIMAL strings straight from the database', () => {
    expect(splitGst('36.00', '18.00')).toEqual({ cgst: 18, sgst: 18, halfRate: 9 });
  });

  it('is zero when there is no tax', () => {
    expect(splitGst(null, null)).toEqual({ cgst: 0, sgst: 0, halfRate: 0 });
  });
});

describe('hsnFor', () => {
  it('prefers the product’s own code', () => {
    expect(hsnFor('90049090', 'accessory')).toBe('90049090');
  });

  it('falls back to the standard code for frames, lenses and sunglasses', () => {
    expect(hsnFor(null, 'frame')).toBe('9003');
    expect(hsnFor('', 'lens')).toBe('9001');
    expect(hsnFor('  ', 'sunglass')).toBe('9004');
  });

  it('does not guess for accessories and services', () => {
    expect(hsnFor(null, 'accessory')).toBeNull();
    expect(hsnFor(null, 'service')).toBeNull();
    expect(DEFAULT_HSN.service).toBeNull();
  });
});

describe('allocateTaxable', () => {
  it('shares a bill discount across lines by value', () => {
    // ₹2,000 frame + ₹1,000 lens, ₹300 off the bill → taxable ₹2,700.
    expect(allocateTaxable([2000, 1000], 2700)).toEqual([1800, 900]);
  });

  it('adds up to the bill exactly even when the shares do not divide evenly', () => {
    const shares = allocateTaxable([100, 100, 100], 100);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
  });

  it('copes with an all-free bill', () => {
    expect(allocateTaxable([0, 0], 0)).toEqual([0, 0]);
  });
});

describe('CSV', () => {
  it('starts with a byte-order mark and uses CRLF, so Excel reads ₹ and Tamil names', () => {
    const csv = toCsv(['Name', 'Amount'], [['முருகன்', 1500]]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe('﻿Name,Amount\r\nமுருகன்,1500\r\n');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('Salem, TN')).toBe('"Salem, TN"');
    expect(csvCell('5" frame')).toBe('"5"" frame"');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('defuses text that Excel would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","click")')).toBe('"\'=HYPERLINK(""http://x"",""click"")"');
    expect(csvCell('+919876543210')).toBe("'+919876543210");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-5 refund note')).toBe("'-5 refund note");
  });

  it('keeps real negative numbers as numbers (refunds)', () => {
    expect(csvCell(-250)).toBe('-250');
  });

  it('writes empty cells for missing values', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(Number.NaN)).toBe('');
  });
});
