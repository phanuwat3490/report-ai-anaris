import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportReportAllFormats } from './reportExporter.js';
import {
  appendQueryLog,
  deleteTemplate,
  findMatchingTemplate,
  incrementTemplateUsage,
  listQueryLogs,
  saveOrUpdateTemplate,
} from './templateStore.js';

async function backupFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function restoreFile(filePath: string, content: string | null): Promise<void> {
  if (content === null) {
    await fs.rm(filePath, { force: true });
  } else {
    await fs.writeFile(filePath, content, 'utf8');
  }
}

async function testTemplateStore(): Promise<void> {
  const dataDir = path.resolve(process.cwd(), 'data');
  const templatesPath = path.join(dataDir, 'templates.json');
  const logsPath = path.join(dataDir, 'query_logs.json');

  const templatesBackup = await backupFile(templatesPath);
  const logsBackup = await backupFile(logsPath);

  try {
    // 1. Reject unsafe SQL when saving template
    await assert.rejects(
      () =>
        saveOrUpdateTemplate({
          promptText: 'ลบผู้ป่วยทั้งหมด',
          sql: 'DELETE FROM patient',
        }),
      /Guardrail/
    );
    console.log('[PASS] TemplateStore rejects unsafe SQL');

    // 2. Save, find (with extra whitespace), increment usage, and delete
    const uniquePrompt = `__unit_test_prompt_${Date.now()}`;
    const saved = await saveOrUpdateTemplate({
      title: 'Unit Test Template',
      promptText: uniquePrompt,
      sql: 'SELECT hn, fname FROM patient LIMIT 10',
      selectedTables: ['patient'],
    });
    assert.ok(saved.id.startsWith('tpl_'));

    const matched = await findMatchingTemplate(`  ${uniquePrompt.toUpperCase()}  `);
    assert.ok(matched && matched.id === saved.id, 'Should match normalized prompt');

    await incrementTemplateUsage(saved.id);
    const afterInc = await findMatchingTemplate(uniquePrompt);
    assert.equal(afterInc?.usageCount, 1);

    const deleted = await deleteTemplate(saved.id);
    assert.equal(deleted, true);
    const afterDel = await findMatchingTemplate(uniquePrompt);
    assert.equal(afterDel, null);
    console.log('[PASS] TemplateStore save/find/increment/delete');

    // 3. Concurrent appendQueryLog should not lose entries (mutex check)
    const tag = `concurrent_${Date.now()}`;
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        appendQueryLog({
          promptText: `${tag}_${n}`,
          sql: 'SELECT hn FROM patient LIMIT 1',
          source: 'fallback',
          selectedTables: ['patient'],
          rowCount: n,
          durationMs: 10,
          status: 'success',
        })
      )
    );
    const logs = await listQueryLogs(20);
    const foundCount = logs.filter((l) => l.promptText.startsWith(tag)).length;
    assert.equal(foundCount, 5, `Expected 5 concurrent logs, got ${foundCount}`);
    console.log('[PASS] TemplateStore concurrent appendQueryLog mutex (5/5)');
  } finally {
    await restoreFile(templatesPath, templatesBackup);
    await restoreFile(logsPath, logsBackup);
  }
}

async function testReportExporter(): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hosxp_export_test_'));
  try {
    const sampleRows = [
      {
        hn: '000012345',
        patient_name: 'นายทดสอบ ระบบ',
        lab_items_name: 'HbA1c',
        lab_result: '7.8',
        lab_order_date: new Date('2026-12-01T00:00:00Z'),
      },
      {
        hn: '000067890',
        patient_name: 'นางสาวตัวอย่าง ข้อมูล',
        lab_items_name: 'HbA1c',
        lab_result: '6.4',
        lab_order_date: '2026-12-02',
      },
    ];

    const files = await exportReportAllFormats(
      sampleRows,
      {
        reportTitle: 'รายงานทดสอบระบบ HOSxP',
        promptText: 'ทดสอบส่งออกภาษาไทย',
        generatedSql: 'SELECT hn FROM patient LIMIT 2',
      },
      tmpDir
    );

    for (const [label, filePath] of Object.entries(files)) {
      const stat = await fs.stat(filePath);
      assert.ok(stat.size > 0, `${label} should be non-empty`);
    }

    const csvText = await fs.readFile(files.csvPath, 'utf8');
    assert.ok(csvText.startsWith('\uFEFF'), 'CSV should include UTF-8 BOM');
    assert.ok(csvText.includes('นายทดสอบ ระบบ'), 'CSV should contain Thai text');
    console.log('[PASS] ReportExporter exports CSV/XLSX/DOCX/PDF with Thai content');

    // Empty rows case
    const emptyDir = path.join(tmpDir, 'empty');
    const emptyFiles = await exportReportAllFormats(
      [],
      {
        reportTitle: 'รายงานว่าง',
        promptText: 'ไม่มีข้อมูล',
        generatedSql: 'SELECT hn FROM patient WHERE 1=0 LIMIT 10',
      },
      emptyDir
    );
    for (const [label, filePath] of Object.entries(emptyFiles)) {
      const stat = await fs.stat(filePath);
      assert.ok(stat.size > 0, `Empty ${label} should still generate a valid file`);
    }
    console.log('[PASS] ReportExporter handles empty rows across all 4 formats');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  console.log('==================================================');
  console.log('TemplateStore & ReportExporter Unit Test Suite');
  console.log('==================================================');
  await testTemplateStore();
  await testReportExporter();
  console.log('--------------------------------------------------');
  console.log('All TemplateStore & ReportExporter tests passed!');
  console.log('==================================================');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
