// One-time update for GST-format bills and supplier payments.
//   npm run db:migrate:gst-suppliers
//
// Safe to run more than once: every step checks first. It only adds things —
// no existing column, row or value is changed, except that products with no HSN
// get the standard code for their category (frames 9003, lenses 9001,
// sunglasses 9004).
import mysql from 'mysql2/promise';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const currentDir = dirname(fileURLToPath(import.meta.url));
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const localPath = join(currentDir, '..', '.env.local');
  const envPath = existsSync(localPath) ? localPath : join(currentDir, '..', '.env');
  const raw = readFileSync(envPath, 'utf8');
  const line = raw.split(/\r?\n/).find((entry) => entry.trim().startsWith('DATABASE_URL='));
  if (!line) throw new Error('DATABASE_URL not found in environment, .env.local, or .env');
  return line.trim().slice('DATABASE_URL='.length).replace(/^["']|["']$/g, '');
}

const connection = await mysql.createConnection({ uri: databaseUrl(), ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } });

async function addColumn(table, column, definition) {
  const [rows] = await connection.query(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
  if (rows.length) return console.log(`✓ ${table}.${column} already there`);
  await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  console.log(`+ added ${table}.${column}`);
}

try {
  await addColumn('products', 'hsn_code', 'VARCHAR(10) NULL AFTER category');
  await addColumn('invoice_items', 'hsn_code', 'VARCHAR(10) NULL AFTER category');

  const [filled] = await connection.query(
    `UPDATE products SET hsn_code = CASE category WHEN 'frame' THEN '9003' WHEN 'lens' THEN '9001' WHEN 'sunglass' THEN '9004' END
      WHERE (hsn_code IS NULL OR hsn_code = '') AND category IN ('frame','lens','sunglass')`,
  );
  console.log(`✓ standard HSN set on ${filled.affectedRows} product(s)`);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS supplier_payments (
      id            VARCHAR(36)   PRIMARY KEY,
      supplier_id   VARCHAR(36)   NOT NULL,
      supplier_name VARCHAR(255)  NOT NULL,
      amount        DECIMAL(10,2) NOT NULL,
      method        ENUM('cash','upi','card','bank') NOT NULL,
      payment_date  DATE          NOT NULL,
      applied_to    VARCHAR(1000),
      notes         TEXT,
      paid_by       VARCHAR(255)  NOT NULL,
      created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_supplier (supplier_id),
      INDEX idx_date     (payment_date)
    )`);
  console.log('✓ supplier_payments table ready');
  console.log('GST and supplier payment update complete.');
} finally {
  await connection.end();
}
