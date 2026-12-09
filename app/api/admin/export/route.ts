import { NextResponse } from 'next/server';
import { query, withDb } from '@/app/lib/db';
import { requireRole } from '@/app/lib/admin/session';
import { shopDate, shopDayUtcRange } from '@/app/lib/admin/date';
import { money } from '@/app/lib/admin/simple';
import { allocateTaxable, hsnFor, hsnName, splitGst } from '@/app/lib/admin/gst';
import { hasTable } from '@/app/lib/admin/schema-features';
import { toCsv, type CsvCell } from '@/app/lib/admin/csv';

// GET /api/admin/export?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD
// Downloads a CSV for the accountant. Management only (it is all money).
// Dates are shop days in India time; the default is this month so far.

const EXPORT_TYPES =['sales', 'gst-hsn', 'payments', 'expenses', 'purchases', 'supplier-payments', 'customers'] as const;
type ExportType = (typeof EXPORT_TYPES)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 20000;
const IST = (column: string, format = '%Y-%m-%d %H:%i') => `DATE_FORMAT(CONVERT_TZ(${column},'+00:00','+05:30'),'${format}')`;
const n = (v: unknown) => money(Number(v ?? 0));

interface Sheet { header: string[]; rows: CsvCell[][] }

async function sales(start: string, end: string): Promise<Sheet> {
  const rows = (await query(
    `SELECT ${IST('created_at')} AS at, invoice_number, customer_name, customer_phone, status,
            subtotal, discount_amount, tax_rate, tax_amount, total, paid, balance, created_by
       FROM invoices WHERE created_at >= ? AND created_at < ? ORDER BY created_at ASC LIMIT ${MAX_ROWS}`,
    [start, end],
  )) as any[];
  return {
    header: ['Date', 'Bill number', 'Customer', 'Phone', 'Status', 'Items value', 'Discount', 'Taxable value', 'GST %', 'CGST', 'SGST', 'Total', 'Paid', 'Balance', 'Billed by'],
    rows: rows.map((r) => {
      const gst = splitGst(r.tax_amount, r.tax_rate);
      return [r.at, r.invoice_number, r.customer_name, r.customer_phone, r.status,
        n(r.subtotal), n(r.discount_amount), n(Number(r.subtotal) - Number(r.discount_amount)), Number(r.tax_rate),
        gst.cgst, gst.sgst, n(r.total), n(r.paid), n(r.balance), r.created_by];
    }),
  };
}

// HSN-wise summary of taxable sales (GSTR-1 table 12). The bill discount is
// shared across lines by value, and each bill's tax is shared the same way, so
// the totals here match the bills to the paisa. Cancelled bills are left out.
async function gstHsn(start: string, end: string): Promise<Sheet> {
  const lines = (await query(
    `SELECT ii.*, i.id AS bill_id, i.subtotal AS bill_subtotal, i.discount_amount AS bill_discount,
            i.tax_rate AS bill_rate, i.tax_amount AS bill_tax
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
      WHERE i.created_at >= ? AND i.created_at < ? AND i.status <> 'cancelled'
      ORDER BY i.created_at ASC LIMIT ${MAX_ROWS * 5}`,
    [start, end],
  )) as any[];

  const byBill = new Map<string, any[]>();
  for (const line of lines) {
    const list = byBill.get(line.bill_id) ?? [];
    list.push(line);
    byBill.set(line.bill_id, list);
  }

  const groups = new Map<string, { hsn: string; kind: Set<string>; rate: number; qty: number; taxable: number; tax: number }>();
  for (const bill of byBill.values()) {
    const first = bill[0];
    const taxable = n(Number(first.bill_subtotal) - Number(first.bill_discount));
    const lineTaxable = allocateTaxable(bill.map((l) => Number(l.total)), taxable);
    const lineTax = allocateTaxable(lineTaxable, n(first.bill_tax));
    bill.forEach((line, i) => {
      const hsn = hsnFor(line.hsn_code, line.category) ?? 'Not set';
      const rate = Number(first.bill_rate) || 0;
      const key = `${hsn}|${rate}`;
      const g = groups.get(key) ?? { hsn, kind: new Set<string>(), rate, qty: 0, taxable: 0, tax: 0 };
      g.kind.add(line.category);
      g.qty += Number(line.quantity) || 0;
      g.taxable = n(g.taxable + lineTaxable[i]);
      g.tax = n(g.tax + lineTax[i]);
      groups.set(key, g);
    });
  }

  return {
    header: ['HSN', 'Description', 'Items', 'GST %', 'Quantity', 'Taxable value', 'CGST', 'SGST', 'Total tax', 'Value with tax'],
    rows: [...groups.values()]
      .sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate)
      .map((g) => {
        const gst = splitGst(g.tax, g.rate);
        return [g.hsn, hsnName(g.hsn) ?? '', [...g.kind].sort().join(' / '), g.rate, g.qty, g.taxable, gst.cgst, gst.sgst, g.tax, n(g.taxable + g.tax)];
      }),
  };
}

