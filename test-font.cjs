const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");

const fonts = [
  { name: "tahoma", path: "C:\\Windows\\Fonts\\tahoma.ttf" },
  { name: "LeelawUI", path: "C:\\Windows\\Fonts\\LeelawUI.ttf" },
  { name: "NotoSansThai-bundled", path: path.join(__dirname, "fonts", "NotoSansThai-Regular.ttf") },
];

for (const f of fonts) {
  if (!fs.existsSync(f.path)) { console.log(f.name, "NOT FOUND"); continue; }
  try {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const outPath = path.join(__dirname, "exports", `test_${f.name}.pdf`);
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);
    doc.font(f.path);
    doc.fontSize(16).text("ทดสอบภาษาไทย - " + f.name);
    doc.fontSize(14).text("รายงานข้อมูลผู้ป่วยจากระบบ HOSxP (Local AI)");
    doc.fontSize(12).text("นางคล้าย ฤทธิ์ศรีบุญ - 32 หมู่ 15 ต.ตองโขบ อ.โคกศรีสุพรรณ จ.สกลนคร");
    doc.end();
    stream.on("finish", () => console.log(f.name, "OK ->", outPath));
    stream.on("error", (e) => console.log(f.name, "STREAM ERROR:", e.message));
  } catch (e) {
    console.log(f.name, "ERROR:", e.message);
  }
}
