import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

export interface ExportMetadata {
  reportTitle: string;
  promptText: string;
  generatedSql: string;
  generatedAt?: Date;
}

export interface ExportedFiles {
  csvPath: string;
  xlsxPath: string;
  docxPath: string;
  pdfPath: string;
}

const BANGKOK_TZ = 'Asia/Bangkok';

function getBangkokDateParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return map;
}

function formatDateValue(val: unknown): string | number | boolean {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    const p = getBangkokDateParts(val);
    return `${p.year}-${p.month}-${p.day}`;
  }
  if (typeof val === 'object') {
    return JSON.stringify(val);
  }
  return val as string | number | boolean;
}

function formatThaiTimestamp(date: Date): string {
  return date.toLocaleString('th-TH', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function buildFileTimestamp(date: Date): string {
  const p = getBangkokDateParts(date);
  return `${p.year}${p.month}${p.day}_${p.hour}${p.minute}${p.second}`;
}

/**
 * 1. ส่งออกเป็นไฟล์ .CSV
 */
export async function exportToCsv(
  rows: Record<string, unknown>[],
  outputPath: string
): Promise<string> {
  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['message'];
  const dataRows = rows.length > 0 ? rows : [{ message: 'ไม่พบข้อมูลตามเงื่อนไขที่ระบุ' }];

  const escapeCsv = (value: unknown): string => {
    const str = String(formatDateValue(value));
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCsv).join(','),
    ...dataRows.map((row) => headers.map((h) => escapeCsv(row[h])).join(',')),
  ];

  const csvContent = '\uFEFF' + lines.join('\r\n');
  await fs.writeFile(outputPath, csvContent, 'utf8');
  return outputPath;
}

/**
 * 2. ส่งออกเป็นไฟล์ .XLSX
 */
export async function exportToXlsx(
  rows: Record<string, unknown>[],
  meta: ExportMetadata,
  outputPath: string
): Promise<string> {
  const exportedAt = meta.generatedAt ?? new Date();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HOSxP Local AI Reporting';
  workbook.created = exportedAt;

  const dataSheet = workbook.addWorksheet('รายงานข้อมูล', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['สถานะข้อมูล'];
  const dataRows = rows.length > 0 ? rows : [{ สถานะข้อมูล: 'ไม่พบข้อมูลตามเงื่อนไขที่ระบุ' }];
  const generatedTime = formatThaiTimestamp(exportedAt);

  dataSheet.mergeCells(1, 1, 1, Math.max(headers.length, 3));
  const titleCell = dataSheet.getCell('A1');
  titleCell.value = meta.reportTitle;
  titleCell.font = { name: 'TH Sarabun New', size: 18, bold: true, color: { argb: 'FF1B365D' } };

  dataSheet.mergeCells(2, 1, 2, Math.max(headers.length, 3));
  const subCell = dataSheet.getCell('A2');
  subCell.value = `คำขอรายงาน: ${meta.promptText} | สร้างเมื่อ: ${generatedTime} | จำนวนทั้งหมด: ${rows.length} รายการ`;
  subCell.font = { name: 'TH Sarabun New', size: 14, italic: true, color: { argb: 'FF4A5568' } };

  const headerRow = dataSheet.getRow(4);
  headers.forEach((header, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = header;
    cell.font = { name: 'TH Sarabun New', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E4E79' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  headerRow.height = 26;

  dataRows.forEach((rowObj, rIdx) => {
    const excelRow = dataSheet.getRow(5 + rIdx);
    headers.forEach((h, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      cell.value = formatDateValue(rowObj[h]);
      cell.font = { name: 'TH Sarabun New', size: 14 };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      if (rIdx % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
    excelRow.height = 22;
  });

  headers.forEach((h, idx) => {
    const col = dataSheet.getColumn(idx + 1);
    let maxLen = h.length + 4;
    dataRows.forEach((r) => {
      const len = String(formatDateValue(r[h])).length + 4;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(Math.max(maxLen, 14), 45);
  });

  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}

/**
 * 3. ส่งออกเป็นไฟล์ .DOCX (ไม่มีส่วนท้าย SQL Audit Trail)
 */
export async function exportToDocx(
  rows: Record<string, unknown>[],
  meta: ExportMetadata,
  outputPath: string
): Promise<string> {
  const exportedAt = meta.generatedAt ?? new Date();
  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['สถานะข้อมูล'];
  const dataRows = rows.length > 0 ? rows : [{ สถานะข้อมูล: 'ไม่พบข้อมูลตามเงื่อนไขที่ระบุ' }];
  const generatedTime = formatThaiTimestamp(exportedAt);

  const tableBorder = {
    style: BorderStyle.SINGLE,
    size: 4,
    color: 'CBD5E1',
  };

  const headerCells = headers.map(
    (h) =>
      new TableCell({
        shading: { fill: '1E4E79', type: ShadingType.CLEAR },
        margins: { top: 100, bottom: 100, left: 120, right: 120 },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                text: h,
                bold: true,
                color: 'FFFFFF',
                font: 'TH Sarabun New',
                size: 28,
              }),
            ],
          }),
        ],
      })
  );

  const bodyRows = dataRows.map(
    (rowObj, rIdx) =>
      new TableRow({
        children: headers.map(
          (h) =>
            new TableCell({
              shading:
                rIdx % 2 === 1
                  ? { fill: 'F8FAFC', type: ShadingType.CLEAR }
                  : undefined,
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: String(formatDateValue(rowObj[h])),
                      font: 'TH Sarabun New',
                      size: 26,
                    }),
                  ],
                }),
              ],
            })
        ),
      })
  );

  const reportTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: tableBorder,
      bottom: tableBorder,
      left: tableBorder,
      right: tableBorder,
      insideHorizontal: tableBorder,
      insideVertical: tableBorder,
    },
    rows: [new TableRow({ tableHeader: true, children: headerCells }), ...bodyRows],
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: meta.reportTitle,
                bold: true,
                font: 'TH Sarabun New',
                size: 36,
                color: '1B365D',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: `คำขอรายงาน: ${meta.promptText}`,
                font: 'TH Sarabun New',
                size: 28,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: `วันที่ออกรายงาน: ${generatedTime} | จำนวนทั้งหมด: ${rows.length} รายการ`,
                font: 'TH Sarabun New',
                size: 26,
                color: '475569',
              }),
            ],
          }),
          reportTable,
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  await fs.writeFile(outputPath, buffer);
  return outputPath;
}

