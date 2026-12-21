import React, { useEffect, useState } from 'react';
import {
  X,
  QrCode,
  Download,
  RefreshCw,
  ShieldOff,
  FileText,
  GraduationCap,
  MessageSquareText,
  Award,
  Printer,
} from 'lucide-react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { Employee, EmployeeQrCode, TrainingRecord } from '../types';
import {
  buildEmployeeQrUrl,
  downloadQrPng,
  downloadSingleQrPdf,
  generateSecureQrTokenPayload,
  renderQrDataUrl,
} from '../lib/qr';
import {
  classifyWorkforceCategory,
  formatDisplayDate,
  formatTrainingDuration,
  getFeedbackDeadlineState,
  maskEmail,
  maskMobileNumber,
} from '../lib/utils';
import {
  buildBulkCertificatesPdf,
  buildEmployeeDossierPdf,
  buildTrainingCertificatePdf,
} from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { useToast } from './Toast';
import { usePdfPreview } from './PdfPreviewModal';
import { MOIL_LOGO_URL } from '../lib/constants';

interface EmployeeProfileDrawerProps {
  employee: Employee | null;
  onClose: () => void;
  onEdit?: (employee: Employee) => void;
}

export function EmployeeProfileDrawer({
  employee,
  onClose,
  onEdit,
}: EmployeeProfileDrawerProps) {
  const { firebaseUser, isAdmin, role } = useAuth();
  const { trainingRecords, feedbackRequests, feedbackResponses, qrCodes } = useData();
  const { notify } = useToast();
  const { openPdfPreview } = usePdfPreview();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [rawLinkUrl, setRawLinkUrl] = useState<string>('');
  const [qrBusy, setQrBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);

  const empQr: EmployeeQrCode | undefined = employee
    ? qrCodes.find((q) => q.employeeDocId === employee.id && q.active) ||
      qrCodes.find((q) => q.employeeDocId === employee.id)
    : undefined;

  useEffect(() => {
    let active = true;
    if (!employee || !empQr || !empQr.active) {
      setQrDataUrl('');
      setRawLinkUrl('');
      return;
    }
    const url = buildEmployeeQrUrl(empQr.id);
    setRawLinkUrl(url);
    renderQrDataUrl(url, 240).then((data) => {
      if (active) setQrDataUrl(data);
    });
    return () => {
      active = false;
    };
  }, [employee, empQr]);

  if (!employee) return null;

  const empTrainings = trainingRecords.filter(
    (r) => r.employeeDocId === employee.id || r.empNo === employee.empNo,
  );
  const empFeedbackReqs = feedbackRequests.filter(
    (r) => r.employeeDocId === employee.id || r.empNo === employee.empNo,
  );
  const empFeedbackResps = feedbackResponses.filter(
    (r) => r.employeeDocId === employee.id || r.empNo === employee.empNo,
  );

  const handleGenerateQr = async (isRegenerate: boolean) => {
    if (!firebaseUser || !isAdmin) return;
    setQrBusy(true);
    try {
      const now = new Date().toISOString();
      const { rawToken, tokenHash, tokenPreview } = await generateSecureQrTokenPayload();

      if (empQr && empQr.active) {
        await updateDoc(doc(db, 'employee_qr_codes', empQr.id), {
          active: false,
          revokedAt: now,
          updatedAt: now,
        });
      }

      const newQr: Omit<EmployeeQrCode, 'id'> = {
        employeeDocId: employee.id,
        empNo: employee.empNo,
        employeeName: employee.employeeName,
        mineName: employee.mineName,
        tokenHash,
        tokenPreview,
        active: true,
        regeneratedCount: (empQr?.regeneratedCount || 0) + (isRegenerate ? 1 : 0),
        generatedBy: firebaseUser.uid,
        generatedAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'employee_qr_codes', rawToken), newQr);
      await updateDoc(doc(db, 'employees', employee.id), {
        qrTokenId: rawToken,
        updatedAt: now,
      });

      await logAuditEvent({
        action: isRegenerate ? 'QR_REGENERATED' : 'QR_GENERATED',
        entityType: 'employee_qr_codes',
        entityId: employee.id,
        description: `${isRegenerate ? 'Regenerated' : 'Generated'} permanent QR for Emp No. ${employee.empNo} (${employee.employeeName})`,
        userRole: role || 'admin',
      });

      notify('success', isRegenerate ? 'QR code regenerated' : 'QR code generated');
    } catch (err) {
      notify('error', 'QR update failed', err instanceof Error ? err.message : undefined);
      try {
        handleFirestoreError(err, OperationType.WRITE, 'employee_qr_codes');
      } catch {
        // surfaced via toast
      }
    } finally {
      setQrBusy(false);
    }
  };

  const handleRevokeQr = async () => {
    if (!empQr || !isAdmin) return;
    setQrBusy(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'employee_qr_codes', empQr.id), {
        active: false,
        revokedAt: now,
        updatedAt: now,
      });
      await logAuditEvent({
        action: 'QR_REVOKED',
        entityType: 'employee_qr_codes',
        entityId: empQr.id,
        description: `Revoked permanent QR for Emp No. ${employee.empNo}`,
        userRole: role || 'admin',
      });
      notify('info', 'QR code revoked', 'Scanning this token will now be rejected.');
    } catch (err) {
      notify('error', 'Failed to revoke QR code');
    } finally {
      setQrBusy(false);
    }
  };

  const handleOpenEmployeePdf = async () => {
    setPdfBusy('dossier');
    try {
      const payload = await buildEmployeeDossierPdf({
        employee,
        trainings: empTrainings,
        feedbackRequests: empFeedbackReqs,
        feedbackResponses: empFeedbackResps,
        qrCode: empQr,
        isAdmin,
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'EMPLOYEE_PDF_EXPORTED',
        entityType: 'employees',
        entityId: employee.id,
        description: `Generated PDF dossier report for Emp No. ${employee.empNo} (${employee.employeeName})`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'PDF generation failed', 'Unable to prepare employee report PDF.');
    } finally {
      setPdfBusy(null);
    }
  };

  const handleOpenCertificatePdf = async (trg: TrainingRecord) => {
    setPdfBusy(trg.id);
    try {
      const payload = await buildTrainingCertificatePdf({
        employee,
        training: trg,
        qrTokenId: empQr?.active ? empQr.id : undefined,
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'CERTIFICATE_PDF_EXPORTED',
        entityType: 'training_records',
        entityId: trg.id,
        description: `Generated completion certificate PDF for Emp No. ${employee.empNo} — ${trg.trainingName}`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Certificate generation failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const handleOpenAllCertificatesPdf = async () => {
    if (empTrainings.length === 0) return;
    setPdfBusy('all-certs');
    try {
      const payload = await buildBulkCertificatesPdf(
        empTrainings.map((t) => ({
          employee,
          training: t,
          qrTokenId: empQr?.active ? empQr.id : undefined,
        })),
        `Training Certificates — ${employee.employeeName}`,
        `MOIL_Certificates_${employee.empNo.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
      );
      openPdfPreview(payload);
      logAuditEvent({
        action: 'CERTIFICATES_BULK_EXPORTED',
        entityType: 'employees',
        entityId: employee.id,
        description: `Generated ${empTrainings.length} completion certificates PDF for Emp No. ${employee.empNo}`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Certificate pack failed');
    } finally {
      setPdfBusy(null);
    }
  };

  const details: Array<[string, string]> = [
    ['Employee ID', employee.empNo],
    ['Grade', employee.grade || '—'],
    ['Designation', employee.designation || '—'],
    ['Mine Name', employee.mineName || '—'],
    ['Department', employee.nameOfDepartment || employee.department || '—'],
    ['Gender', employee.gender || '—'],
    ['Category', classifyWorkforceCategory(employee)],
    ['Employee Group', employee.employeeGroup || '—'],
    ['Employee Subgroup', employee.employeeSubgroupText || employee.employeeSubgroup || '—'],
    ['Employment Status', employee.employmentStatus || 'Active'],
    ['Mobile Number', isAdmin ? employee.mobileNumber || '—' : maskMobileNumber(employee.mobileNumber)],
    ['Email ID', isAdmin ? employee.emailId || '—' : maskEmail(employee.emailId)],
    ['Date of Retirement', formatDisplayDate(employee.dateOfRetirement)],
    ...(isAdmin ? ([['Caste', employee.caste || '—']] as Array<[string, string]>) : []),
    ['Total Trainings Attended', String(empTrainings.length || employee.totalTrainings || 0)],
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <img
              src={MOIL_LOGO_URL}
              alt="MOIL Limited official logo"
              className="w-10 h-10 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0 mt-0.5"
            />
            <div className="min-w-0">
              <p className="text-xs font-mono text-slate-500 tabular-nums">
                Emp No. {employee.empNo} · {employee.mineName}
              </p>
              <h2 className="font-display text-xl font-semibold text-slate-900 truncate mt-0.5">
                {employee.employeeName}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {employee.designation || 'MOIL Employee'}
                {employee.deleted ? ' · Soft-Deleted' : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 justify-end">
            <button
              type="button"
              disabled={pdfBusy !== null}
              onClick={handleOpenEmployeePdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
              title="Preview, print, or download complete PDF report"
            >
              <Printer className="w-3.5 h-3.5" />
              {pdfBusy === 'dossier' ? 'Preparing...' : 'PDF Report'}
            </button>
            {isAdmin && onEdit && (
              <button
                type="button"
                onClick={() => onEdit(employee)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                Edit Profile
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700"
              aria-label="Close profile"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content — Vertical Stacked Employee Layout */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* QR Card Section (Vertical Stack) */}
          <div className="border border-slate-200 rounded-lg p-5 flex flex-col items-center gap-4 bg-slate-50/60 text-center">
            <div className="w-32 h-32 bg-white border border-slate-200 rounded-md flex items-center justify-center shrink-0 overflow-hidden">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="Employee QR Code" className="w-full h-full object-contain" />
              ) : (
                <QrCode className="w-10 h-10 text-slate-300" />
              )}
            </div>
            <div className="w-full">
              <h3 className="text-sm font-semibold text-slate-900">Permanent Employee QR</h3>
              <p className="text-xs text-slate-600 mt-1">
                {empQr?.active
                  ? `Active token (${empQr.tokenPreview}). Contains no personal data—verified on scan.`
                  : empQr
                    ? 'Previous QR code has been revoked.'
                    : 'No permanent QR code issued yet for this employee.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                {empQr?.active && rawLinkUrl && (
                  <>
                    <button
                      type="button"
                      onClick={() => downloadQrPng(rawLinkUrl, `MOIL_QR_${employee.empNo}.png`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PNG
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadSingleQrPdf(
                          employee.employeeName,
                          `Emp No. ${employee.empNo} · ${employee.mineName}`,
                          `Token: ${empQr.tokenPreview}`,
                          rawLinkUrl,
                          `MOIL_QR_${employee.empNo}.pdf`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      PDF Card
                    </button>
                  </>
                )}
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      disabled={qrBusy}
                      onClick={() => handleGenerateQr(Boolean(empQr))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F2744] rounded hover:bg-[#1A3A63] disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {empQr?.active ? 'Regenerate' : 'Generate QR'}
                    </button>
                    {empQr?.active && (
                      <button
                        type="button"
                        disabled={qrBusy}
                        onClick={handleRevokeQr}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-white border border-red-200 rounded hover:bg-red-50 disabled:opacity-60 cursor-pointer"
                      >
                        <ShieldOff className="w-3.5 h-3.5" />
                        Revoke
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Profile Details — Strictly Vertical Single-Column List */}
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Employee Details</h3>
            {!isAdmin && (
              <p className="text-xs text-slate-500 mb-3">
                Viewer access masks mobile numbers, email addresses, and hides caste information.
              </p>
            )}
            <dl className="flex flex-col border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden bg-white">
              {details.map(([label, val]) => (
                <div key={label} className="px-4 py-3 flex flex-col gap-0.5">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    {label}
                  </dt>
                  <dd className="text-sm font-medium text-slate-900 break-words">{val}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Training History — Vertical Stacked Cards */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-[#0F2744]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Training History ({empTrainings.length})
                </h3>
              </div>
              {empTrainings.length > 1 && (
                <button
                  type="button"
                  disabled={pdfBusy !== null}
                  onClick={handleOpenAllCertificatesPdf}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#0F2744] bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5" />
                  {pdfBusy === 'all-certs' ? 'Preparing...' : 'All Certificates PDF'}
                </button>
              )}
            </div>
            {empTrainings.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 border border-dashed border-slate-200 rounded-md text-center">
                No training records linked to this employee yet.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {empTrainings.map((t) => {
                  const fbReq = empFeedbackReqs.find(
                    (req) =>
                      (t.trainingProgrammeId && req.trainingProgrammeId === t.trainingProgrammeId) ||
                      req.trainingName.toLowerCase() === t.trainingName.toLowerCase(),
                  );
                  const fbResp = fbReq
                    ? empFeedbackResps.find((r) => r.feedbackRequestId === fbReq.id)
                    : undefined;
                  const dl = fbReq ? getFeedbackDeadlineState(fbReq) : null;
                  return (
                    <div
                      key={t.id}
                      className="border border-slate-200 rounded-lg overflow-hidden bg-white"
                    >
                      <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900">{t.trainingName}</p>
                          <p className="text-[11px] font-mono font-semibold text-[#0F2744] tabular-nums mt-0.5">
                            {formatTrainingDuration(t.trainingDateFrom, t.trainingDateTo)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={pdfBusy !== null}
                          onClick={() => handleOpenCertificatePdf(t)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#0F2744] bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                          title="Generate official training completion certificate PDF"
                        >
                          <Award className="w-3 h-3 text-[#B91C1C]" />
                          {pdfBusy === t.id ? 'Preparing...' : 'Certificate PDF'}
                        </button>
                      </div>
                      <dl className="divide-y divide-slate-100 text-xs">
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Start Date</dt>
                          <dd className="col-span-2 font-medium text-slate-900 tabular-nums">
                            {formatDisplayDate(t.trainingDateFrom)}
                          </dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">End Date</dt>
                          <dd className="col-span-2 font-medium text-slate-900 tabular-nums">
                            {formatDisplayDate(t.trainingDateTo || t.trainingDateFrom)}
                          </dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Duration</dt>
                          <dd className="col-span-2 font-semibold text-[#0F2744] tabular-nums">
                            {formatTrainingDuration(t.trainingDateFrom, t.trainingDateTo)}
                          </dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Venue</dt>
                          <dd className="col-span-2 text-slate-800">{t.venue || '—'}</dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Organized By</dt>
                          <dd className="col-span-2 text-slate-800">{t.organizedBy || '—'}</dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Type</dt>
                          <dd className="col-span-2 text-slate-800">{t.outsideInside || '—'}</dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Attendance</dt>
                          <dd className="col-span-2 font-medium text-[#0F2744]">
                            {t.attendanceStatus || 'Completed'}
                          </dd>
                        </div>
                        <div className="px-4 py-2 grid grid-cols-3 gap-2">
                          <dt className="text-slate-500">Feedback</dt>
                          <dd
                            className={`col-span-2 font-medium ${
                              dl?.status === 'Submitted'
                                ? 'text-[#15803D]'
                                : dl?.status === 'Overdue'
                                  ? 'text-[#B91C1C]'
                                  : dl?.status === 'DueSoon'
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                            }`}
                          >
                            {dl ? dl.label : t.feedbackStatus || 'Not Requested'}
                            {fbResp ? ` · ${fbResp.averageRating.toFixed(1)} / 5` : ''}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Feedback History — Vertical Stacked Cards */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <MessageSquareText className="w-4 h-4 text-[#0F2744]" />
              <h3 className="text-sm font-semibold text-slate-900">
                Feedback History ({empFeedbackReqs.length})
              </h3>
            </div>
            {empFeedbackReqs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 border border-dashed border-slate-200 rounded-md text-center">
                No feedback requests issued for this employee yet.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {empFeedbackReqs.map((req) => {
                  const resp = empFeedbackResps.find((r) => r.feedbackRequestId === req.id);
                  return (
                    <div
                      key={req.id}
                      className="border border-slate-200 rounded-lg p-4 bg-white flex flex-col gap-1.5 text-xs"
                    >
                      <p className="text-sm font-semibold text-slate-900">{req.trainingName}</p>
                      <div>
                        <span className="text-slate-500">Status: </span>
                        <span
                          className={`font-medium ${
                            req.status === 'Submitted'
                              ? 'text-[#15803D]'
                              : req.status === 'Reopened'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Average Rating: </span>
                        <span className="tabular-nums text-slate-800 font-medium">
                          {resp ? `${resp.averageRating.toFixed(1)} / 5` : 'Pending'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">SMS Status: </span>
                        <span className="text-slate-800">{req.smsStatus || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Email Status: </span>
                        <span className="text-slate-800">{req.emailStatus || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Source: </span>
                        <span className="text-slate-800">{req.source}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
