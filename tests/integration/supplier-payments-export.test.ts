import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSessionToken, type Role } from '@/app/lib/admin/session-token';
import { resetSchemaFeatureCache } from '@/app/lib/admin/schema-features';

// One fake database for supplier payments, the CSV export and bill HSN codes.
const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  user: null as any,
  migrated: true,
  supplier: null as any,
  purchases: [] as any[],
  invoices: [] as any[],
  lines: [] as any[],
  product: null as any,
  log: [] as { sql: string; params: any[]; tx: boolean }[],
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (state.cookie ? { name, value: state.cookie } : undefined) }),
}));

vi.mock('@/app/lib/db', () => {
  const run = async (sql: string, params: any[] = [], tx = false) => {
    state.log.push({ sql, params, tx });
    if (/FROM users WHERE id/.test(sql)) return state.user ? [state.user] : [];
    if (/information_schema/.test(sql)) return state.migrated ? [{ present: 1 }] : [];
    if (/FROM suppliers WHERE id/.test(sql)) return state.supplier && state.supplier.id === params[0] ? [state.supplier] : [];
    if (/^UPDATE suppliers SET balance = \?/.test(sql.trim())) { state.supplier.balance = params[0]; return {}; }
    if (/FROM purchases WHERE supplier_id = \? AND balance > 0/.test(sql)) return state.purchases.filter((p) => Number(p.balance) > 0);
    if (/^UPDATE purchases SET paid/.test(sql.trim())) {
      const p = state.purchases.find((x) => x.id === params[3]);
      Object.assign(p, { paid: params[0], balance: params[1], status: params[2] });
      return {};
    }
    if (/FROM supplier_payments/.test(sql)) return [];
    if (/FROM invoice_items ii JOIN invoices/.test(sql)) return state.lines;
    if (/FROM invoices WHERE created_at/.test(sql)) return state.invoices;
    if (/FROM products WHERE id=\? FOR UPDATE/.test(sql)) return state.product ? [state.product] : [];
    if (/FROM shop_settings/.test(sql)) return [{ invoice_prefix: 'DO', tax_enabled: 1, tax_rate: 5, max_discount_admin: 100, max_discount_manager: 15, max_discount_staff: 5 }];
    if (/FROM counters|counters/.test(sql)) return [{ value: 1, next_value: 1 }];
    return [];
  };
  return {
    withDb: (fn: any) => fn,
    query: vi.fn((sql: string, params?: any[]) => run(sql, params, false)),
    withTransaction: vi.fn(async (fn: any) => fn({ query: (sql: string, params?: any[]) => run(sql, params, true) })),
    getDbPool: vi.fn(),
  };
});

const payments = await import('@/app/api/admin/suppliers/[id]/payments/route');
const exporter = await import('@/app/api/admin/export/route');
const invoices = await import('@/app/api/admin/invoices/route');

function signInAs(role: Role) {
  state.user = { id: 'u1', name: 'Owner', email: `${role}@d.com`, role, status: 'active', token_version: 0 };
  state.cookie = createSessionToken({ userId: 'u1', role, name: 'Owner', email: `${role}@d.com`, ver: 0 });
}

