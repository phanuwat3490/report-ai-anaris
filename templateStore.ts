import fs from 'node:fs/promises';
import path from 'node:path';
import { validateReadOnlySql } from './sqlGuardrail.js';

export interface QueryTemplate {
  id: string;
  title: string;
  promptText: string;
  sql: string;
  selectedTables: string[];
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface QueryLogEntry {
  id: string;
  promptText: string;
  sql: string;
  source: 'template-cache' | 'ollama-hybrid' | 'fallback';
  selectedTables: string[];
  rowCount: number;
  durationMs: number;
  status: 'success' | 'error';
  errorMessage?: string;
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');
const LOGS_FILE = path.join(DATA_DIR, 'query_logs.json');

function createMutex() {
  let queue: Promise<void> = Promise.resolve();
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}

const withTemplatesLock = createMutex();
const withLogsLock = createMutex();

async function ensureStoreFiles(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(TEMPLATES_FILE);
  } catch {
    await fs.writeFile(TEMPLATES_FILE, '[]', 'utf8');
  }
  try {
    await fs.access(LOGS_FILE);
  } catch {
    await fs.writeFile(LOGS_FILE, '[]', 'utf8');
  }
}

function normalizePrompt(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export async function listTemplates(): Promise<QueryTemplate[]> {
  await ensureStoreFiles();
  const raw = await fs.readFile(TEMPLATES_FILE, 'utf8');
  const items = JSON.parse(raw) as QueryTemplate[];
  return items.sort((a, b) => b.usageCount - a.usageCount || b.updatedAt.localeCompare(a.updatedAt));
}

export async function findMatchingTemplate(promptText: string): Promise<QueryTemplate | null> {
  const templates = await listTemplates();
  const target = normalizePrompt(promptText);
  return templates.find((t) => normalizePrompt(t.promptText) === target) || null;
}

export async function saveOrUpdateTemplate(input: {
  title?: string;
  promptText: string;
  sql: string;
  selectedTables?: string[];
}): Promise<QueryTemplate> {
  return withTemplatesLock(async () => {
    await ensureStoreFiles();

    const promptText = input.promptText.trim();
    const sql = input.sql.trim().replace(/;\s*$/, '');
    if (!promptText || !sql) {
      throw new Error('ต้องมีทั้งคำขอรายงานและคำสั่ง SQL ก่อนบันทึกเป็น Template');
    }

    const guardrail = validateReadOnlySql(sql);
    if (!guardrail.valid) {
      throw new Error(`ไม่สามารถบันทึก Template ได้ เนื่องจาก SQL ไม่ผ่าน Guardrail: ${guardrail.reasons.join(', ')}`);
    }

    const safeSql = guardrail.sanitizedSql || sql;
    const templates = await listTemplates();
    const now = new Date().toISOString();
    const normPrompt = normalizePrompt(promptText);

    const existingIndex = templates.findIndex((t) => normalizePrompt(t.promptText) === normPrompt);
    if (existingIndex >= 0) {
      const current = templates[existingIndex];
      const updated: QueryTemplate = {
        ...current,
        title: input.title?.trim() || current.title,
        promptText,
        sql: safeSql,
        selectedTables: input.selectedTables && input.selectedTables.length > 0 ? input.selectedTables : current.selectedTables,
        updatedAt: now,
      };
      templates[existingIndex] = updated;
      await fs.writeFile(TEMPLATES_FILE, JSON.stringify(templates, null, 2), 'utf8');
      return updated;
    }

    const created: QueryTemplate = {
      id: `tpl_${Date.now()}`,
      title: input.title?.trim() || promptText.slice(0, 50),
      promptText,
      sql: safeSql,
      selectedTables: input.selectedTables || [],
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    templates.unshift(created);
    await fs.writeFile(TEMPLATES_FILE, JSON.stringify(templates, null, 2), 'utf8');
    return created;
  });
}

export async function incrementTemplateUsage(templateId: string): Promise<void> {
  return withTemplatesLock(async () => {
    await ensureStoreFiles();
    const templates = await listTemplates();
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx >= 0) {
      templates[idx].usageCount += 1;
      templates[idx].updatedAt = new Date().toISOString();
      await fs.writeFile(TEMPLATES_FILE, JSON.stringify(templates, null, 2), 'utf8');
    }
  });
}

export async function deleteTemplate(templateId: string): Promise<boolean> {
  return withTemplatesLock(async () => {
    await ensureStoreFiles();
    const templates = await listTemplates();
    const next = templates.filter((t) => t.id !== templateId);
    if (next.length === templates.length) return false;
    await fs.writeFile(TEMPLATES_FILE, JSON.stringify(next, null, 2), 'utf8');
    return true;
  });
}

export async function appendQueryLog(entry: Omit<QueryLogEntry, 'id' | 'createdAt'>): Promise<QueryLogEntry> {
  return withLogsLock(async () => {
    await ensureStoreFiles();
    const raw = await fs.readFile(LOGS_FILE, 'utf8');
    const logs = JSON.parse(raw) as QueryLogEntry[];

    const newEntry: QueryLogEntry = {
      ...entry,
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };

    logs.unshift(newEntry);
    const trimmed = logs.slice(0, 200);
    await fs.writeFile(LOGS_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
    return newEntry;
  });
}

export async function listQueryLogs(limit = 50): Promise<QueryLogEntry[]> {
  await ensureStoreFiles();
  const raw = await fs.readFile(LOGS_FILE, 'utf8');
  const logs = JSON.parse(raw) as QueryLogEntry[];
  return logs.slice(0, Math.max(1, Math.min(limit, 200)));
}