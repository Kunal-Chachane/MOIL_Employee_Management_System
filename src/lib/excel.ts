import * as XLSX from 'xlsx';
import { EXCEL_REQUIRED_COLUMNS, EXCEL_SOURCE_SHEET_NAME } from './constants';
import { clampString } from './utils';

export interface ParsedExcelRow {
  rowNumber: number;
  srNo: string;
  empNo: string;
  employeeName: string;
  grade: string;
  designation: string;
  batch: string;
  mineName: string;
  gender: string;
  executiveCategory: string;
  trainingName: string;
  venue: string;
  trainingDateFrom: string;
  trainingDateTo: string;
  organizedBy: string;
  outsideInside: string;
  employmentStatus: string;
  employeeGroup: string;
  employeeSubgroup: string;
  employeeSubgroupText: string;
  department: string;
  personnelSubareaText: string;
  nameOfDepartment: string;
  dateOfRetirement: string;
  caste: string;
  mobileNumber: string;
  emailId: string;
  warnings: string[];
  errors: string[];
}

export interface ExcelParseResult {
  sheetName: string;
  matchedExactSheet: boolean;
  availableSheets: string[];
  missingColumns: string[];
  rows: ParsedExcelRow[];
  uniqueEmployees: number;
  duplicateEmpRows: number;
  duplicateTrainingEntries: number;
  validRowsCount: number;
  invalidRowsCount: number;
  parseDurationMs: number;
  fileSizeBytes: number;
}

const HEADER_ALIASES: Record<keyof Omit<ParsedExcelRow, 'rowNumber' | 'warnings' | 'errors'>, string[]> = {
  srNo: ['sr. no.', 'sr no', 'sr.no', 'sr.no.', 's.no', 'serial no', 'sl no'],
  empNo: ['emp no.', 'emp no', 'emp. no.', 'employee id', 'employee no', 'emp id', 'empno', 'pernr'],
  employeeName: ['employee name', 'name', 'emp name', 'name of employee'],
  grade: ['grade', 'emp grade'],
  designation: ['designation', 'position', 'role', 'post'],
  batch: ['batch'],
  mineName: ['mine name', 'mine', 'location', 'unit', 'personnel area'],
  gender: ['m/f', 'gender', 'sex'],
  executiveCategory: ['executive / non executive', 'executive/non executive', 'exec/non exec', 'category', 'executive status'],
  trainingName: ['training name', 'training', 'programme name', 'program name', 'course name', 'title'],
  venue: ['venue', 'training venue', 'place'],
  trainingDateFrom: ['training date from', 'date from', 'from date', 'start date'],
  trainingDateTo: ['training date to', 'date to', 'to date', 'end date'],
  organizedBy: ['organized by', 'organised by', 'organizer', 'organiser', 'agency'],
  outsideInside: ['outside / inside', 'outside/inside', 'inside / outside', 'inside/outside', 'location type'],
  employmentStatus: ['employment status', 'status', 'emp status'],
  employeeGroup: ['employee group', 'emp group'],
  employeeSubgroup: ['employee subgroup', 'emp subgroup'],
  employeeSubgroupText: ['employee subgroup text', 'subgroup text'],
  department: ['department', 'dept', 'dept code'],
  personnelSubareaText: ['personnel subarea text', 'subarea text', 'personnel subarea'],
  nameOfDepartment: ['name of department', 'department name', 'full department name'],
  dateOfRetirement: ['date of retirement', 'retirement date', 'dor'],
  caste: ['caste', 'social category', 'community'],
  mobileNumber: ['mobile number', 'mobile', 'phone', 'contact number', 'mobile no', 'contact no'],
  emailId: ['email id', 'email', 'e-mail', 'email address'],
};

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/\s+/g, ' ').trim();
}

function cellToExactString(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 'd' && cell.v instanceof Date) {
    const yyyy = cell.v.getFullYear();
    const mm = String(cell.v.getMonth() + 1).padStart(2, '0');
    const dd = String(cell.v.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    if (cell.t === 'n' && /e\+/i.test(cell.w)) {
      return Math.trunc(Number(cell.v)).toString();
    }
    return cell.w.trim();
  }
  if (cell.t === 'n') {
    return String(cell.v);
  }
  return String(cell.v).trim();
}

