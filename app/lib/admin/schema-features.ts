// Lets routes use columns and tables added by an optional migration without
// breaking on a database where that migration has not run yet.
//
// A "yes" never changes, so it is remembered for the life of the process. A
// "no" is re-checked after a minute, so running the migration takes effect
// without a restart.

import { query } from '@/app/lib/db';

const known = new Map<string, { present: boolean; at: number }>();
const RECHECK_MS = 60_000;

async function cached(key: string, look: () => Promise<boolean>): Promise<boolean> {
  const hit = known.get(key);
  if (hit && (hit.present || Date.now() - hit.at < RECHECK_MS)) return hit.present;
  let present = false;
  try {
    present = await look();
  } catch {
    present = false;
  }
  known.set(key, { present, at: Date.now() });
  return present;
}

export function hasColumn(table: string, column: string): Promise<boolean> {
  return cached(`${table}.${column}`, async () => {
    const rows = (await query(
      'SELECT 1 AS present FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
      [table, column],
    )) as unknown[];
    return Array.isArray(rows) && rows.length > 0;
  });
}

export function hasTable(table: string): Promise<boolean> {
  return cached(table, async () => {
    const rows = (await query(
      'SELECT 1 AS present FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1',
      [table],
    )) as unknown[];
    return Array.isArray(rows) && rows.length > 0;
  });
}

/** For tests: forget everything that was looked up. */
export function resetSchemaFeatureCache() {
  known.clear();
}

export const GST_MIGRATION_HINT = 'This needs a one-time database update. Run: npm run db:migrate:gst-suppliers';