/**
 * คำนวณความกว้างคอลัมน์ใน PDF ตามความยาวเนื้อหาจริง
 */
function computePdfColumnWidths(
  doc: PDFKit.PDFDocument,
  headers: string[],
  dataRows: Record<string, unknown>[],
  usableWidth: number,
  cellPadX: number
): number[] {
  const colCount = Math.max(headers.length, 1);
  const minColWidth = Math.min(48, usableWidth / colCount);
  const maxDesiredWidth = Math.max(minColWidth, usableWidth * 0.42);
  const sampleRows = dataRows.slice(0, 100);

  const desired = headers.map((h) => {
    let maxW = doc.widthOfString(String(h)) + cellPadX * 2 + 6;
    for (const row of sampleRows) {
      const valStr = String(formatDateValue(row[h]));
      const w = doc.widthOfString(valStr) + cellPadX * 2 + 6;
      if (w > maxW) maxW = w;
    }
    return Math.min(Math.max(maxW, minColWidth), maxDesiredWidth);
  });

  const totalDesired = desired.reduce((a, b) => a + b, 0);
  if (totalDesired <= 0) {
    return headers.map(() => usableWidth / colCount);
  }

  if (totalDesired <= usableWidth) {
    const extra = usableWidth - totalDesired;
    return desired.map((w) => w + (extra * w) / totalDesired);
  }

  // Scale down flexible portion above minColWidth so narrow columns stay intact
  const flexWidths = desired.map((w) => Math.max(0, w - minColWidth));
  const totalFlex = flexWidths.reduce((a, b) => a + b, 0);
  const availableFlex = Math.max(0, usableWidth - minColWidth * colCount);

  if (totalFlex <= 0) {
    return headers.map(() => usableWidth / colCount);
  }

  return flexWidths.map((fw) => minColWidth + (availableFlex * fw) / totalFlex);
}

/**
 * 4. ส่งออกเป็นไฟล์ .PDF ด้วย pdfkit (รองรับฟอนต์ภาษาไทยบน Windows)
 */
