import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSessionToken, type Role } from '@/app/lib/admin/session-token';

const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  user: null as any,
  settings: { max_discount_admin: 100, max_discount_manager: 15, max_discount_staff: 5 },
  invoice: null as any,
  counters: new Map<string, number>(),
  txLog: [] as { sql: string; params: any[] }[],
  products: new Map<string, Record<string, unknown>>(),
  payments: [] as { amount: string; method: string }[],
}));

const product = (id: string, over: Record<string, unknown> = {}) => ({
  id, product_code: `PC-${id}`, name: 'Aviator', category: 'frame', selling_price: '1000.00',
  stock: 50, status: 'active', ...over,
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookie !== undefined ? { name, value: state.cookie } : undefined),
  }),
}));

vi.mock('@/app/lib/db', () => {
  const runTxQuery = async (sql: string, params: any[] = []) => {
    state.txLog.push({ sql, params });
    if (/FROM counters/.test(sql)) return [{ value: state.counters.get(params[0]) ?? 0 }];
    if (/UPDATE counters/.test(sql)) { state.counters.set(params[1], params[0]); return {}; }
    if (/LOWER\(name\)/.test(sql)) {
      const hit = [...state.products.values()].find((p: any) => p.status === 'active' && p.category === params[1] && String(p.name).toLowerCase() === String(params[0]).toLowerCase());
      return hit ? [{ ...hit }] : [];
    }
    if (/FROM products WHERE id\s*=\s*\? FOR UPDATE/.test(sql)) {
      const p = state.products.get(params[0]);
      return p ? [p] : [];
    }
    if (/FROM shop_settings/.test(sql)) return [state.settings];
    if (/FROM invoices WHERE id\s*=\s*\? FOR UPDATE/.test(sql)) return state.invoice ? [state.invoice] : [];
    if (/FROM invoice_items/.test(sql)) return state.invoice?.items ?? [];
    if (/FROM payments/.test(sql)) return state.payments;
    return [];
  };
  return {
    withDb: (fn: any) => fn,
    query: vi.fn(async (sql: string, params: any[] = []) => {
      if (/FROM users WHERE id/.test(sql)) return state.user ? [state.user] : [];
      if (/FROM shop_settings/.test(sql)) return [state.settings];
      if (/FROM invoices WHERE id/.test(sql)) return state.invoice ? [state.invoice] : [];
      if (/FROM invoice_items|FROM payments/.test(sql)) return [];
      return [];
    }),
    withTransaction: vi.fn(async (fn: any) => fn({ query: runTxQuery })),
    getDbPool: vi.fn(),
  };
});

const invoices = await import('@/app/api/admin/invoices/route');
const invoiceById = await import('@/app/api/admin/invoices/[id]/route');

function signInAs(role: Role) {
  state.user = { id: 'u1', name: 'Test', email: `${role}@d.com`, role, status: 'active', token_version: 0 };
  state.cookie = createSessionToken({ userId: 'u1', role, name: 'Test', email: `${role}@d.com`, ver: 0 });
}

const post = (body: unknown) =>
  invoices.POST(new Request('http://localhost/api/admin/invoices', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));

