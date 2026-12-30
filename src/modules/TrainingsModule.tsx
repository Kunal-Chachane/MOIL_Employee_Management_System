import React, { useMemo, useState } from 'react';
import {
  Plus,
  Users,
  CheckCircle2,
  QrCode,
  Download,
  Edit3,
  X,
  Search,
  Send,
  Clock,
  Calendar,
  Award,
  FileText,
} from 'lucide-react';
import { doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { TrainingProgramme, TrainingRecord, TrainingStatus } from '../types';
import {
  classifyExecutiveCategory,
  formatDisplayDate,
  formatTrainingDuration,
  getTrainingDurationDays,
  isInvalidTrainingDateRange,
  maskEmail,
  maskMobileNumber,
  safeRandomToken,
  sanitizeDocId,
} from '../lib/utils';
import { exportDataset } from '../lib/exports';
import {
  buildBulkCertificatesPdf,
  buildProgrammeSummaryPdf,
  buildTrainingCertificatePdf,
} from '../lib/pdfReports';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';
import { usePdfPreview } from '../components/PdfPreviewModal';
import { dispatchFeedbackInvitation } from '../lib/feedbackAlerts';

const EMPTY_PROG = {
  trainingId: '',
  name: '',
  venue: '',
  organizer: '',
  dateFrom: '',
  dateTo: '',
  locationType: 'Inside' as 'Inside' | 'Outside',
  mineName: '',
  department: '',
  status: 'Scheduled' as TrainingStatus,
  feedbackFormId: '',
  description: '',
};

export function TrainingsModule({
  onJumpToFeedback,
}: {
  onJumpToFeedback: () => void;
}) {
  const { firebaseUser, isAdmin, role } = useAuth();
  const {
    programmes,
    trainingRecords,
    employees,
    feedbackForms,
    feedbackRequests,
    feedbackResponses,
    qrCodes,
    integrationStatus,
    loadingData,
  } = useData();
  const { notify } = useToast();
  const { openPdfPreview } = usePdfPreview();
  const [pdfBusyKey, setPdfBusyKey] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [locFilter, setLocFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TrainingProgramme | null>(null);
  const [form, setForm] = useState(EMPTY_PROG);
  const [saving, setSaving] = useState(false);

  const [manageProg, setManageProg] = useState<TrainingProgramme | null>(null);
  const [empSearch, setEmpSearch] = useState('');
  const [busyProgId, setBusyProgId] = useState<string | null>(null);

  const activeEmployees = useMemo(() => employees.filter((e) => !e.deleted), [employees]);

  const participantsByProg = useMemo(() => {
    const map = new Map<string, typeof trainingRecords>();
    trainingRecords.forEach((rec) => {
      if (!rec.trainingProgrammeId) return;
      const arr = map.get(rec.trainingProgrammeId) || [];
      arr.push(rec);
      map.set(rec.trainingProgrammeId, arr);
    });
    return map;
  }, [trainingRecords]);

  const feedbackStatsByProg = useMemo(() => {
    const map = new Map<string, { total: number; submitted: number }>();
    feedbackRequests.forEach((req) => {
      const curr = map.get(req.trainingProgrammeId) || { total: 0, submitted: 0 };
      curr.total += 1;
      if (req.status === 'Submitted') curr.submitted += 1;
      map.set(req.trainingProgrammeId, curr);
    });
    return map;
  }, [feedbackRequests]);

  const filteredProgrammes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return programmes
      .filter((p) => {
        if (statusFilter && p.status !== statusFilter) return false;
        if (locFilter && p.locationType !== locFilter) return false;
        if (q) {
          const hay = [p.trainingId, p.name, p.venue, p.organizer, p.mineName, p.department]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.dateFrom || '').localeCompare(a.dateFrom || ''));
  }, [programmes, search, statusFilter, locFilter]);

  const openCreate = () => {
    setEditing(null);
    const defaultForm = feedbackForms.find((f) => f.isDefault);
    setForm({
      ...EMPTY_PROG,
      trainingId: `TRG-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
      feedbackFormId: defaultForm?.id || '',
    });
    setModalOpen(true);
  };

  const openEdit = (prog: TrainingProgramme) => {
    setEditing(prog);
    setForm({
      trainingId: prog.trainingId,
      name: prog.name,
      venue: prog.venue || '',
      organizer: prog.organizer || '',
      dateFrom: prog.dateFrom || '',
      dateTo: prog.dateTo || '',
      locationType: prog.locationType === 'Outside' ? 'Outside' : 'Inside',
      mineName: prog.mineName || '',
      department: prog.department || '',
      status: prog.status,
      feedbackFormId: prog.feedbackFormId || '',
      description: prog.description || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    if (!form.name.trim()) {
      notify('error', 'Training name is required');
      return;
    }
    if (isInvalidTrainingDateRange(form.dateFrom, form.dateTo)) {
      notify('error', 'Invalid date range', 'End of training date cannot be earlier than start date.');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const docId = editing ? editing.id : sanitizeDocId(`trg_${Date.now()}_${form.trainingId}`);
      const payload = {
        trainingId: form.trainingId.trim() || docId.slice(0, 24).toUpperCase(),
        name: form.name.trim(),
        venue: form.venue.trim(),
        organizer: form.organizer.trim(),
        dateFrom: form.dateFrom,
        dateTo: form.dateTo,
        locationType: form.locationType,
        mineName: form.mineName.trim(),
        department: form.department.trim(),
        status: form.status,
        feedbackFormId: form.feedbackFormId,
        description: form.description.trim(),
        participantCount: editing ? editing.participantCount : 0,
        createdBy: editing ? editing.createdBy : firebaseUser.uid,
        createdAt: editing ? editing.createdAt : now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'training_programmes', docId), payload, { merge: true });
      await logAuditEvent({
        action: editing ? 'TRAINING_UPDATED' : 'TRAINING_CREATED',
        entityType: 'training_programmes',
        entityId: docId,
        description: `${editing ? 'Updated' : 'Created'} training programme: ${payload.name}`,
        userRole: role || 'admin',
      });
      notify('success', editing ? 'Training programme updated' : 'Training programme created');
      setModalOpen(false);
    } catch (err) {
      notify('error', 'Save failed', err instanceof Error ? err.message : undefined);
      try {
        handleFirestoreError(err, OperationType.WRITE, 'training_programmes');
      } catch {
        // surfaced via toast
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAssignEmployee = async (prog: TrainingProgramme, empId: string) => {
    if (!firebaseUser || !isAdmin) return;
    const emp = activeEmployees.find((e) => e.id === empId);
    if (!emp) return;

    const existingRecs = participantsByProg.get(prog.id) || [];
    if (existingRecs.some((r) => r.empNo === emp.empNo)) {
      notify('info', 'Employee already assigned');
      return;
    }

    try {
      const now = new Date().toISOString();
      const recId = sanitizeDocId(`rec_${emp.empNo}_${prog.id}`);
      await setDoc(doc(db, 'training_records', recId), {
        empNo: emp.empNo,
        employeeDocId: emp.id,
        employeeName: emp.employeeName,
        grade: emp.grade || '',
        designation: emp.designation || '',
        mineName: emp.mineName,
        gender: emp.gender || '',
        executiveCategory: emp.executiveCategory || '',
        trainingProgrammeId: prog.id,
        trainingName: prog.name,
        venue: prog.venue || '',
        trainingDateFrom: prog.dateFrom || '',
        trainingDateTo: prog.dateTo || '',
        organizedBy: prog.organizer || '',
        outsideInside: prog.locationType || '',
        employmentStatus: emp.employmentStatus || 'Active',
        department: emp.department || '',
        nameOfDepartment: emp.nameOfDepartment || emp.department || '',
        mobileNumber: emp.mobileNumber || '',
        emailId: emp.emailId || '',
        attendanceStatus: prog.status === 'Completed' ? 'Completed' : 'Nominated',
        feedbackStatus: 'Not Requested',
        createdBy: firebaseUser.uid,
        createdAt: now,
        updatedAt: now,
      });

      await updateDoc(doc(db, 'training_programmes', prog.id), {
        participantCount: existingRecs.length + 1,
        updatedAt: now,
      });

      await logAuditEvent({
        action: 'TRAINING_PARTICIPANT_ADDED',
        entityType: 'training_programmes',
        entityId: prog.id,
        description: `Assigned Emp No. ${emp.empNo} (${emp.employeeName}) to "${prog.name}"`,
        userRole: role || 'admin',
      });

      notify('success', 'Participant assigned', emp.employeeName);
    } catch (err) {
      notify('error', 'Failed to assign participant');
    }
  };

  const handleGenerateFeedbackRequests = async (prog: TrainingProgramme) => {
    if (!firebaseUser || !isAdmin) return;
    const recs = participantsByProg.get(prog.id) || [];
    if (recs.length === 0) {
      notify('info', 'No participants yet', 'Assign employees to this training before generating feedback QR links.');
      return;
    }

    setBusyProgId(prog.id);
    try {
      const now = new Date().toISOString();
      const smsConfigured = Boolean(integrationStatus?.sms.configured);
      const emailConfigured = Boolean(integrationStatus?.email.configured);
      const smsProviderLabel =
        integrationStatus?.sms.provider === 'twilio'
          ? 'Twilio'
          : integrationStatus?.sms.provider === 'fast2sms'
            ? 'Fast2SMS'
            : 'MSG91';
      const defaultForm = feedbackForms.find((f) => f.isDefault);
      const chosenFormId = prog.feedbackFormId || defaultForm?.id || '';

      const existingKeys = new Set(
        feedbackRequests
          .filter((r) => r.trainingProgrammeId === prog.id)
          .map((r) => r.empNo),
      );

      let created = 0;
      const batch = writeBatch(db);
      const toDispatch: Array<{
        feedbackRequestId: string;
        smsDocId?: string;
        empNo: string;
        employeeName: string;
        mineName: string;
        mobile: string;
        email: string;
        deadlineIso: string;
      }> = [];

      recs.forEach((rec) => {
        if (existingKeys.has(rec.empNo)) return;
        const emp = employees.find((e) => e.empNo === rec.empNo);
        const tokenDocId = `fb_${safeRandomToken(12)}`;
        const mobile = emp?.mobileNumber || rec.mobileNumber || '';
        const email = emp?.emailId || rec.emailId || '';
        const deadlineIso = new Date(Date.now() + 7 * 86400000).toISOString();

        batch.set(doc(db, 'feedback_requests', tokenDocId), {
          employeeDocId: rec.employeeDocId || emp?.id || `emp_${sanitizeDocId(rec.empNo)}`,
          empNo: rec.empNo,
          employeeName: rec.employeeName,
          mineName: rec.mineName || emp?.mineName || '',
          department: rec.nameOfDepartment || emp?.nameOfDepartment || '',
          executiveCategory: classifyExecutiveCategory(
            rec.executiveCategory || emp?.executiveCategory,
          ),
          maskedMobile: maskMobileNumber(mobile),
          maskedEmail: maskEmail(email),
          trainingProgrammeId: prog.id,
          trainingId: prog.trainingId,
          trainingName: prog.name,
          feedbackFormId: chosenFormId,
          status: 'Pending',
          smsStatus: smsConfigured ? 'Pending' : 'NotConfigured',
          emailStatus: email ? (emailConfigured ? 'Pending' : 'NotConfigured') : 'NoEmail',
          deadlineAt: deadlineIso,
          reminderCount: 0,
          maxReminders: 3,
          source: 'Internal',
          createdAt: now,
          updatedAt: now,
        });

        let smsDocId: string | undefined;
        if (mobile) {
          smsDocId = `sms_${safeRandomToken(10)}`;
          batch.set(doc(db, 'sms_notifications', smsDocId), {
            feedbackRequestId: tokenDocId,
            empNo: rec.empNo,
            employeeName: rec.employeeName,
            mobileNumber: mobile,
            mineName: rec.mineName || emp?.mineName || '',
            trainingProgrammeId: prog.id,
            trainingName: prog.name,
            messageType: 'Invitation',
            messageBody: `MOIL Employee 360: Dear ${rec.employeeName}, please submit your feedback form for "${prog.name}": ${window.location.origin}/?feedback=${tokenDocId}`,
            provider: smsConfigured ? smsProviderLabel : 'NotConfigured',
            status: mobile.replace(/\D/g, '').length < 10 ? 'InvalidNumber' : 'Pending',
            scheduledAt: now,
            retryCount: 0,
            createdAt: now,
            updatedAt: now,
          });
        }

        toDispatch.push({
          feedbackRequestId: tokenDocId,
          smsDocId,
          empNo: rec.empNo,
          employeeName: rec.employeeName,
          mineName: rec.mineName || emp?.mineName || '',
          mobile,
          email,
          deadlineIso,
        });
        created++;
      });

      if (prog.status !== 'Completed') {
        batch.update(doc(db, 'training_programmes', prog.id), {
          status: 'Completed',
          completedAt: now,
          updatedAt: now,
        });
      }

      if (created > 0 || prog.status !== 'Completed') {
        await batch.commit();
      }

      let smsSentCount = 0;
      let emailSentCount = 0;
      if (toDispatch.length > 0 && (smsConfigured || emailConfigured)) {
        for (const item of toDispatch) {
          const res = await dispatchFeedbackInvitation({
            feedbackRequestId: item.feedbackRequestId,
            existingSmsDocId: item.smsDocId,
            empNo: item.empNo,
            employeeName: item.employeeName,
            mineName: item.mineName,
            trainingProgrammeId: prog.id,
            trainingName: prog.name,
            mobileNumber: item.mobile,
            emailId: item.email,
            deadlineIso: item.deadlineIso,
            messageType: 'Invitation',
            integrationStatus,
            firebaseUid: firebaseUser.uid,
            userRole: role || 'admin',
          });
          if (res.smsOk) smsSentCount++;
          if (res.emailOk) emailSentCount++;
        }
      }

      await logAuditEvent({
        action: 'FEEDBACK_REQUESTS_GENERATED',
        entityType: 'training_programmes',
        entityId: prog.id,
        description: `Generated ${created} feedback requests for "${prog.name}" (Auto-sent: ${smsSentCount} SMS, ${emailSentCount} Email)`,
        userRole: role || 'admin',
      });

      notify(
        'success',
        created > 0
          ? `${created} feedback links created`
          : 'Feedback requests already exist',
        smsConfigured || emailConfigured
          ? `Auto-sent ${smsSentCount} SMS & ${emailSentCount} Email. 24h & 48h warnings active if unfilled.`
          : 'Configure SMS/Email env vars in Vercel to auto-send live messages.',
      );
      if (created > 0) onJumpToFeedback();
    } catch (err) {
      notify('error', 'Failed to generate feedback links', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyProgId(null);
    }
  };

  const handleExport = () => {
    const rows = filteredProgrammes.map((p) => {
      const fb = feedbackStatsByProg.get(p.id) || { total: 0, submitted: 0 };
      const recs = participantsByProg.get(p.id) || [];
      return {
        'Training ID': p.trainingId,
        'Training Name': p.name,
        Venue: p.venue || '',
        Organizer: p.organizer || '',
        'Start Date': p.dateFrom || '',
        'End Date': p.dateTo || '',
        Duration: formatTrainingDuration(p.dateFrom, p.dateTo),
        'Duration (Days)': getTrainingDurationDays(p.dateFrom, p.dateTo) ?? '',
        'Inside / Outside': p.locationType || '',
        Mine: p.mineName || '',
        Department: p.department || '',
        Status: p.status,
        Participants: recs.length || p.participantCount,
        'Feedback Invitations': fb.total,
        'Feedback Submitted': fb.submitted,
      };
    });
    exportDataset(
      'excel',
      'MOIL Training Programmes Report',
      `Total programmes: ${rows.length}`,
      'Trainings',
      'MOIL_Training_Programmes',
      rows,
    );
  };

  const handleProgrammePdf = (prog: TrainingProgramme) => {
    setPdfBusyKey(`prog:${prog.id}`);
    try {
      const participants = participantsByProg.get(prog.id) || [];
      const payload = buildProgrammeSummaryPdf({
        programme: prog,
        participants,
        feedbackRequests,
        feedbackResponses,
        isAdmin,
      });
      openPdfPreview(payload);
      logAuditEvent({
        action: 'PROGRAMME_PDF_EXPORTED',
        entityType: 'training_programmes',
        entityId: prog.id,
        description: `Generated PDF report for programme "${prog.name}" (${participants.length} participants)`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Programme PDF failed');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const makeCertEntryFromRecord = (rec: TrainingRecord) => {
    const emp = employees.find((e) => e.empNo === rec.empNo);
    const qr = emp ? qrCodes.find((q) => q.employeeDocId === emp.id && q.active) : undefined;
    return {
      employee: emp || {
        empNo: rec.empNo,
        employeeName: rec.employeeName,
        grade: rec.grade,
        designation: rec.designation,
        mineName: rec.mineName || '',
        department: rec.department,
        nameOfDepartment: rec.nameOfDepartment,
        executiveCategory: rec.executiveCategory,
        employeeGroup: rec.employeeGroup,
        employeeSubgroup: rec.employeeSubgroup,
        employeeSubgroupText: rec.employeeSubgroupText,
      },
      training: rec,
      qrTokenId: qr?.id,
    };
  };

  const handleProgrammeCertificatesPdf = async (prog: TrainingProgramme) => {
    const recs = participantsByProg.get(prog.id) || [];
    if (recs.length === 0) {
      notify('info', 'No participants yet', 'Assign participants to generate completion certificates.');
      return;
    }
    setPdfBusyKey(`certs:${prog.id}`);
    try {
      const payload = await buildBulkCertificatesPdf(
        recs.map(makeCertEntryFromRecord),
        `Certificates — ${prog.name}`,
        `MOIL_Certificates_${prog.trainingId.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
      );
      openPdfPreview(payload);
      logAuditEvent({
        action: 'CERTIFICATES_BULK_EXPORTED',
        entityType: 'training_programmes',
        entityId: prog.id,
        description: `Generated ${recs.length} completion certificates PDF for "${prog.name}"`,
        userRole: role || 'viewer',
      });
    } catch {
      notify('error', 'Certificate pack failed');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const handleSingleParticipantCert = async (rec: TrainingRecord) => {
    setPdfBusyKey(`cert:${rec.id}`);
    try {
      const payload = await buildTrainingCertificatePdf(makeCertEntryFromRecord(rec));
      openPdfPreview(payload);
    } catch {
      notify('error', 'Certificate PDF failed');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const candidateEmployees = useMemo(() => {
    if (!manageProg) return [];
    const existingEmpNos = new Set((participantsByProg.get(manageProg.id) || []).map((r) => r.empNo));
    const q = empSearch.trim().toLowerCase();
    return activeEmployees
      .filter((e) => !existingEmpNos.has(e.empNo))
      .filter((e) => {
        if (!q) return true;
        return (
          e.empNo.toLowerCase().includes(q) ||
          e.employeeName.toLowerCase().includes(q) ||
          e.mineName.toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [manageProg, activeEmployees, empSearch, participantsByProg]);

  const progSummary = useMemo(() => {
    let completed = 0;
    let activeOrScheduled = 0;
    let totalParticipations = 0;
    let durationSum = 0;
    let durationCount = 0;
    filteredProgrammes.forEach((p) => {
      if (p.status === 'Completed') completed++;
      else activeOrScheduled++;
      const recs = participantsByProg.get(p.id) || [];
      totalParticipations += recs.length || p.participantCount || 0;
      const d = getTrainingDurationDays(p.dateFrom, p.dateTo);
      if (d !== null) {
        durationSum += d;
        durationCount++;
      }
    });
    const avgDays = durationCount > 0 ? (durationSum / durationCount).toFixed(1) : null;
    return {
      total: filteredProgrammes.length,
      completed,
      activeOrScheduled,
      totalParticipations,
      avgDays,
    };
  }, [filteredProgrammes, participantsByProg]);

  const formDurationLabel = formatTrainingDuration(form.dateFrom, form.dateTo);
  const formDateError = isInvalidTrainingDateRange(form.dateFrom, form.dateTo);
  const hasFilters = Boolean(search || statusFilter || locFilter);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Training Management
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {programmes.length} programmes · {trainingRecords.length} total participation records
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F2744] hover:bg-[#1A3A63] active:scale-[0.98] rounded-md transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Programme
            </button>
          )}
          <button
            type="button"
            onClick={handleExport}
            disabled={filteredProgrammes.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Programmes Shown', value: progSummary.total.toLocaleString(), tone: 'text-slate-900' },
          { label: 'Completed', value: progSummary.completed.toLocaleString(), tone: 'text-[#15803D]' },
          { label: 'Scheduled / Ongoing', value: progSummary.activeOrScheduled.toLocaleString(), tone: 'text-[#0F2744]' },
          {
            label: 'Avg. Training Duration',
            value: progSummary.avgDays ? `${progSummary.avgDays} days` : '—',
            sub: `${progSummary.totalParticipations.toLocaleString()} participations`,
            tone: 'text-slate-900',
          },
        ].map((item) => (
          <div key={item.label} className="surface-card p-4">
            <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
            <p className={`text-xl font-semibold tabular-nums mt-1 ${item.tone}`}>{item.value}</p>
            {item.sub && <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{item.sub}</p>}
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="surface-card p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search training name, venue, organizer, mine..."
            className="w-full pl-9 pr-8 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0F2744]/15"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
        >
          <option value="">All Statuses</option>
          <option value="Scheduled">Scheduled</option>
          <option value="Ongoing">Ongoing</option>
          <option value="Completed">Completed</option>
        </select>
        <div className="flex items-center gap-2">
          <select
            value={locFilter}
            onChange={(e) => setLocFilter(e.target.value)}
            className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
          >
            <option value="">Inside &amp; Outside</option>
            <option value="Inside">Inside</option>
            <option value="Outside">Outside</option>
          </select>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('');
                setLocFilter('');
              }}
              className="text-xs font-medium text-[#B91C1C] hover:underline whitespace-nowrap cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Programmes Table */}
      <div className="surface-card overflow-hidden">
        {loadingData ? (
          <div className="p-5 space-y-3" aria-busy="true" aria-label="Loading training programmes">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="grid grid-cols-6 gap-4 items-center">
                <div className="h-4 skeleton-pulse col-span-2" />
                <div className="h-4 skeleton-pulse" />
                <div className="h-4 skeleton-pulse" />
                <div className="h-4 skeleton-pulse" />
                <div className="h-4 skeleton-pulse" />
              </div>
            ))}
          </div>
        ) : filteredProgrammes.length === 0 ? (
          <div className="p-12 text-center">
            <Calendar className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900 mb-1">
              No training programmes found
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Import your Excel workbook or create a training programme to assign employees and issue feedback QR codes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Training Programme</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Start Date</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">End Date</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Duration</th>
                  <th className="py-2.5 px-3 font-medium">Venue / Organizer</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium text-right">Participants</th>
                  <th className="py-2.5 px-3 font-medium text-right">Feedback</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProgrammes.map((prog) => {
                  const recs = participantsByProg.get(prog.id) || [];
                  const fb = feedbackStatsByProg.get(prog.id) || { total: 0, submitted: 0 };
                  const durationLabel = formatTrainingDuration(prog.dateFrom, prog.dateTo);
                  return (
                    <tr key={prog.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-3 min-w-[200px]">
                        <p className="font-medium text-slate-900">{prog.name}</p>
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {prog.trainingId}
                          {prog.mineName ? ` · ${prog.mineName}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3 tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDisplayDate(prog.dateFrom)}
                      </td>
                      <td className="py-3 px-3 tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDisplayDate(prog.dateTo || prog.dateFrom)}
                      </td>
                      <td className="py-3 px-3 tabular-nums font-medium text-[#0F2744] whitespace-nowrap">
                        {durationLabel}
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        <p>{prog.venue || '—'}</p>
                        <p className="text-[11px] text-slate-400">{prog.organizer || ''}</p>
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                        {prog.locationType || '—'}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium text-slate-900">
                        {recs.length || prog.participantCount}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {fb.submitted} / {fb.total}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            prog.status === 'Completed'
                              ? 'text-[#15803D]'
                              : prog.status === 'Ongoing'
                                ? 'text-[#0F2744]'
                                : 'text-amber-700'
                          }`}
                        >
                          {prog.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setManageProg(prog);
                              setEmpSearch('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                            title="Participants"
                          >
                            <Users className="w-3.5 h-3.5" />
                            <span>List</span>
                          </button>
                          <button
                            type="button"
                            disabled={pdfBusyKey !== null}
                            onClick={() => handleProgrammePdf(prog)}
                            className="p-1.5 text-slate-500 hover:text-[#0F2744] rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                            title="Programme Report PDF"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={pdfBusyKey !== null}
                            onClick={() => handleProgrammeCertificatesPdf(prog)}
                            className="p-1.5 text-slate-500 hover:text-[#B91C1C] rounded hover:bg-red-50 disabled:opacity-40 cursor-pointer"
                            title="Download / Print Certificates PDF for all participants"
                          >
                            <Award className="w-3.5 h-3.5" />
                          </button>
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(prog)}
                                className="p-1.5 text-slate-500 hover:text-[#0F2744] rounded hover:bg-slate-100 cursor-pointer"
                                title="Edit programme"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyProgId === prog.id}
                                onClick={() => handleGenerateFeedbackRequests(prog)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded disabled:opacity-60 cursor-pointer"
                                title="Complete & Issue Unique Feedback QR Links"
                              >
                                {prog.status === 'Completed' ? (
                                  <QrCode className="w-3.5 h-3.5" />
                                ) : (
                                  <Send className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {busyProgId === prog.id ? '...' : 'Issue Feedback'}
                                </span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full shadow-xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editing ? 'Edit Training Programme' : 'Create Training Programme'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Training ID *</span>
                <input
                  type="text"
                  required
                  value={form.trainingId}
                  onChange={(e) => setForm((p) => ({ ...p, trainingId: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Status</span>
                <select
                  value={form.status}
                  onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as TrainingStatus }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                >
                  <option value="Scheduled">Scheduled</option>
                  <option value="Ongoing">Ongoing</option>
                  <option value="Completed">Completed</option>
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-700">Training Name *</span>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Venue</span>
                <input
                  type="text"
                  value={form.venue}
                  onChange={(e) => setForm((p) => ({ ...p, venue: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Organized By</span>
                <input
                  type="text"
                  value={form.organizer}
                  onChange={(e) => setForm((p) => ({ ...p, organizer: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Start of Training Date</span>
                <input
                  type="date"
                  value={form.dateFrom}
                  onChange={(e) => setForm((p) => ({ ...p, dateFrom: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">End of Training Date</span>
                <input
                  type="date"
                  value={form.dateTo}
                  onChange={(e) => setForm((p) => ({ ...p, dateTo: e.target.value }))}
                  className={`mt-1 w-full px-3 py-2 border rounded-md tabular-nums ${
                    formDateError ? 'border-[#B91C1C]' : 'border-slate-200'
                  }`}
                />
              </label>
              <div className="sm:col-span-2 flex items-center justify-between px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                  <Clock className="w-3.5 h-3.5 text-[#0F2744]" />
                  Calculated Training Duration
                </span>
                {formDateError ? (
                  <span className="font-medium text-[#B91C1C]">
                    End date cannot precede start date
                  </span>
                ) : (
                  <span className="font-mono font-semibold text-[#0F2744] tabular-nums">
                    {formDurationLabel}
                  </span>
                )}
              </div>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Inside / Outside</span>
                <select
                  value={form.locationType}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, locationType: e.target.value as 'Inside' | 'Outside' }))
                  }
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                >
                  <option value="Inside">Inside</option>
                  <option value="Outside">Outside</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Feedback Form</span>
                <select
                  value={form.feedbackFormId}
                  onChange={(e) => setForm((p) => ({ ...p, feedbackFormId: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                >
                  <option value="">Default 6-Metric Form</option>
                  {feedbackForms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Mine Name</span>
                <input
                  type="text"
                  value={form.mineName}
                  onChange={(e) => setForm((p) => ({ ...p, mineName: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Department</span>
                <input
                  type="text"
                  value={form.department}
                  onChange={(e) => setForm((p) => ({ ...p, department: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Programme'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Participants Drawer */}
      {manageProg && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-slate-500">{manageProg.trainingId}</p>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  {manageProg.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setManageProg(null)}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Training Schedule & Duration Summary */}
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Start Date
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                    {formatDisplayDate(manageProg.dateFrom)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    End Date
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                    {formatDisplayDate(manageProg.dateTo || manageProg.dateFrom)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Duration
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[#0F2744] tabular-nums">
                    {formatTrainingDuration(manageProg.dateFrom, manageProg.dateTo)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Venue
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-800">{manageProg.venue || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Organized By
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-800">{manageProg.organizer || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    Type
                  </dt>
                  <dd className="mt-0.5 font-medium text-slate-800">{manageProg.locationType || '—'}</dd>
                </div>
              </dl>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Assigned Participants ({(participantsByProg.get(manageProg.id) || []).length})
                  </h4>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pdfBusyKey !== null}
                      onClick={() => handleProgrammePdf(manageProg)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F2744] border border-slate-300 bg-white rounded hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Report PDF
                    </button>
                    <button
                      type="button"
                      disabled={
                        pdfBusyKey !== null ||
                        (participantsByProg.get(manageProg.id) || []).length === 0
                      }
                      onClick={() => handleProgrammeCertificatesPdf(manageProg)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Award className="w-3.5 h-3.5" />
                      {pdfBusyKey === `certs:${manageProg.id}` ? 'Building...' : 'All Certificates'}
                    </button>
                  </div>
                </div>
                <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {(participantsByProg.get(manageProg.id) || []).map((rec) => (
                    <div key={rec.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{rec.employeeName}</p>
                        <p className="text-slate-500 font-mono">
                          {rec.empNo} · {rec.mineName}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-slate-600">{rec.attendanceStatus || 'Completed'}</span>
                        <button
                          type="button"
                          disabled={pdfBusyKey !== null}
                          onClick={() => handleSingleParticipantCert(rec)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#0F2744] border border-slate-200 bg-white rounded hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          title="Open certificate PDF"
                        >
                          <Award className="w-3 h-3 text-[#B91C1C]" />
                          Cert
                        </button>
                      </div>
                    </div>
                  ))}
                  {(participantsByProg.get(manageProg.id) || []).length === 0 && (
                    <p className="p-4 text-center text-xs text-slate-500">
                      No participants assigned yet.
                    </p>
                  )}
                </div>
              </div>

              {isAdmin && (
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 mb-2">Assign Employees</h4>
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Search employees by ID, name, or mine..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md mb-2"
                  />
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {candidateEmployees.map((emp) => (
                      <div
                        key={emp.id}
                        className="px-3 py-2 flex items-center justify-between text-xs hover:bg-slate-50"
                      >
                        <div>
                          <p className="font-medium text-slate-900">{emp.employeeName}</p>
                          <p className="text-slate-500 font-mono">
                            {emp.empNo} · {emp.mineName}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAssignEmployee(manageProg, emp.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#0F2744] text-white rounded text-xs cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Assign
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