function fastBuildRowsFromMatrix(
  sheetName: string,
  matchedExactSheet: boolean,
  availableSheets: string[],
  matrix: string[][],
  parseDurationMs: number,
  fileSizeBytes: number,
): ExcelParseResult {
  const emptyResult: ExcelParseResult = {
    sheetName,
    matchedExactSheet,
    availableSheets,
    missingColumns: [...EXCEL_REQUIRED_COLUMNS],
    rows: [],
    uniqueEmployees: 0,
    duplicateEmpRows: 0,
    duplicateTrainingEntries: 0,
    validRowsCount: 0,
    invalidRowsCount: 0,
    parseDurationMs,
    fileSizeBytes,
  };

  if (matrix.length === 0) return emptyResult;

  // Detect header row among first 6 rows
  let headerRowIdx = 0;
  for (let r = 0; r < Math.min(6, matrix.length); r++) {
    const row = matrix[r];
    if (!row) continue;
    let nonEmpty = 0;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) nonEmpty++;
    }
    if (nonEmpty >= 3) {
      headerRowIdx = r;
      break;
    }
  }

  const headerRow = matrix[headerRowIdx] || [];
  const normHeaderMap = new Map<string, number>();
  for (let c = 0; c < headerRow.length; c++) {
    const hText = headerRow[c];
    if (hText) {
      const norm = normalizeHeader(hText);
      if (!normHeaderMap.has(norm)) normHeaderMap.set(norm, c);
    }
  }

  const colIndexForField = {} as Record<keyof typeof HEADER_ALIASES, number | undefined>;
  const missingColumns: string[] = [];
  (Object.keys(HEADER_ALIASES) as Array<keyof typeof HEADER_ALIASES>).forEach((fieldKey) => {
    const aliases = HEADER_ALIASES[fieldKey];
    let foundCol: number | undefined;
    for (let i = 0; i < aliases.length; i++) {
      const hit = normHeaderMap.get(aliases[i]);
      if (hit !== undefined) {
        foundCol = hit;
        break;
      }
    }
    colIndexForField[fieldKey] = foundCol;
    if (foundCol === undefined) missingColumns.push(aliases[0]);
  });

  const cSr = colIndexForField.srNo;
  const cEmp = colIndexForField.empNo;
  const cName = colIndexForField.employeeName;
  const cGrade = colIndexForField.grade;
  const cDesig = colIndexForField.designation;
  const cBatch = colIndexForField.batch;
  const cMine = colIndexForField.mineName;
  const cGender = colIndexForField.gender;
  const cExec = colIndexForField.executiveCategory;
  const cTrg = colIndexForField.trainingName;
  const cVenue = colIndexForField.venue;
  const cFrom = colIndexForField.trainingDateFrom;
  const cTo = colIndexForField.trainingDateTo;
  const cOrg = colIndexForField.organizedBy;
  const cOut = colIndexForField.outsideInside;
  const cStatus = colIndexForField.employmentStatus;
  const cGrp = colIndexForField.employeeGroup;
  const cSub = colIndexForField.employeeSubgroup;
  const cSubTxt = colIndexForField.employeeSubgroupText;
  const cDept = colIndexForField.department;
  const cSubarea = colIndexForField.personnelSubareaText;
  const cDeptName = colIndexForField.nameOfDepartment;
  const cDor = colIndexForField.dateOfRetirement;
  const cCaste = colIndexForField.caste;
  const cMob = colIndexForField.mobileNumber;
  const cEmail = colIndexForField.emailId;

  const pick = (row: string[], col: number | undefined, maxLen: number): string => {
    if (col === undefined) return '';
    const v = row[col];
    return v ? (v.length > maxLen ? v.slice(0, maxLen) : v) : '';
  };

  const rows: ParsedExcelRow[] = [];
  const empCounts = new Map<string, number>();
  const trainingKeySet = new Set<string>();
  let duplicateTrainingEntries = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const rawRow = matrix[r];
    if (!rawRow) continue;

    const empNo = pick(rawRow, cEmp, 64);
    const employeeName = pick(rawRow, cName, 160);
    const trainingName = pick(rawRow, cTrg, 240);
    if (!empNo && !employeeName && !trainingName) continue;

    const warnings: string[] = [];
    const errors: string[] = [];

    if (!empNo) errors.push('Missing Emp No.');
    if (!employeeName) errors.push('Missing Employee Name');
    if (!trainingName) warnings.push('Missing Training Name');

    const mineName = pick(rawRow, cMine, 120) || 'Unspecified';
    const mobileNumber = pick(rawRow, cMob, 32);
    if (mobileNumber && mobileNumber.replace(/\D/g, '').length < 10) {
      warnings.push('Mobile number shorter than 10 digits');
    }

    const trainingDateFrom = pick(rawRow, cFrom, 40);
    if (empNo && trainingName) {
      const trainingKey = `${empNo}__${trainingName.toLowerCase()}__${trainingDateFrom}`;
      if (trainingKeySet.has(trainingKey)) {
        duplicateTrainingEntries++;
        warnings.push('Duplicate employee-training entry in sheet');
      } else {
        trainingKeySet.add(trainingKey);
      }
    }

    if (empNo) empCounts.set(empNo, (empCounts.get(empNo) || 0) + 1);

    rows.push({
      rowNumber: r + 1,
      srNo: pick(rawRow, cSr, 40) || String(rows.length + 1),
      empNo,
      employeeName,
      grade: pick(rawRow, cGrade, 64),
      designation: pick(rawRow, cDesig, 160),
      batch: pick(rawRow, cBatch, 64),
      mineName,
      gender: pick(rawRow, cGender, 32),
      executiveCategory: pick(rawRow, cExec, 64),
      trainingName,
      venue: pick(rawRow, cVenue, 200),
      trainingDateFrom,
      trainingDateTo: pick(rawRow, cTo, 40),
      organizedBy: pick(rawRow, cOrg, 200),
      outsideInside: pick(rawRow, cOut, 40),
      employmentStatus: pick(rawRow, cStatus, 64) || 'Active',
      employeeGroup: pick(rawRow, cGrp, 80),
      employeeSubgroup: pick(rawRow, cSub, 80),
      employeeSubgroupText: pick(rawRow, cSubTxt, 120),
      department: pick(rawRow, cDept, 120),
      personnelSubareaText: pick(rawRow, cSubarea, 160),
      nameOfDepartment: pick(rawRow, cDeptName, 160),
      dateOfRetirement: pick(rawRow, cDor, 40),
      caste: pick(rawRow, cCaste, 64),
      mobileNumber,
      emailId: pick(rawRow, cEmail, 200),
      warnings,
      errors,
    });
  }

  let duplicateEmpRows = 0;
  empCounts.forEach((cnt) => {
    if (cnt > 1) duplicateEmpRows += cnt - 1;
  });

  const validRowsCount = rows.reduce((acc, row) => acc + (row.errors.length === 0 ? 1 : 0), 0);

  return {
    sheetName,
    matchedExactSheet,
    availableSheets,
    missingColumns,
    rows,
    uniqueEmployees: empCounts.size,
    duplicateEmpRows,
    duplicateTrainingEntries,
    validRowsCount,
    invalidRowsCount: rows.length - validRowsCount,
    parseDurationMs,
    fileSizeBytes,
  };
}

