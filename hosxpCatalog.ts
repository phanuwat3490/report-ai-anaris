export interface TableMeta {
  name: string;
  description: string;
  primaryKey: string;
  keyColumns: string[];
}

export const ALLOWED_TABLES: Record<string, TableMeta> = {
  patient: {
    name: 'patient',
    description: 'ข้อมูลพื้นฐานผู้ป่วย',
    primaryKey: 'hn',
    keyColumns: [
      'hn',
      'pname',
      'fname',
      'lname',
      'cid',
      'birthday',
      'sex',
      'hometel',
      'informaddr',
      'addrpart',
      'moopart',
      'road',
      'tmbpart',
      'amppart',
      'chwpart',
      'po_code',
    ],
  },
  pttype: {
    name: 'pttype',
    description: 'ตารางสิทธิการรักษา',
    primaryKey: 'pttype',
    keyColumns: ['pttype', 'name'],
  },
  doctor: {
    name: 'doctor',
    description: 'รายชื่อแพทย์/ผู้ให้บริการ',
    primaryKey: 'code',
    keyColumns: ['code', 'name'],
  },
  ovst: {
    name: 'ovst',
    description: 'ข้อมูลการมารับบริการผู้ป่วยนอก (OPD)',
    primaryKey: 'vn',
    keyColumns: ['vn', 'hn', 'vstdate', 'pttype', 'main_dep', 'doctor'],
  },
  vn_stat: {
    name: 'vn_stat',
    description: 'ตารางสรุปข้อมูลผู้ป่วยนอกต่อครั้ง',
    primaryKey: 'vn',
    keyColumns: ['vn', 'hn', 'vstdate', 'age_y', 'sex', 'pdx', 'pttype'],
  },
  ovstdiag: {
    name: 'ovstdiag',
    description: 'รหัสการวินิจฉัยโรค ICD-10 ของผู้ป่วยนอก',
    primaryKey: 'ovstdiag_id',
    keyColumns: ['ovstdiag_id', 'vn', 'icd10', 'diagtype'],
  },
  lab_items: {
    name: 'lab_items',
    description: 'รายการตรวจทางห้องปฏิบัติการและค่าอ้างอิง',
    primaryKey: 'lab_items_code',
    keyColumns: ['lab_items_code', 'lab_items_name', 'lab_items_normal_value'],
  },
  lab_head: {
    name: 'lab_head',
    description: 'หัวใบสั่งตรวจ Lab ต่อการรับบริการ',
    primaryKey: 'lab_order_number',
    keyColumns: ['lab_order_number', 'vn', 'hn', 'order_date'],
  },
  lab_order: {
    name: 'lab_order',
    description: 'รายละเอียดผลตรวจ Lab แต่ละรายการ',
    primaryKey: 'lab_order_number, lab_items_code',
    keyColumns: ['lab_order_number', 'lab_items_code', 'lab_order_result'],
  },
  oapp: {
    name: 'oapp',
    description: 'ข้อมูลการนัดหมายผู้ป่วย',
    primaryKey: 'oapp_id',
    keyColumns: ['oapp_id', 'hn', 'vn', 'nextdate', 'clinic', 'depcode', 'oapp_status_id'],
  },
};

export const HOSXP_SEMANTIC_RULES = {
  allowedTableNames: Object.keys(ALLOWED_TABLES),
  joinKeys: [
    'ovst.vn = vn_stat.vn',
    'ovst.vn = ovstdiag.vn',
    'ovst.hn = patient.hn',
    'ovst.vn = lab_head.vn',
    'lab_head.lab_order_number = lab_order.lab_order_number',
    'lab_order.lab_items_code = lab_items.lab_items_code',
    'ovst.pttype = pttype.pttype',
    'ovst.doctor = doctor.code',
    'oapp.hn = patient.hn',
  ],
  clinicalRules: {
    dmIcd10Regex: '^E1[0-4]',
    htIcd10Regex: '^I1[0-5]',
    dmOrHtIcd10Regex: '^(E1[0-4]|I1[0-5])',
    numericLabResultRegex: '^[0-9]+(\\.[0-9]+)?$',
    maxLimit: 200,
  },
};