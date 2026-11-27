import mysql from 'mysql2/promise';
import { generateAndValidateSql } from './aiSqlGenerator.js';

const TEST_PROMPTS = [
  'ขอรายชื่อผู้ป่วยเบาหวานความดัน ที่มีผล HbA1c เกิน 7',
  'ขอรายชื่อผู้ป่วยเบาหวานความดัน ที่มีผล HbA1c ไม่เกิน 7',
  'ขอรายชื่อผู้ป่วยทั้งหมดในระบบ',
  'ขอดูข้อมูลการมารับบริการของ HN 000067890',
  'ขอดูผลตรวจแล็บทั้งหมดของ HN 000012345',
  'ขอดูรหัสการวินิจฉัยโรคของผู้ป่วยทั้งหมด',
  'ขอดูรายชื่อวันนัดของผู้ป่วยในระบบ',
  'ขอดูรายชื่อแพทย์และสิทธิการรักษาของผู้ป่วย',
];

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'hosxp_readonly',
    password: process.env.DB_PASSWORD || 'hosxp1234',
    database: process.env.DB_NAME || 'hos_mock',
  });

  const summary: Array<{
    no: number;
    prompt: string;
    source: string;
    tables: string;
    valid: boolean;
    rows: number;
    status: string;
  }> = [];

  for (let i = 0; i < TEST_PROMPTS.length; i++) {
    const promptText = TEST_PROMPTS[i];
    console.log(`\n=== [${i + 1}/${TEST_PROMPTS.length}] ${promptText} ===`);

    try {
      const gen = await generateAndValidateSql(promptText);
      console.log(`Source: ${gen.source} | Tables: [${gen.selectedTables.join(', ')}]`);
      console.log(`Guardrail Valid: ${gen.guardrail.valid} | Detail: ${JSON.stringify(gen.guardrail)}`);
      console.log(`SQL:\n${gen.rawSql}`);

      if (!gen.guardrail.valid) {
        summary.push({
          no: i + 1,
          prompt: promptText,
          source: gen.source,
          tables: gen.selectedTables.join(','),
          valid: false,
          rows: 0,
          status: 'BLOCKED_BY_GUARDRAIL',
        });
        continue;
      }

      const [rows] = await conn.query(gen.rawSql);
      const rowCount = Array.isArray(rows) ? rows.length : 0;
      console.log(`Rows: ${rowCount}`);
      if (Array.isArray(rows) && rows.length > 0) {
        console.table(rows.slice(0, 5));
      }

      summary.push({
        no: i + 1,
        prompt: promptText,
        source: gen.source,
        tables: gen.selectedTables.join(','),
        valid: true,
        rows: rowCount,
        status: 'OK',
      });
    } catch (err) {
      console.error('Execution error:', (err as Error).message);
      summary.push({
        no: i + 1,
        prompt: promptText,
        source: 'error',
        tables: '-',
        valid: false,
        rows: 0,
        status: 'ERROR',
      });
    }
  }

  console.log('\n================ SUMMARY ================');
  console.table(summary);

  await conn.end();
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});