/** Fast RFC-4180 CSV parser preserving leading zeros & quoted fields without SheetJS overhead */
function parseCsvToMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const len = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // Strip UTF-8 BOM

  while (i < len) {
    const ch = text.charCodeAt(i);
    if (inQuotes) {
      if (ch === 34) {
        if (i + 1 < len && text.charCodeAt(i + 1) === 34) {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += text[i];
      i++;
      continue;
    }

    if (ch === 34) {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === 44) {
      row.push(field.trim());
      field = '';
      i++;
      continue;
    }
    if (ch === 13 || ch === 10) {
      row.push(field.trim());
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (ch === 13 && i + 1 < len && text.charCodeAt(i + 1) === 10) i++;
      i++;
      continue;
    }
    field += text[i];
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

export async function parseTrainingWorkbook(file: File): Promise<ExcelParseResult> {
  const t0 = performance.now();
  const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';

  if (isCsv) {
    const text = await file.text();
    const matrix = parseCsvToMatrix(text);
    const parseDurationMs = Math.round(performance.now() - t0);
    return fastBuildRowsFromMatrix(
      file.name,
      true,
      [file.name],
      matrix,
      parseDurationMs,
      file.size,
    );
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, {
    type: 'array',
    dense: true,
    cellDates: true,
    cellText: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    raw: false,
  });

  const availableSheets = workbook.SheetNames;
  const exactMatch = availableSheets.find(
    (s) => s.trim().toLowerCase() === EXCEL_SOURCE_SHEET_NAME.toLowerCase(),
  );
  const targetSheetName = exactMatch || availableSheets[0];
  const sheet = workbook.Sheets[targetSheetName] as XLSX.WorkSheet & {
    '!data'?: Array<Array<XLSX.CellObject | undefined>>;
  };

  let matrix: string[][] = [];
  if (sheet && Array.isArray(sheet['!data'])) {
    // Fast dense array traversal — eliminates O(rows * cols) encode_cell allocations
    const dense = sheet['!data'];
    matrix = new Array(dense.length);
    for (let r = 0; r < dense.length; r++) {
      const denseRow = dense[r];
      if (!denseRow) {
        matrix[r] = [];
        continue;
      }
      const outRow = new Array<string>(denseRow.length);
      for (let c = 0; c < denseRow.length; c++) {
        outRow[c] = clampString(cellToExactString(denseRow[c]), 240);
      }
      matrix[r] = outRow;
    }
  } else if (sheet && sheet['!ref']) {
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    matrix = aoa.map((row) =>
      row.map((val) => {
        if (val instanceof Date) {
          const yyyy = val.getFullYear();
          const mm = String(val.getMonth() + 1).padStart(2, '0');
          const dd = String(val.getDate()).padStart(2, '0');
          return `${yyyy}-${mm}-${dd}`;
        }
        return clampString(val, 240);
      }),
    );
  }

  const parseDurationMs = Math.round(performance.now() - t0);
  return fastBuildRowsFromMatrix(
    targetSheetName,
    Boolean(exactMatch),
    availableSheets,
    matrix,
    parseDurationMs,
    file.size,
  );
}

export function downloadExcelTemplate() {
  const ws = XLSX.utils.aoa_to_sheet([[...EXCEL_REQUIRED_COLUMNS]]);
  // Set column widths so headers are readable
  ws['!cols'] = EXCEL_REQUIRED_COLUMNS.map((col) => ({ wch: Math.max(14, col.length + 4) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, EXCEL_SOURCE_SHEET_NAME);
  XLSX.writeFile(wb, 'MOIL_Completed_Training_Details_Template.xlsx');
}

export function exportRowsToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  fileName: string,
) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportRowsToCsv(rows: Record<string, unknown>[], fileName: string) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