export async function exportToPdf(
  rows: Record<string, unknown>[],
  meta: ExportMetadata,
  outputPath: string
): Promise<string> {
  const exportedAt = meta.generatedAt ?? new Date();
  const bundledLeelawUI = path.join(__dirname, 'fonts', 'LeelawUI.ttf');
  const winFontsDir = 'C:\\Windows\\Fonts';
  const sysSarabun = path.join(winFontsDir, 'THSarabunNew.ttf');
  const sysLeelawUI = path.join(winFontsDir, 'LeelawUI.ttf');
  const sysTahoma = path.join(winFontsDir, 'tahoma.ttf');
  const fontCandidates = [bundledLeelawUI, sysSarabun, sysLeelawUI, sysTahoma];
  const fontPath = fontCandidates.find((f) => fsSync.existsSync(f)) || '';
  const baseSize = fontPath.includes('Sarabun') ? 15 : 11;

  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['สถานะข้อมูล'];
  const dataRows = rows.length > 0 ? rows : [{ สถานะข้อมูล: 'ไม่พบข้อมูลตามเงื่อนไขที่ระบุ' }];
  const generatedTime = formatThaiTimestamp(exportedAt);

  // Use landscape automatically when there are 4+ columns or long text values
  const hasLongContent = dataRows.slice(0, 30).some((r) =>
    headers.some((h) => String(formatDateValue(r[h])).length > 25)
  );
  const useLandscape = headers.length >= 4 || hasLongContent;

  const doc = new PDFDocument({
    size: 'A4',
    layout: useLandscape ? 'landscape' : 'portrait',
    margin: 32,
  });

  if (fontPath && fsSync.existsSync(fontPath)) {
    console.log('[PDF] Using font:', fontPath);
    doc.font(fontPath);
  } else {
    console.warn('[PDF] WARNING: No Thai font found! PDF will have garbled text.');
  }

  doc.fontSize(baseSize + 6).fillColor('#1B365D').text(meta.reportTitle);
  doc.moveDown(0.3);
  doc.fontSize(baseSize + 1).fillColor('#111827').text(`คำขอรายงาน: ${meta.promptText}`);
  doc.fontSize(baseSize).fillColor('#475569').text(
    `วันที่ออกรายงาน: ${generatedTime} | จำนวนทั้งหมด: ${rows.length} รายการ`
  );
  doc.moveDown(0.8);

  const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const cellPadX = 5;
  const cellPadY = 5;
  doc.fontSize(baseSize);

  // Measure desired width per column from headers and row values
  const colWidths = computePdfColumnWidths(doc, headers, dataRows, usableWidth, cellPadX);
  const colOffsets: number[] = [];
  let accX = doc.page.margins.left;
  for (const w of colWidths) {
    colOffsets.push(accX);
    accX += w;
  }

  const drawTableHeader = (startY: number): number => {
    doc.fontSize(baseSize);
    const headerHeights = headers.map((h, i) =>
      doc.heightOfString(String(h), { width: Math.max(colWidths[i] - cellPadX * 2, 12) })
    );
    const headerHeight = Math.max(...headerHeights, baseSize) + cellPadY * 2;

    doc.rect(doc.page.margins.left, startY, usableWidth, headerHeight).fill('#1E4E79');
    doc.fillColor('#FFFFFF');
    headers.forEach((h, i) => {
      doc.text(String(h), colOffsets[i] + cellPadX, startY + cellPadY, {
        width: Math.max(colWidths[i] - cellPadX * 2, 12),
      });
    });
    return startY + headerHeight;
  };

  let y = drawTableHeader(doc.y);

  dataRows.forEach((rowObj, rIdx) => {
    doc.fontSize(baseSize);
    const cellTexts = headers.map((h) => String(formatDateValue(rowObj[h])));
    const cellHeights = cellTexts.map((txt, i) =>
      doc.heightOfString(txt || ' ', { width: Math.max(colWidths[i] - cellPadX * 2, 12) })
    );
    const dynamicRowHeight = Math.max(...cellHeights, baseSize) + cellPadY * 2;

    if (y + dynamicRowHeight > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      y = drawTableHeader(doc.page.margins.top);
    }

    const xStart = doc.page.margins.left;
    if (rIdx % 2 === 1) {
      doc.rect(xStart, y, usableWidth, dynamicRowHeight).fill('#F8FAFC');
    }

    // Draw outer row box and vertical column dividers
    doc.rect(xStart, y, usableWidth, dynamicRowHeight).stroke('#CBD5E1');
    for (let i = 1; i < colOffsets.length; i++) {
      doc
        .moveTo(colOffsets[i], y)
        .lineTo(colOffsets[i], y + dynamicRowHeight)
        .stroke('#E2E8F0');
    }

    doc.fontSize(baseSize).fillColor('#111827');
    cellTexts.forEach((txt, i) => {
      doc.text(txt, colOffsets[i] + cellPadX, y + cellPadY, {
        width: Math.max(colWidths[i] - cellPadX * 2, 12),
      });
    });
    y += dynamicRowHeight;
  });

  await new Promise<void>((resolve, reject) => {
    const stream = fsSync.createWriteStream(outputPath);
    doc.pipe(stream);
    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', (err) => reject(err));
  });

  return outputPath;
}

/**
 * 5. ส่งออกครบทั้ง 4 รูปแบบในคราวเดียว (CSV, XLSX, DOCX, PDF)
 */
export async function exportReportAllFormats(
  rows: Record<string, unknown>[],
  meta: ExportMetadata,
  outputDir: string
): Promise<ExportedFiles> {
  await fs.mkdir(outputDir, { recursive: true });
  const exportedAt = meta.generatedAt ?? new Date();
  const syncedMeta: ExportMetadata = { ...meta, generatedAt: exportedAt };
  const stamp = buildFileTimestamp(exportedAt);
  const baseName = `hosxp_ai_report_${stamp}`;

  const csvPath = path.join(outputDir, `${baseName}.csv`);
  const xlsxPath = path.join(outputDir, `${baseName}.xlsx`);
  const docxPath = path.join(outputDir, `${baseName}.docx`);
  const pdfPath = path.join(outputDir, `${baseName}.pdf`);

  await Promise.all([
    exportToCsv(rows, csvPath),
    exportToXlsx(rows, syncedMeta, xlsxPath),
    exportToDocx(rows, syncedMeta, docxPath),
    exportToPdf(rows, syncedMeta, pdfPath),
  ]);

  return { csvPath, xlsxPath, docxPath, pdfPath };
}