const put = (body: unknown, id = '1e47ac31-6fcb-4ca9-99cd-9477f16cab8f') =>
  invoiceById.PUT(
    new Request(`http://localhost/api/admin/invoices/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );

const sale = (over: Record<string, unknown> = {}) => ({
  customer_id: 'c1', customer_name: 'Ravi', customer_phone: '900',
  items: [{ product_id: 'p1', product_name: 'Aviator', product_code: 'FR-1', category: 'frame', quantity: 1, unit_price: 1000 }],
  ...over,
});

beforeEach(() => {
  state.counters = new Map([['invoice', 125]]);
  state.txLog = [];
  state.products = new Map([
    ['p1', product('p1')],
    ['svc', product('svc', { name: 'Fitting', category: 'service', selling_price: '100.00', stock: 0 })],
  ]);
  state.payments = [];
  state.invoice = null;
  state.settings = { max_discount_admin: 100, max_discount_manager: 15, max_discount_staff: 5 };
  signInAs('admin');
});

describe('invoice numbering', () => {
  it('continues from the seeded counter rather than a row count', async () => {
    const res = await post(sale());
    expect(res.status).toBe(201);
    expect((await res.json()).invoice_number).toBe('DO-2026-00126');
  });

  it('reserves the number inside the transaction', async () => {
    await post(sale());
    // The counter read must be part of the transaction log, not a prior query.
    expect(state.txLog.some((q) => /FROM counters/.test(q.sql) && /FOR UPDATE/.test(q.sql))).toBe(true);
  });
});

describe('discount ceilings per role', () => {
  it('lets an admin apply a full discount', async () => {
    signInAs('admin');
    expect((await post(sale({ discount_percent: 100 }))).status).toBe(201);
  });

  it('allows a manager up to their cap', async () => {
    signInAs('manager');
    expect((await post(sale({ discount_percent: 15 }))).status).toBe(201);
  });

  it('blocks a manager above their cap', async () => {
    signInAs('manager');
    const res = await post(sale({ discount_percent: 40 }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/exceeds the 15% limit/i);
  });

  it('allows staff up to their cap', async () => {
    signInAs('staff');
    expect((await post(sale({ discount_percent: 5 }))).status).toBe(201);
  });

  it('blocks staff above their cap', async () => {
    signInAs('staff');
    expect((await post(sale({ discount_percent: 6 }))).status).toBe(403);
  });

  it('cannot be bypassed by sending discount_amount directly', async () => {
    // The original hole: the cap was never read, and a raw amount skipped the
    // percentage entirely.
    signInAs('staff');
    const res = await post(sale({ discount_amount: 900 })); // 90% of 1000
    expect(res.status).toBe(403);
  });

  it('honours a cap changed in shop settings', async () => {
    state.settings.max_discount_staff = 25;
    signInAs('staff');
    expect((await post(sale({ discount_percent: 20 }))).status).toBe(201);
  });

  it('applies the most restrictive default when settings are missing', async () => {
    state.settings = {} as any;
    signInAs('staff');
    expect((await post(sale({ discount_percent: 10 }))).status).toBe(403);
  });
});

describe('discount arithmetic', () => {
  it('rejects a discount larger than the bill', async () => {
    const res = await post(sale({ discount_amount: 1500 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/greater than the subtotal/i);
  });

  it('rejects a negative discount that would inflate the total', async () => {
    expect((await post(sale({ discount_amount: -500 }))).status).toBe(400);
  });

  it('allows a discount exactly equal to the subtotal', async () => {
    expect((await post(sale({ discount_amount: 1000 }))).status).toBe(201);
  });
});

describe('initial payment integrity', () => {
  it('rejects an overpayment rather than silently discarding the excess', async () => {
    const res = await post(sale({ amount_paid: 1200 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/cannot exceed the invoice total/i);
    // Validation now runs inside the (rolled-back) transaction; nothing may be written.
    expect(state.txLog.some((q) => /INSERT INTO (invoices|payments)/.test(q.sql))).toBe(false);
  });
});

describe('stock protection', () => {
  it('refuses to sell more than is in stock', async () => {
    state.products.set('p1', product('p1', { stock: 2 }));
    const res = await post(sale({
      items: [{ product_id: 'p1', product_name: 'Aviator', product_code: 'FR-1', category: 'frame', quantity: 5, unit_price: 100 }],
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/insufficient stock/i);
  });

  it('does not check stock for service lines', async () => {
    const res = await post(sale({
      items: [{ product_id: 'svc', product_name: 'Fitting', product_code: 'SV-1', category: 'service', quantity: 1, unit_price: 100 }],
    }));
    expect(res.status).toBe(201);
  });
});

describe('payments on an existing invoice', () => {
  beforeEach(() => {
    state.invoice = { id: 'inv-1', invoice_number: 'DO-2026-00100', status: 'partially_paid', total: '1000.00', paid: '400.00', items: [] };
  });

  it('accepts a payment up to the outstanding balance', async () => {
    expect((await put({ add_payment: 600 })).status).toBe(200);
  });

  it('accepts the readable invoice number as the route reference', async () => {
    expect((await put({ add_payment: 600 }, 'DO-2026-00100')).status).toBe(200);
  });

  it('rejects an overpayment instead of silently clamping it', async () => {
    // Previously the invoice clamped to zero balance while the payments table
    // still recorded the full amount, inflating collection reports.
    const res = await put({ add_payment: 900 });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/exceeds the outstanding balance/i);
  });

  it('marks the invoice paid when paise amounts add up exactly (no float drift)', async () => {
    // 0.70 + 0.10 is 0.7999999999999999 in floating point.
    state.invoice = { ...state.invoice, total: '0.80', paid: '0.70' };
    expect((await put({ add_payment: 0.1 })).status).toBe(200);
    const update = state.txLog.find((q) => /UPDATE invoices SET paid=/.test(q.sql));
    expect(update!.params.slice(0, 3)).toEqual([0.8, 0, 'paid']);
  });

  it('never half-applies a request that combines a payment with a cancel', async () => {
    signInAs('staff');
    const res = await put({ add_payment: 100, cancel: true });
    expect(res.status).toBe(400); // one action per request, enforced at validation
    expect(state.txLog.some((q) => /INSERT INTO payments/.test(q.sql))).toBe(false);
  });

  it('re-checks status under lock before changing the order status', async () => {
    // `current` still says partially_paid, but a cancel committed in between.
    const lockedView = { ...state.invoice, status: 'cancelled' };
    const original = state.invoice;
    let reads = 0;
    Object.defineProperty(state, 'invoice', {
      configurable: true,
      get: () => (reads++ === 0 ? original : lockedView),
      set: () => {},
    });
    try {
      const res = await put({ order_status: 'ready' });
      expect(res.status).toBe(400);
      expect(state.txLog.some((q) => /SET order_status=/.test(q.sql))).toBe(false);
    } finally {
      Object.defineProperty(state, 'invoice', { configurable: true, writable: true, value: null });
    }
  });

  it('rejects a zero or negative payment at validation', async () => {
    expect((await put({ add_payment: 0 })).status).toBe(400);
    expect((await put({ add_payment: -50 })).status).toBe(400);
  });
});

describe('cancelled invoices', () => {
  beforeEach(() => {
    state.invoice = { id: 'inv-1', invoice_number: 'DO-2026-00100', status: 'cancelled', total: '1000.00', paid: '0.00', items: [] };
  });

  it('refuses further payments', async () => {
    const res = await put({ add_payment: 100 });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/cancelled/i);
  });

  it('refuses order-status changes', async () => {
    expect((await put({ order_status: 'ready' })).status).toBe(400);
  });
});

describe('cancelling an invoice', () => {
  beforeEach(() => {
    state.invoice = {
      id: 'inv-1', invoice_number: 'DO-2026-00100', status: 'partially_paid',
      total: '1000.00', paid: '400.00',
      items: [{ product_id: 'p1', product_name: 'Aviator', product_code: 'FR-1', category: 'frame', quantity: 2 }],
    };
    state.payments = [{ amount: '400.00', method: 'cash' }];
  });

  it('is refused for staff', async () => {
    signInAs('staff');
    expect((await put({ cancel: true })).status).toBe(403);
  });

  it('is allowed for a manager', async () => {
    signInAs('manager');
    expect((await put({ cancel: true })).status).toBe(200);
  });

  it('writes an offsetting refund so collections net to zero', async () => {
    await put({ cancel: true });
    const refund = state.txLog.find((q) => /INSERT INTO payments/.test(q.sql));
    expect(refund).toBeDefined();
    expect(refund!.params).toContain(-400);
  });

  it('restores the stock that was sold', async () => {
    await put({ cancel: true });
    const restore = state.txLog.find((q) => /UPDATE products SET stock = stock \+/.test(q.sql));
    expect(restore!.params[0]).toBe(2);
  });

  it('zeroes the outstanding balance', async () => {
    await put({ cancel: true });
    expect(state.txLog.some((q) => /status='cancelled'/.test(q.sql) && /paid=0, balance=0/.test(q.sql))).toBe(true);
  });

  it('is idempotent — a second cancel does not refund or restock twice', async () => {
    await put({ cancel: true });
    state.invoice.status = 'cancelled';
    state.txLog = [];
    await put({ cancel: true });
    expect(state.txLog.some((q) => /INSERT INTO payments/.test(q.sql))).toBe(false);
    expect(state.txLog.some((q) => /stock = stock \+/.test(q.sql))).toBe(false);
  });
});

describe('typed-in (manual) items', () => {
  const manual = (over: Record<string, unknown> = {}) => ({
    manual: true, product_id: 'MANUAL', product_name: 'Lens fitting charge', product_code: 'MANUAL',
    category: 'accessory', quantity: 2, unit_price: 250, ...over,
  });
  const find = (re: RegExp) => state.txLog.filter((q) => re.test(q.sql));

  it('saves a new item as a product with the next code in its category', async () => {
    state.counters.set('product-accessory', 11);
    const res = await post(sale({ items: [manual()] }));
    expect(res.status).toBe(201);
    const [created] = find(/INSERT INTO products/);
    expect(created.params).toContain('AC-0012');
    expect(created.params).toContain('Lens fitting charge');
    expect(created.params).toContain('accessory');
    expect(created.params).toContain(250);
    expect(find(/INSERT INTO audit_logs/).some((q) => q.params.includes('product'))).toBe(true);
  });

  it('puts the typed price and the new product code on the bill line', async () => {
    state.counters.set('product-accessory', 11);
    await post(sale({ items: [manual()] }));
    const line = find(/INSERT INTO invoice_items/)[0].params;
    expect(line).toContain('AC-0012');
    expect(line).toContain(250);
    expect(line).toContain(500);
    expect(line).not.toContain('MANUAL');
  });

  it('books the item in and then sells it, so stock ends where it started', async () => {
    await post(sale({ items: [manual({ category: 'frame' })] }));
    const moves = find(/INSERT INTO stock_movements/);
    expect(moves.map((q) => (/'adjustment'/.test(q.sql) ? 'in' : /'sale'/.test(q.sql) ? 'out' : '?'))).toEqual(['in', 'out']);
    expect(moves[0].params).toContain(2);
    expect(moves[1].params).toContain(-2);
  });

  it('reuses an active product with the same name and category instead of adding a copy', async () => {
    state.products.set('acc', product('acc', { name: 'Lens Fitting Charge', category: 'accessory', product_code: 'AC-0003', stock: 10 }));
    const res = await post(sale({ items: [manual({ product_name: 'lens fitting charge' })] }));
    expect(res.status).toBe(201);
    expect(find(/INSERT INTO products/)).toHaveLength(0);
    expect(find(/INSERT INTO invoice_items/)[0].params).toContain('AC-0003');
    expect(find(/'adjustment'/)).toHaveLength(0);
  });

  it('does not book in stock for a service', async () => {
    await post(sale({ items: [manual({ category: 'service' })] }));
    expect(find(/INSERT INTO products/)).toHaveLength(1);
    expect(find(/INSERT INTO stock_movements|UPDATE products/)).toHaveLength(0);
  });

  it('can sit on the same bill as a product from the list', async () => {
    const res = await post(sale({ items: [sale().items[0], manual()] }));
    expect(res.status).toBe(201);
    expect(find(/INSERT INTO invoice_items/)).toHaveLength(2);
  });

  it('rejects a blank name or a zero price', async () => {
    expect((await post(sale({ items: [manual({ product_name: '   ' })] }))).status).toBe(400);
    expect((await post(sale({ items: [manual({ unit_price: 0 })] }))).status).toBe(400);
  });

  it('still respects the discount cap for the role', async () => {
    signInAs('staff');
    const res = await post(sale({ items: [manual()], discount_percent: 20 }));
    expect(res.status).toBe(403);
  });
});
