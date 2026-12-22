import { HOSXP_SEMANTIC_RULES } from './hosxpCatalog.js';

export interface GuardrailResult {
  valid: boolean;
  sanitizedSql?: string;
  reasons: string[];
}

const FORBIDDEN_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'CREATE',
  'GRANT',
  'REVOKE',
  'REPLACE',
  'CALL',
  'EXEC',
  'EXECUTE',
  'INTO OUTFILE',
  'INTO DUMPFILE',
  'LOAD_FILE',
  'BENCHMARK',
  'SLEEP',
  'UNION',
];

function stripSqlComments(sql: string): string {
  return sql
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function extractReferencedTables(cleanSql: string): string[] {
  const matches = new Set<string>();
  const regex = /\b(?:FROM|JOIN)\s+`?([a-zA-Z0-9_]+)`?/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleanSql)) !== null) {
    matches.add(match[1].toLowerCase());
  }
  return Array.from(matches);
}

export function validateReadOnlySql(rawSql: string): GuardrailResult {
  const reasons: string[] = [];

  if (!rawSql || typeof rawSql !== 'string' || !rawSql.trim()) {
    return { valid: false, reasons: ['SQL is empty'] };
  }

  // บล็อก comment ที่อาจใช้ซ่อนคำสั่ง
  if (/--|\/\*/.test(rawSql)) {
    reasons.push('SQL comments (-- or /* */) are not allowed');
  }

  const noCommentSql = stripSqlComments(rawSql).trim();

  // อนุญาต semicolon ได้เฉพาะตัวสุดท้ายตัวเดียว เพื่อกัน multiple statements
  const withoutTrailingSemi = noCommentSql.replace(/;\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    reasons.push('Multiple SQL statements are not allowed');
  }

  const normalizedUpper = withoutTrailingSemi.replace(/\s+/g, ' ').trim().toUpperCase();

  if (!/^SELECT\b/.test(normalizedUpper)) {
    reasons.push('Only SELECT statements are allowed');
  }

  for (const kw of FORBIDDEN_KEYWORDS) {
    const pattern = new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (pattern.test(withoutTrailingSemi)) {
      reasons.push(`Forbidden keyword detected: ${kw}`);
    }
  }

  const referencedTables = extractReferencedTables(withoutTrailingSemi);
  const allowedSet = new Set(HOSXP_SEMANTIC_RULES.allowedTableNames.map((t) => t.toLowerCase()));

  if (referencedTables.length === 0) {
    reasons.push('No valid FROM/JOIN table found');
  } else {
    for (const tbl of referencedTables) {
      if (!allowedSet.has(tbl)) {
        reasons.push(`Table not in whitelist: ${tbl}`);
      }
    }
  }

  // ตรวจและบังคับ LIMIT ไม่เกินเพดานสูงสุด (รองรับ LIMIT n, LIMIT offset, n และ LIMIT n OFFSET offset)
  const maxLimit = HOSXP_SEMANTIC_RULES.clinicalRules.maxLimit;
  const limitMatch = withoutTrailingSemi.match(
    /\bLIMIT\s+(\d+)(?:\s*,\s*(\d+)|\s+OFFSET\s+\d+)?\s*$/i
  );
  let finalSql = withoutTrailingSemi;

  if (!limitMatch) {
    finalSql = `${withoutTrailingSemi}\nLIMIT ${maxLimit}`;
  } else {
    const requestedLimit = limitMatch[2] ? Number(limitMatch[2]) : Number(limitMatch[1]);
    if (requestedLimit <= 0 || requestedLimit > maxLimit) {
      reasons.push(`LIMIT must be between 1 and ${maxLimit}`);
    }
  }

  if (reasons.length > 0) {
    return { valid: false, reasons };
  }

  return {
    valid: true,
    sanitizedSql: finalSql,
    reasons: [],
  };
}