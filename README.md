# คู่มือการใช้งานระบบออกรายงาน HOSxP อัจฉริยะ (Local AI)

ระบบเว็บแอปพลิเคชันสำหรับสืบค้นข้อมูลและออกรายงานจากฐานข้อมูล **HOSxP (MySQL/MariaDB)** ด้วยคำขอภาษาไทยผ่าน **Local AI Server ภายในหน่วยงาน (Qwen3 + BGE-M3)** โดยทำงานแบบ **Read-Only** ภายใต้การตรวจสอบความปลอดภัยของ **SQL Guardrail** และรองรับการส่งออกรายงานทั้ง `.XLSX`, `.DOCX`, `.PDF` และ `.CSV`

---

## ภาพรวมการทำงานของระบบ

```
ผู้ใช้พิมพ์คำขอภาษาไทย
        │
        ▼
[1] ตรวจเจตนา (Intent Guardrail) ──► ถ้าสั่งลบ/แก้ไข/เพิ่มข้อมูล ──► ปฏิเสธทันที
        │ (ผ่าน)
        ▼
[2] ค้นหาใน Template Cache ──► ถ้าตรงกับที่บันทึกไว้ ──► ใช้ SQL เดิมทันที (template-cache)
        │ (ไม่พบ)
        ▼
[3] Hybrid AI (BGE-M3 เลือกตาราง + Qwen3 สร้าง SQL) ──► (หาก AI ขัดข้อง ใช้ Fallback SQL)
        │
        ▼
[4] SQL Guardrail (SELECT-only, Whitelist 10 ตาราง, บล็อกคำสั่งอันตราย, LIMIT <= 200)
        │ (ผ่าน)
        ▼
[5] สืบค้นฐานข้อมูล HOSxP ──► แสดงผลบนหน้าเว็บ / ส่งออก XLSX, DOCX, PDF, CSV
```

---

## ส่วนที่ 1: คู่มือสำหรับผู้ใช้งาน (User Guide)

### 1.1 การเข้าใช้งานระบบ
1. เปิดเว็บเบราว์เซอร์ (เช่น Chrome, Edge)
2. เข้าไปยัง URL ของระบบ (ค่าเริ่มต้นบนเครื่องที่รันคือ `http://localhost:3000` หรือใช้ IP/Port ที่ทีม IT กำหนดให้)
3. หน้าจอหลักจะแสดงข้อความ **"ระบบออกรายงาน HOSxP อัจฉริยะ (Local AI)"** พร้อมช่องพิมพ์คำขอรายงาน

### 1.2 การสร้างรายงานด้วยภาษาไทย
1. พิมพ์สิ่งที่ต้องการค้นหาในช่อง **"ระบุรายงานที่ต้องการค้นหา"** (หรือกดปุ่มตัวอย่างคำขอในส่วน **"ตัวอย่างคำขอ (คลิกเพื่อใส่ข้อความ)"**) เช่น:
   - `ขอรายชื่อผู้ป่วยเบาหวานความดัน ที่มีผล HbA1c เกิน 7`
   - `ขอรายชื่อผู้ป่วยเบาหวานความดัน ที่มีผล HbA1c ไม่เกิน 7`
   - `ขอรายชื่อผู้ป่วยทั้งหมดในระบบ`
   - `ขอดูข้อมูลการมารับบริการของ HN 000067890`
   - `ขอดูผลตรวจแล็บทั้งหมดของ HN 000012345`
   - `ขอดูรหัสการวินิจฉัยโรคของผู้ป่วยทั้งหมด`
   - `ขอดูรายชื่อวันนัดของผู้ป่วยในระบบ`
   - `ขอดูรายชื่อแพทย์และสิทธิการรักษาของผู้ป่วย`
2. กดปุ่ม **"สร้างรายงาน"** หรือกดปุ่ม **Enter** *(หากต้องการให้ AI คิดคำสั่ง SQL ใหม่โดยไม่ดึงจาก Template Cache ให้ติ๊กช่อง **"ให้ AI สร้างใหม่ (ข้าม Template Cache)"** ก่อนกดสร้างรายงาน)*
3. มุมขวาบนของหน้าจอจะแสดงสถานะการเชื่อมต่อระบบ (**HOSxP + Local AI พร้อมใช้งาน**) และปุ่ม **"ตั้งค่า API Key"** (ใช้กรณีผู้ดูแลระบบเปิดใช้งาน `API_ACCESS_KEY`)
3. รอระบบประมวลผลสักครู่ (ขณะรอจะแสดงกล่องสถานะ **"กำลังประมวลผลคำขอรายงาน..."**)

