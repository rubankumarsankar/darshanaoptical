import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { query, withTransaction, withDb } from '@/app/lib/db';
import { requireRole } from '@/app/lib/admin/session';
import { validate, supplierPaymentSchema } from '@/app/lib/admin/validation';
import { money } from '@/app/lib/admin/simple';
import { shopDate } from '@/app/lib/admin/date';
import { hasTable, GST_MIGRATION_HINT } from '@/app/lib/admin/schema-features';

type Params = { params: Promise<{ id: string }> };

// GET /api/admin/suppliers/:id/payments — what is still owed, delivery by
// delivery, and the payments made so far. Management only, like suppliers.
async function GETHandler(_req: Request, { params }: Params) {
  const { error } = await requireRole('admin', 'manager');
  if (error) return error;
  const { id } = await params;
  const [supplier] = (await query('SELECT id, name, balance FROM suppliers WHERE id = ?', [id])) as any[];
  if (!supplier) return NextResponse.json({ error: 'Supplier not found.' }, { status: 404 });

  const [open, payments] = await Promise.all([
    query(
      `SELECT id, purchase_number, supplier_bill_number, total, paid, balance, created_at
         FROM purchases WHERE supplier_id = ? AND balance > 0 ORDER BY created_at ASC, purchase_number ASC LIMIT 200`,
      [id],
    ) as Promise<any[]>,
    (await hasTable('supplier_payments'))
      ? (query(
          `SELECT id, amount, method, payment_date, applied_to, notes, paid_by, created_at
             FROM supplier_payments WHERE supplier_id = ? ORDER BY payment_date DESC, created_at DESC LIMIT 200`,
          [id],
        ) as Promise<any[]>)
      : Promise.resolve(null),
  ]);

  return NextResponse.json({
    supplier: { id: supplier.id, name: supplier.name, balance: Number(supplier.balance) },
    open_deliveries: open.map((p) => ({ ...p, total: Number(p.total), paid: Number(p.paid), balance: Number(p.balance) })),
    payments: payments?.map((p) => ({ ...p, amount: Number(p.amount) })) ?? [],
    ready: payments !== null,
  });
}

// POST /api/admin/suppliers/:id/payments — record money paid to a supplier.
// The amount clears the oldest unpaid deliveries first; anything left over
// (an opening balance with no delivery behind it) reduces the balance alone.
async function POSTHandler(request: Request, { params }: Params) {
  const { session, error } = await requireRole('admin', 'manager');
  if (error) return error;
  const { id } = await params;
  const parsed = validate(supplierPaymentSchema, await request.json());
  if (parsed.error) return parsed.error;
  const b = parsed.data;

  if (!(await hasTable('supplier_payments'))) {
    return NextResponse.json({ error: GST_MIGRATION_HINT }, { status: 409 });
  }

  const amount = money(b.amount);
  const paymentDate = b.payment_date ?? shopDate();
  if (paymentDate > shopDate()) {
    return NextResponse.json({ error: 'The payment date cannot be in the future.' }, { status: 400 });
  }
  const paymentId = randomUUID();
  let applied: string[] = [];
  let remaining = 0;

  try {
    await withTransaction(async (tx) => {
      const [supplier] = (await tx.query('SELECT id, name, balance FROM suppliers WHERE id = ? FOR UPDATE', [id])) as any[];
      if (!supplier) {
        const missing: any = new Error('Supplier not found.');
        missing.statusCode = 404;
        throw missing;
      }
      const owed = money(Number(supplier.balance));
      if (owed <= 0) throw new Error(`Nothing is owed to ${supplier.name}.`);
      if (amount > owed) throw new Error(`You owe ${supplier.name} ₹${owed.toFixed(2)}. The payment cannot be more than that.`);

      // Oldest delivery first.
      const open = (await tx.query(
        'SELECT id, purchase_number, paid, balance FROM purchases WHERE supplier_id = ? AND balance > 0 ORDER BY created_at ASC, purchase_number ASC FOR UPDATE',
        [id],
      )) as any[];
      let left = amount;
      applied = [];
      for (const p of open) {
        if (left <= 0) break;
        const share = money(Math.min(left, Number(p.balance)));
        const newBalance = money(Number(p.balance) - share);
        await tx.query(
          'UPDATE purchases SET paid = ?, balance = ?, status = ? WHERE id = ?',
          [money(Number(p.paid) + share), newBalance, newBalance <= 0 ? 'paid' : 'partially_paid', p.id],
        );
        applied.push(`${p.purchase_number} ₹${share.toFixed(2)}`);
        left = money(left - share);
      }
      if (left > 0) applied.push(`earlier balance ₹${left.toFixed(2)}`);

      remaining = money(owed - amount);
      await tx.query('UPDATE suppliers SET balance = ? WHERE id = ?', [remaining, id]);
      await tx.query(
        `INSERT INTO supplier_payments (id,supplier_id,supplier_name,amount,method,payment_date,applied_to,notes,paid_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [paymentId, id, supplier.name, amount, b.method, paymentDate, applied.join(', ').slice(0, 1000), b.notes || null, session.name],
      );
      await tx.query(
        'INSERT INTO audit_logs (id,action,entity,entity_id,details,performed_by,performed_by_role) VALUES (?,?,?,?,?,?,?)',
        [randomUUID(), 'CREATE', 'supplier_payment', paymentId, `Paid ${supplier.name} ₹${amount.toFixed(2)} by ${b.method} (${applied.join(', ')})`, session.name, session.role],
      );
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? 'The payment could not be saved.' }, { status: err.statusCode ?? 400 });
  }

  return NextResponse.json({ id: paymentId, amount, applied_to: applied, balance: remaining }, { status: 201 });
}

export const GET = withDb(GETHandler);
export const POST = withDb(POSTHandler);
