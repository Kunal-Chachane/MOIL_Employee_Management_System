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
  Send,
  AlertTriangle,
  Loader2,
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
  formatGenderFull,
  formatTrainingDuration,
  getFeedbackDeadlineState,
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
import { createEmployeeFeedbackAndNotify, dispatchFeedbackInvitation } from '../lib/feedbackAlerts';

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
  const {
    trainingRecords,
    feedbackRequests,
    feedbackResponses,
    feedbackForms,
    qrCodes,
    integrationStatus,
  } = useData();
  const { notify } = useToast();
  const { openPdfPreview } = usePdfPreview();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [rawLinkUrl, setRawLinkUrl] = useState<string>('');
  const [qrBusy, setQrBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [sendingWarningId, setSendingWarningId] = useState<string | null>(null);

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

  const handleSendFeedbackInvite = async () => {
    if (!employee || !firebaseUser || !isAdmin) return;
    setSendingFeedback(true);
    try {
      const latestTraining = empTrainings[0]?.trainingName || 'MOIL Safety & Induction Training';
      const defaultForm = feedbackForms.find((f) => f.isDefault);
      const { dispatch } = await createEmployeeFeedbackAndNotify({
        employee,
        trainingName: latestTraining,
        integrationStatus,
        firebaseUid: firebaseUser.uid,
        userRole: role || 'admin',
        defaultFormId: defaultForm?.id || '',
      });
      const summary = `SMS: ${dispatch.smsOk ? 'Sent' : dispatch.smsError || 'Not sent'} · Email: ${dispatch.emailOk ? 'Sent' : dispatch.emailError || 'Not sent'}`;
      notify(
        dispatch.smsOk || dispatch.emailOk ? 'success' : 'info',
        dispatch.smsOk || dispatch.emailOk
          ? 'Feedback form sent via SMS/Email'
          : 'Feedback link created (gateway pending)',
        summary,
      );
    } catch (err) {
      notify('error', 'Failed to send feedback request', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingFeedback(false);
    }
  };

  const handleSendWarning = async (
    reqId: string,
    trainingName: string,
    stage: 'Reminder_24h' | 'Reminder_48h',
    deadlineIso: string,
    currentCount: number,
  ) => {
    if (!employee || !firebaseUser || !isAdmin) return;
    setSendingWarningId(`${reqId}:${stage}`);
    try {
      const res = await dispatchFeedbackInvitation({
        feedbackRequestId: reqId,
        empNo: employee.empNo,
        employeeName: employee.employeeName,
        mineName: employee.mineName,
        trainingName,
        mobileNumber: employee.mobileNumber,
        emailId: employee.emailId,
        deadlineIso,
        messageType: stage,
        integrationStatus,
        firebaseUid: firebaseUser.uid,
        userRole: role || 'admin',
      });
      if (res.smsOk || res.emailOk) {
        const nextCount = Math.max(currentCount, stage === 'Reminder_48h' ? 2 : 1);
        await updateDoc(doc(db, 'feedback_requests', reqId), {
          reminderCount: nextCount,
          lastReminderAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        notify(
          'success',
          stage === 'Reminder_48h' ? '48h Final Warning sent' : '24h Warning sent',
          `SMS: ${res.smsOk ? 'Sent' : res.smsError || 'Not sent'} · Email: ${res.emailOk ? 'Sent' : res.emailError || 'Not sent'}`,
        );
      } else {
        notify(
          'error',
          'Warning not sent',
          `SMS: ${res.smsError || 'Skipped'} · Email: ${res.emailError || 'Skipped'}`,
        );
      }
    } catch (err) {
      notify('error', 'Warning dispatch failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingWarningId(null);
    }
  };

  const personalDetails: Array<[string, string]> = [
    ['Employee ID', employee.empNo],
    ['Employee Name', employee.employeeName],
    ['Gender', formatGenderFull(employee.gender)],
    ['Caste', employee.caste || '—'],
    ['Mobile Number', employee.mobileNumber || '—'],
    ['Email ID', employee.emailId || '—'],
    ['Date of Retirement', formatDisplayDate(employee.dateOfRetirement)],
  ];

  const workDetails: Array<[string, string]> = [
    ['Workforce Category', classifyWorkforceCategory(employee)],
    ['Grade', employee.grade || '—'],
    ['Designation', employee.designation || '—'],
    ['Mine Name', employee.mineName || '—'],
    ['Department', employee.nameOfDepartment || employee.department || '—'],
    ['Batch', employee.batch || '—'],
    ['Employee Group', employee.employeeGroup || '—'],
    ['Employee Subgroup', employee.employeeSubgroupText || employee.employeeSubgroup || '—'],
    ['Employment Status', employee.employmentStatus || 'Active'],
    ['Total Trainings Attended', String(empTrainings.length || employee.totalTrainings || 0)],
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 shrink-0">
          <div className="flex items-start justify-between gap-3 min-w-0">
            <div className="flex items-start gap-3 min-w-0">
              <img
                src={MOIL_LOGO_URL}
                alt="MOIL Limited official logo"
                className="w-10 h-10 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0 mt-0.5"
              />
              <div className="min-w-0">
                <p className="text-xs font-mono text-slate-500 tabular-nums truncate">
                  Emp No. {employee.empNo} · {employee.mineName}
                </p>
                <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-900 truncate mt-0.5">
                  {employee.employeeName}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 truncate">
                  {employee.designation || 'MOIL Employee'}
                  {employee.deleted ? ' · Soft-Deleted' : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="sm:hidden p-1.5 text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
              aria-label="Close profile"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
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
              className="hidden sm:inline-flex p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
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

          {/* Profile Details — 2 Vertical Sections */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Employee Details</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              {/* Section 1: Personal Details */}
              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="px-4 py-2.5 bg-[#0F2744]/5 border-b border-slate-200">
                  <p className="text-xs font-semibold text-[#0F2744] uppercase tracking-wide">
                    1. Personal Details
                  </p>
                </div>
                <dl className="flex flex-col divide-y divide-slate-100">
                  {personalDetails.map(([label, val]) => (
                    <div key={label} className="px-4 py-2.5 flex flex-col gap-0.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        {label}
                      </dt>
                      <dd className="text-sm font-medium text-slate-900 break-words">{val}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {/* Section 2: Work & Organizational Details */}
              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="px-4 py-2.5 bg-[#0F2744]/5 border-b border-slate-200">
                  <p className="text-xs font-semibold text-[#0F2744] uppercase tracking-wide">
                    2. Work &amp; Mine Details
                  </p>
                </div>
                <dl className="flex flex-col divide-y divide-slate-100">
                  {workDetails.map(([label, val]) => (
                    <div key={label} className="px-4 py-2.5 flex flex-col gap-0.5">
                      <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        {label}
                      </dt>
                      <dd className="text-sm font-medium text-slate-900 break-words">{val}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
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
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <MessageSquareText className="w-4 h-4 text-[#0F2744]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Feedback History ({empFeedbackReqs.length})
                </h3>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  disabled={sendingFeedback}
                  onClick={handleSendFeedbackInvite}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] rounded-md disabled:opacity-60 cursor-pointer"
                >
                  {sendingFeedback ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {sendingFeedback ? 'Sending...' : 'Send Feedback Form (SMS + Email)'}
                </button>
              )}
            </div>
            {empFeedbackReqs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 border border-dashed border-slate-200 rounded-md text-center">
                No feedback requests issued for this employee yet.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {empFeedbackReqs.map((req) => {
                  const resp = empFeedbackResps.find((r) => r.feedbackRequestId === req.id);
                  const dl = getFeedbackDeadlineState(req);
                  const isPending = req.status !== 'Submitted';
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
                          {req.status} {isPending ? `· ${dl.label}` : ''}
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
                        <span className="text-slate-500">Warnings Sent: </span>
                        <span className="text-slate-800 tabular-nums">{req.reminderCount ?? 0}</span>
                      </div>
                      {isAdmin && isPending && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 mt-1">
                          <button
                            type="button"
                            disabled={sendingWarningId !== null}
                            onClick={() =>
                              handleSendWarning(
                                req.id,
                                req.trainingName,
                                'Reminder_24h',
                                req.deadlineAt || dl.deadlineIso,
                                req.reminderCount ?? 0,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {sendingWarningId === `${req.id}:Reminder_24h` ? 'Sending...' : 'Send 24h Warning'}
                          </button>
                          <button
                            type="button"
                            disabled={sendingWarningId !== null}
                            onClick={() =>
                              handleSendWarning(
                                req.id,
                                req.trainingName,
                                'Reminder_48h',
                                req.deadlineAt || dl.deadlineIso,
                                req.reminderCount ?? 0,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#B91C1C] bg-red-50 border border-red-200 rounded hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {sendingWarningId === `${req.id}:Reminder_48h` ? 'Sending...' : 'Send 48h Final Warning'}
                          </button>
                        </div>
                      )}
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