### 1.3 การตรวจสอบผลลัพธ์และเลือกคอลัมน์
เมื่อประมวลผลสำเร็จ หน้าจอจะแสดง 2 ส่วนหลัก:
- **คำสั่ง SQL ที่สร้างและผ่าน Guardrail แล้ว**: แสดงโค้ด SQL ที่ใช้ดึงข้อมูลจริง พร้อมป้ายกำกับ:
  - `Engine`: แหล่งที่มาของคำสั่ง SQL ได้แก่ `template-cache` (ดึงจาก Template ที่บันทึกไว้), `ollama-hybrid` (AI สร้างให้ใหม่) หรือ `fallback` (รูปแบบสำรอง)
  - `เวลา`: ระยะเวลาในการประมวลผล (ms)
  - `จำนวนรายการ`: เช่น `พบข้อมูล ... รายการ`
- **เลือกคอลัมน์ที่ต้องการแสดงและส่งออก**:
  - สามารถติ๊กเปิด/ปิดชื่อคอลัมน์ที่ต้องการได้ ตาราง Preview และไฟล์ที่ Export จะเปลี่ยนตามคอลัมน์ที่เลือกทันที
  - มีปุ่มช่วยลัด **"เลือกทั้งหมด"** และ **"ล้างการเลือก"**

### 1.4 การส่งออกรายงาน (Export)
หลังจากเลือกคอลัมน์ที่ต้องการแล้ว สามารถกดปุ่มมุมขวาบนของตารางเพื่อดาวน์โหลดไฟล์ได้ 4 รูปแบบ:
- **Export .XLSX**: ไฟล์ Excel มีการจัดหัวตาราง สลับสีแถว และปรับความกว้างคอลัมน์อัตโนมัติ
- **Export .DOCX**: ไฟล์ Microsoft Word รูปแบบตาราง พร้อมหัวเรื่องและวันที่ออกรายงาน
- **Export .PDF**: ไฟล์ PDF รองรับฟอนต์ภาษาไทย และสลับเป็นแนวนอน (Landscape) อัตโนมัติเมื่อมี 4 คอลัมน์ขึ้นไปหรือมีข้อความยาว
- **Export .CSV**: ไฟล์ CSV เข้ารหัส UTF-8 พร้อม BOM เพื่อให้เปิดใน Excel แล้วภาษาไทยไม่เพี้ยน

### 1.5 การบันทึกและเรียกใช้ Template ซ้ำ
- **บันทึก Template**: เมื่อได้รายงานและ SQL ที่ถูกต้องแล้ว กดปุ่ม **"บันทึกเป็น Template"** เพื่อให้ครั้งถัดไปที่พิมพ์คำขอเดิม ระบบดึง SQL จาก Cache ไปรันทันทีโดยไม่ต้องรอ AI คิดใหม่
- **เรียกใช้ / ลบ Template**: ดูได้ในกล่อง **"Template ที่บันทึกไว้ (เรียกใช้ซ้ำทันที)"** ด้านล่างซ้าย (กด **"รีเฟรช"** เพื่ออัปเดตรายการล่าสุด)
- **ตรวจสอบประวัติการใช้งาน**: ดูได้ในกล่อง **"บันทึก Log การใช้งานล่าสุด"** ด้านล่างขวา ซึ่งบันทึกแหล่งที่มา เวลาที่ใช้ และจำนวนแถวของทุกคำขอ

### 1.6 ข้อจำกัดและข้อควรระวังสำหรับผู้ใช้งาน
- ระบบเป็นแบบ **อ่านข้อมูลอย่างเดียว (Read-Only)** ไม่อนุญาตให้พิมพ์คำขอเพื่อลบ แก้ไข หรือเพิ่มข้อมูลในฐานข้อมูล
- ผลลัพธ์แต่ละครั้งถูกจำกัดไม่เกิน **200 แถว** (`LIMIT 200`) เพื่อป้องกันภาระต่อฐานข้อมูล HOSxP

---

## ส่วนที่ 2: คู่มือสำหรับผู้ดูแลระบบ / ทีม IT (Admin & Deployment Guide)

