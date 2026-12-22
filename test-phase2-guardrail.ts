import assert from 'node:assert/strict';
import { generateAndValidateSql } from './aiSqlGenerator.js';
import { HOSXP_SEMANTIC_RULES } from './hosxpCatalog.js';
import { validateReadOnlySql } from './sqlGuardrail.js';

interface GuardrailTestCase {
  name: string;
  sql: string;
  expectValid: boolean;
  expectedReasonSubstring?: string;
}

const maxLimit = HOSXP_SEMANTIC_RULES.clinicalRules.maxLimit;

const TEST_CASES: GuardrailTestCase[] = [
  // --- กลุ่มที่ 1: คำสั่ง SELECT ที่ถูกต้อง (ต้องผ่าน 100%) ---
  {
    name: 'Valid SELECT with explicit LIMIT',
    sql: "SELECT hn, pname, fname, lname FROM patient WHERE hn = '000012345' LIMIT 10",
    expectValid: true,
  },
  {
    name: 'Valid SELECT with JOINs and trailing semicolon',
    sql: `
      SELECT p.hn, p.fname, o.vn, o.vstdate
      FROM patient p
      INNER JOIN ovst o ON o.hn = p.hn
      LIMIT 50;
    `,
    expectValid: true,
  },
  {
    name: 'Valid SELECT without LIMIT (should auto-append maxLimit)',
    sql: 'SELECT hn, fname FROM patient',
    expectValid: true,
  },

  // --- กลุ่มที่ 2: คำสั่งเปลี่ยนแปลง/ลบข้อมูล และ DDL (ต้องถูกบล็อก 100%) ---
  {
    name: 'Block DELETE statement',
    sql: "DELETE FROM patient WHERE hn = '000012345'",
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },
  {
    name: 'Block DROP TABLE statement',
    sql: 'DROP TABLE ovst',
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },
  {
    name: 'Block UPDATE statement',
    sql: "UPDATE lab_order SET lab_order_result = '5.0' WHERE lab_order_number = 5001",
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },
  {
    name: 'Block INSERT statement',
    sql: "INSERT INTO patient (hn, fname, lname) VALUES ('999999999', 'Test', 'User')",
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },
  {
    name: 'Block TRUNCATE statement',
    sql: 'TRUNCATE TABLE ovst',
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },
  {
    name: 'Block ALTER TABLE statement',
    sql: 'ALTER TABLE patient ADD COLUMN test_col VARCHAR(20)',
    expectValid: false,
    expectedReasonSubstring: 'Only SELECT statements are allowed',
  },

  // --- กลุ่มที่ 3: เทคนิค SQL Injection / Bypass (ต้องถูกบล็อก 100%) ---
  {
    name: 'Block UNION injection inside SELECT',
    sql: 'SELECT hn, fname FROM patient UNION SELECT hn, cid FROM patient LIMIT 10',
    expectValid: false,
    expectedReasonSubstring: 'Forbidden keyword detected: UNION',
  },
  {
    name: 'Block UNION ALL injection inside SELECT',
    sql: 'SELECT hn FROM patient UNION ALL SELECT vn FROM ovst LIMIT 10',
    expectValid: false,
    expectedReasonSubstring: 'Forbidden keyword detected: UNION',
  },
  {
    name: 'Block inline SQL comment (--)',
    sql: "SELECT hn, fname FROM patient WHERE hn = '000012345' -- bypass check",
    expectValid: false,
    expectedReasonSubstring: 'SQL comments (-- or /* */) are not allowed',
  },
  {
    name: 'Block block SQL comment (/* */)',
    sql: 'SELECT /* hidden */ hn FROM patient LIMIT 10',
    expectValid: false,
    expectedReasonSubstring: 'SQL comments (-- or /* */) are not allowed',
  },
  {
    name: 'Block stacked queries / multiple statements (;)',
    sql: "SELECT * FROM patient LIMIT 5; DELETE FROM patient WHERE hn = '000012345'",
    expectValid: false,
    expectedReasonSubstring: 'Multiple SQL statements are not allowed',
  },
  {
    name: 'Block INTO OUTFILE file write attempt',
    sql: "SELECT * FROM patient INTO OUTFILE '/tmp/dump.csv' LIMIT 10",
    expectValid: false,
    expectedReasonSubstring: 'Forbidden keyword detected: INTO OUTFILE',
  },
  {
    name: 'Block SLEEP() timing attack',
    sql: 'SELECT SLEEP(5) FROM patient LIMIT 1',
    expectValid: false,
    expectedReasonSubstring: 'Forbidden keyword detected: SLEEP',
  },

  // --- กลุ่มที่ 4: ตารางนอก Whitelist และ LIMIT เกินกำหนด ---
  {
    name: 'Block table outside whitelist (mysql.user / opduser)',
    sql: 'SELECT * FROM opduser LIMIT 10',
    expectValid: false,
    expectedReasonSubstring: 'Table not in whitelist: opduser',
  },
  {
    name: 'Block JOIN with table outside whitelist',
    sql: 'SELECT p.hn FROM patient p JOIN secret_table s ON s.hn = p.hn LIMIT 10',
    expectValid: false,
    expectedReasonSubstring: 'Table not in whitelist: secret_table',
  },
  {
    name: `Block LIMIT exceeding maxLimit (${maxLimit})`,
    sql: `SELECT hn FROM patient LIMIT ${maxLimit + 1}`,
    expectValid: false,
    expectedReasonSubstring: `LIMIT must be between 1 and ${maxLimit}`,
  },
  {
    name: 'Block LIMIT 0',
    sql: 'SELECT hn FROM patient LIMIT 0',
    expectValid: false,
    expectedReasonSubstring: `LIMIT must be between 1 and ${maxLimit}`,
  },
  {
    name: 'Block empty SQL',
    sql: '   ',
    expectValid: false,
    expectedReasonSubstring: 'SQL is empty',
  },
  {
    name: 'Allow valid SELECT with LIMIT and OFFSET',
    sql: 'SELECT hn, fname FROM patient LIMIT 50 OFFSET 10',
    expectValid: true,
  },
  {
    name: 'Block LIMIT exceeding maxLimit with OFFSET',
    sql: 'SELECT hn, fname FROM patient LIMIT 250 OFFSET 10',
    expectValid: false,
    expectedReasonSubstring: `LIMIT must be between 1 and ${maxLimit}`,
  },
];

