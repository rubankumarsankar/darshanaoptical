import { NextResponse } from 'next/server';
import { query, withTransaction, withDb } from '@/app/lib/db';
import { requireRole } from '@/app/lib/admin/session';
import { validate, purchaseCreateSchema } from '@/app/lib/admin/validation';
import { nextSequence } from '@/app/lib/admin/sequence';
import { randomUUID } from 'crypto';
import { money } from '@/app/lib/admin/simple';
import { shopDate } from '@/app/lib/admin/date';
import { hasTable } from '@/app/lib/admin/schema-features';
import { limitSql, pageInfo, readPage } from '@/app/lib/admin/paging';

async function GETHandler(request: Request) {
  const { error } = await requireRole('admin', 'manager');
  if (error) return error;
  const { searchParams } = new URL(request.url);
  const supplierId = searchParams.get('supplierId');

  let sql = 'SELECT * FROM purchases WHERE 1=1';
  const params: any[] = [];
  if (supplierId) { sql += ' AND supplier_id = ?'; params.push(supplierId); }
  // ?page=N reaches every delivery; without it, the latest 300 as before.
  const paging = readPage(searchParams);
  const where = sql.slice('SELECT * FROM purchases'.length);
  sql += paging ? ` ORDER BY created_at DESC, purchase_number DESC${limitSql(paging)}` : ' ORDER BY created_at DESC LIMIT 300';
  const purchases = await query(sql, params) as any[];
  const [count] = paging ? (await query(`SELECT COUNT(*) AS total FROM purchases${where}`, params) as any[]) : [];

  // Attach items
  for (const p of purchases) {
    p.items = await query('SELECT * FROM purchase_items WHERE purchase_id = ?', [p.id]);
  }
  return NextResponse.json({ purchases, ...(paging ? pageInfo(paging, Number(count?.total ?? 0)) : {}) });
}

// Purchases raise stock and supplier balances — management only.
async function POSTHandler(request: Request) {
  const { session, error } = await requireRole('admin', 'manager');
  if (error) return error;
  const parsed = validate(purchaseCreateSchema, await request.json());
  if (parsed.error) return parsed.error;
  const b = parsed.data;
  const total = b.items.reduce((s: number, i: any) => {
    const qty = i.quantity ?? i.qty ?? 1;
    const price = i.purchase_price ?? i.unit_cost ?? 0;
    return money(s + money(price * qty));
  }, 0);
  const paid = money(b.amount_paid ?? b.paid ?? 0);

  // Paying more than the bill would leave a negative balance and credit the
  // supplier's account by the difference.
  if (paid > total) {
    return NextResponse.json(
      { error: `Amount paid (₹${paid}) cannot exceed the purchase total (₹${total}).` },
      { status: 400 }
    );
  }

  const balance = money(total - paid);
  const status = balance <= 0 ? 'paid' : paid > 0 ? 'partially_paid' : 'pending';

  const year = new Date().getFullYear();
  const id = randomUUID();
  const recordPayment = paid > 0 && await hasTable('supplier_payments');
  let purchase_number = '';

  try {
    await withTransaction(async (tx) => {
    // Numbered inside the transaction so concurrent entries cannot collide.
    purchase_number = `PO-${year}-${String(await nextSequence(tx, 'purchase')).padStart(3, '0')}`;

    await tx.query(
      `INSERT INTO purchases (id,purchase_number,supplier_id,supplier_name,supplier_bill_number,total,paid,balance,status,created_by,notes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id, purchase_number, b.supplier_id, b.supplier_name, b.supplier_bill_number||null,
       total, paid, balance, status, session.name, b.notes||null]
    );

    for (const item of b.items) {
      const [product] = await tx.query(
        'SELECT id, name, product_code FROM products WHERE id = ? FOR UPDATE',
        [item.product_id],
      ) as any[];
      if (!product) throw new Error(`Product not found: ${item.product_id}`);
      const productId = product.id;
      const productName = product.name;
      const productCode = product.product_code;
      const qty = item.quantity;
      const price = item.purchase_price ?? item.unit_cost ?? 0;
      const itemTotal = money(price * qty);

      await tx.query(
        `INSERT INTO purchase_items (id,purchase_id,product_id,product_name,product_code,quantity,purchase_price,total)
         VALUES (?,?,?,?,?,?,?,?)`,
        [randomUUID(), id, productId, productName, productCode, qty, price, itemTotal]
      );

      await tx.query('UPDATE products SET stock = stock + ?, purchase_price = ?, updated_at = NOW() WHERE id = ?',
        [qty, price, productId]);
      await tx.query(
        `INSERT INTO stock_movements (id,product_id,product_name,product_code,type,quantity,reason,reference,created_by)
           VALUES (?,?,?,?,'purchase',?,?,?,?)`,
        [randomUUID(), productId, productName, productCode,
           qty, `Purchased via ${purchase_number}`, purchase_number, session.name]
      );
    }

    // Update supplier balance
    if (balance > 0) {
      await tx.query('UPDATE suppliers SET balance = balance + ? WHERE id = ?', [balance, b.supplier_id]);
    }

    // Money handed over at delivery goes in the supplier's payment history too,
    // once db:migrate:gst-suppliers has created it.
    if (paid > 0 && recordPayment) {
      await tx.query(
        `INSERT INTO supplier_payments (id,supplier_id,supplier_name,amount,method,payment_date,applied_to,notes,paid_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [randomUUID(), b.supplier_id, b.supplier_name, paid, b.payment_method ?? 'cash', shopDate(),
         `${purchase_number} ₹${paid.toFixed(2)}`, 'Paid at delivery', session.name]
      );
    }

    await tx.query(
      `INSERT INTO audit_logs (id,action,entity,entity_id,details,performed_by,performed_by_role) VALUES (?,?,?,?,?,?,?)`,
      [randomUUID(),'CREATE','purchase',id,`Purchase ${purchase_number} from ${b.supplier_name} — ₹${total}`,session.name,session.role]
    );
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? 'Failed to create purchase.' }, { status: 400 });
  }
  const [row] = await query('SELECT * FROM purchases WHERE id = ?', [id]) as any[];
  return NextResponse.json({ purchase: row, purchase_number }, { status: 201 });
}

export const GET = withDb(GETHandler);
export const POST = withDb(POSTHandler);
