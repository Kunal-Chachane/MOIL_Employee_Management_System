import React, { useMemo, useState } from 'react';
import {
  QrCode,
  Plus,
  RotateCcw,
  Copy,
  Download,
  Trash2,
  ExternalLink,
  X,
  Mail,
  MessageSquare,
  BellRing,
  CalendarClock,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  FeedbackForm,
  FeedbackQuestion,
  FeedbackRequest,
  QuestionType,
} from '../types';
import { DEFAULT_FEEDBACK_QUESTIONS } from '../lib/constants';
import { buildFeedbackQrUrl, downloadQrPng, downloadSingleQrPdf, renderQrDataUrl } from '../lib/qr';
import {
  buildMailtoFeedbackUrl,
  formatDisplayDate,
  formatTimestamp,
  getFeedbackDeadlineState,
  sanitizeDocId,
} from '../lib/utils';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';

export function FeedbackModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const {
    employees,
    feedbackRequests,
    feedbackResponses,
    feedbackForms,
    integrationStatus,
  } = useData();
  const { notify } = useToast();

  const [tab, setTab] = useState<'requests' | 'builder'>('requests');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sendingKey, setSendingKey] = useState<string | null>(null);

  // Bulk deadline & alert modal
  const [bulkDeadlineOpen, setBulkDeadlineOpen] = useState(false);
  const [bulkDeadlineDate, setBulkDeadlineDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [alertChannel, setAlertChannel] = useState<'both' | 'sms' | 'email'>('both');
  const [bulkBusy, setBulkBusy] = useState(false);

  // QR modal
  const [qrModalReq, setQrModalReq] = useState<FeedbackRequest | null>(null);
  const [qrPreviewUrl, setQrPreviewUrl] = useState('');

  // Builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [questions, setQuestions] = useState<FeedbackQuestion[]>(DEFAULT_FEEDBACK_QUESTIONS);
  const [savingForm, setSavingForm] = useState(false);

  const empMap = useMemo(() => {
    const m = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [employees]);

  const enrichedRequests = useMemo(
    () =>
      feedbackRequests.map((req) => ({
        req,
        dl: getFeedbackDeadlineState(req),
        emp: empMap.get(req.empNo),
      })),
    [feedbackRequests, empMap],
  );

  const alertCounts = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let pending = 0;
    enrichedRequests.forEach(({ req, dl }) => {
      if (req.status !== 'Submitted') pending++;
      if (dl.status === 'Overdue') overdue++;
      if (dl.status === 'DueSoon') dueSoon++;
    });
    return { overdue, dueSoon, pending };
  }, [enrichedRequests]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedRequests
      .filter(({ req, dl }) => {
        if (statusFilter === 'Overdue' && dl.status !== 'Overdue') return false;
        if (statusFilter === 'DueSoon' && dl.status !== 'DueSoon') return false;
        if (
          statusFilter &&
          statusFilter !== 'Overdue' &&
          statusFilter !== 'DueSoon' &&
          req.status !== statusFilter
        ) {
          return false;
        }
        if (q) {
          return (
            req.empNo.toLowerCase().includes(q) ||
            req.employeeName.toLowerCase().includes(q) ||
            req.trainingName.toLowerCase().includes(q) ||
            (req.mineName || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        // Prioritize Overdue and DueSoon unfilled items first
        const rank = (s: string) =>
          s === 'Overdue' ? 0 : s === 'DueSoon' ? 1 : s === 'OnTrack' ? 2 : 3;
        const rDiff = rank(a.dl.status) - rank(b.dl.status);
        if (rDiff !== 0) return rDiff;
        return (b.req.createdAt || '').localeCompare(a.req.createdAt || '');
      });
  }, [enrichedRequests, statusFilter, search]);

  const openQrModal = async (req: FeedbackRequest) => {
    setQrModalReq(req);
    const link = buildFeedbackQrUrl(req.id);
    const dataUrl = await renderQrDataUrl(link, 280);
    setQrPreviewUrl(dataUrl);
  };

  const handleCopyLink = async (req: FeedbackRequest) => {
    const link = buildFeedbackQrUrl(req.id);
    await navigator.clipboard.writeText(link);
    notify('success', 'Feedback link copied', link);
  };

  const dispatchSmsForRequest = async (req: FeedbackRequest, mobile: string, isAlert: boolean) => {
    const dl = getFeedbackDeadlineState(req);
    const link = buildFeedbackQrUrl(req.id);
    const msg = isAlert
      ? `ALERT (${dl.label}): Dear ${req.employeeName}, please complete your MOIL feedback for "${req.trainingName}" before ${formatDisplayDate(dl.deadlineIso)}: ${link}`
      : `Dear ${req.employeeName}, please fill your MOIL feedback form for "${req.trainingName}" by ${formatDisplayDate(dl.deadlineIso)}: ${link}`;

    const resp = await fetch('/api/sms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: mobile, message: msg }),
    });
    const data = (await resp.json()) as {
      ok: boolean;
      status: string;
      provider?: 'MSG91' | 'Twilio';
      providerMessageId?: string;
      error?: string;
    };
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'feedback_requests', req.id), {
      smsStatus: data.ok ? 'Sent' : data.status === 'NotConfigured' ? 'NotConfigured' : 'Failed',
      lastReminderAt: now,
      reminderCount: (req.reminderCount || 0) + 1,
      lastAlertChannel: 'SMS',
      updatedAt: now,
    });
    await setDoc(doc(db, 'sms_notifications', `sms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`), {
      feedbackRequestId: req.id,
      empNo: req.empNo,
      employeeName: req.employeeName,
      mobileNumber: mobile,
      mineName: req.mineName || '',
      trainingProgrammeId: req.trainingProgrammeId,
      trainingName: req.trainingName,
      messageType: 'Manual',
      messageBody: msg,
      provider: data.provider || (integrationStatus?.sms.provider === 'twilio' ? 'Twilio' : 'MSG91'),
      status: data.ok ? 'Sent' : data.status === 'InvalidNumber' ? 'InvalidNumber' : 'Failed',
      providerMessageId: data.providerMessageId || '',
      errorMessage: data.error || '',
      sentAt: data.ok ? now : '',
      createdAt: now,
      updatedAt: now,
    });
    await logAuditEvent({
      action: data.ok ? 'SMS_SENT' : 'SMS_FAILED',
      entityType: 'feedback_requests',
      entityId: req.id,
      description: `${isAlert ? 'Deadline SMS alert' : 'Feedback SMS'} ${data.ok ? 'sent' : 'failed'} for Emp No. ${req.empNo}`,
      userRole: role || 'admin',
    });
    return data;
  };

  const dispatchEmailForRequest = async (req: FeedbackRequest, email: string, isAlert: boolean) => {
    const dl = getFeedbackDeadlineState(req);
    const link = buildFeedbackQrUrl(req.id);
    const subject = isAlert
      ? `Deadline Alert (${dl.label}): MOIL Training Feedback — ${req.trainingName}`
      : `MOIL Training Feedback Request — ${req.trainingName}`;
    const message = isAlert
      ? `Dear ${req.employeeName},\n\nThis is a reminder that your training feedback form for "${req.trainingName}" is ${dl.label} (deadline: ${formatDisplayDate(dl.deadlineIso)}).\n\nPlease complete your feedback using the link below:\n${link}\n\nRegards,\nMOIL Training & HRD Cell`
      : `Dear ${req.employeeName},\n\nThank you for attending "${req.trainingName}". Please submit your feedback form before ${formatDisplayDate(dl.deadlineIso)}:\n${link}\n\nRegards,\nMOIL Training & HRD Cell`;

    const resp = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: email, subject, message, feedbackUrl: link }),
    });
    const data = (await resp.json()) as {
      ok: boolean;
      status: string;
      provider?: string;
      error?: string;
    };
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'feedback_requests', req.id), {
      emailStatus: data.ok ? 'Sent' : data.status === 'NotConfigured' ? 'NotConfigured' : 'Failed',
      lastReminderAt: now,
      reminderCount: (req.reminderCount || 0) + 1,
      lastAlertChannel: 'Email',
      updatedAt: now,
    });
    await logAuditEvent({
      action: data.ok ? 'EMAIL_SENT' : 'EMAIL_FAILED',
      entityType: 'feedback_requests',
      entityId: req.id,
      description: `${isAlert ? 'Deadline email alert' : 'Feedback email'} ${data.ok ? 'sent' : 'failed'} for Emp No. ${req.empNo}: ${data.error || 'OK'}`,
      userRole: role || 'admin',
    });
    return data;
  };

  const handleSendSingleSms = async (req: FeedbackRequest, mobile?: string, isAlert = false) => {
    if (!isAdmin) return;
    if (!mobile) {
      notify('error', 'No mobile number', `Add a mobile number for ${req.employeeName} first.`);
      return;
    }
    setSendingKey(`sms_${req.id}`);
    try {
      const data = await dispatchSmsForRequest(req, mobile, isAlert);
      if (data.ok) notify('success', 'SMS sent to employee', `Provider: ${data.provider}`);
      else notify('error', 'SMS not sent', data.error || 'Check SMS gateway secrets in Settings.');
    } catch (err) {
      notify('error', 'SMS error', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingKey(null);
    }
  };

  const handleSendSingleEmail = async (req: FeedbackRequest, email?: string, isAlert = false) => {
    if (!isAdmin) return;
    if (!email) {
      notify('error', 'No email address', `Add an email address for ${req.employeeName} first.`);
      return;
    }
    setSendingKey(`email_${req.id}`);
    try {
      const data = await dispatchEmailForRequest(req, email, isAlert);
      if (data.ok) notify('success', 'Email sent to employee', `Provider: ${data.provider}`);
      else notify('error', 'Email gateway unconfigured or failed', data.error || 'Use the mail draft button or set RESEND_API_KEY / EMAIL_FROM.');
    } catch (err) {
      notify('error', 'Email error', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingKey(null);
    }
  };

  const handleSaveDeadlineForPending = async () => {
    if (!isAdmin || !bulkDeadlineDate) return;
    setBulkBusy(true);
    try {
      const iso = new Date(`${bulkDeadlineDate}T23:59:59`).toISOString();
      const targets = enrichedRequests.filter(({ req }) => req.status !== 'Submitted');
      if (targets.length === 0) {
        notify('info', 'No pending feedback forms to update');
        setBulkBusy(false);
        return;
      }
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      targets.forEach(({ req }) => {
        batch.update(doc(db, 'feedback_requests', req.id), {
          deadlineAt: iso,
          updatedAt: now,
        });
      });
      await batch.commit();
      await logAuditEvent({
        action: 'FEEDBACK_DEADLINE_UPDATED',
        entityType: 'feedback_requests',
        description: `Set deadline ${bulkDeadlineDate} on ${targets.length} pending feedback request(s)`,
        userRole: role || 'admin',
      });
      notify('success', 'Deadlines updated', `${targets.length} pending form(s) set to ${formatDisplayDate(iso)}.`);
      setBulkDeadlineOpen(false);
    } catch {
      notify('error', 'Failed to update deadlines');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkAlertOverdue = async () => {
    if (!isAdmin) return;
    const targets = enrichedRequests.filter(
      ({ dl }) => dl.status === 'Overdue' || dl.status === 'DueSoon',
    );
    if (targets.length === 0) {
      notify('info', 'No overdue or due-soon forms', 'All pending feedback forms are currently on track.');
      return;
    }
    setBulkBusy(true);
    let sent = 0;
    let failed = 0;
    for (const { req, emp } of targets) {
      if ((alertChannel === 'sms' || alertChannel === 'both') && emp?.mobileNumber) {
        const res = await dispatchSmsForRequest(req, emp.mobileNumber, true).catch(() => ({ ok: false }));
        if (res.ok) sent++;
        else failed++;
      }
      if ((alertChannel === 'email' || alertChannel === 'both') && emp?.emailId) {
        const res = await dispatchEmailForRequest(req, emp.emailId, true).catch(() => ({ ok: false }));
        if (res.ok) sent++;
        else failed++;
      }
    }
    setBulkBusy(false);
    notify(
      sent > 0 ? 'success' : 'error',
      `Deadline alert run finished`,
      `${sent} sent · ${failed} failed/unconfigured (configure MSG91/Twilio or Resend/SendGrid in Settings > Secrets).`,
    );
  };

  const handleSingleDeadlineChange = async (req: FeedbackRequest, dateStr: string) => {
    if (!isAdmin || !dateStr) return;
    try {
      const iso = new Date(`${dateStr}T23:59:59`).toISOString();
      await updateDoc(doc(db, 'feedback_requests', req.id), {
        deadlineAt: iso,
        updatedAt: new Date().toISOString(),
      });
      notify('success', 'Deadline updated', formatDisplayDate(iso));
    } catch {
      notify('error', 'Failed to update deadline');
    }
  };

  const handleReopen = async (req: FeedbackRequest) => {
    if (!firebaseUser || !isAdmin) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'feedback_requests', req.id), {
        status: 'Reopened',
        reopenedAt: now,
        reopenedBy: firebaseUser.uid,
        updatedAt: now,
      });
      await logAuditEvent({
        action: 'FEEDBACK_REOPENED',
        entityType: 'feedback_requests',
        entityId: req.id,
        description: `Reopened feedback request for Emp No. ${req.empNo} — ${req.trainingName}`,
        userRole: role || 'admin',
      });
      notify('info', 'Feedback reopened', 'Employee may now update or resubmit their response.');
    } catch {
      notify('error', 'Failed to reopen feedback');
    }
  };

  const addQuestion = (type: QuestionType) => {
    setQuestions((prev) => [
      ...prev,
      {
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label: 'New feedback question',
        type,
        required: false,
        options:
          type === 'single_choice' || type === 'multiple_choice'
            ? ['Option 1', 'Option 2', 'Option 3']
            : undefined,
      },
    ]);
  };

  const saveFormTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin || !formName.trim()) return;
    setSavingForm(true);
    try {
      const now = new Date().toISOString();
      const id = sanitizeDocId(`form_${Date.now()}_${formName.slice(0, 18)}`);
      const payload: Omit<FeedbackForm, 'id'> = {
        name: formName.trim(),
        description: formDesc.trim(),
        isDefault,
        active: true,
        questions,
        createdBy: firebaseUser.uid,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(db, 'feedback_forms', id), payload);
      await logAuditEvent({
        action: 'FEEDBACK_FORM_CREATED',
        entityType: 'feedback_forms',
        entityId: id,
        description: `Created internal feedback form template: ${payload.name}`,
        userRole: role || 'admin',
      });
      notify('success', 'Feedback form saved');
      setBuilderOpen(false);
      setFormName('');
      setFormDesc('');
      setQuestions(DEFAULT_FEEDBACK_QUESTIONS);
    } catch {
      notify('error', 'Failed to save feedback form');
    } finally {
      setSavingForm(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            Feedback Management, SMS/Email &amp; Deadline Alerts
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {feedbackRequests.length} invitations · {feedbackResponses.length} submitted ·{' '}
            {alertCounts.overdue} overdue · {alertCounts.dueSoon} due within 48h
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && tab === 'requests' && (
            <button
              type="button"
              onClick={() => setBulkDeadlineOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Deadlines &amp; Alerts
            </button>
          )}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'requests' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Feedback QR &amp; Alerts
            </button>
            <button
              type="button"
              onClick={() => setTab('builder')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'builder' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Form Builder
            </button>
          </div>
        </div>
      </div>

      {/* Deadline Alert Banner */}
      {tab === 'requests' && (alertCounts.overdue > 0 || alertCounts.dueSoon > 0) && (
        <div
          className={`p-4 rounded-lg border flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${
            alertCounts.overdue > 0
              ? 'bg-red-50 border-red-200 text-[#B91C1C]'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {alertCounts.overdue > 0
                  ? `${alertCounts.overdue} feedback form(s) have crossed their deadline`
                  : `${alertCounts.dueSoon} feedback form(s) are due within 48 hours`}
              </p>
              <p className="mt-0.5 opacity-90">
                Notify pending employees via SMS, Email, or direct mail draft before completion closes.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStatusFilter(alertCounts.overdue > 0 ? 'Overdue' : 'DueSoon')}
              className="px-3 py-1.5 font-medium bg-white border border-current rounded-md cursor-pointer"
            >
              Show Alert List
            </button>
            {isAdmin && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkAlertOverdue}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-60 cursor-pointer"
              >
                {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
                Alert Overdue ({alertCounts.overdue + alertCounts.dueSoon})
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'requests' && (
        <>
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee ID, name, training, or mine..."
              className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-md"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
            >
              <option value="">All Statuses</option>
              <option value="Overdue">Overdue Alerts ({alertCounts.overdue})</option>
              <option value="DueSoon">Due Soon ≤48h ({alertCounts.dueSoon})</option>
              <option value="Pending">Pending</option>
              <option value="Submitted">Submitted</option>
              <option value="Reopened">Reopened</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredRequests.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                No matching feedback requests. Import your Excel workbook or issue feedback links from Training Management.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Employee</th>
                      <th className="py-2.5 px-3 font-medium">Training Programme</th>
                      <th className="py-2.5 px-3 font-medium">Deadline &amp; Alert</th>
                      <th className="py-2.5 px-3 font-medium">SMS / Email</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Notify / Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRequests.map(({ req, dl, emp }) => {
                      const link = buildFeedbackQrUrl(req.id);
                      const mailDraft = emp?.emailId
                        ? buildMailtoFeedbackUrl(
                            emp.emailId,
                            `MOIL Training Feedback Reminder: ${req.trainingName}`,
                            `Dear ${req.employeeName},\n\nPlease complete your training feedback form for "${req.trainingName}" before ${formatDisplayDate(dl.deadlineIso)}:\n${link}\n\nRegards,\nMOIL Training Cell`,
                          )
                        : null;
                      const isUrgent = dl.status === 'Overdue' || dl.status === 'DueSoon';

                      return (
                        <tr
                          key={req.id}
                          className={
                            dl.status === 'Overdue'
                              ? 'bg-red-50/40 hover:bg-red-50/70'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-2.5 px-3">
                            <p className="font-medium text-slate-900">{req.employeeName}</p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {req.empNo} · {req.mineName}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 max-w-[220px] truncate">
                            {req.trainingName}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <p
                              className={`font-semibold ${
                                dl.status === 'Overdue'
                                  ? 'text-[#B91C1C]'
                                  : dl.status === 'DueSoon'
                                    ? 'text-amber-700'
                                    : dl.status === 'Submitted'
                                      ? 'text-[#15803D]'
                                      : 'text-slate-600'
                              }`}
                            >
                              {dl.label}
                            </p>
                            {isAdmin && req.status !== 'Submitted' ? (
                              <input
                                type="date"
                                defaultValue={dl.deadlineIso.slice(0, 10)}
                                onChange={(e) => handleSingleDeadlineChange(req, e.target.value)}
                                className="mt-1 px-1.5 py-0.5 text-[11px] border border-slate-200 rounded bg-white"
                              />
                            ) : (
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                {req.status === 'Submitted'
                                  ? formatTimestamp(req.submittedAt)
                                  : formatDisplayDate(dl.deadlineIso)}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600 whitespace-nowrap">
                            <p>SMS: {req.smsStatus || '—'}</p>
                            <p>Email: {req.emailStatus || '—'}</p>
                          </td>
                          <td className="py-2.5 px-3 font-medium">
                            <span
                              className={
                                req.status === 'Submitted'
                                  ? 'text-[#15803D]'
                                  : req.status === 'Reopened'
                                    ? 'text-amber-700'
                                    : 'text-slate-600'
                              }
                            >
                              {req.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap justify-end items-center gap-1">
                              {isAdmin && req.status !== 'Submitted' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={sendingKey === `sms_${req.id}`}
                                    onClick={() => handleSendSingleSms(req, emp?.mobileNumber, isUrgent)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-white bg-[#0F2744] rounded hover:bg-[#1A3A63] disabled:opacity-50 cursor-pointer"
                                    title="Send SMS via gateway"
                                  >
                                    <MessageSquare className="w-3 h-3" />
                                    {isUrgent ? 'Alert SMS' : 'SMS'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={sendingKey === `email_${req.id}`}
                                    onClick={() => handleSendSingleEmail(req, emp?.emailId, isUrgent)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-white bg-[#B91C1C] rounded hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
                                    title="Send Email via gateway"
                                  >
                                    <Mail className="w-3 h-3" />
                                    {isUrgent ? 'Alert Mail' : 'Mail'}
                                  </button>
                                  {mailDraft && (
                                    <a
                                      href={mailDraft}
                                      className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-100"
                                      title="Open in your email app"
                                    >
                                      Draft
                                    </a>
                                  )}
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => openQrModal(req)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#0F2744] border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                QR
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyLink(req)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                                title="Copy feedback link"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 text-slate-500 hover:text-[#0F2744] rounded hover:bg-slate-100"
                                title="Open mobile feedback form"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                              {isAdmin && req.status === 'Submitted' && (
                                <button
                                  type="button"
                                  onClick={() => handleReopen(req)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs text-amber-700 border border-amber-200 rounded hover:bg-amber-50 cursor-pointer"
                                  title="Reopen feedback"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Reopen
                                </button>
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
        </>
      )}

      {tab === 'builder' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-600">
              Create custom internal feedback templates that operate completely without SurveyMonkey.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setBuilderOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Form Template
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-[#0F2744] font-medium mb-1">Built-in Standard</p>
              <h3 className="font-display text-base font-semibold text-slate-900">
                MOIL Standard Training Feedback
              </h3>
              <p className="text-xs text-slate-500 mt-1 mb-4">
                6 core 1–5 ratings (Satisfaction, Trainer, Content, Usefulness, Facilities, Learning
                Outcomes) plus suggestions text field.
              </p>
              <ul className="text-xs text-slate-600 space-y-1 border-t border-slate-100 pt-3">
                {DEFAULT_FEEDBACK_QUESTIONS.map((q) => (
                  <li key={q.id} className="flex justify-between">
                    <span>{q.label}</span>
                    <span className="text-slate-400">{q.type.replace('_', ' ')}</span>
                  </li>
                ))}
              </ul>
            </div>

            {feedbackForms.map((f) => (
              <div key={f.id} className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500 mb-1">
                  {f.isDefault ? 'Default Template' : 'Custom Template'} · {f.questions.length}{' '}
                  questions
                </p>
                <h3 className="font-display text-base font-semibold text-slate-900">{f.name}</h3>
                <p className="text-xs text-slate-500 mt-1 mb-3">{f.description || '—'}</p>
                <ul className="text-xs text-slate-600 space-y-1 border-t border-slate-100 pt-3">
                  {f.questions.slice(0, 6).map((q) => (
                    <li key={q.id} className="flex justify-between gap-2">
                      <span className="truncate">{q.label}</span>
                      <span className="text-slate-400 shrink-0">{q.type.replace('_', ' ')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bulk Deadline & Alerts Modal */}
      {bulkDeadlineOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Feedback Deadlines &amp; Alert Channel
              </h3>
              <button type="button" onClick={() => setBulkDeadlineOpen(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Apply Deadline to All Pending Forms ({alertCounts.pending})
              </label>
              <div className="flex gap-2">
                <input
                  type="date"
                  value={bulkDeadlineDate}
                  onChange={(e) => setBulkDeadlineDate(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-md"
                />
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleSaveDeadlineForPending}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0F2744] rounded-md cursor-pointer disabled:opacity-50"
                >
                  Apply
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <p className="text-xs font-semibold text-slate-900">
                Send Deadline Alerts ({alertCounts.overdue} overdue, {alertCounts.dueSoon} due ≤48h)
              </p>
              <div className="flex gap-2 text-xs">
                {(
                  [
                    ['both', 'SMS + Email'],
                    ['sms', 'SMS Only'],
                    ['email', 'Email Only'],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAlertChannel(val)}
                    className={`flex-1 py-1.5 rounded-md border font-medium cursor-pointer ${
                      alertChannel === val
                        ? 'bg-[#0F2744] text-white border-[#0F2744]'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkAlertOverdue}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer disabled:opacity-50"
              >
                {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
                Send Deadline Alerts Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Feedback QR Modal */}
      {qrModalReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full p-6 text-center shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Training Feedback QR
              </h3>
              <button
                type="button"
                onClick={() => setQrModalReq(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 mb-1 font-medium">{qrModalReq.trainingName}</p>
            <p className="text-xs text-slate-500 mb-4">
              {qrModalReq.employeeName} · Emp No. {qrModalReq.empNo}
            </p>
            {qrPreviewUrl && (
              <img
                src={qrPreviewUrl}
                alt="Feedback QR Code"
                className="w-56 h-56 mx-auto border border-slate-200 rounded-md p-2 mb-4"
              />
            )}
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadQrPng(
                    buildFeedbackQrUrl(qrModalReq.id),
                    `MOIL_Feedback_${qrModalReq.empNo}.png`,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PNG
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadSingleQrPdf(
                    qrModalReq.trainingName,
                    `${qrModalReq.employeeName} (${qrModalReq.empNo})`,
                    'Scan to submit one-time training feedback',
                    buildFeedbackQrUrl(qrModalReq.id),
                    `MOIL_Feedback_${qrModalReq.empNo}.pdf`,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
              >
                Download PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Form Builder Modal */}
      {builderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={saveFormTemplate}
            className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Create Custom Feedback Form
              </h3>
              <button type="button" onClick={() => setBuilderOpen(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Form Name *</span>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </label>
                <label className="flex items-center gap-2 pt-6 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                  />
                  Set as default for new trainings
                </label>
              </div>
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Description</span>
                <input
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </label>

              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Questions ({questions.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['star_rating', 'Star Rating'],
                        ['rating_1_5', '1–5 Scale'],
                        ['single_choice', 'Single Choice'],
                        ['multiple_choice', 'Multi Choice'],
                        ['yes_no', 'Yes/No'],
                        ['text', 'Text'],
                      ] as Array<[QuestionType, string]>
                    ).map(([type, label]) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => addQuestion(type)}
                        className="px-2 py-1 text-[11px] border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        + {label}
                      </button>
                    ))}
                  </div>
                </div>

                {questions.map((q, idx) => (
                  <div key={q.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={q.label}
                        onChange={(e) => {
                          const next = [...questions];
                          next[idx] = { ...q, label: e.target.value };
                          setQuestions(next);
                        }}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                      />
                      <span className="text-[11px] text-slate-500 whitespace-nowrap">
                        {q.type.replace('_', ' ')}
                      </span>
                      {!q.coreMetricKey && (
                        <button
                          type="button"
                          onClick={() => setQuestions((prev) => prev.filter((x) => x.id !== q.id))}
                          className="p-1 text-slate-400 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingForm}
                className="px-5 py-2 text-sm font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
              >
                {savingForm ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