### 2.1 โครงสร้างไฟล์ในโปรเจกต์
| ไฟล์ / โฟลเดอร์ | หน้าที่ |
| --- | --- |
| `server.ts` | Express Web Server, API endpoints (`/api/health`, `/api/query`, `/api/export`, `/api/templates`, `/api/logs`), API Key Auth และ PDPA Masking |
| `config.ts` | โหลดค่าตั้งค่าจาก `.env` สำหรับ Local AI Server, MySQL/MariaDB และ Security |
| `aiSqlGenerator.ts` | Hybrid Table Selection (`bge-m3` + lexical boost), สร้าง SQL ด้วย `qwen3:4b-instruct` และ Fallback SQL |
| `hosxpCatalog.ts` | รายชื่อตาราง/คอลัมน์ที่อนุญาต (10 ตาราง), กฎการ JOIN และ Clinical Rules |
| `sqlGuardrail.ts` | ตรวจสอบความปลอดภัย SQL (SELECT-only, Whitelist, บล็อกคำสั่งอันตราย, บังคับ `LIMIT <= 200`) |
| `templateStore.ts` | จัดการ `data/templates.json` และ `data/query_logs.json` พร้อม Write Mutex กันข้อมูลชนกัน |
| `reportExporter.ts` | ส่งออกไฟล์ CSV, XLSX, DOCX และ PDF (รองรับฟอนต์ไทยใน `fonts/`) |
| `public/index.html` | หน้าเว็บ Frontend (HTML + Tailwind CDN) |
| `test-phase2-guardrail.ts` | ชุด Unit Test สำหรับตรวจสอบ `sqlGuardrail.ts` (23 เคส) |
| `test-store-and-export.ts` | ชุด Unit Test สำหรับตรวจสอบ `templateStore.ts` (Mutex/CRUD) และ `reportExporter.ts` (CSV/XLSX/DOCX/PDF) |

### 2.2 ความต้องการของระบบ (Prerequisites)
1. **Node.js** (รองรับ `tsx` และ `process.loadEnvFile` แนะนำ Node.js v20.12+ หรือ v22+)
2. **ฐานข้อมูล HOSxP (MySQL / MariaDB)** แนะนำให้ใช้บัญชีผู้ใช้ที่มีสิทธิ์ **SELECT เท่านั้น (Read-Only)**
3. **Local AI Server ภายในหน่วยงาน (เครื่องแม่ข่ายของพี่เลี้ยง/ทีมงาน)** ที่ให้บริการโมเดล:
   - Chat model: `qwen3:4b-instruct`
   - Embedding model: `bge-m3`

### 2.3 การติดตั้งและตั้งค่า `.env`
1. ติดตั้ง dependencies:
   ```powershell
   npm install
   ```
2. คัดลอกไฟล์ `.env.example` เป็น `.env` แล้วปรับค่าให้ตรงกับระบบของโรงพยาบาล:
   ```env
   OLLAMA_HOST=http://localhost:11434
   OLLAMA_CHAT_MODEL=qwen3:4b-instruct
   OLLAMA_EMBED_MODEL=bge-m3
   OLLAMA_TIMEOUT_MS=90000

   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=your_readonly_user
   DB_PASSWORD=your_password
   DB_NAME=hos

   # (ทางเลือก) ตั้งค่าเพื่อบังคับส่ง header x-api-key หรือ Authorization: Bearer สำหรับ /api/*
   # API_ACCESS_KEY=
   # (ทางเลือก) ตั้งเป็น true เพื่อปิดบังเลขบัตรประชาชน (cid) และเบอร์โทร (hometel/phone/tel)
   # MASK_PDPA=true
   ```
   *(หมายเหตุ: สามารถกำหนด `PORT=3000` เพิ่มในสภาพแวดล้อมได้หากต้องการเปลี่ยนพอร์ต)*

### 2.4 คำสั่งสำหรับรันและตรวจสอบระบบ
- **เริ่มการทำงานเซิร์ฟเวอร์:**
  ```powershell
  npm start
  ```
- **รัน Unit Test (SQL Guardrail, TemplateStore และ ReportExporter):**
  ```powershell
  npm test
  ```
- **ตรวจสอบ TypeScript (`tsc --noEmit`):**
  ```powershell
  npm run typecheck
  ```

### 2.5 ตารางที่อนุญาตให้สืบค้น (Table Whitelist)
กำหนดไว้ใน `hosxpCatalog.ts` ปัจจุบันอนุญาตเฉพาะ 10 ตารางต่อไปนี้:
`patient`, `pttype`, `doctor`, `ovst`, `vn_stat`, `ovstdiag`, `lab_items`, `lab_head`, `lab_order`, `oapp`

> หากต้องการเพิ่มตารางหรือคอลัมน์ใหม่ ให้เพิ่มใน `ALLOWED_TABLES` และ `HOSXP_SEMANTIC_RULES.joinKeys` ภายใน `hosxpCatalog.ts`

