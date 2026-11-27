import mysql from 'mysql2/promise';
import { generateAndValidateSql } from './aiSqlGenerator.js';
import { exportReportAllFormats } from './reportExporter.js';

async function main() {
  const promptText =
    process.argv.slice(2).join(' ').trim() ||
    'ขอรายชื่อผู้ป่วยเบาหวานความดัน ที่มีผล HbA1c ไม่เกิน 7';

  console.log('1. คำขอรายงาน:', promptText);
  const gen = await generateAndValidateSql(promptText);
  console.log(`2. สร้าง SQL สำเร็จ (${gen.source}) | ตารางที่ใช้: [${gen.selectedTables.join(', ')}]`);
  console.log(gen.rawSql);

  if (!gen.guardrail.valid) {
    throw new Error(`SQL ไม่ผ่าน Guardrail: ${JSON.stringify(gen.guardrail)}`);
  }

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'hosxp_readonly',
    password: process.env.DB_PASSWORD || 'hosxp1234',
    database: process.env.DB_NAME || 'hos_mock',
  });

  try {
    const [rawRows] = await conn.query(gen.guardrail.sanitizedSql || gen.rawSql);
    const rows = Array.isArray(rawRows) ? (rawRows as Record<string, unknown>[]) : [];
    console.log(`3. ดึงข้อมูลจากฐานข้อมูลได้ ${rows.length} รายการ`);
    if (rows.length > 0) {
      console.table(rows);
    }

    const files = await exportReportAllFormats(
      rows,
      {
        reportTitle: 'รายงานข้อมูลผู้ป่วยจากระบบ HOSxP (Local AI)',
        promptText,
        generatedSql: gen.guardrail.sanitizedSql || gen.rawSql,
      },
      'hosxp_ai_report'
    );

    console.log('\n4. ส่งออกไฟล์รายงานสำเร็จครบทั้ง 3 รูปแบบ:');
    console.log('   - CSV :', files.csvPath);
    console.log('   - XLSX:', files.xlsxPath);
    console.log('   - DOCX:', files.docxPath);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('เกิดข้อผิดพลาด:', err.message);
  process.exit(1);
});