const pay = (body: unknown, id = 'sup-1') =>
  payments.POST(
    new Request(`http://localhost/api/admin/suppliers/${id}/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  );
const download = (qs: string) => exporter.GET(new Request(`http://localhost/api/admin/export?${qs}`));
const written = (re: RegExp) => state.log.filter((l) => re.test(l.sql));

beforeEach(() => {
  resetSchemaFeatureCache();
  state.migrated = true;
  state.log = [];
  state.supplier = { id: 'sup-1', name: 'Lens House', balance: '8000.00' };
  state.purchases = [
    { id: 'p1', purchase_number: 'PO-2026-001', paid: '0.00', balance: '5000.00' },
    { id: 'p2', purchase_number: 'PO-2026-002', paid: '1000.00', balance: '3000.00' },
  ];
  signInAs('manager');
});

describe('paying a supplier', () => {
  it('clears the oldest delivery first and lowers the balance', async () => {
    const res = await pay({ amount: 6000, method: 'upi', notes: 'UTR 123' });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.balance).toBe(2000);
    expect(state.purchases[0]).toMatchObject({ paid: 5000, balance: 0, status: 'paid' });
    expect(state.purchases[1]).toMatchObject({ paid: 2000, balance: 2000, status: 'partially_paid' });
    expect(state.supplier.balance).toBe(2000);
    const row = written(/INSERT INTO supplier_payments/)[0];
    expect(row.params[3]).toBe(6000);
    expect(row.params[4]).toBe('upi');
    expect(row.params[6]).toBe('PO-2026-001 ₹5000.00, PO-2026-002 ₹1000.00');
  });

  it('does every write inside one transaction', async () => {
    await pay({ amount: 100, method: 'cash' });
    const writes = state.log.filter((l) => /^(UPDATE|INSERT)/.test(l.sql.trim()));
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((w) => w.tx)).toBe(true);
  });

  it('refuses to pay more than is owed', async () => {
    const res = await pay({ amount: 8000.01, method: 'cash' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/cannot be more/);
    expect(written(/INSERT INTO supplier_payments/)).toHaveLength(0);
  });

  it('puts what is left after the deliveries against an older opening balance', async () => {
    state.supplier.balance = '9000.00';
    const body = await (await pay({ amount: 9000, method: 'bank' })).json();
    expect(body.applied_to.at(-1)).toBe('earlier balance ₹1000.00');
    expect(state.supplier.balance).toBe(0);
  });

  it('refuses zero, negative and unknown methods', async () => {
    expect((await pay({ amount: 0, method: 'cash' })).status).toBe(400);
    expect((await pay({ amount: -5, method: 'cash' })).status).toBe(400);
    expect((await pay({ amount: 5, method: 'cheque' })).status).toBe(400);
  });

  it('refuses a future date', async () => {
    expect((await pay({ amount: 5, method: 'cash', payment_date: '2999-01-01' })).status).toBe(400);
  });

  it('404s for an unknown supplier', async () => {
    expect((await pay({ amount: 5, method: 'cash' }, 'nope')).status).toBe(404);
  });

  it('asks for the database update instead of failing when it has not run', async () => {
    state.migrated = false;
    const res = await pay({ amount: 5, method: 'cash' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/db:migrate:gst-suppliers/);
  });

  it('is for managers and the owner only', async () => {
    signInAs('staff');
    expect((await pay({ amount: 5, method: 'cash' })).status).toBe(403);
  });
});

describe('CSV export', () => {
  it('sales: one row per bill with CGST and SGST', async () => {
    state.invoices = [{ at: '2026-11-02 10:15', invoice_number: 'DO-2026-00001', customer_name: 'Ravi', customer_phone: '9876543210', status: 'paid',
      subtotal: '3000.00', discount_amount: '300.00', tax_rate: '5.00', tax_amount: '135.00', total: '2835.00', paid: '2835.00', balance: '0.00', created_by: 'Owner' }];
    const res = await download('type=sales&from=2026-11-01&to=2026-11-30');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(res.headers.get('content-disposition')).toContain('darshana-sales-2026-11-01-to-2026-11-30.csv');
    const lines = (await res.text()).replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toContain('Taxable value,GST %,CGST,SGST');
    expect(lines[1]).toBe('2026-11-02 10:15,DO-2026-00001,Ravi,9876543210,paid,3000,300,2700,5,67.5,67.5,2835,2835,0,Owner');
  });

  it('filters by India shop days, not UTC days', async () => {
    await download('type=sales&from=2026-11-01&to=2026-11-30');
    const q = state.log.find((l) => /FROM invoices WHERE created_at/.test(l.sql))!;
    expect(q.params).toEqual(['2026-10-31 18:30:00', '2026-11-30 18:30:00']);
  });

  it('GST by HSN: shares the bill discount and tax across lines and matches the bill', async () => {
    const bill = { bill_id: 'b1', bill_subtotal: '3000.00', bill_discount: '300.00', bill_rate: '5.00', bill_tax: '135.00' };
    state.lines = [
      { ...bill, category: 'frame', hsn_code: null, quantity: 1, total: '2000.00' },
      { ...bill, category: 'lens', hsn_code: '9001', quantity: 2, total: '1000.00' },
    ];
    const text = await (await download('type=gst-hsn&from=2026-11-01&to=2026-11-30')).text();
    const lines = text.replace('﻿', '').trim().split('\r\n');
    expect(lines[1]).toBe('9001,Lenses (spectacle and contact),lens,5,2,900,22.5,22.5,45,945');
    expect(lines[2]).toBe('9003,Spectacle frames,frame,5,1,1800,45,45,90,1890');
  });

  it('rejects an unknown type and bad dates', async () => {
    expect((await download('type=everything')).status).toBe(400);
    expect((await download('type=sales&from=2026-13-45')).status).toBe(400);
    expect((await download('type=sales&from=2026-11-30&to=2026-11-01')).status).toBe(400);
  });

  it('supplier payments export is empty (not an error) before the database update', async () => {
    state.migrated = false;
    const res = await download('type=supplier-payments');
    expect(res.status).toBe(200);
    expect((await res.text()).trim().split('\r\n')).toHaveLength(1);
  });

  it('front desk cannot download money files', async () => {
    signInAs('staff');
    expect((await download('type=sales')).status).toBe(403);
  });
});

describe('bill lines keep their HSN', () => {
  const sell = () => invoices.POST(new Request('http://localhost/api/admin/invoices', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer_id: 'c1', customer_name: 'Ravi', customer_phone: '9876543210',
      items: [{ product_id: 'pr1', product_name: 'x', product_code: 'x', category: 'frame', quantity: 1, unit_price: 1 }],
      payment_method: 'cash', amount_paid: 0,
    }),
  }));

  beforeEach(() => {
    state.product = { id: 'pr1', product_code: 'FR-0001', name: 'Aviator', category: 'frame', selling_price: '1000.00', stock: 5, status: 'active', hsn_code: null };
  });

  it('stores the standard code for a frame with no HSN of its own', async () => {
    await sell();
    const line = written(/INSERT INTO invoice_items/)[0];
    expect(line.sql).toContain('hsn_code');
    expect(line.params.at(-1)).toBe('9003');
  });

  it('stores the product’s own code when it has one', async () => {
    state.product.hsn_code = '90031100';
    await sell();
    expect(written(/INSERT INTO invoice_items/)[0].params.at(-1)).toBe('90031100');
  });

  it('still sells on a database without the HSN columns', async () => {
    state.migrated = false;
    await sell();
    const line = written(/INSERT INTO invoice_items/)[0];
    expect(line.sql).not.toContain('hsn_code');
    expect(written(/FROM products WHERE id=\? FOR UPDATE/)[0].sql).not.toContain('hsn_code');
  });
});
