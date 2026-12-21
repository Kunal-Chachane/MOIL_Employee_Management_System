import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { exportRowsToCsv, exportRowsToExcel } from './excel';
import { getCachedMoilLogoDataUrl } from './logoAsset';

export function exportMultiSheetWorkbook(
  fileName: string,
  sheets: Array<{ name: string; rows: Array<Record<string, string | number>> }>,
) {
  const wb = XLSX.utils.book_new();
  sheets.forEach((s) => {
    const safeName = (s.name || 'Sheet').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Sheet';
    const ws =
      s.rows.length > 0
        ? XLSX.utils.json_to_sheet(s.rows)
        : XLSX.utils.aoa_to_sheet([['No records found for this report']]);
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  });
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportTableToPdf(
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  fileName: string,
) {
  const doc = new jsPDF({
    orientation: headers.length > 7 ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFillColor(15, 39, 68);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 56, 'F');
  const logoUrl = getCachedMoilLogoDataUrl();
  const textX = logoUrl ? 76 : 36;
  if (logoUrl) {
    doc.addImage(logoUrl, 'PNG', 36, 12, 32, 32);
  }
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('MOIL LIMITED — EMPLOYEE 360', textX, 24);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225);
  doc.text('Miniratna Government Enterprise | HQ: Nagpur, India | 11 Mines', textX, 34);
  doc.setFontSize(9.5);
  doc.setTextColor(241, 245, 249);
  doc.text(title, textX, 46);

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.text(`${subtitle} · Generated ${new Date().toLocaleString('en-IN')}`, 36, 72);

  autoTable(doc, {
    startY: 84,
    head: [headers],
    body: rows.map((r) => r.map((v) => String(v ?? ''))),
    styles: {
      fontSize: 7.5,
      cellPadding: 4,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [15, 39, 68],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 36, right: 36 },
  });

  doc.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

export function exportDataset(
  format: 'excel' | 'csv' | 'pdf',
  title: string,
  subtitle: string,
  sheetName: string,
  fileBaseName: string,
  objects: Record<string, string | number>[],
) {
  if (objects.length === 0) return;
  if (format === 'excel') {
    exportRowsToExcel(objects, sheetName, `${fileBaseName}.xlsx`);
    return;
  }
  if (format === 'csv') {
    exportRowsToCsv(objects, `${fileBaseName}.csv`);
    return;
  }
  const headers = Object.keys(objects[0]);
  const rows = objects.map((obj) => headers.map((h) => obj[h] ?? ''));
  exportTableToPdf(title, subtitle, headers, rows, `${fileBaseName}.pdf`);
}

