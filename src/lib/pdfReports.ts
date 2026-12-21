import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Employee,
  EmployeeQrCode,
  FeedbackRequest,
  FeedbackResponse,
  TrainingProgramme,
  TrainingRecord,
} from '../types';
import {
  classifyWorkforceCategory,
  formatDisplayDate,
  formatTrainingDuration,
  getFeedbackDeadlineState,
  isRetiredEmployee,
  maskEmail,
  maskMobileNumber,
  sumTrainingDurationDays,
} from './utils';
import { buildEmployeeQrUrl, renderQrDataUrl } from './qr';
import { getCachedMoilLogoDataUrl, preloadMoilLogoDataUrl } from './logoAsset';
import { MOIL_COMPANY_PROFILE } from './constants';

export interface PdfDocumentPayload {
  title: string;
  subtitle?: string;
  fileName: string;
  blob: Blob;
  pageCount: number;
}

const NAVY: [number, number, number] = [15, 39, 68];
const NAVY_DARK: [number, number, number] = [9, 24, 43];
const RED: [number, number, number] = [185, 28, 28];
const AMBER: [number, number, number] = [180, 83, 9];
const GREEN: [number, number, number] = [21, 128, 61];
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];

function getLastTableY(doc: jsPDF, fallback: number): number {
  const rec = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return typeof rec.lastAutoTable?.finalY === 'number' ? rec.lastAutoTable.finalY : fallback;
}

function pdfSafe(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u00B7/g, '|')
    .replace(/\u2026/g, '...')
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

function safeFileSegment(raw: string): string {
  return (raw || 'MOIL')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function shortDeterministicHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(-6);
}

function buildCertificateCode(empNo: string, trainingName: string, dateFrom?: string): string {
  const yr = (dateFrom || '').match(/\d{4}/)?.[0] || String(new Date().getFullYear());
  const hash = shortDeterministicHash(`${empNo}|${trainingName}|${dateFrom || ''}`);
  const cleanEmp = safeFileSegment(empNo).toUpperCase().slice(0, 14) || 'EMP';
  return `MOIL-CERT-${yr}-${cleanEmp}-${hash}`;
}

