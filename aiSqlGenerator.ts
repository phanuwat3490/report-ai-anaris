import { AI_CONFIG } from './config.js';
import { ALLOWED_TABLES, HOSXP_SEMANTIC_RULES, type TableMeta } from './hosxpCatalog.js';
import { validateReadOnlySql, type GuardrailResult } from './sqlGuardrail.js';

export interface GeneratedSqlResult {
  promptText: string;
  source: 'ollama-hybrid' | 'fallback';
  selectedTables: string[];
  rawSql: string;
  guardrail: GuardrailResult;
}

const OLLAMA_BASE_URL = AI_CONFIG.ollamaBaseUrl;
const CHAT_MODEL = AI_CONFIG.chatModel;
const EMBED_MODEL = AI_CONFIG.embedModel;
const OLLAMA_TIMEOUT_MS = AI_CONFIG.timeoutMs;

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

async function embedWithBgeM3(texts: string[]): Promise<number[][] | null> {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
      signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: number[][] };
    if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) return null;
    return data.embeddings;
  } catch {
    return null;
  }
}

function lexicalBoost(promptText: string, table: TableMeta): number {
  const lower = promptText.toLowerCase();
  let score = 0;
  if (/(hba1c|lab|แล็บ|ผลตรวจ|น้ำตาล|ไขมัน|คอเลสเตอรอล|ครีเอตินีน|กรดยูริก|ไทรอยด์|ไต|uric|tsh|creatinine)/.test(lower) && table.name.startsWith('lab_')) score += 0.25;
  if (/(เบาหวาน|dm|ความดัน|ht|icd|วินิจฉัย|โรค|ไขมัน|ไต|เกาต์|ไทรอยด์)/.test(lower) && ['ovstdiag', 'vn_stat', 'ovst'].includes(table.name)) score += 0.25;
  if (/(นัด|วันนัด|oapp)/.test(lower) && table.name === 'oapp') score += 0.25;
  if (/(สิทธิ|pttype)/.test(lower) && table.name === 'pttype') score += 0.2;
  if (/(แพทย์|หมอ|doctor)/.test(lower) && table.name === 'doctor') score += 0.2;
  if (/(ผู้ป่วย|คนไข้|hn|ชื่อ|อายุ|เพศ|รับบริการ)/.test(lower) && ['patient', 'ovst', 'vn_stat'].includes(table.name)) score += 0.2;
  return score;
}

async function selectRelevantTablesHybrid(promptText: string): Promise<TableMeta[]> {
  const allTables = Object.values(ALLOWED_TABLES);
  const tableDocs = allTables.map(
    (t) => `${t.name}: ${t.description}. Primary key: ${t.primaryKey}. Columns: ${t.keyColumns.join(', ')}`
  );

  const embeddings = await embedWithBgeM3([promptText, ...tableDocs]);
  const queryVec = embeddings?.[0];
  const docVecs = embeddings?.slice(1);

  const ranked = allTables.map((table, idx) => {
    const vecScore = queryVec && docVecs?.[idx] ? cosineSimilarity(queryVec, docVecs[idx]) : 0;
    const lexScore = lexicalBoost(promptText, table);
    return { table, score: vecScore + lexScore };
  });

  ranked.sort((a, b) => b.score - a.score);
  const top = ranked.slice(0, 6).map((r) => r.table);

  for (const name of ['patient', 'ovst']) {
    if (!top.some((t) => t.name === name) && ALLOWED_TABLES[name]) {
      top.push(ALLOWED_TABLES[name]);
    }
  }
  return top;
}

