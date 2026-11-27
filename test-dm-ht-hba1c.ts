import mysql from 'mysql2/promise';

const sql = `
  SELECT
    o.hn,
    CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, ''), ' ', COALESCE(p.lname, '')) AS patient_name,
    COALESCE(v.age_y, TIMESTAMPDIFF(YEAR, p.birthday, o.vstdate)) AS age_y,
    CASE COALESCE(v.sex, p.sex)
      WHEN '1' THEN 'ชาย'
      WHEN '2' THEN 'หญิง'
      ELSE COALESCE(v.sex, p.sex, '')
    END AS sex,
    p.hometel,
    o.vstdate,
    pt.name AS pttype_name,
    COALESCE(
      NULLIF(v.pdx, ''),
      MAX(CASE WHEN d.diagtype = '1' THEN d.icd10 END)
    ) AS pdx,
    COALESCE(
      NULLIF(
        GROUP_CONCAT(
          DISTINCT CASE
            WHEN d.icd10 REGEXP '^(E1[0-4]|I1[0-5])' THEN d.icd10
          END
          ORDER BY d.diagtype, d.icd10 SEPARATOR ', '
        ),
        ''
      ),
      CASE WHEN v.pdx REGEXP '^(E1[0-4]|I1[0-5])' THEN v.pdx END
    ) AS dm_ht_icd10,
    li.lab_items_name,
    TRIM(lo.lab_order_result) AS lab_result,
    lh.order_date AS lab_order_date,
    MIN(ap.nextdate) AS next_appoint_date,
    doc.name AS doctor_name
  FROM lab_head lh
  INNER JOIN lab_order lo ON lo.lab_order_number = lh.lab_order_number
  INNER JOIN lab_items li ON li.lab_items_code = lo.lab_items_code
  INNER JOIN ovst o ON o.vn = lh.vn
  INNER JOIN patient p ON p.hn = o.hn
  LEFT JOIN vn_stat v ON v.vn = o.vn
  LEFT JOIN ovstdiag d ON d.vn = o.vn
  LEFT JOIN pttype pt ON pt.pttype = COALESCE(o.pttype, v.pttype)
  LEFT JOIN doctor doc ON doc.code = o.doctor
  LEFT JOIN oapp ap ON ap.hn = o.hn AND ap.nextdate >= o.vstdate
  WHERE li.lab_items_name LIKE '%HbA1c%'
    AND TRIM(lo.lab_order_result) REGEXP '^[0-9]+(\\.[0-9]+)?$'
    AND CAST(TRIM(lo.lab_order_result) AS DECIMAL(6,2)) > 7
    AND (
      EXISTS (
        SELECT 1 FROM ovstdiag d2
        WHERE d2.vn = o.vn AND d2.icd10 REGEXP '^(E1[0-4]|I1[0-5])'
      )
      OR v.pdx REGEXP '^(E1[0-4]|I1[0-5])'
    )
  GROUP BY
    lh.lab_order_number, o.hn, patient_name, age_y, sex, p.hometel,
    o.vstdate, pt.name, v.pdx, li.lab_items_name, lo.lab_order_result,
    lh.order_date, doc.name
  ORDER BY lh.order_date DESC, o.hn ASC
  LIMIT 200
`;

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'hosxp_readonly',
    password: process.env.DB_PASSWORD || 'hosxp1234',
    database: process.env.DB_NAME || 'hos_mock',
  });

  const start = performance.now();
  const [rows] = await conn.execute(sql);
  const elapsedMs = Math.round(performance.now() - start);

  console.log(`Rows: ${Array.isArray(rows) ? rows.length : 0} | Time: ${elapsedMs} ms`);
  console.table(rows);

  await conn.end();
}

main().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});