function finalizePayload(doc: jsPDF, title: string, subtitle: string, fileName: string): PdfDocumentPayload {
  const blob = doc.output('blob');
  return {
    title,
    subtitle,
    fileName: fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`,
    blob,
    pageCount: doc.getNumberOfPages(),
  };
}

function addPageFooters(doc: jsPDF, footerLeft: string) {
  const total = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.5);
    doc.line(30, pageH - 28, pageW - 30, pageH - 28);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text(pdfSafe(footerLeft), 30, pageH - 16);
    doc.text(`Page ${i} of ${total}`, pageW - 30, pageH - 16, { align: 'right' });
  }
}

function drawReportHeaderBand(
  doc: jsPDF,
  title: string,
  subtitle: string,
  marginX = 32,
): number {
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageW, 62, 'F');
  doc.setFillColor(...RED);
  doc.rect(0, 62, pageW, 3, 'F');

  const logoUrl = getCachedMoilLogoDataUrl();
  if (logoUrl) {
    doc.addImage(logoUrl, 'PNG', marginX, 13, 34, 34);
  } else {
    doc.setFillColor(...RED);
    doc.roundedRect(marginX, 14, 30, 30, 3, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('M', marginX + 15, 34.5, { align: 'center' });
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('MOIL LIMITED  |  EMPLOYEE 360', marginX + 44, 24);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    pdfSafe(`${MOIL_COMPANY_PROFILE.classification}  |  HQ: ${MOIL_COMPANY_PROFILE.headquarters}  |  ${MOIL_COMPANY_PROFILE.totalMines} Mines`),
    marginX + 44,
    35.5,
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(241, 245, 249);
  doc.text(pdfSafe(title), marginX + 44, 49);

  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    pdfSafe(`Generated: ${new Date().toLocaleString('en-IN')}`),
    pageW - marginX,
    27,
    { align: 'right' },
  );
  if (subtitle) {
    doc.text(pdfSafe(subtitle), pageW - marginX, 42, { align: 'right' });
  }
  return 78;
}

export interface CertificateEntry {
  employee: Pick<
    Employee,
    'empNo' | 'employeeName' | 'grade' | 'designation' | 'mineName' | 'department' | 'nameOfDepartment' | 'executiveCategory' | 'employeeGroup' | 'employeeSubgroup' | 'employeeSubgroupText'
  >;
  training: Pick<
    TrainingRecord,
    'trainingName' | 'venue' | 'organizedBy' | 'trainingDateFrom' | 'trainingDateTo' | 'outsideInside' | 'batch' | 'srNo'
  >;
  qrTokenId?: string;
}

async function drawCertificatePage(doc: jsPDF, entry: CertificateEntry, issuedDateText: string) {
  const w = doc.internal.pageSize.getWidth(); // 297 mm (A4 landscape)
  const h = doc.internal.pageSize.getHeight(); // 210 mm
  const { employee, training, qrTokenId } = entry;
  const category = classifyWorkforceCategory(employee);
  const dept = employee.nameOfDepartment || employee.department || '-';
  const certCode = buildCertificateCode(
    employee.empNo,
    training.trainingName,
    training.trainingDateFrom,
  );

  // Subtle tinted background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, w, h, 'F');

  // Corner geometric accents
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, 26, 6, 'F');
  doc.rect(0, 0, 6, 26, 'F');
  doc.rect(w - 26, 0, 26, 6, 'F');
  doc.rect(w - 6, 0, 6, 26, 'F');
  doc.rect(0, h - 6, 26, 6, 'F');
  doc.rect(0, h - 26, 6, 26, 'F');
  doc.rect(w - 26, h - 6, 26, 6, 'F');
  doc.rect(w - 6, h - 26, 6, 26, 'F');

  // Double border frame
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(1.2);
  doc.rect(10, 10, w - 20, h - 20);
  doc.setDrawColor(...AMBER);
  doc.setLineWidth(0.45);
  doc.rect(13, 13, w - 26, h - 26);

  // Top Header Band
  doc.setFillColor(...NAVY);
  doc.rect(13, 13, w - 26, 24, 'F');
  doc.setFillColor(...RED);
  doc.rect(13, 37, w - 26, 1.4, 'F');

  // Official Logo Emblem
  const logoUrl = getCachedMoilLogoDataUrl();
  if (logoUrl) {
    doc.addImage(logoUrl, 'PNG', 20.5, 17, 16, 16);
  } else {
    doc.setFillColor(...RED);
    doc.roundedRect(22, 18.5, 13, 13, 1.5, 1.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('M', 28.5, 27.2, { align: 'center' });
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('MOIL LIMITED', w / 2, 23.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    'MINIRATNA GOVERNMENT OF INDIA ENTERPRISE  |  HQ: NAGPUR, INDIA',
    w / 2,
    29,
    { align: 'center' },
  );
  doc.setFontSize(7.1);
  doc.text('LEARNING & DEVELOPMENT DEPARTMENT  |  11 MINES ACROSS MH & MP', w / 2, 33.8, {
    align: 'center',
  });

  // Certificate Ref top-right inside header
  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(203, 213, 225);
  doc.text(`REF: ${certCode}`, w - 20, 26.5, { align: 'right' });

  // Main Title
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('CERTIFICATE OF TRAINING COMPLETION', w / 2, 56, { align: 'center' });

  doc.setDrawColor(...RED);
  doc.setLineWidth(0.7);
  doc.line(w / 2 - 42, 60.5, w / 2 + 42, 60.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(...SLATE_600);
  doc.text('This is to certify that', w / 2, 71, { align: 'center' });

  // Recipient Name
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  doc.setTextColor(...NAVY_DARK);
  const displayName = pdfSafe(employee.employeeName || 'Employee').toUpperCase();
  doc.text(displayName, w / 2, 83.5, { align: 'center' });

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.4);
  doc.line(58, 87.5, w - 58, 87.5);

  // Employee Identity Line
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...SLATE_600);
  const metaLine = [
    `Emp No.: ${employee.empNo}`,
    `Category: ${category}`,
    employee.grade ? `Grade: ${employee.grade}` : null,
    employee.designation ? `${employee.designation}` : null,
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(pdfSafe(metaLine), w / 2, 95, { align: 'center' });

  const unitLine = [
    `Mine / Unit: ${employee.mineName || '-'}`,
    `Department: ${dept}`,
    training.batch ? `Batch: ${training.batch}` : null,
  ]
    .filter(Boolean)
    .join('   |   ');
  doc.text(pdfSafe(unitLine), w / 2, 101.5, { align: 'center' });

  doc.setFontSize(10.5);
  doc.setTextColor(...SLATE_600);
  doc.text('has successfully completed the training programme titled', w / 2, 113, {
    align: 'center',
  });

  // Training Programme Highlight Box
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.5);
  doc.roundedRect(28, 118, w - 56, 22, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...NAVY);
  const trgLines = doc.splitTextToSize(pdfSafe(training.trainingName), w - 72) as string[];
  const trgY = trgLines.length > 1 ? 127 : 131;
  doc.text(trgLines.slice(0, 2), w / 2, trgY, { align: 'center' });

  // Structured Schedule & Logistics Row (Start Date, End Date, Duration, Venue, Organizer, Type)
  const colSpecs: Array<{ label: string; value: string }> = [
    { label: 'START DATE', value: formatDisplayDate(training.trainingDateFrom) },
    { label: 'END DATE', value: formatDisplayDate(training.trainingDateTo || training.trainingDateFrom) },
    {
      label: 'DURATION',
      value: formatTrainingDuration(training.trainingDateFrom, training.trainingDateTo),
    },
    { label: 'VENUE', value: training.venue || '-' },
    { label: 'ORGANIZED BY', value: training.organizedBy || '-' },
    { label: 'MODE', value: training.outsideInside || '-' },
  ];
  const boxX = 28;
  const boxW = w - 56;
  const colW = boxW / colSpecs.length;
  const rowY = 144;

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.4);
  doc.roundedRect(boxX, rowY, boxW, 17, 1.5, 1.5, 'S');
  colSpecs.forEach((col, i) => {
    const cx = boxX + i * colW;
    if (i > 0) {
      doc.line(cx, rowY, cx, rowY + 17);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(...SLATE_500);
    doc.text(col.label, cx + colW / 2, rowY + 6, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...(col.label === 'DURATION' ? RED : SLATE_900));
    const truncated = pdfSafe(col.value).slice(0, 26);
    doc.text(truncated, cx + colW / 2, rowY + 12.6, { align: 'center' });
  });

  // Verification QR (if employee has an active QR token)
  if (qrTokenId) {
    try {
      const qrData = await renderQrDataUrl(buildEmployeeQrUrl(qrTokenId), 240);
      doc.addImage(qrData, 'PNG', 28, 167, 23, 23);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(...NAVY);
      doc.text('SCAN TO VERIFY', 54, 175.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6);
      doc.setTextColor(...SLATE_500);
      doc.text('Authorized MOIL portal', 54, 179.5);
      doc.text('sign-in required.', 54, 183.2);
      doc.setFont('courier', 'normal');
      doc.text(certCode, 54, 188);
    } catch {
      // Skip QR image if generation fails
    }
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_500);
    doc.text('CERTIFICATE REFERENCE', 28, 179);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...NAVY);
    doc.text(certCode, 28, 184);
  }

  // Date of Issue & Signature Lines
  const sigY = 183;
  doc.setDrawColor(...SLATE_600);
  doc.setLineWidth(0.45);
  doc.line(112, sigY, 160, sigY);
  doc.line(170, sigY, 218, sigY);
  doc.line(228, sigY, w - 28, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_900);
  doc.text(pdfSafe(issuedDateText), 136, sigY - 2.5, { align: 'center' });
  doc.text('DATE OF ISSUE', 136, sigY + 4.5, { align: 'center' });
  doc.text('TRAINING COORDINATOR', 194, sigY + 4.5, { align: 'center' });
  doc.text('HOD (HR / L&D)', 248.5, sigY + 4.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(...SLATE_500);
  doc.text('MOIL Employee 360 Official Training Record', w / 2, h - 14.5, { align: 'center' });
}

export async function buildTrainingCertificatePdf(
  entry: CertificateEntry,
): Promise<PdfDocumentPayload> {
  await preloadMoilLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const issuedDateText = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  await drawCertificatePage(doc, entry, issuedDateText);
  const fileName = `MOIL_Certificate_${safeFileSegment(entry.employee.empNo)}_${safeFileSegment(entry.training.trainingName)}.pdf`;
  return finalizePayload(
    doc,
    `Training Certificate — ${entry.employee.employeeName}`,
    `${entry.training.trainingName} (${entry.employee.empNo})`,
    fileName,
  );
}

export async function buildBulkCertificatesPdf(
  entries: CertificateEntry[],
  title: string,
  fileName: string,
): Promise<PdfDocumentPayload> {
  await preloadMoilLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const issuedDateText = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  for (let i = 0; i < entries.length; i++) {
    if (i > 0) doc.addPage('a4', 'landscape');
    await drawCertificatePage(doc, entries[i], issuedDateText);
  }
  return finalizePayload(
    doc,
    title,
    `${entries.length} training completion certificate${entries.length === 1 ? '' : 's'}`,
    fileName,
  );
}

export interface EmployeeDossierInput {
  employee: Employee;
  trainings: TrainingRecord[];
  feedbackRequests: FeedbackRequest[];
  feedbackResponses: FeedbackResponse[];
  qrCode?: EmployeeQrCode;
  isAdmin: boolean;
}

function renderEmployeeDossierSection(
  doc: jsPDF,
  input: EmployeeDossierInput,
  qrDataUrl: string | null,
  startOnFreshPage: boolean,
) {
  if (startOnFreshPage) doc.addPage('a4', 'portrait');
  const { employee, trainings, feedbackRequests, feedbackResponses, isAdmin } = input;
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 32;
  const category = classifyWorkforceCategory(employee);
  const retired = isRetiredEmployee(employee.employmentStatus, employee.dateOfRetirement);
  const totalDays = sumTrainingDurationDays(trainings);
  const insideCount = trainings.filter((t) => /in/i.test(t.outsideInside || '') && !/out/i.test(t.outsideInside || '')).length;
  const outsideCount = trainings.filter((t) => /out/i.test(t.outsideInside || '')).length;
  const avgRating =
    feedbackResponses.length > 0
      ? feedbackResponses.reduce((s, r) => s + r.averageRating, 0) / feedbackResponses.length
      : null;

  let y = drawReportHeaderBand(
    doc,
    `Employee 360 Profile & Training Dossier`,
    `Emp No. ${employee.empNo}  |  ${employee.mineName || '-'}`,
    marginX,
  );

  // Employee Identity Block
  const idBlockW = qrDataUrl ? pageW - marginX * 2 - 74 : pageW - marginX * 2;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(marginX, y, idBlockW, 56, 3, 3, 'FD');

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(pdfSafe(employee.employeeName), marginX + 12, y + 20);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_600);
  doc.text(
    pdfSafe(
      `Emp No.: ${employee.empNo}   |   ${category}   |   Grade: ${employee.grade || '-'}   |   Status: ${retired ? 'Retired' : employee.employmentStatus || 'Active'}`,
    ),
    marginX + 12,
    y + 34,
  );
  doc.text(
    pdfSafe(
      `${employee.designation || 'Employee'}   |   ${employee.nameOfDepartment || employee.department || '-'}   |   ${employee.mineName || '-'}`,
    ),
    marginX + 12,
    y + 46,
  );

  if (qrDataUrl) {
    doc.setDrawColor(...SLATE_200);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pageW - marginX - 64, y, 64, 56, 3, 3, 'FD');
    doc.addImage(qrDataUrl, 'PNG', pageW - marginX - 54, y + 3, 44, 44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);
    doc.setTextColor(...NAVY);
    doc.text('EMPLOYEE QR', pageW - marginX - 32, y + 52.5, { align: 'center' });
  }

  y += 68;

  // Compact 4-KPI Summary Strip
  const kpis = [
    { label: 'TRAININGS ATTENDED', val: String(trainings.length), color: NAVY },
    { label: 'TOTAL TRAINING-DAYS', val: totalDays > 0 ? `${totalDays} days` : '-', color: NAVY },
    { label: 'INSIDE / OUTSIDE', val: `${insideCount} / ${outsideCount}`, color: SLATE_900 },
    {
      label: 'AVG. FEEDBACK RATING',
      val: avgRating !== null ? `${avgRating.toFixed(2)} / 5` : '-',
      color: avgRating !== null ? GREEN : SLATE_500,
    },
  ];
  const kpiGap = 8;
  const kpiW = (pageW - marginX * 2 - kpiGap * 3) / 4;
  kpis.forEach((k, idx) => {
    const kx = marginX + idx * (kpiW + kpiGap);
    doc.setDrawColor(...SLATE_200);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(kx, y, kpiW, 38, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE_500);
    doc.text(k.label, kx + 9, y + 13);
    doc.setFontSize(12);
    doc.setTextColor(...k.color);
    doc.text(pdfSafe(k.val), kx + 9, y + 29);
  });

  y += 50;

  // Section 1: Complete Employee Profile Details (All Excel employee fields)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...NAVY);
  doc.text('1. COMPLETE EMPLOYEE DETAILS (EXCEL MASTER FIELDS)', marginX, y);
  y += 6;

  const profileRows: Array<[string, string, string, string]> = [
    ['Emp No.', employee.empNo, 'Employee Name', employee.employeeName],
    ['Workforce Category', category, 'Executive / Non Exec (Excel)', employee.executiveCategory || '-'],
    ['Grade', employee.grade || '-', 'Designation', employee.designation || '-'],
    ['Batch', employee.batch || '-', 'Mine Name', employee.mineName || '-'],
    ['M/F (Gender)', employee.gender || '-', 'Employment Status', employee.employmentStatus || 'Active'],
    ['Employee Group', employee.employeeGroup || '-', 'Employee Subgroup', employee.employeeSubgroup || '-'],
    [
      'Subgroup Text',
      employee.employeeSubgroupText || '-',
      'Personnel Subarea Text',
      employee.personnelSubareaText || '-',
    ],
    ['Department', employee.department || '-', 'Name of Department', employee.nameOfDepartment || '-'],
    [
      'Date of Retirement',
      formatDisplayDate(employee.dateOfRetirement),
      'Mobile Number',
      isAdmin ? employee.mobileNumber || '-' : maskMobileNumber(employee.mobileNumber),
    ],
    [
      'Email ID',
      isAdmin ? employee.emailId || '-' : maskEmail(employee.emailId),
      isAdmin ? 'Caste' : 'Privacy Notice',
      isAdmin ? employee.caste || '-' : 'Sensitive fields masked (Viewer)',
    ],
  ];

  autoTable(doc, {
    startY: y,
    body: profileRows.map((row) => row.map(pdfSafe)),
    theme: 'grid',
    styles: {
      fontSize: 7.4,
      cellPadding: 4,
      lineColor: SLATE_200,
      lineWidth: 0.4,
      textColor: SLATE_900,
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: SLATE_50, textColor: SLATE_600, cellWidth: 100 },
      1: { cellWidth: 165 },
      2: { fontStyle: 'bold', fillColor: SLATE_50, textColor: SLATE_600, cellWidth: 112 },
      3: { cellWidth: 154 },
    },
    margin: { left: marginX, right: marginX },
  });

  y = getLastTableY(doc, y + 120) + 16;

  // Section 2: Training History
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...NAVY);
  doc.text(`2. TRAINING HISTORY & DURATION (${trainings.length})`, marginX, y);
  y += 6;

  if (trainings.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_500);
    doc.text('No training records recorded for this employee yet.', marginX, y + 12);
    y += 28;
  } else {
    const fbReqMap = new Map<string, FeedbackRequest>();
    feedbackRequests.forEach((r) => {
      if (r.trainingProgrammeId) fbReqMap.set(`${r.empNo}__${r.trainingProgrammeId}`, r);
      fbReqMap.set(`${r.empNo}__${r.trainingName.toLowerCase()}`, r);
    });

    autoTable(doc, {
      startY: y,
      head: [
        [
          'Sr.',
          'Training Name',
          'Start Date',
          'End Date',
          'Duration',
          'Venue',
          'Organized By',
          'Mode',
          'Status / Feedback',
        ],
      ],
      body: trainings.map((t, i) => {
        const req =
          (t.trainingProgrammeId
            ? fbReqMap.get(`${employee.empNo}__${t.trainingProgrammeId}`)
            : undefined) || fbReqMap.get(`${employee.empNo}__${t.trainingName.toLowerCase()}`);
        const dl = req ? getFeedbackDeadlineState(req) : null;
        const fbLabel = dl ? dl.label : t.feedbackStatus || 'Not Req.';
        return [
          pdfSafe(t.srNo || String(i + 1)),
          pdfSafe(t.trainingName),
          pdfSafe(formatDisplayDate(t.trainingDateFrom)),
          pdfSafe(formatDisplayDate(t.trainingDateTo || t.trainingDateFrom)),
          pdfSafe(formatTrainingDuration(t.trainingDateFrom, t.trainingDateTo)),
          pdfSafe(t.venue || '-'),
          pdfSafe(t.organizedBy || '-'),
          pdfSafe(t.outsideInside || '-'),
          pdfSafe(`${t.attendanceStatus || 'Completed'} / ${fbLabel}`),
        ];
      }),
      styles: {
        fontSize: 6.8,
        cellPadding: 3.5,
        lineColor: SLATE_200,
        lineWidth: 0.4,
        textColor: SLATE_900,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: NAVY,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 6.6,
      },
      alternateRowStyles: { fillColor: SLATE_50 },
      columnStyles: {
        0: { cellWidth: 24, halign: 'right' },
        1: { cellWidth: 112 },
        2: { cellWidth: 52 },
        3: { cellWidth: 52 },
        4: { cellWidth: 42, fontStyle: 'bold', textColor: NAVY },
        5: { cellWidth: 66 },
        6: { cellWidth: 62 },
        7: { cellWidth: 38 },
        8: { cellWidth: 83 },
      },
      margin: { left: marginX, right: marginX, bottom: 38 },
    });

    y = getLastTableY(doc, y + 80) + 16;
  }

  // Section 3: Feedback Ratings & Alerts (if any)
  if (feedbackRequests.length > 0) {
    if (y > doc.internal.pageSize.getHeight() - 120) {
      doc.addPage('a4', 'portrait');
      y = 42;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...NAVY);
    doc.text(`3. FEEDBACK STATUS & RATINGS (${feedbackRequests.length})`, marginX, y);
    y += 6;

    autoTable(doc, {
      startY: y,
      head: [
        [
          'Training',
          'Status',
          'Deadline',
          'SMS / Email',
          'Avg Rating',
          'Suggestions',
        ],
      ],
      body: feedbackRequests.map((req) => {
        const resp = feedbackResponses.find((r) => r.feedbackRequestId === req.id);
        const dl = getFeedbackDeadlineState(req);
        return [
          pdfSafe(req.trainingName),
          pdfSafe(dl.label),
          pdfSafe(formatDisplayDate(dl.deadlineIso)),
          pdfSafe(`${req.smsStatus || '-'} / ${req.emailStatus || '-'}`),
          resp ? `${resp.averageRating.toFixed(2)} / 5` : 'Pending',
          pdfSafe(resp?.suggestions || '-'),
        ];
      }),
      styles: {
        fontSize: 6.8,
        cellPadding: 3.5,
        lineColor: SLATE_200,
        lineWidth: 0.4,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [30, 58, 99],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      alternateRowStyles: { fillColor: SLATE_50 },
      columnStyles: {
        0: { cellWidth: 125 },
        1: { cellWidth: 68 },
        2: { cellWidth: 56 },
        3: { cellWidth: 80 },
        4: { cellWidth: 52, halign: 'right' },
        5: { cellWidth: 150 },
      },
      margin: { left: marginX, right: marginX, bottom: 38 },
    });
  }
}

export async function buildEmployeeDossierPdf(
  input: EmployeeDossierInput,
): Promise<PdfDocumentPayload> {
  await preloadMoilLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  let qrDataUrl: string | null = null;
  if (input.qrCode?.active) {
    try {
      qrDataUrl = await renderQrDataUrl(buildEmployeeQrUrl(input.qrCode.id), 220);
    } catch {
      qrDataUrl = null;
    }
  }
  renderEmployeeDossierSection(doc, input, qrDataUrl, false);
  addPageFooters(
    doc,
    `MOIL Employee 360  |  Confidential Employee Report  |  Emp No. ${input.employee.empNo}`,
  );
  const fileName = `MOIL_Employee_Report_${safeFileSegment(input.employee.empNo)}_${safeFileSegment(input.employee.employeeName)}.pdf`;
  return finalizePayload(
    doc,
    `Employee Report — ${input.employee.employeeName}`,
    `Emp No. ${input.employee.empNo} | ${input.trainings.length} training record(s)`,
    fileName,
  );
}

export async function buildAllEmployeesDirectoryPdf(options: {
  title: string;
  subtitle?: string;
  employees: Employee[];
  trainingRecords: TrainingRecord[];
  feedbackRequests: FeedbackRequest[];
  feedbackResponses: FeedbackResponse[];
  qrCodes: EmployeeQrCode[];
  isAdmin: boolean;
  fileName: string;
}): Promise<PdfDocumentPayload> {
  await preloadMoilLogoDataUrl();
  const {
    title,
    subtitle,
    employees,
    trainingRecords,
    feedbackRequests,
    feedbackResponses,
    qrCodes,
    isAdmin,
    fileName,
  } = options;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 32;

  // Group records by empNo in O(N)
  const trgByEmp = new Map<string, TrainingRecord[]>();
  trainingRecords.forEach((r) => {
    const arr = trgByEmp.get(r.empNo);
    if (arr) arr.push(r);
    else trgByEmp.set(r.empNo, [r]);
  });
  const fbReqByEmp = new Map<string, FeedbackRequest[]>();
  feedbackRequests.forEach((r) => {
    const arr = fbReqByEmp.get(r.empNo);
    if (arr) arr.push(r);
    else fbReqByEmp.set(r.empNo, [r]);
  });
  const fbRespByEmp = new Map<string, FeedbackResponse[]>();
  feedbackResponses.forEach((r) => {
    const arr = fbRespByEmp.get(r.empNo);
    if (arr) arr.push(r);
    else fbRespByEmp.set(r.empNo, [r]);
  });
  const qrByEmp = new Map<string, EmployeeQrCode>();
  qrCodes.forEach((q) => {
    if (q.active) qrByEmp.set(q.employeeDocId, q);
  });

  // Cover / Executive Summary Page
  let execCount = 0;
  let nonExecCount = 0;
  let prCount = 0;
  let activeCount = 0;
  let retiredCount = 0;
  const empNoSet = new Set<string>();
  const mineStats = new Map<string, { total: number; exec: number; nonExec: number; pr: number; trgs: number }>();

  employees.forEach((e) => {
    empNoSet.add(e.empNo);
    const cat = classifyWorkforceCategory(e);
    if (cat === 'Executive') execCount++;
    else if (cat === 'PR Worker') prCount++;
    else nonExecCount++;
    if (isRetiredEmployee(e.employmentStatus, e.dateOfRetirement)) retiredCount++;
    else activeCount++;

    const mine = e.mineName || 'Unspecified';
    const cur = mineStats.get(mine) || { total: 0, exec: 0, nonExec: 0, pr: 0, trgs: 0 };
    cur.total++;
    if (cat === 'Executive') cur.exec++;
    else if (cat === 'PR Worker') cur.pr++;
    else cur.nonExec++;
    cur.trgs += (trgByEmp.get(e.empNo) || []).length;
    mineStats.set(mine, cur);
  });

  const scopedTrainings = trainingRecords.filter((r) => empNoSet.has(r.empNo));
  const totalTrainingDays = sumTrainingDurationDays(scopedTrainings);

  let y = drawReportHeaderBand(doc, title, subtitle || `${employees.length} employees`, marginX);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...NAVY);
  doc.text('EXECUTIVE WORKFORCE & TRAINING SUMMARY', marginX, y + 6);
  y += 18;

  const summaryBoxes = [
    { label: 'TOTAL EMPLOYEES', value: employees.length.toLocaleString(), color: NAVY },
    { label: 'EXECUTIVES', value: execCount.toLocaleString(), color: NAVY },
    { label: 'NON-EXECUTIVES', value: nonExecCount.toLocaleString(), color: RED },
    { label: 'PR WORKERS', value: prCount.toLocaleString(), color: AMBER },
    { label: 'ACTIVE / RETIRED', value: `${activeCount} / ${retiredCount}`, color: SLATE_900 },
    { label: 'TRAINING RECORDS', value: scopedTrainings.length.toLocaleString(), color: NAVY },
    {
      label: 'TOTAL TRAINING-DAYS',
      value: totalTrainingDays > 0 ? `${totalTrainingDays.toLocaleString()} d` : '-',
      color: GREEN,
    },
    { label: 'MINES / UNITS', value: String(mineStats.size), color: SLATE_900 },
  ];
  const gap = 8;
  const bw = (pageW - marginX * 2 - gap * 3) / 4;
  summaryBoxes.forEach((box, idx) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const bx = marginX + col * (bw + gap);
    const by = y + row * 46;
    doc.setDrawColor(...SLATE_200);
    doc.setFillColor(...SLATE_50);
    doc.roundedRect(bx, by, bw, 38, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE_500);
    doc.text(box.label, bx + 9, by + 13);
    doc.setFontSize(12.5);
    doc.setTextColor(...box.color);
    doc.text(pdfSafe(box.value), bx + 9, by + 29);
  });

  y += 108;

  // Mine-wise Summary Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...NAVY);
  doc.text('MINE-WISE BREAKDOWN', marginX, y);
  y += 8;

  autoTable(doc, {
    startY: y,
    head: [['Mine / Unit', 'Total', 'Executive', 'Non-Executive', 'PR Workers', 'Trainings']],
    body: Array.from(mineStats.entries())
      .sort((a, b) => b[1].total - a[1].total)
      .map(([mine, v]) => [
        pdfSafe(mine),
        v.total,
        v.exec,
        v.nonExec,
        v.pr,
        v.trgs,
      ]),
    styles: { fontSize: 8, cellPadding: 4.5, lineColor: SLATE_200, lineWidth: 0.4 },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: SLATE_50 },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
    margin: { left: marginX, right: marginX, bottom: 38 },
  });

  // Individual Employee Dossier Pages (QR images rendered only when batch <= 40 for memory speed)
  const includeQrImages = employees.length <= 40;
  for (let i = 0; i < employees.length; i++) {
    const emp = employees[i];
    const qr = qrByEmp.get(emp.id);
    let qrDataUrl: string | null = null;
    if (includeQrImages && qr) {
      try {
        qrDataUrl = await renderQrDataUrl(buildEmployeeQrUrl(qr.id), 180);
      } catch {
        qrDataUrl = null;
      }
    }
    renderEmployeeDossierSection(
      doc,
      {
        employee: emp,
        trainings: trgByEmp.get(emp.empNo) || [],
        feedbackRequests: fbReqByEmp.get(emp.empNo) || [],
        feedbackResponses: fbRespByEmp.get(emp.empNo) || [],
        qrCode: qr,
        isAdmin,
      },
      qrDataUrl,
      true,
    );
  }

  addPageFooters(doc, `MOIL Employee 360  |  ${title}`);
  return finalizePayload(
    doc,
    title,
    `${employees.length} individual employee report${employees.length === 1 ? '' : 's'} + summary`,
    fileName,
  );
}

/**
 * Generates an A3 Landscape PDF containing EVERY SINGLE preserved Excel column (26 cols + Duration)
 * so the user can download and print the complete master Excel dataset as an official PDF ledger.
 */
export function buildCompleteExcelDataPdf(options: {
  title: string;
  subtitle?: string;
  records: TrainingRecord[];
  isAdmin: boolean;
  fileName?: string;
}): PdfDocumentPayload {
  const { title, subtitle, records, isAdmin, fileName = 'MOIL_Complete_Excel_Data_Report.pdf' } = options;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a3' });
  const marginX = 24;

  let execCount = 0;
  let nonExecCount = 0;
  let prCount = 0;
  const seenEmp = new Set<string>();
  records.forEach((r) => {
    if (seenEmp.has(r.empNo)) return;
    seenEmp.add(r.empNo);
    const cat = classifyWorkforceCategory(r);
    if (cat === 'Executive') execCount++;
    else if (cat === 'PR Worker') prCount++;
    else nonExecCount++;
  });
  const totalDays = sumTrainingDurationDays(records);

  const summarySubtitle =
    subtitle ||
    `${records.length} rows | ${seenEmp.size} unique emp (${execCount} Exec, ${nonExecCount} Non-Exec, ${prCount} PR) | ${totalDays} training-days`;
  const startY = drawReportHeaderBand(doc, title, summarySubtitle, marginX);

  const headers = [
    'Sr.',
    'Emp No.',
    'Employee Name',
    'Grade',
    'Designation',
    'Batch',
    'Mine Name',
    'M/F',
    'Exec / Non-Exec',
    'Category',
    'Training Name',
    'Venue',
    'Start Date',
    'End Date',
    'Duration',
    'Organized By',
    'Out / In',
    'Status',
    'Emp Group',
    'Subgrp',
    'Subgroup Text',
    'Dept',
    'Subarea Text',
    'Dept Name',
    'Retirement',
    ...(isAdmin ? ['Caste'] : []),
    'Mobile',
    'Email ID',
  ];

  const body = records.map((r, i) => [
    pdfSafe(r.srNo || String(i + 1)),
    pdfSafe(r.empNo),
    pdfSafe(r.employeeName),
    pdfSafe(r.grade || ''),
    pdfSafe(r.designation || ''),
    pdfSafe(r.batch || ''),
    pdfSafe(r.mineName || ''),
    pdfSafe(r.gender || ''),
    pdfSafe(r.executiveCategory || ''),
    pdfSafe(classifyWorkforceCategory(r)),
    pdfSafe(r.trainingName),
    pdfSafe(r.venue || ''),
    pdfSafe(formatDisplayDate(r.trainingDateFrom)),
    pdfSafe(formatDisplayDate(r.trainingDateTo || r.trainingDateFrom)),
    pdfSafe(formatTrainingDuration(r.trainingDateFrom, r.trainingDateTo)),
    pdfSafe(r.organizedBy || ''),
    pdfSafe(r.outsideInside || ''),
    pdfSafe(r.employmentStatus || ''),
    pdfSafe(r.employeeGroup || ''),
    pdfSafe(r.employeeSubgroup || ''),
    pdfSafe(r.employeeSubgroupText || ''),
    pdfSafe(r.department || ''),
    pdfSafe(r.personnelSubareaText || ''),
    pdfSafe(r.nameOfDepartment || ''),
    pdfSafe(formatDisplayDate(r.dateOfRetirement)),
    ...(isAdmin ? [pdfSafe(r.caste || '')] : []),
    pdfSafe(isAdmin ? r.mobileNumber || '' : maskMobileNumber(r.mobileNumber)),
    pdfSafe(isAdmin ? r.emailId || '' : maskEmail(r.emailId)),
  ]);

  autoTable(doc, {
    startY,
    head: [headers],
    body,
    styles: {
      fontSize: 5.5,
      cellPadding: 2.4,
      lineColor: SLATE_200,
      lineWidth: 0.3,
      overflow: 'linebreak',
      textColor: SLATE_900,
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 5.5,
      cellPadding: 2.8,
    },
    alternateRowStyles: {
      fillColor: SLATE_50,
    },
    margin: { left: marginX, right: marginX, bottom: 34 },
  });

  addPageFooters(
    doc,
    `MOIL Employee 360  |  Complete Excel Source Data (A3 Wide Print)  |  ${records.length} records`,
  );
  return finalizePayload(
    doc,
    title,
    `${records.length} rows | A3 Landscape wide-print (all preserved Excel columns + Duration)`,
    fileName,
  );
}

export function buildProgrammeSummaryPdf(options: {
  programme: TrainingProgramme;
  participants: TrainingRecord[];
  feedbackRequests: FeedbackRequest[];
  feedbackResponses: FeedbackResponse[];
  isAdmin: boolean;
}): PdfDocumentPayload {
  const { programme, participants, feedbackRequests, feedbackResponses, isAdmin } = options;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const marginX = 32;
  const progReqs = feedbackRequests.filter((r) => r.trainingProgrammeId === programme.id);
  const submitted = progReqs.filter((r) => r.status === 'Submitted').length;
  const reqIds = new Set(progReqs.map((r) => r.id));
  const progResps = feedbackResponses.filter((r) => reqIds.has(r.feedbackRequestId));
  const avgRating =
    progResps.length > 0
      ? progResps.reduce((s, r) => s + r.averageRating, 0) / progResps.length
      : null;

  let y = drawReportHeaderBand(
    doc,
    `Training Programme Report — ${programme.trainingId}`,
    programme.status,
    marginX,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...NAVY);
  doc.text(pdfSafe(programme.name), marginX, y + 6);
  y += 16;

  autoTable(doc, {
    startY: y,
    body: [
      [
        'Start Date',
        pdfSafe(formatDisplayDate(programme.dateFrom)),
        'End Date',
        pdfSafe(formatDisplayDate(programme.dateTo || programme.dateFrom)),
        'Duration',
        pdfSafe(formatTrainingDuration(programme.dateFrom, programme.dateTo)),
      ],
      [
        'Venue',
        pdfSafe(programme.venue || '-'),
        'Organized By',
        pdfSafe(programme.organizer || '-'),
        'Mode',
        pdfSafe(programme.locationType || '-'),
      ],
      [
        'Participants',
        String(participants.length || programme.participantCount),
        'Feedback Submitted',
        `${submitted} / ${progReqs.length}`,
        'Avg. Rating',
        avgRating !== null ? `${avgRating.toFixed(2)} / 5` : '-',
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 4.5, lineColor: SLATE_200, lineWidth: 0.4 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: SLATE_50, textColor: SLATE_600, cellWidth: 85 },
      2: { fontStyle: 'bold', fillColor: SLATE_50, textColor: SLATE_600, cellWidth: 95 },
      4: { fontStyle: 'bold', fillColor: SLATE_50, textColor: SLATE_600, cellWidth: 75 },
    },
    margin: { left: marginX, right: marginX },
  });

  y = getLastTableY(doc, y + 60) + 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...NAVY);
  doc.text(`PARTICIPANT ROSTER (${participants.length})`, marginX, y);
  y += 8;

  const reqByEmp = new Map<string, FeedbackRequest>();
  progReqs.forEach((r) => reqByEmp.set(r.empNo, r));

  autoTable(doc, {
    startY: y,
    head: [
      [
        'Sr.',
        'Emp No.',
        'Employee Name',
        'Category',
        'Grade',
        'Designation',
        'Mine',
        'Department',
        'Attendance',
        'Feedback',
        'Mobile',
        'Email',
      ],
    ],
    body: participants.map((p, i) => {
      const req = reqByEmp.get(p.empNo);
      const dl = req ? getFeedbackDeadlineState(req) : null;
      return [
        pdfSafe(String(i + 1)),
        pdfSafe(p.empNo),
        pdfSafe(p.employeeName),
        pdfSafe(classifyWorkforceCategory(p)),
        pdfSafe(p.grade || '-'),
        pdfSafe(p.designation || '-'),
        pdfSafe(p.mineName || '-'),
        pdfSafe(p.nameOfDepartment || p.department || '-'),
        pdfSafe(p.attendanceStatus || 'Completed'),
        pdfSafe(dl ? dl.label : p.feedbackStatus || 'Not Requested'),
        pdfSafe(isAdmin ? p.mobileNumber || '-' : maskMobileNumber(p.mobileNumber)),
        pdfSafe(isAdmin ? p.emailId || '-' : maskEmail(p.emailId)),
      ];
    }),
    styles: { fontSize: 6.8, cellPadding: 3.5, lineColor: SLATE_200, lineWidth: 0.4, overflow: 'linebreak' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: SLATE_50 },
    margin: { left: marginX, right: marginX, bottom: 36 },
  });

  addPageFooters(
    doc,
    `MOIL Employee 360  |  Programme Report: ${programme.trainingId}  |  ${programme.name}`,
  );
  return finalizePayload(
    doc,
    `Programme Report — ${programme.name}`,
    `${programme.trainingId} | ${participants.length} participants`,
    `MOIL_Programme_${safeFileSegment(programme.trainingId)}_${safeFileSegment(programme.name)}.pdf`,
  );
}
