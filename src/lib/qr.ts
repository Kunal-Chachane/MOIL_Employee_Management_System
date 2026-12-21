import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import { Employee, EmployeeQrCode } from '../types';
import { safeRandomToken, sha256HexClient } from './utils';
import { preloadMoilLogoDataUrl } from './logoAsset';

export async function generateSecureQrTokenPayload(): Promise<{
  rawToken: string;
  tokenHash: string;
  tokenPreview: string;
}> {
  try {
    const res = await fetch('/api/qr/generate-token', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as {
        token: string;
        tokenHash: string;
        tokenPreview: string;
      };
      return {
        rawToken: data.token,
        tokenHash: data.tokenHash,
        tokenPreview: data.tokenPreview,
      };
    }
  } catch {
    // Fallback to Web Crypto CSPRNG if API route unreachable
  }
  const rawToken = safeRandomToken(24);
  const tokenHash = await sha256HexClient(rawToken);
  return {
    rawToken,
    tokenHash,
    tokenPreview: `${rawToken.slice(0, 6)}...${rawToken.slice(-4)}`,
  };
}

export function buildEmployeeQrUrl(token: string): string {
  const origin = window.location.origin;
  return `${origin}/?scan=${encodeURIComponent(token)}`;
}

export function buildFeedbackQrUrl(requestId: string): string {
  const origin = window.location.origin;
  return `${origin}/?feedback=${encodeURIComponent(requestId)}`;
}

export async function renderQrDataUrl(text: string, width = 320): Promise<string> {
  return QRCode.toDataURL(text, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F2744',
      light: '#FFFFFF',
    },
  });
}

export async function downloadQrPng(urlText: string, fileName: string) {
  const dataUrl = await renderQrDataUrl(urlText, 512);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export async function downloadSingleQrPdf(
  title: string,
  subtitle: string,
  footerText: string,
  urlText: string,
  fileName: string,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a6' });
  const [qrData, logoData] = await Promise.all([
    renderQrDataUrl(urlText, 512),
    preloadMoilLogoDataUrl(),
  ]);

  // Header band
  doc.setFillColor(15, 39, 68);
  doc.rect(0, 0, 105, 24, 'F');
  if (logoData) {
    doc.addImage(logoData, 'PNG', 6, 4.5, 15, 15);
  }
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12.5);
  doc.setFont('helvetica', 'bold');
  doc.text('MOIL LIMITED', 56, 10.5, { align: 'center' });
  doc.setFontSize(6.6);
  doc.setFont('helvetica', 'normal');
  doc.text('Miniratna Govt. Enterprise | HQ: Nagpur', 56, 15.5, { align: 'center' });
  doc.setFontSize(6.8);
  doc.text('Employee 360 Identification & Training Portal', 56, 20, { align: 'center' });

  // QR Image
  doc.addImage(qrData, 'PNG', 22.5, 30, 60, 60);

  // Card text (no sensitive PII like phone/email/caste)
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(title.slice(0, 34), 52.5, 101, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(subtitle.slice(0, 44), 52.5, 109, { align: 'center' });

  doc.setDrawColor(226, 232, 240);
  doc.line(15, 120, 90, 120);

  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7);
  doc.text(footerText.slice(0, 56), 52.5, 127, { align: 'center' });
  doc.text('Authorized MOIL portal sign-in required to inspect profile.', 52.5, 133, {
    align: 'center',
  });

  doc.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

export async function downloadBulkQrCardsPdf(
  entries: Array<{ employee: Employee; qr: EmployeeQrCode; qrUrl: string }>,
  fileName = 'MOIL_Employee_QR_Cards.pdf',
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoData = await preloadMoilLogoDataUrl();
  const cardW = 86;
  const cardH = 54;
  const marginX = 14;
  const marginY = 14;
  const gapX = 10;
  const gapY = 8;
  const cols = 2;
  const rows = 4;
  const perPage = cols * rows;

  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && i % perPage === 0) {
      doc.addPage();
    }
    const idx = i % perPage;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);

    const { employee, qr, qrUrl } = entries[i];
    const qrData = await renderQrDataUrl(qrUrl, 256);

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, cardW, cardH, 2, 2);

    doc.setFillColor(15, 39, 68);
    doc.rect(x, y, cardW, 10, 'F');
    if (logoData) {
      doc.addImage(logoData, 'PNG', x + 2.5, y + 1.2, 7.6, 7.6);
    }
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(7.8);
    doc.setFont('helvetica', 'bold');
    doc.text('MOIL EMPLOYEE 360', x + (logoData ? 12 : 4), y + 6.4);

    doc.addImage(qrData, 'PNG', x + 4, y + 13, 34, 34);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text(employee.employeeName.slice(0, 22), x + 41, y + 20);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(`ID: ${employee.empNo}`, x + 41, y + 26);
    doc.text((employee.designation || 'Employee').slice(0, 26), x + 41, y + 32);
    doc.text(`Mine: ${employee.mineName.slice(0, 22)}`, x + 41, y + 38);
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Token: ${qr.tokenPreview}`, x + 41, y + 45);
  }

  doc.save(fileName);
}
