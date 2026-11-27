import mysql from 'mysql2/promise';
import { generateAndValidateSql } from './aiSqlGenerator.js';

const question =
  process.argv.slice(2).join(' ').trim() ||
  'ขอรายชื่อผู้ป่วยเบาหวานหรือความดัน ที่มีผล Lab HbA1c มากกว่า 7';

async function main() {
  console.log('Question:', question);

  const generated = await generateAndValidateSql(question);
  console.log('SQL Source:', generated.source);
  console.log('Guardrail Valid:', generated.guardrail.valid, generated.guardrail.reasons);

  if (!generated.guardrail.valid || !generated.guardrail.sanitizedSql) {
    console.error('SQL blocked by guardrail:\n', generated.rawSql);
    process.exit(1);
  }

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'hosxp_readonly',
    password: process.env.DB_PASSWORD || 'hosxp1234',
    database: process.env.DB_NAME || 'hos_mock',
  });

  const start = performance.now();
  const [rows] = await conn.execute(generated.guardrail.sanitizedSql);
  const elapsedMs = Math.round(performance.now() - start);

  console.log(`Executed in ${elapsedMs} ms | Rows: ${Array.isArray(rows) ? rows.length : 0}`);
  console.table(rows);
  await conn.end();
}

main().catch((err) => {
  console.error('Phase 3 test error:', err);
  process.exit(1);
});