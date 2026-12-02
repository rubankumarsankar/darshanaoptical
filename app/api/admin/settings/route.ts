import { NextResponse } from 'next/server';
import { query, withDb } from '@/app/lib/db';
import { requireRole, requireSession } from '@/app/lib/admin/session';
import { validate, settingsUpdateSchema } from '@/app/lib/admin/validation';
import { randomUUID } from 'crypto';

// Readable by any signed-in user — the POS and invoice screens need the shop
// details, tax rate and discount caps to render.
async function GETHandler() {
  const { error } = await requireSession();
  if (error) return error;
  const [settings] = (await query('SELECT * FROM shop_settings WHERE id=1')) as any[];
  return NextResponse.json({ settings: settings ?? {} });
}

// Admin only: these values include GST details and the discount ceilings that
// the invoice route enforces, so staff must not be able to raise their own cap.
async function PUTHandler(request: Request) {
  const { session, error } = await requireRole('admin');
  if (error) return error;

  const parsed = validate(settingsUpdateSchema, await request.json());
  if (parsed.error) return parsed.error;
  // Unknown keys are stripped by the schema, so a body with none of the real
  // fields would rewrite the row unchanged and log a misleading "Updated" entry.
  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: 'No settings to update.' }, { status: 400 });
  }

  const [existing] = (await query('SELECT * FROM shop_settings WHERE id=1')) as any[];
  if (!existing) return NextResponse.json({ error: 'Settings row not found.' }, { status: 404 });

  // Merge only the validated keys over the current row.
  const s = { ...existing, ...parsed.data };

  // Shop hours and logo live in columns added by `npm run db:migrate:shop-details`.
  // Until that has run they are left out of the UPDATE, so saving other
  // settings keeps working on a database that hasn't been migrated yet.
  const extra: string[] = [];
  const extraValues: any[] = [];
  for (const column of ['opening_hours', 'logo_url'] as const) {
    if (column in existing) {
      extra.push(`${column}=?`);
      extraValues.push(s[column] || null);
    } else if (parsed.data[column]) {
      return NextResponse.json(
        { error: 'Shop hours and logo need a one-time database update. Run: npm run db:migrate:shop-details' },
        { status: 409 },
      );
    }
  }

  await query(
    `UPDATE shop_settings SET
       shop_name=?,tagline=?,phone=?,whatsapp=?,email=?,notification_to=?,notification_cc=?,notification_bcc=?,address=?,city=?,state=?,pincode=?,gst=?,
       invoice_prefix=?,customer_id_prefix=?,low_stock_threshold=?,tax_enabled=?,tax_rate=?,
       invoice_footer=?,invoice_terms=?,max_discount_admin=?,max_discount_manager=?,max_discount_staff=?${extra.length ? ',' + extra.join(',') : ''}
     WHERE id=1`,
    [s.shop_name, s.tagline || null, s.phone, s.whatsapp || null, s.email,
     s.notification_to || null, s.notification_cc || null, s.notification_bcc || null,
     s.address, s.city, s.state, s.pincode, s.gst || null,
     s.invoice_prefix, s.customer_id_prefix, s.low_stock_threshold ?? 5, s.tax_enabled ? 1 : 0, s.tax_rate ?? 0,
     s.invoice_footer || null, s.invoice_terms || null, s.max_discount_admin ?? 100, s.max_discount_manager ?? 15, s.max_discount_staff ?? 5, ...extraValues]
  );

  await query(
    `INSERT INTO audit_logs (id,action,entity,entity_id,details,performed_by,performed_by_role) VALUES (?,?,?,?,?,?,?)`,
    [randomUUID(), 'UPDATE', 'settings', '1', 'Updated shop settings', session.name, session.role]
  );

  const [updated] = (await query('SELECT * FROM shop_settings WHERE id=1')) as any[];
  return NextResponse.json({ settings: updated });
}

export const GET = withDb(GETHandler);
export const PUT = withDb(PUTHandler);