async function payments(start: string, end: string): Promise<Sheet> {
  const rows = (await query(
    `SELECT ${IST('p.payment_date')} AS at, i.invoice_number, i.customer_name, i.customer_phone, p.method, p.amount, p.received_by, p.notes
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE p.payment_date >= ? AND p.payment_date < ? ORDER BY p.payment_date ASC LIMIT ${MAX_ROWS}`,
    [start, end],
  )) as any[];
  return {
    header: ['Date', 'Bill number', 'Customer', 'Phone', 'Method', 'Amount (refunds negative)', 'Received by', 'Note'],
    rows: rows.map((r) => [r.at, r.invoice_number, r.customer_name, r.customer_phone, r.method, n(r.amount), r.received_by, r.notes]),
  };
}

async function expenses(from: string, to: string): Promise<Sheet> {
  const rows = (await query(
    `SELECT DATE_FORMAT(expense_date,'%Y-%m-%d') AS day, category, description, amount, payment_method, reference, created_by
       FROM expenses WHERE expense_date BETWEEN ? AND ? ORDER BY expense_date ASC, created_at ASC LIMIT ${MAX_ROWS}`,
    [from, to],
  )) as any[];
  return {
    header: ['Date', 'Category', 'Description', 'Amount', 'Method', 'Reference', 'Entered by'],
    rows: rows.map((r) => [r.day, r.category, r.description, n(r.amount), r.payment_method, r.reference, r.created_by]),
  };
}

async function purchases(start: string, end: string): Promise<Sheet> {
  const rows = (await query(
    `SELECT ${IST('created_at')} AS at, purchase_number, supplier_name, supplier_bill_number, total, paid, balance, status, created_by
       FROM purchases WHERE created_at >= ? AND created_at < ? ORDER BY created_at ASC LIMIT ${MAX_ROWS}`,
    [start, end],
  )) as any[];
  return {
    header: ['Date', 'Delivery number', 'Supplier', 'Supplier bill number', 'Total', 'Paid so far', 'Still owed', 'Status', 'Entered by'],
    rows: rows.map((r) => [r.at, r.purchase_number, r.supplier_name, r.supplier_bill_number, n(r.total), n(r.paid), n(r.balance), r.status, r.created_by]),
  };
}

async function supplierPayments(from: string, to: string): Promise<Sheet> {
  const header = ['Date', 'Supplier', 'Amount', 'Method', 'Cleared', 'Note', 'Paid by'];
  if (!(await hasTable('supplier_payments'))) return { header, rows: [] };
  const rows = (await query(
    `SELECT DATE_FORMAT(payment_date,'%Y-%m-%d') AS day, supplier_name, amount, method, applied_to, notes, paid_by
       FROM supplier_payments WHERE payment_date BETWEEN ? AND ? ORDER BY payment_date ASC, created_at ASC LIMIT ${MAX_ROWS}`,
    [from, to],
  )) as any[];
  return { header, rows: rows.map((r) => [r.day, r.supplier_name, n(r.amount), r.method, r.applied_to, r.notes, r.paid_by]) };
}

// Every customer, with what they still owe — not limited by date.
async function customers(): Promise<Sheet> {
  const rows = (await query(
    `SELECT c.customer_id, c.name, c.phone, c.email, c.gender, DATE_FORMAT(c.dob,'%Y-%m-%d') AS dob, c.address, c.status,
            ${IST('c.created_at', '%Y-%m-%d')} AS since, ${IST('c.last_visit', '%Y-%m-%d')} AS last_visit,
            COALESCE((SELECT SUM(i.balance) FROM invoices i WHERE i.customer_id = c.id AND i.status <> 'cancelled'), 0) AS owes
       FROM customers c ORDER BY c.created_at ASC LIMIT ${MAX_ROWS * 5}`,
  )) as any[];
  return {
    header: ['Customer ID', 'Name', 'Phone', 'Email', 'Gender', 'Date of birth', 'Address', 'Status', 'Customer since', 'Last visit', 'Owes'],
    rows: rows.map((r) => [r.customer_id, r.name, r.phone, r.email, r.gender, r.dob, r.address, r.status, r.since, r.last_visit, n(r.owes)]),
  };
}

async function GETHandler(request: Request) {
  const { error } = await requireRole('admin', 'manager');
  if (error) return error;

  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type') as ExportType | null;
  if (!type || !EXPORT_TYPES.includes(type)) {
    return NextResponse.json({ error: `type must be one of: ${EXPORT_TYPES.join(', ')}` }, { status: 400 });
  }
  const today = shopDate();
  const from = searchParams.get('from') || `${today.slice(0, 7)}-01`;
  const to = searchParams.get('to') || today;
  if (!DAY.test(from) || !DAY.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    return NextResponse.json({ error: 'from and to must be dates like 2026-11-30.' }, { status: 400 });
  }
  if (from > to) return NextResponse.json({ error: 'The start date is after the end date.' }, { status: 400 });

  const [start] = shopDayUtcRange(from);
  const [, end] = shopDayUtcRange(to);

  const sheet =
    type === 'sales' ? await sales(start, end)
    : type === 'gst-hsn' ? await gstHsn(start, end)
    : type === 'payments' ? await payments(start, end)
    : type === 'expenses' ? await expenses(from, to)
    : type === 'purchases' ? await purchases(start, end)
    : type === 'supplier-payments' ? await supplierPayments(from, to)
    : await customers();

  const name = type === 'customers' ? `darshana-customers-${today}.csv` : `darshana-${type}-${from}-to-${to}.csv`;
  return new NextResponse(toCsv(sheet.header, sheet.rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}

export const GET = withDb(GETHandler);