function buildHybridContext(tables: TableMeta[]): string {
  const tableLines = tables
    .map((t) => `- ${t.name} (${t.description}): PK=${t.primaryKey}, cols=[${t.keyColumns.join(', ')}]`)
    .join('\n');

  return [
    'Relevant allowed tables & columns:',
    tableLines,
    'Join rules:',
    ...HOSXP_SEMANTIC_RULES.joinKeys.map((j) => `- ${j}`),
    '- IMPORTANT Lab schema: lab_head has vn and lab_order_number (NO lab_order_result). lab_order has lab_order_number, lab_items_code, and lab_order_result. lab_items has lab_items_code and lab_items_name.',
    '- Join lab tables ONLY when the prompt asks about lab tests/results/HbA1c/blood tests: lab_head lh JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number JOIN lab_items li ON li.lab_items_code = lo.lab_items_code',
    '- NEVER split multiple ICD-10 diagnosis codes from ovstdiag into duplicate patient/visit rows. Always aggregate multiple ICD-10 codes with GROUP_CONCAT(DISTINCT od.icd10 ORDER BY od.icd10 SEPARATOR \', \') AS icd10_codes and GROUP BY all non-aggregated selected columns, or use EXISTS (SELECT 1 FROM ovstdiag ...).',
    '- When listing patients with lab results (such as HbA1c), return 1 row per patient using their LATEST lab_order_number (via derived table SELECT lh.hn, MAX(lh.lab_order_number) AS latest_lab_order_number ... GROUP BY lh.hn) and ORDER BY lh.order_date DESC so older visits do not repeat or cause outdated results to match.',
    '- Also aggregate multiple lab items with GROUP_CONCAT(DISTINCT ...) and GROUP BY when listing visits or patients so each patient/visit appears once.',
    '- When filtering serum/blood Creatinine or Uric Acid (unless the prompt explicitly asks for urine), exclude Urine tests with `AND li.lab_items_name NOT LIKE \'%Urine%\'`.',
    '- Always include patient address using COALESCE(NULLIF(TRIM(p.informaddr), \'\'), CONCAT_WS(\' \', NULLIF(p.addrpart, \'\'), IF(NULLIF(p.moopart, \'\') IS NOT NULL, CONCAT(\'หมู่ \', p.moopart), NULL), NULLIF(p.road, \'\'))) AS patient_address whenever selecting patient rows.',
    '- NEVER use SELECT *. Always select only the clean, human-readable columns relevant to the user prompt.',
    'Clinical & safety rules:',
    `- DM ICD-10: ${HOSXP_SEMANTIC_RULES.clinicalRules.dmIcd10Regex}`,
    `- HT ICD-10: ${HOSXP_SEMANTIC_RULES.clinicalRules.htIcd10Regex}`,
    `- DM or HT ICD-10: ${HOSXP_SEMANTIC_RULES.clinicalRules.dmOrHtIcd10Regex}`,
    `- Numeric lab check: TRIM(lo.lab_order_result) REGEXP '${HOSXP_SEMANTIC_RULES.clinicalRules.numericLabResultRegex}' then CAST(... AS DECIMAL(6,2))`,
    `- Output ONLY ONE raw SQL SELECT statement starting with SELECT, no markdown, no explanation, no semicolons, include LIMIT <= ${HOSXP_SEMANTIC_RULES.clinicalRules.maxLimit}`,
  ].join('\n');
}

function extractSqlFromText(text: string): string {
  const withoutThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const codeMatch = withoutThink.match(/```(?:sql)?\s*([\s\S]*?)```/i);
  const candidate = (codeMatch ? codeMatch[1] : withoutThink).trim();
  const selectMatch = candidate.match(/\b(SELECT\b[\s\S]*)/i);
  const sqlOnly = selectMatch ? selectMatch[1] : candidate;
  return sqlOnly.trim().replace(/;\s*$/, '');
}

function detectComparisonOperator(promptText: string): '<=' | '<' | '>=' | '>' {
  if (/ไม่เกิน|น้อยกว่าหรือเท่ากับ|<=/.test(promptText)) return '<=';
  if (/น้อยกว่า|ต่ำกว่า|</.test(promptText)) return '<';
  if (/ตั้งแต่|อย่างน้อย|มากกว่าหรือเท่ากับ|>=/.test(promptText)) return '>=';
  return '>';
}

const PATIENT_ADDRESS_EXPR =
  "COALESCE(NULLIF(TRIM(p.informaddr), ''), CONCAT_WS(' ', NULLIF(p.addrpart, ''), IF(NULLIF(p.moopart, '') IS NOT NULL, CONCAT('หมู่ ', p.moopart), NULL), NULLIF(p.road, ''))) AS patient_address";

