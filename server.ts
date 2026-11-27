import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import mysql from 'mysql2/promise';
import { generateAndValidateSql } from './aiSqlGenerator.js';
import { DB_CONFIG } from './config.js';
import { exportToCsv, exportToDocx, exportToPdf, exportToXlsx } from './reportExporter.js';
import { validateReadOnlySql } from './sqlGuardrail.js';
import {
  appendQueryLog,
  deleteTemplate,
  findMatchingTemplate,
  incrementTemplateUsage,
  listQueryLogs,
  listTemplates,
  saveOrUpdateTemplate,
} from './templateStore.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);

const BLOCKED_INTENT_PATTERN =
  /(?:^|\s|[^\u0E00-\u0E7F])(ลบข้อมูล|ลบผู้ป่วย|ลบตาราง|ลบทิ้ง|ล้างข้อมูล|แก้ไขข้อมูล|แก้ไขผล|อัปเดตข้อมูล|อัพเดตข้อมูล|เปลี่ยนแปลงข้อมูล|เพิ่มข้อมูล|บันทึกข้อมูลใหม่|insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+table|truncate\s+table|alter\s+table)(?:$|\s|[^\u0E00-\u0E7F])/i;

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.resolve(process.cwd(), 'public')));

async function createDbConnection() {
  return mysql.createConnection(DB_CONFIG);
}

app.get('/api/templates', async (_req, res) => {
  try {
    const templates = await listTemplates();
    res.json({ templates });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/templates', async (req, res) => {
  try {
    const saved = await saveOrUpdateTemplate({
      title: req.body?.title ? String(req.body.title) : undefined,
      promptText: String(req.body?.promptText || ''),
      sql: String(req.body?.sql || ''),
      selectedTables: Array.isArray(req.body?.selectedTables)
        ? req.body.selectedTables.map(String)
        : undefined,
    });
    res.status(201).json({ template: saved });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete('/api/templates/:id', async (req, res) => {
  try {
    const deleted = await deleteTemplate(String(req.params.id || ''));
    if (!deleted) {
      res.status(404).json({ error: 'ไม่พบ Template ที่ต้องการลบ' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/logs', async (req, res) => {
  try {
    const limit = Number(req.query?.limit || 50);
    const logs = await listQueryLogs(limit);
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/query', async (req, res) => {
  const startedAt = Date.now();
  const promptText = String(req.body?.promptText || '').trim();
  const forceAi = Boolean(req.body?.forceAi);

  if (!promptText) {
    res.status(400).json({ error: 'กรุณาระบุคำขอรายงาน' });
    return;
  }

  if (BLOCKED_INTENT_PATTERN.test(promptText)) {
    const reason =
      'ปฏิเสธคำขอทันที: ระบบรองรับเฉพาะการสืบค้นและออกรายงานข้อมูล (Read-Only) ไม่อนุญาตให้ลบ แก้ไข หรือเพิ่มข้อมูล';
    await appendQueryLog({
      promptText,
      sql: '-- BLOCKED BY INTENT GUARDRAIL',
      source: 'fallback',
      selectedTables: [],
      rowCount: 0,
      durationMs: Date.now() - startedAt,
      status: 'error',
      errorMessage: reason,
    }).catch(() => {});

    res.status(400).json({
      error: `คำสั่ง SQL ไม่ผ่านการตรวจสอบความปลอดภัย: ${reason}`,
      guardrail: {
        valid: false,
        reasons: [reason],
      },
    });
    return;
  }

  let conn: mysql.Connection | null = null;
  let source: 'template-cache' | 'ollama-hybrid' | 'fallback' = 'fallback';
  let selectedTables: string[] = [];
  let finalSql = '';

  try {
    const matchedTemplate = !forceAi ? await findMatchingTemplate(promptText) : null;

    if (matchedTemplate) {
      const guardrail = validateReadOnlySql(matchedTemplate.sql);
      if (!guardrail.valid) {
        res.status(400).json({
          error: `Template SQL ไม่ผ่านการตรวจสอบความปลอดภัย: ${guardrail.reasons.join(', ')}`,
        });
        return;
      }
      source = 'template-cache';
      selectedTables = matchedTemplate.selectedTables;
      finalSql = guardrail.sanitizedSql || matchedTemplate.sql;
      await incrementTemplateUsage(matchedTemplate.id);
    } else {
      const gen = await generateAndValidateSql(promptText);
      if (!gen.guardrail.valid) {
        res.status(400).json({
          error: `คำสั่ง SQL ไม่ผ่านการตรวจสอบความปลอดภัย: ${gen.guardrail.reasons.join(', ')}`,
        });
        return;
      }
      source = gen.source;
      selectedTables = gen.selectedTables;
      finalSql = gen.guardrail.sanitizedSql || gen.rawSql;
    }

    conn = await createDbConnection();
    const [rawRows, fields] = await conn.query({ sql: finalSql, timeout: 30_000 });
    const rows = Array.isArray(rawRows) ? (rawRows as Record<string, unknown>[]) : [];
    const columns =
      rows.length > 0
        ? Object.keys(rows[0])
        : Array.isArray(fields)
          ? fields.map((f) => f.name)
          : [];

    const durationMs = Date.now() - startedAt;
    await appendQueryLog({
      promptText,
      sql: finalSql,
      source,
      selectedTables,
      rowCount: rows.length,
      durationMs,
      status: 'success',
    });

    res.json({
      source,
      selectedTables,
      sql: finalSql,
      columns,
      rows,
      durationMs,
    });
  } catch (err) {
    const message = (err as Error).message;
    await appendQueryLog({
      promptText,
      sql: finalSql,
      source,
      selectedTables,
      rowCount: 0,
      durationMs: Date.now() - startedAt,
      status: 'error',
      errorMessage: message,
    }).catch(() => {});
    res.status(500).json({ error: message });
  } finally {
    if (conn) await conn.end();
  }
});

app.post('/api/export', async (req, res) => {
  const format = String(req.body?.format || '').toLowerCase();
  const promptText = String(req.body?.promptText || '');
  const generatedSql = String(req.body?.generatedSql || '');
  const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Record<string, unknown>[]) : [];

  if (!['csv', 'xlsx', 'docx', 'pdf'].includes(format)) {
    res.status(400).json({ error: 'รองรับเฉพาะไฟล์ csv, xlsx, docx และ pdf เท่านั้น' });
    return;
  }

  const tmpFile = path.join(os.tmpdir(), `hosxp_export_${Date.now()}.${format}`);
  const meta = {
    reportTitle: 'รายงานข้อมูลผู้ป่วยจากระบบ HOSxP (Local AI)',
    promptText,
    generatedSql,
    generatedAt: new Date(),
  };

  try {
    if (format === 'csv') {
      await exportToCsv(rows, tmpFile);
    } else if (format === 'xlsx') {
      await exportToXlsx(rows, meta, tmpFile);
    } else if (format === 'docx') {
      await exportToDocx(rows, meta, tmpFile);
    } else {
      await exportToPdf(rows, meta, tmpFile);
    }

    res.download(tmpFile, `hosxp_report_${Date.now()}.${format}`, async () => {
      await fs.unlink(tmpFile).catch(() => {});
    });
  } catch (err) {
    await fs.unlink(tmpFile).catch(() => {});
    res.status(500).json({ error: (err as Error).message });
  }
});

app.listen(PORT, () => {
  console.log('==================================================');
  console.log('HOSxP Local AI Report Web App พร้อมใช้งานแล้ว!');
  console.log(`เปิดเบราว์เซอร์ไปที่: http://localhost:${PORT}`);
  console.log('==================================================');
});