import React, { useRef, useState } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
} from 'lucide-react';
import { doc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clearImportedDatabaseData,
  DatabaseResetProgress,
} from '../lib/databaseReset';
import { downloadExcelTemplate, ExcelParseResult, parseTrainingWorkbook } from '../lib/excel';
import {
  classifyWorkforceCategory,
  employeeDocIdFromEmpNo,
  maskEmail,
  maskMobileNumber,
  programmeDocIdFromKey,
  safeRandomToken,
  sanitizeDocId,
  sha256HexClient,
} from '../lib/utils';
import { EXCEL_SOURCE_SHEET_NAME, MOIL_LOGO_URL } from '../lib/constants';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { logAuditEvent } from '../lib/audit';
import { useToast } from './Toast';

interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
}

const SUPPORTED_EXT_RE = /\.(xlsx|xls|csv)$/i;

export function ExcelImportModal({ open, onClose }: ExcelImportModalProps) {
  const { firebaseUser, role, isAdmin } = useAuth();
  const { employees, programmes, trainingRecords, qrCodes, feedbackRequests, integrationStatus } = useData();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [clearingOnly, setClearingOnly] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [replaceOldData, setReplaceOldData] = useState(false);
  const [clearProgress, setClearProgress] = useState<DatabaseResetProgress | null>(null);
  const [autoIssueQr, setAutoIssueQr] = useState(true);
  const [autoIssueFeedback, setAutoIssueFeedback] = useState(true);
  const [deadlineDays, setDeadlineDays] = useState(7);
  const [progress, setProgress] = useState<{ done: number; total: number; speed?: string } | null>(null);
  const [parseResult, setParseResult] = useState<ExcelParseResult | null>(null);
  const [summary, setSummary] = useState<{
    employeesUpserted: number;
    programmesUpserted: number;
    recordsSaved: number;
    qrCodesCreated: number;
    feedbackRequestsCreated: number;
    skippedInvalid: number;
    deletedOldCount?: number;
    durationMs: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const hasExistingData =
    employees.length > 0 ||
    programmes.length > 0 ||
    trainingRecords.length > 0 ||
    qrCodes.length > 0 ||
    feedbackRequests.length > 0;

  const reset = () => {
    setParseResult(null);
    setSummary(null);
    setErrorMsg(null);
    setProgress(null);
    setClearProgress(null);
    setConfirmClearOpen(false);
    setReplaceOldData(false);
    setIsDragging(false);
    dragDepthRef.current = 0;
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClearOldDatabaseOnly = async () => {
    if (!isAdmin || clearingOnly || importing) return;
    setClearingOnly(true);
    setErrorMsg(null);
    setClearProgress(null);
    try {
      const res = await clearImportedDatabaseData({
        userRole: role || 'admin',
        onProgress: (p) => setClearProgress(p),
      });
      setConfirmClearOpen(false);
      setReplaceOldData(false);
      notify(
        'success',
        'Old database cleared',
        `Removed ${res.totalDeleted} old records in ${(res.durationMs / 1000).toFixed(1)}s. You can now upload your new Excel sheet.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear old database records.');
    } finally {
      setClearingOnly(false);
      setClearProgress(null);
    }
  };

  const processFile = async (file: File) => {
    if (!SUPPORTED_EXT_RE.test(file.name)) {
      setErrorMsg(`Unsupported file "${file.name}". Please drop an .xlsx, .xls, or .csv file.`);
      return;
    }
    setErrorMsg(null);
    setSummary(null);
    setParsing(true);
    try {
      const result = await parseTrainingWorkbook(file);
      if (result.rows.length === 0) {
        setErrorMsg('No employee or training rows found in the selected workbook.');
      }
      setParseResult(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse Excel or CSV file.');
    } finally {
      setParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleCommitImport = async () => {
    if (!parseResult || !firebaseUser) return;
    const validRows = parseResult.rows.filter((r) => r.errors.length === 0);
    if (validRows.length === 0) {
      setErrorMsg('No valid rows to import.');
      return;
    }

    setImporting(true);
    setErrorMsg(null);
    setClearProgress(null);
    const t0 = performance.now();

    try {
      let deletedOldCount = 0;
      if (replaceOldData && isAdmin) {
        const wipeRes = await clearImportedDatabaseData({
          userRole: role || 'admin',
          onProgress: (p) => setClearProgress(p),
        });
        deletedOldCount = wipeRes.totalDeleted;
        setClearProgress(null);
      }

      const now = new Date().toISOString();
      const uid = firebaseUser.uid;

      const empMap = new Map<
        string,
        {
          docId: string;
          payload: Record<string, unknown>;
          trainingCount: number;
        }
      >();
      const progMap = new Map<
        string,
        {
          docId: string;
          payload: Record<string, unknown>;
          participants: Set<string>;
        }
      >();

      for (let i = 0; i < validRows.length; i++) {
        const row = validRows[i];
        const empDocId = employeeDocIdFromEmpNo(row.empNo);
        const existingEmp = empMap.get(empDocId);
        if (!existingEmp) {
          empMap.set(empDocId, {
            docId: empDocId,
            trainingCount: row.trainingName ? 1 : 0,
            payload: {
              empNo: row.empNo,
              employeeName: row.employeeName,
              grade: row.grade,
              designation: row.designation,
              batch: row.batch,
              mineName: row.mineName,
              gender: row.gender,
              executiveCategory: row.executiveCategory,
              employmentStatus: row.employmentStatus || 'Active',
              employeeGroup: row.employeeGroup,
              employeeSubgroup: row.employeeSubgroup,
              employeeSubgroupText: row.employeeSubgroupText,
              department: row.department,
              personnelSubareaText: row.personnelSubareaText,
              nameOfDepartment: row.nameOfDepartment || row.department,
              dateOfRetirement: row.dateOfRetirement,
              caste: row.caste,
              mobileNumber: row.mobileNumber,
              emailId: row.emailId,
              deleted: false,
              createdBy: uid,
              createdAt: now,
              updatedAt: now,
            },
          });
        } else {
          if (row.trainingName) existingEmp.trainingCount += 1;
          if (!existingEmp.payload['mobileNumber'] && row.mobileNumber) {
            existingEmp.payload['mobileNumber'] = row.mobileNumber;
          }
          if (!existingEmp.payload['emailId'] && row.emailId) {
            existingEmp.payload['emailId'] = row.emailId;
          }
        }

        if (row.trainingName) {
          const progDocId = programmeDocIdFromKey(row.trainingName, row.trainingDateFrom);
          const existingProg = progMap.get(progDocId);
          if (!existingProg) {
            const locType = /out/i.test(row.outsideInside)
              ? 'Outside'
              : /in/i.test(row.outsideInside)
                ? 'Inside'
                : '';
            progMap.set(progDocId, {
              docId: progDocId,
              participants: new Set([empDocId]),
              payload: {
                trainingId: progDocId.replace(/^trg_/, '').slice(0, 48).toUpperCase(),
                name: row.trainingName,
                venue: row.venue,
                organizer: row.organizedBy,
                dateFrom: row.trainingDateFrom,
                dateTo: row.trainingDateTo,
                locationType: locType,
                mineName: row.mineName,
                department: row.nameOfDepartment || row.department,
                status: 'Completed',
                participantCount: 1,
                createdBy: uid,
                createdAt: now,
                updatedAt: now,
              },
            });
          } else {
            existingProg.participants.add(empDocId);
          }
        }
      }

      type WriteOp = { col: string; id: string; data: Record<string, unknown> };
      const ops: WriteOp[] = [];
      const empOpMap = new Map<string, WriteOp>();

      empMap.forEach((entry) => {
        const op: WriteOp = {
          col: 'employees',
          id: entry.docId,
          data: { ...entry.payload, totalTrainings: entry.trainingCount },
        };
        ops.push(op);
        empOpMap.set(entry.docId, op);
      });

      progMap.forEach((entry) => {
        ops.push({
          col: 'training_programmes',
          id: entry.docId,
          data: { ...entry.payload, participantCount: entry.participants.size },
        });
      });

      validRows.forEach((row, idx) => {
        const empDocId = employeeDocIdFromEmpNo(row.empNo);
        const progDocId = row.trainingName
          ? programmeDocIdFromKey(row.trainingName, row.trainingDateFrom)
          : '';
        const recId = sanitizeDocId(`rec_${row.empNo}_${row.srNo || idx}_${row.trainingDateFrom || 'nd'}`);
        ops.push({
          col: 'training_records',
          id: recId,
          data: {
            srNo: row.srNo,
            empNo: row.empNo,
            employeeDocId: empDocId,
            employeeName: row.employeeName,
            grade: row.grade,
            designation: row.designation,
            batch: row.batch,
            mineName: row.mineName,
            gender: row.gender,
            executiveCategory: row.executiveCategory,
            trainingProgrammeId: progDocId,
            trainingName: row.trainingName || 'Untitled Training',
            venue: row.venue,
            trainingDateFrom: row.trainingDateFrom,
            trainingDateTo: row.trainingDateTo,
            organizedBy: row.organizedBy,
            outsideInside: row.outsideInside,
            employmentStatus: row.employmentStatus,
            employeeGroup: row.employeeGroup,
            employeeSubgroup: row.employeeSubgroup,
            employeeSubgroupText: row.employeeSubgroupText,
            department: row.department,
            personnelSubareaText: row.personnelSubareaText,
            nameOfDepartment: row.nameOfDepartment || row.department,
            dateOfRetirement: row.dateOfRetirement,
            caste: row.caste,
            mobileNumber: row.mobileNumber,
            emailId: row.emailId,
            attendanceStatus: 'Completed',
            feedbackStatus: 'Not Requested',
            createdBy: uid,
            createdAt: now,
            updatedAt: now,
          },
        });
      });

      // Parallel SHA-256 QR token generation with O(1) employee op lookup
      // If old database was just wiped, start fresh so every new employee receives a QR code.
      const existingActiveQrEmps = replaceOldData
        ? new Set<string>()
        : new Set(qrCodes.filter((q) => q.active).map((q) => q.employeeDocId));
      let qrCodesCreated = 0;
      if (autoIssueQr) {
        const needingQr = Array.from(empMap.values()).filter(
          (entry) => !existingActiveQrEmps.has(entry.docId),
        );
        const HASH_CHUNK = 128;
        for (let i = 0; i < needingQr.length; i += HASH_CHUNK) {
          const slice = needingQr.slice(i, i + HASH_CHUNK);
          const generated = await Promise.all(
            slice.map(async (entry) => {
              const rawToken = safeRandomToken(24);
              const tokenHash = await sha256HexClient(rawToken);
              return { entry, rawToken, tokenHash };
            }),
          );
          generated.forEach(({ entry, rawToken, tokenHash }) => {
            ops.push({
              col: 'employee_qr_codes',
              id: rawToken,
              data: {
                employeeDocId: entry.docId,
                empNo: String(entry.payload['empNo'] || ''),
                employeeName: String(entry.payload['employeeName'] || ''),
                mineName: String(entry.payload['mineName'] || ''),
                tokenHash,
                tokenPreview: `${rawToken.slice(0, 6)}...${rawToken.slice(-4)}`,
                active: true,
                regeneratedCount: 0,
                generatedBy: uid,
                generatedAt: now,
                updatedAt: now,
              },
            });
            const empOp = empOpMap.get(entry.docId);
            if (empOp) empOp.data['qrTokenId'] = rawToken;
            qrCodesCreated++;
          });
        }
      }

      // Automatic unique Employee-Training Feedback QR requests & SMS queue
      const existingFbPairs = replaceOldData
        ? new Set<string>()
        : new Set(feedbackRequests.map((r) => `${r.empNo}__${r.trainingProgrammeId}`));
      const smsConfigured = Boolean(integrationStatus?.sms.configured);
      const emailConfigured = Boolean(integrationStatus?.email.configured);
      const smsProviderLabel =
        integrationStatus?.sms.provider === 'twilio' ? 'Twilio' : 'MSG91';
      const deadlineIso = new Date(
        Date.now() + Math.max(1, Number(deadlineDays) || 7) * 86400000,
      ).toISOString();
      let feedbackRequestsCreated = 0;

      if (autoIssueFeedback) {
        validRows.forEach((row) => {
          if (!row.trainingName) return;
          const empDocId = employeeDocIdFromEmpNo(row.empNo);
          const progDocId = programmeDocIdFromKey(row.trainingName, row.trainingDateFrom);
          const pairKey = `${row.empNo}__${progDocId}`;
          if (existingFbPairs.has(pairKey)) return;
          existingFbPairs.add(pairKey);

          const fbTokenId = `fb_${safeRandomToken(12)}`;
          const mobile = row.mobileNumber || '';
          const email = row.emailId || '';
          ops.push({
            col: 'feedback_requests',
            id: fbTokenId,
            data: {
              employeeDocId: empDocId,
              empNo: row.empNo,
              employeeName: row.employeeName,
              mineName: row.mineName,
              department: row.nameOfDepartment || row.department,
              executiveCategory: classifyWorkforceCategory(row),
              maskedMobile: maskMobileNumber(mobile),
              maskedEmail: maskEmail(email),
              trainingProgrammeId: progDocId,
              trainingId: progDocId.replace(/^trg_/, '').slice(0, 48).toUpperCase(),
              trainingName: row.trainingName,
              feedbackFormId: 'default_moil_standard',
              status: 'Pending',
              smsStatus: smsConfigured ? 'Pending' : 'NotConfigured',
              emailStatus: email ? (emailConfigured ? 'Pending' : 'NotConfigured') : 'NoEmail',
              deadlineAt: deadlineIso,
              reminderCount: 0,
              maxReminders: 3,
              source: 'Internal',
              createdAt: now,
              updatedAt: now,
            },
          });

          if (mobile) {
            ops.push({
              col: 'sms_notifications',
              id: `sms_${safeRandomToken(10)}`,
              data: {
                feedbackRequestId: fbTokenId,
                empNo: row.empNo,
                employeeName: row.employeeName,
                mobileNumber: mobile,
                mineName: row.mineName,
                trainingProgrammeId: progDocId,
                trainingName: row.trainingName,
                messageType: 'Invitation',
                messageBody: `Dear ${row.employeeName}, please submit your feedback for "${row.trainingName}": ${window.location.origin}/?feedback=${fbTokenId}`,
                provider: smsConfigured ? smsProviderLabel : 'NotConfigured',
                status: mobile.replace(/\D/g, '').length < 10 ? 'InvalidNumber' : 'Pending',
                scheduledAt: now,
                retryCount: 0,
                createdAt: now,
                updatedAt: now,
              },
            });
          }
          feedbackRequestsCreated++;
        });
      }

      // Parallel Firestore writeBatch commits (450 ops/batch × concurrency 4)
      const BATCH_SIZE = 450;
      const CONCURRENCY = 4;
      const chunks: WriteOp[][] = [];
      for (let i = 0; i < ops.length; i += BATCH_SIZE) {
        chunks.push(ops.slice(i, i + BATCH_SIZE));
      }

      let doneOps = 0;
      setProgress({ done: 0, total: ops.length });

      for (let i = 0; i < chunks.length; i += CONCURRENCY) {
        const pool = chunks.slice(i, i + CONCURRENCY);
        await Promise.all(
          pool.map(async (chunk) => {
            const batch = writeBatch(db);
            for (let j = 0; j < chunk.length; j++) {
              const op = chunk[j];
              batch.set(doc(db, op.col, op.id), op.data, { merge: true });
            }
            await batch.commit();
            doneOps += chunk.length;
            const elapsedSec = Math.max(0.1, (performance.now() - t0) / 1000);
            setProgress({
              done: Math.min(doneOps, ops.length),
              total: ops.length,
              speed: `${Math.round(doneOps / elapsedSec)} writes/sec`,
            });
          }),
        );
      }

      const durationMs = Math.round(performance.now() - t0);
      const importSummary = {
        employeesUpserted: empMap.size,
        programmesUpserted: progMap.size,
        recordsSaved: validRows.length,
        qrCodesCreated,
        feedbackRequestsCreated,
        skippedInvalid: parseResult.invalidRowsCount,
        deletedOldCount: deletedOldCount > 0 ? deletedOldCount : undefined,
        durationMs,
      };
      setSummary(importSummary);

      await logAuditEvent({
        action: 'EXCEL_IMPORTED',
        entityType: 'training_records',
        description: `Fast-imported ${validRows.length} rows (${empMap.size} employees, ${progMap.size} programmes, ${qrCodesCreated} QR codes, ${feedbackRequestsCreated} feedback links) from "${parseResult.sheetName}" in ${(durationMs / 1000).toFixed(1)}s`,
        userRole: role || 'admin',
      });

      notify(
        'success',
        'Fast import complete',
        `${validRows.length} rows imported in ${(durationMs / 1000).toFixed(1)}s (${empMap.size} employees, ${qrCodesCreated} QR codes).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save imported records.');
      try {
        handleFirestoreError(err, OperationType.WRITE, 'employees/training_records');
      } catch {
        // surfaced in UI error banner
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg max-w-5xl w-full max-h-[90vh] flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={MOIL_LOGO_URL}
              alt="MOIL Limited official logo"
              className="w-9 h-9 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
                Fast Excel / CSV Workbook Import
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Drag &amp; drop or browse · Source worksheet:{' '}
                <span className="font-medium text-slate-700">{EXCEL_SOURCE_SHEET_NAME}</span> · Preserves leading zeros and duplicate employee IDs
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadExcelTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Blank Template
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                onClose();
              }}
              className="p-1.5 text-slate-400 hover:text-slate-700"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {!parseResult && !summary && (
            <div className="space-y-4">
              {isAdmin && hasExistingData && (
                <div className="p-4 bg-red-50/70 border border-red-200 rounded-lg space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Trash2 className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          Uploading a fresh Excel sheet? Clear old database first
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                          Existing data: {employees.length} employees · {programmes.length} programmes ·{' '}
                          {trainingRecords.length} training records · {qrCodes.length} QR codes ·{' '}
                          {feedbackRequests.length} feedback links
                        </p>
                      </div>
                    </div>
                    {!confirmClearOpen && (
                      <button
                        type="button"
                        onClick={() => setConfirmClearOpen(true)}
                        disabled={clearingOnly || parsing}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear Old Data
                      </button>
                    )}
                  </div>

                  {confirmClearOpen && (
                    <div className="pt-3 border-t border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-xs text-[#991B1B]">
                        This permanently deletes old employees, training records, programmes, QR codes,
                        feedback requests/responses, and pending alerts. Your admin account, settings,
                        and audit logs stay safe.
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmClearOpen(false)}
                          disabled={clearingOnly}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleClearOldDatabaseOnly}
                          disabled={clearingOnly}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer disabled:opacity-60"
                        >
                          {clearingOnly && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          {clearingOnly ? 'Deleting...' : 'Confirm & Delete Old Data'}
                        </button>
                      </div>
                    </div>
                  )}

                  {clearingOnly && clearProgress && (
                    <div className="pt-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-[#991B1B]">
                        <span>
                          Clearing {clearProgress.currentLabel} (
                          {clearProgress.completedCollections + 1}/{clearProgress.totalCollections})...
                        </span>
                        <span className="font-mono tabular-nums">
                          {clearProgress.deletedSoFar} deleted
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-red-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#B91C1C] transition-all"
                          style={{
                            width: `${Math.round(
                              ((clearProgress.completedCollections + 0.3) /
                                Math.max(1, clearProgress.totalCollections)) *
                                100,
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-lg p-10 text-center transition-colors ${
                  isDragging
                    ? 'border-[#B91C1C] bg-red-50/60 ring-2 ring-[#B91C1C]/20'
                    : 'border-slate-300 bg-slate-50/70 hover:border-[#0F2744]/60'
                }`}
              >
                <FileSpreadsheet
                  className={`w-11 h-11 mx-auto mb-3 transition-transform ${
                    isDragging ? 'text-[#B91C1C] scale-110' : 'text-[#0F2744]'
                  }`}
                />
                <h3 className="text-base font-semibold text-slate-900 mb-1">
                  {isDragging
                    ? 'Drop your Excel or CSV file here'
                    : 'Drag & Drop MOIL Training Workbook (.xlsx, .xls, .csv)'}
                </h3>
                <p className="text-sm text-slate-600 max-w-md mx-auto mb-5">
                  High-speed parser reads all 26 columns from the{' '}
                  <strong>{EXCEL_SOURCE_SHEET_NAME}</strong> sheet (or any CSV), preserves leading
                  zeros, and commits in parallel batches.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={parsing || clearingOnly}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0F2744] hover:bg-[#1A3A63] text-white text-sm font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {parsing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>{parsing ? 'Reading file fast...' : 'Or Browse Excel / CSV File'}</span>
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-sm text-[#B91C1C]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {parseResult && !summary && (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Worksheet</p>
                  <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                    {parseResult.sheetName}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Total Rows</p>
                  <p className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                    {parseResult.rows.length}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Unique Employees</p>
                  <p className="text-lg font-semibold text-[#0F2744] tabular-nums mt-0.5">
                    {parseResult.uniqueEmployees}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Multi-Training Rows</p>
                  <p className="text-lg font-semibold text-amber-700 tabular-nums mt-0.5">
                    {parseResult.duplicateEmpRows}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Invalid Rows</p>
                  <p className="text-lg font-semibold text-[#B91C1C] tabular-nums mt-0.5">
                    {parseResult.invalidRowsCount}
                  </p>
                </div>
              </div>

              {!parseResult.matchedExactSheet && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Exact sheet &ldquo;{EXCEL_SOURCE_SHEET_NAME}&rdquo; was not found. Using{' '}
                    <strong>{parseResult.sheetName}</strong> (available:{' '}
                    {parseResult.availableSheets.join(', ')}).
                  </span>
                </div>
              )}

              {parseResult.missingColumns.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800">
                  Optional/unmatched columns ({parseResult.missingColumns.length}):{' '}
                  {parseResult.missingColumns.join(', ')}
                </div>
              )}

              {/* Replace Old Data Toggle */}
              {isAdmin && hasExistingData && (
                <label className="p-3.5 bg-red-50/70 border border-red-200 rounded-md flex items-start gap-2.5 text-xs text-[#991B1B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceOldData}
                    onChange={(e) => setReplaceOldData(e.target.checked)}
                    className="mt-0.5 accent-[#B91C1C]"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      Replace old database (delete all existing records first)
                    </strong>{' '}
                    — Removes old {employees.length} employees, {trainingRecords.length} training
                    records, programmes, QR codes, feedback links/responses &amp; pending alerts
                    before importing this new Excel file.
                  </span>
                </label>
              )}

              {/* Automatic Post-Import Actions */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md flex flex-col sm:flex-row sm:items-center gap-4 text-xs text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIssueQr}
                    onChange={(e) => setAutoIssueQr(e.target.checked)}
                  />
                  <span>Auto-generate permanent Employee QR codes</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoIssueFeedback}
                    onChange={(e) => setAutoIssueFeedback(e.target.checked)}
                  />
                  <span>Auto-create Feedback QR links &amp; alert queue</span>
                </label>
                {autoIssueFeedback && (
                  <label className="flex items-center gap-2">
                    <span className="text-slate-600">Deadline (days):</span>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={deadlineDays}
                      onChange={(e) => setDeadlineDays(Math.max(1, Number(e.target.value) || 7))}
                      className="w-16 px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    />
                  </label>
                )}
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <p className="text-xs font-medium text-slate-700">
                    Validation preview (first {Math.min(25, parseResult.rows.length)} of{' '}
                    {parseResult.rows.length} rows) ·{' '}
                    <span className="text-[#15803D] tabular-nums">
                      Parsed in {parseResult.parseDurationMs} ms
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={reset}
                    className="text-xs text-[#0F2744] hover:underline cursor-pointer"
                  >
                    Choose another file
                  </button>
                </div>
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3 font-medium">Row</th>
                        <th className="py-2 px-3 font-medium">Emp No.</th>
                        <th className="py-2 px-3 font-medium">Employee Name</th>
                        <th className="py-2 px-3 font-medium">Mine</th>
                        <th className="py-2 px-3 font-medium">Training Name</th>
                        <th className="py-2 px-3 font-medium">From</th>
                        <th className="py-2 px-3 font-medium">Mobile</th>
                        <th className="py-2 px-3 font-medium">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parseResult.rows.slice(0, 25).map((row) => (
                        <tr key={row.rowNumber} className="hover:bg-slate-50">
                          <td className="py-2 px-3 tabular-nums text-slate-500">{row.rowNumber}</td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-900">
                            {row.empNo || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-900 whitespace-nowrap">
                            {row.employeeName || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                            {row.mineName}
                          </td>
                          <td className="py-2 px-3 text-slate-700 max-w-[220px] truncate">
                            {row.trainingName || '—'}
                          </td>
                          <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                            {row.trainingDateFrom || '—'}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600">
                            {row.mobileNumber || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {row.errors.length > 0 ? (
                              <span className="text-[#B91C1C] font-medium">
                                {row.errors.join('; ')}
                              </span>
                            ) : row.warnings.length > 0 ? (
                              <span className="text-amber-700">{row.warnings[0]}</span>
                            ) : (
                              <span className="text-[#15803D]">Valid</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {importing && clearProgress && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-md">
                  <div className="flex items-center justify-between text-xs text-[#991B1B] mb-2">
                    <span>
                      Clearing old {clearProgress.currentLabel} (
                      {clearProgress.completedCollections + 1}/{clearProgress.totalCollections})...
                    </span>
                    <span className="tabular-nums font-medium">
                      {clearProgress.deletedSoFar} deleted
                    </span>
                  </div>
                  <div className="w-full h-2 bg-red-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#B91C1C] transition-all"
                      style={{
                        width: `${Math.round(
                          ((clearProgress.completedCollections + 0.3) /
                            Math.max(1, clearProgress.totalCollections)) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {importing && !clearProgress && progress && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="flex items-center justify-between text-xs text-slate-700 mb-2">
                    <span>
                      Writing normalized records in parallel batches...
                      {progress.speed ? ` (${progress.speed})` : ''}
                    </span>
                    <span className="tabular-nums font-medium">
                      {progress.done} / {progress.total}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0F2744] transition-all"
                      style={{
                        width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {summary && (
            <div className="py-8 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-[#15803D] mx-auto" />
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Import Completed</h3>
                <p className="text-sm text-slate-600 mt-1">
                  {summary.deletedOldCount
                    ? `Cleared ${summary.deletedOldCount} old records, then saved all new records`
                    : 'All records saved'}{' '}
                  in Firestore in{' '}
                  <strong className="tabular-nums">{(summary.durationMs / 1000).toFixed(1)}s</strong>{' '}
                  and are live across dashboards and reports.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 max-w-3xl mx-auto pt-2">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Employees</p>
                  <p className="text-xl font-semibold text-[#0F2744] tabular-nums">
                    {summary.employeesUpserted}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Programmes</p>
                  <p className="text-xl font-semibold text-slate-900 tabular-nums">
                    {summary.programmesUpserted}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Records</p>
                  <p className="text-xl font-semibold text-slate-900 tabular-nums">
                    {summary.recordsSaved}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">QR Codes</p>
                  <p className="text-xl font-semibold text-[#15803D] tabular-nums">
                    {summary.qrCodesCreated}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Feedback Links</p>
                  <p className="text-xl font-semibold text-[#0F2744] tabular-nums">
                    {summary.feedbackRequestsCreated}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                  <p className="text-xs text-slate-500">Skipped</p>
                  <p className="text-xl font-semibold text-slate-700 tabular-nums">
                    {summary.skippedInvalid}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              reset();
              onClose();
            }}
            disabled={importing || clearingOnly}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            {summary ? 'Done' : 'Cancel'}
          </button>
          {parseResult && !summary && (
            <button
              type="button"
              onClick={handleCommitImport}
              disabled={importing || clearingOnly || parseResult.validRowsCount === 0}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-60 cursor-pointer"
            >
              {importing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {importing
                  ? clearProgress
                    ? 'Clearing old data...'
                    : 'Importing...'
                  : replaceOldData
                    ? `Replace Old Data & Import ${parseResult.validRowsCount} Rows`
                    : `Import ${parseResult.validRowsCount} Valid Rows`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
