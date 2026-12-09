// GST helpers for bills, exports and the product form.
//
// The shop charges one GST rate (Settings → Bills & tax). Inside Tamil Nadu that
// tax is shown as two equal halves, CGST and SGST, which is what a tax invoice
// for an intra-state sale must print.

export type GstCategory = 'frame' | 'lens' | 'sunglass' | 'accessory' | 'service';

/**
 * HSN used when a product has none of its own. Only the codes that are
 * unambiguous for an optical shop; accessories and services vary, so the owner
 * sets those per product.
 *   9001 — spectacle and contact lenses
 *   9003 — frames and mountings for spectacles
 *   9004 — spectacles, goggles and sunglasses
 */
export const DEFAULT_HSN: Record<GstCategory, string | null> = {
  frame: '9003',
  lens: '9001',
  sunglass: '9004',
  accessory: null,
  service: null,
};

/**
 * Plain names for the codes an optical shop meets, so staff can read what a
 * code means. Longer codes (e.g. 90013000) are named by their first 4 digits.
 * 99xx are SAC codes, which GST uses for services in place of HSN.
 */
export const HSN_NAMES: Record<string, string> = {
  '9001': 'Lenses (spectacle and contact)',
  '9003': 'Spectacle frames',
  '9004': 'Spectacles, goggles and sunglasses',
  '4202': 'Cases and pouches',
  '9987': 'Repair service',
  '9993': 'Health service (eye test)',
};

/** What an HSN code means, or null when it is not one of the shop's usual codes. */
export function hsnName(code: string | null | undefined): string | null {
  const digits = (code ?? '').trim();
  return digits.length >= 4 ? HSN_NAMES[digits.slice(0, 4)] ?? null : null;
}

/** 4 to 8 digits, as on the GST portal. */
export const HSN_PATTERN = /^\d{4,8}$/;

export function hsnFor(hsn: string | null | undefined, category: string | null | undefined): string | null {
  const own = (hsn ?? '').trim();
  if (own) return own;
  return DEFAULT_HSN[category as GstCategory] ?? null;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Splits a GST amount into CGST and SGST. The two halves always add back to the
 * original: SGST is whatever is left after CGST, so an odd paisa never disappears.
 */
export function splitGst(taxAmount: number | string | null | undefined, taxRate: number | string | null | undefined = 0) {
  const tax = round2(Number(taxAmount) || 0);
  const rate = Number(taxRate) || 0;
  const cgst = round2(tax / 2);
  return { cgst, sgst: round2(tax - cgst), halfRate: round2(rate / 2) };
}

/**
 * Shares the bill-level discount across items in proportion to their value, so
 * each line has its own taxable value. The shares add up exactly to `taxable`.
 */
export function allocateTaxable(itemTotals: number[], taxable: number): number[] {
  const sum = itemTotals.reduce((a, b) => a + b, 0);
  if (sum <= 0) return itemTotals.map(() => 0);
  const shares = itemTotals.map((t) => round2((t / sum) * taxable));
  const drift = round2(taxable - shares.reduce((a, b) => a + b, 0));
  if (drift !== 0 && shares.length) {
    // Put any rounding remainder on the largest line, where it matters least.
    const largest = itemTotals.indexOf(Math.max(...itemTotals));
    shares[largest] = round2(shares[largest] + drift);
  }
  return shares;
}