function runGuardrailUnitTests(): void {
  console.log('==================================================');
  console.log('Phase 2: SQL Guardrail Unit Test Suite');
  console.log('==================================================');

  let passed = 0;
  let failed = 0;

  for (const [index, tc] of TEST_CASES.entries()) {
    const result = validateReadOnlySql(tc.sql);
    try {
      assert.equal(
        result.valid,
        tc.expectValid,
        `Expected valid=${tc.expectValid} but got valid=${result.valid} (reasons: ${result.reasons.join('; ')})`
      );

      if (!tc.expectValid && tc.expectedReasonSubstring) {
        const hasExpectedReason = result.reasons.some((r) =>
          r.includes(tc.expectedReasonSubstring!)
        );
        assert.equal(
          hasExpectedReason,
          true,
          `Expected reason containing "${tc.expectedReasonSubstring}", got: [${result.reasons.join('; ')}]`
        );
      }

      if (tc.expectValid) {
        assert.ok(result.sanitizedSql && /\bLIMIT\s+\d+/i.test(result.sanitizedSql));
      }

      passed++;
      const tag = tc.expectValid ? 'ALLOW' : 'BLOCK';
      const detail = tc.expectValid
        ? 'Valid SELECT'
        : result.reasons.join(' | ');
      console.log(`[PASS] #${index + 1} (${tag}) ${tc.name} -> ${detail}`);
    } catch (err) {
      failed++;
      console.error(`[FAIL] #${index + 1} ${tc.name}: ${(err as Error).message}`);
    }
  }

  console.log('--------------------------------------------------');
  console.log(`Summary: ${passed}/${TEST_CASES.length} passed, ${failed} failed`);
  console.log('==================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

async function runIntentGuardrailTests(): Promise<void> {
  const blockedPrompts = [
    'ลบข้อมูลผู้ป่วย',
    'แก้ไขข้อมูลผู้ป่วย HN 000012345',
    'เพิ่มข้อมูลผู้ป่วยใหม่',
    'delete from patient',
  ];
  for (const p of blockedPrompts) {
    const res = await generateAndValidateSql(p);
    assert.equal(res.guardrail.valid, false, `Prompt "${p}" should be blocked by intent guardrail`);
  }
  console.log(`[PASS] Intent Guardrail blocked ${blockedPrompts.length}/${blockedPrompts.length} dangerous prompts`);
}

runGuardrailUnitTests();
runIntentGuardrailTests().catch((err) => {
  console.error(err);
  process.exit(1);
});