### 2.6 การแก้ไขปัญหาเบื้องต้น (Troubleshooting)
- **AI ตอบช้าหรือเชื่อมต่อ Local AI Server ไม่ได้**: ตรวจสอบ URL/IP ของเครื่องแม่ข่าย AI (`OLLAMA_HOST` ใน `.env`) และสถานะการเชื่อมต่อเครือข่ายไปยัง Local AI Server รวมถึงชื่อโมเดล `qwen3:4b-instruct` และ `bge-m3` (หากเชื่อมต่อไม่ได้ ระบบจะสลับไปใช้ Fallback SQL อัตโนมัติในรูปแบบที่รองรับ)
- **เชื่อมต่อฐานข้อมูลไม่ได้**: ตรวจสอบ `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` ใน `.env` และสิทธิ์การเข้าถึงจากเครื่องเซิร์ฟเวอร์
- **Export PDF แล้วภาษาไทยเป็นสี่เหลี่ยม/เพี้ยน**: ตรวจสอบว่ามีไฟล์ฟอนต์ `fonts/LeelawUI.ttf` อยู่ หรือมีฟอนต์ `THSarabunNew.ttf` / `LeelawUI.ttf` / `tahoma.ttf` ใน `C:\Windows\Fonts`
- **API ตอบ `401 Unauthorized`**: ตรวจสอบว่ามีการตั้งค่า `API_ACCESS_KEY` ใน `.env` ไว้หรือไม่ หากตั้งไว้ต้องส่ง header `x-api-key` หรือ `Authorization: Bearer <key>`

---

## ส่วนที่ 3: สรุปรายการที่พัฒนาและปรับปรุงเพิ่มเติม (Changelog)

ตารางสรุปความสามารถและจุดที่ปรับปรุงเพิ่มจากโปรเจกต์ต้นฉบับ พร้อมเหตุผลในการนำมาใช้:

| รายการที่เพิ่ม / แก้ไข | ไฟล์ที่เกี่ยวข้อง | เหตุผลและประโยชน์ |
| --- | --- | --- |
| **1. Health Check (`/api/health`) และป้ายสถานะหน้าเว็บ** | `server.ts`, `public/index.html` | ให้ผู้ใช้งานและทีม IT เห็นทันทีว่าฐานข้อมูล HOSxP และ Local AI Server พร้อมใช้งานหรือไม่ |
| **2. ปุ่ม Force AI (ข้าม Template Cache)** | `public/index.html` | เปิดให้ผู้ใช้เลือกให้ AI สร้างคำสั่ง SQL ใหม่ได้ แม้จะมี Template เดิมบันทึกไว้แล้ว |
| **3. ระบบ API Key Auth และหน้าตั้งค่า API Key** | `config.ts`, `server.ts`, `public/index.html` | ป้องกันบุคคลภายนอกเรียกใช้งาน `/api/*` เมื่อเปิดใช้งานบนเครือข่ายโรงพยาบาล (ตั้งค่าผ่าน `API_ACCESS_KEY` ใน `.env`) |
| **4. ระบบปิดบังข้อมูลส่วนบุคคล (PDPA Masking)** | `config.ts`, `server.ts` | รองรับการปิดบังเลขบัตรประชาชน (`cid`) และเบอร์โทร (`hometel`/`phone`/`tel`) ทั้งหน้าเว็บและไฟล์ Export เมื่อเปิด `MASK_PDPA=true` |
| **5. ลบค่า IP/รหัสผ่าน Default ออกจากโค้ด** | `config.ts`, `.env.example`, `.gitignore` | ลดความเสี่ยงข้อมูลเชื่อมต่อรั่วไหลหากนำโค้ดขึ้น Git โดยบังคับให้ดึงค่าจาก `.env` แทน |
| **6. ป้องกัน Race Condition ด้วย Write Mutex** | `templateStore.ts` | จัดคิวการเขียนไฟล์ `templates.json` และ `query_logs.json` ไม่ให้ข้อมูลทับกันเมื่อมีผู้ใช้หลายคนใช้งานพร้อมกัน |
| **7. อุด Edge Case ของ `LIMIT ... OFFSET` ใน SQL Guardrail** | `sqlGuardrail.ts`, `test-phase2-guardrail.ts` | แก้ปัญหา SQL ที่มี `LIMIT n OFFSET m` แล้วระบบต่อ `LIMIT 200` ซ้ำจนเกิด syntax error |
| **8. เพิ่ม Unit Test สำหรับ Store & Export + TypeScript Config** | `test-store-and-export.ts`, `tsconfig.json`, `package.json` | ตรวจสอบความถูกต้องของโค้ด (`npm run typecheck`) และทดสอบ Guardrail, TemplateStore และ Export 4 ฟอร์แมตได้ในคำสั่งเดียว (`npm test`) |
