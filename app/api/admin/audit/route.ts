import { NextResponse } from 'next/server';
import { query, withDb } from '@/app/lib/db';
import { requireRole } from '@/app/lib/admin/session';
import { limitSql, pageInfo, readPage } from '@/app/lib/admin/paging';

async function GETHandler(request: Request) {
  // The trail records who changed prices, cancelled bills and edited staff —
  // management only, matching the sidebar which never showed staff this link.
  const { error } = await requireRole('admin', 'manager');
  if (error) return error;
  const { searchParams } = new URL(request.url);
  const entity = searchParams.get('entity');
  const from   = searchParams.get('from');
  const to     = searchParams.get('to');

  let sql = 'SELECT * FROM audit_logs WHERE 1=1';
  const params: any[] = [];
  if (entity) { sql += ' AND entity = ?'; params.push(entity); }
  if (from)   { sql += ' AND DATE(created_at) >= ?'; params.push(from); }
  if (to)     { sql += ' AND DATE(created_at) <= ?'; params.push(to); }
  // ?page=N reaches back through the whole log; without it, the latest 500 as before.
  const paging = readPage(searchParams);
  if (paging) {
    const where = sql.slice('SELECT * FROM audit_logs'.length);
    const [rows, [count]] = await Promise.all([
      query(`${sql} ORDER BY created_at DESC, id DESC${limitSql(paging)}`, params),
      query(`SELECT COUNT(*) AS total FROM audit_logs${where}`, params) as Promise<any[]>,
    ]);
    return NextResponse.json({ logs: rows, ...pageInfo(paging, Number(count?.total ?? 0)) });
  }
  sql += ' ORDER BY created_at DESC LIMIT 500';
  return NextResponse.json({ logs: await query(sql, params) });
}

export const GET = withDb(GETHandler);