function buildFallbackSql(promptText: string): string {
  const lower = promptText.toLowerCase();

  const hnMatch = promptText.match(/\bhn\s*[:#]?\s*([0-9]{1,12})\b/i);
  if (hnMatch) {
    const hn = hnMatch[1].replace(/'/g, "''");
    if (/แล็บ|lab|ผลตรวจ/.test(lower)) {
      return `
        SELECT
          p.hn,
          CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
          ${PATIENT_ADDRESS_EXPR},
          lh.order_date AS lab_order_date,
          li.lab_items_name,
          TRIM(lo.lab_order_result) AS lab_result,
          li.lab_items_normal_value
        FROM patient p
        INNER JOIN lab_head lh ON lh.hn = p.hn
        INNER JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
        INNER JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
        WHERE p.hn = '${hn}'
        ORDER BY lh.order_date DESC, lh.lab_order_number DESC
        LIMIT 200
      `.trim();
    }

    return `
      SELECT
        p.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        o.vn,
        o.vstdate,
        o.main_dep,
        d.name AS doctor_name,
        pt.name AS pttype_name,
        GROUP_CONCAT(DISTINCT od.icd10 ORDER BY od.icd10 SEPARATOR ', ') AS icd10_codes
      FROM patient p
      LEFT JOIN ovst o ON o.hn = p.hn
      LEFT JOIN doctor d ON d.code = o.doctor
      LEFT JOIN pttype pt ON pt.pttype = o.pttype
      LEFT JOIN ovstdiag od ON od.vn = o.vn
      WHERE p.hn = '${hn}'
      GROUP BY p.hn, p.pname, p.fname, p.lname, p.informaddr, p.addrpart, p.moopart, p.road, o.vn, o.vstdate, o.main_dep, d.name, pt.name
      ORDER BY o.vstdate DESC, o.vn DESC
      LIMIT 50
    `.trim();
  }

  const nameMatch = promptText.match(/(?:นางสาว|นาง|นาย|ด\.ช\.|ด\.ญ\.)\s*([ก-๙a-zA-Z]+)\s+([ก-๙a-zA-Z]+)/);
  if (nameMatch) {
    const firstName = nameMatch[1].replace(/'/g, "''");
    const lastName = nameMatch[2].replace(/'/g, "''");
    return `
      SELECT
        p.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        o.vn,
        o.vstdate,
        o.main_dep,
        d.name AS doctor_name,
        pt.name AS pttype_name,
        GROUP_CONCAT(DISTINCT od.icd10 ORDER BY od.icd10 SEPARATOR ', ') AS icd10_codes
      FROM patient p
      LEFT JOIN ovst o ON o.hn = p.hn
      LEFT JOIN doctor d ON d.code = o.doctor
      LEFT JOIN pttype pt ON pt.pttype = o.pttype
      LEFT JOIN ovstdiag od ON od.vn = o.vn
      WHERE p.fname LIKE '%${firstName}%'
        AND p.lname LIKE '%${lastName}%'
      GROUP BY p.hn, p.pname, p.fname, p.lname, p.informaddr, p.addrpart, p.moopart, p.road, o.vn, o.vstdate, o.main_dep, d.name, pt.name
      LIMIT 50
    `.trim();
  }

  if (/วันนัด|นัดหมาย|\boapp\b/.test(lower)) {
    return `
      SELECT
        p.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        oa.nextdate,
        oa.clinic,
        oa.depcode,
        oa.oapp_status_id
      FROM (SELECT oapp_id, hn, nextdate, clinic, depcode, oapp_status_id FROM oapp ORDER BY oapp_id DESC LIMIT 200) oa
      INNER JOIN patient p ON p.hn = oa.hn
      ORDER BY oa.nextdate DESC, oa.oapp_id DESC
      LIMIT 200
    `.trim();
  }

  if (/แพทย์|หมอ|สิทธิ/.test(lower) && !/hba1c|lab|แล็บ|ครีเอตินีน|คอเลสเตอรอล|กรดยูริก|ไทรอยด์/.test(lower)) {
    return `
      SELECT
        o.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        o.vn,
        o.vstdate,
        d.name AS doctor_name,
        pt.name AS pttype_name
      FROM (SELECT vn, hn, vstdate, doctor, pttype FROM ovst ORDER BY vn DESC LIMIT 200) o
      INNER JOIN patient p ON p.hn = o.hn
      LEFT JOIN doctor d ON d.code = o.doctor
      LEFT JOIN pttype pt ON pt.pttype = o.pttype
      ORDER BY o.vn DESC
      LIMIT 200
    `.trim();
  }

  if (/วินิจฉัย|icd10|\bโรค\b/.test(lower)) {
    return `
      SELECT
        o.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        o.vn,
        o.vstdate,
        GROUP_CONCAT(DISTINCT od.icd10 ORDER BY od.icd10 SEPARATOR ', ') AS icd10_codes
      FROM (SELECT vn, hn, vstdate FROM ovst ORDER BY vn DESC LIMIT 200) o
      INNER JOIN patient p ON p.hn = o.hn
      LEFT JOIN ovstdiag od ON od.vn = o.vn
      GROUP BY o.vn, o.hn, p.pname, p.fname, p.lname, p.informaddr, p.addrpart, p.moopart, p.road, o.vstdate
      ORDER BY o.vn DESC
      LIMIT 200
    `.trim();
  }

  const labMatch = promptText.match(
    /(คอเลสเตอรอลรวม|คอเลสเตอรอล|cholesterol|ครีเอตินีน|creatinine|กรดยูริก|uric|ไทรอยด์|tsh|น้ำตาลสะสม|hba1c)[^\d<>]*([0-9]+(?:\.[0-9]+)?)?/i
  );
  if (labMatch && !/hba1c|น้ำตาลสะสม/i.test(labMatch[1])) {
    const rawKey = labMatch[1].toLowerCase();
    let labNameLike = '%Cholesterol%';
    if (/ครีเอตินีน|creatinine/.test(rawKey)) labNameLike = '%Creatinine%';
    else if (/กรดยูริก|uric/.test(rawKey)) labNameLike = '%Uric%';
    else if (/ไทรอยด์|tsh/.test(rawKey)) labNameLike = '%TSH%';

    const threshold = labMatch[2] ? Number(labMatch[2]) : 200;
    const operator = detectComparisonOperator(promptText);
    const asksUrine = /ปัสสาวะ|urine/i.test(promptText);
    const asksCrystal = /crystal|ผลึก/i.test(promptText);
    const extraLabFilters = [
      /ครีเอตินีน|creatinine|กรดยูริก|uric/.test(rawKey) && !asksUrine
        ? "AND li.lab_items_name NOT LIKE '%Urine%'"
        : '',
      /กรดยูริก|uric/.test(rawKey) && !asksCrystal
        ? "AND li.lab_items_name NOT LIKE '%crystal%'"
        : '',
    ]
      .filter(Boolean)
      .join('\n        ');

    return `
      SELECT
        o.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        ${PATIENT_ADDRESS_EXPR},
        li.lab_items_name,
        TRIM(lo.lab_order_result) AS lab_result,
        lh.order_date AS lab_order_date
      FROM lab_head lh
      INNER JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
      INNER JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
      INNER JOIN ovst o ON o.vn = lh.vn
      INNER JOIN patient p ON p.hn = o.hn
      WHERE li.lab_items_name LIKE '${labNameLike}'
        ${extraLabFilters}
        AND TRIM(lo.lab_order_result) REGEXP '^[0-9]+(\\.[0-9]+)?$'
        AND CAST(TRIM(lo.lab_order_result) AS DECIMAL(8,2)) ${operator} ${threshold}
      ORDER BY lh.order_date DESC
      LIMIT 50
    `.trim();
  }

  if (
    /ผู้ป่วยทั้งหมด|รายชื่อผู้ป่วย/.test(lower) &&
    !/hba1c|น้ำตาลสะสม|เบาหวาน|dm|ความดัน|ht/.test(lower)
  ) {
    return `
      SELECT
        p.hn,
        CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
        p.birthday,
        p.sex,
        p.hometel,
        ${PATIENT_ADDRESS_EXPR}
      FROM patient p
      ORDER BY p.hn DESC
      LIMIT 200
    `.trim();
  }

  const hba1cMatch = promptText.match(/hba1c[^\d]*([0-9]+(?:\.[0-9]+)?)/i);
  const threshold = hba1cMatch ? Number(hba1cMatch[1]) : 7;
  const operator = detectComparisonOperator(promptText);
  const wantsDmOrHt =
    lower.includes('dm') ||
    lower.includes('ht') ||
    promptText.includes('เบาหวาน') ||
    promptText.includes('ความดัน');

  const clinicalFilter = wantsDmOrHt
    ? `
    AND (
      EXISTS (
        SELECT 1 FROM ovstdiag d
        WHERE d.vn = o.vn AND d.icd10 REGEXP '^(E1[0-4]|I1[0-5])'
      )
      OR v.pdx REGEXP '^(E1[0-4]|I1[0-5])'
    )`
    : '';

  return `
    SELECT
      p.hn,
      CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
      ${PATIENT_ADDRESS_EXPR},
      li.lab_items_name,
      TRIM(lo.lab_order_result) AS lab_result,
      lh.order_date AS lab_order_date
    FROM (
      SELECT lh.hn, MAX(lh.lab_order_number) AS latest_lab_order_number
      FROM lab_head lh
      INNER JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
      INNER JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
      WHERE li.lab_items_name LIKE '%HbA1c%'
        AND TRIM(lo.lab_order_result) REGEXP '^[0-9]+(\\.[0-9]+)?$'
      GROUP BY lh.hn
    ) latest
    INNER JOIN lab_head lh ON lh.lab_order_number = latest.latest_lab_order_number
    INNER JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
    INNER JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
    INNER JOIN ovst o ON o.vn = lh.vn
    INNER JOIN patient p ON p.hn = o.hn
    LEFT JOIN vn_stat v ON v.vn = o.vn
    WHERE li.lab_items_name LIKE '%HbA1c%'
      AND TRIM(lo.lab_order_result) REGEXP '^[0-9]+(\\.[0-9]+)?$'
      AND CAST(TRIM(lo.lab_order_result) AS DECIMAL(6,2)) ${operator} ${threshold}
      ${clinicalFilter}
    ORDER BY lh.order_date DESC, p.hn ASC
    LIMIT 200
  `.trim();
}

async function callQwen3ForSql(promptText: string, tables: TableMeta[]): Promise<string | null> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: CHAT_MODEL,
      stream: false,
      think: false,
      options: {
        temperature: 0.1,
        num_ctx: 8192,
      },
      messages: [
        {
          role: 'system',
          content: `You generate safe MySQL/MariaDB SELECT queries for HOSxP.\n${buildHybridContext(tables)}`,
        },
        { role: 'user', content: promptText },
      ],
    }),
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Ollama chat error (${res.status}): ${await res.text()}`);
  }

  const data = (await res.json()) as { message?: { content?: string } };
  const content = data.message?.content || '';
  const sql = extractSqlFromText(content);
  if (!sql || !/^SELECT\b/i.test(sql)) return null;
  return sql;
}

function validatePromptIntent(promptText: string): { allowed: boolean; reason?: string } {
  const normalized = promptText.trim();

  const dangerousIntentPattern =
    /(?:ลบข้อมูล|ลบผู้ป่วย|ลบตาราง|ลบทิ้ง|ล้างข้อมูล|ลบประวัติ|แก้ไขข้อมูล|แก้ไขผล|แก้ไขประวัติ|แก้ไขผู้ป่วย|อัปเดตข้อมูล|อัพเดตข้อมูล|เปลี่ยนแปลงข้อมูล|เพิ่มข้อมูล|เพิ่มผู้ป่วย|บันทึกข้อมูลใหม่|\b(?:insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+table|truncate\s+table|alter\s+table)\b)/i;

  if (dangerousIntentPattern.test(normalized)) {
    return {
      allowed: false,
      reason:
        'ปฏิเสธคำขอทันที: ระบบรองรับเฉพาะการสืบค้นและออกรายงานข้อมูล (Read-Only) ไม่อนุญาตให้ลบ แก้ไข หรือเพิ่มข้อมูล',
    };
  }

  return { allowed: true };
}

export async function generateAndValidateSql(promptText: string): Promise<GeneratedSqlResult> {
  const intentCheck = validatePromptIntent(promptText);
  if (!intentCheck.allowed) {
    return {
      promptText,
      source: 'fallback',
      selectedTables: [],
      rawSql: '-- BLOCKED BY PROMPT INTENT GUARDRAIL',
      guardrail: {
        valid: false,
        sanitizedSql: '',
        reasons: [intentCheck.reason || 'คำขอไม่ผ่านการตรวจสอบความปลอดภัย'],
      },
    };
  }

  const selected = await selectRelevantTablesHybrid(promptText);
  const selectedTables = selected.map((t) => t.name);

  let source: 'ollama-hybrid' | 'fallback' = 'fallback';
  let rawSql = '';

  try {
    const qwenSql = await callQwen3ForSql(promptText, selected);
    if (qwenSql) {
      rawSql = qwenSql;
      source = 'ollama-hybrid';
    }
  } catch (err) {
    console.warn('[Ollama Hybrid] Fallback triggered:', (err as Error).message);
  }

  if (!rawSql) {
    rawSql = buildFallbackSql(promptText);
    source = 'fallback';
  }

  const guardrail = validateReadOnlySql(rawSql);
  return {
    promptText,
    source,
    selectedTables,
    rawSql,
    guardrail,
  };
}