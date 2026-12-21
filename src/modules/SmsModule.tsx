import React, { useMemo, useState } from 'react';
import {
  Send,
  RefreshCw,
  AlertTriangle,
  Ban,
  Save,
  Loader2,
  Mail,
  BellRing,
} from 'lucide-react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { SmsNotification } from '../types';
import {
  buildMailtoFeedbackUrl,
  formatDisplayDate,
  formatTimestamp,
  getFeedbackDeadlineState,
} from '../lib/utils';
import { buildFeedbackQrUrl } from '../lib/qr';
import { DEFAULT_REMINDER_HOURS } from '../lib/constants';
import { logAuditEvent } from '../lib/audit';
import { useToast } from '../components/Toast';

export function SmsModule() {
  const { firebaseUser, isAdmin, role } = useAuth();
  const {
    employees,
    smsNotifications,
    smsDeliveryLogs,
    feedbackRequests,
    settings,
    integrationStatus,
    refreshIntegrationStatus,
  } = useData();
  const { notify } = useToast();

  const empMap = useMemo(() => {
    const m = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [employees]);

  const urgentAlerts = useMemo(
    () =>
      feedbackRequests
        .map((req) => ({ req, dl: getFeedbackDeadlineState(req), emp: empMap.get(req.empNo) }))
        .filter(({ dl }) => dl.status === 'Overdue' || dl.status === 'DueSoon')
        .sort((a, b) => a.dl.hoursRemaining - b.dl.hoursRemaining),
    [feedbackRequests, empMap],
  );

  const [statusFilter, setStatusFilter] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [dltEntityId, setDltEntityId] = useState(settings?.dltEntityId || '');
  const [dltTemplateId, setDltTemplateId] = useState(settings?.dltTemplateId || '');
  const [senderId, setSenderId] = useState(settings?.smsSenderId || '');
  const [reminderHoursText, setReminderHoursText] = useState(
    (settings?.reminderScheduleHours || DEFAULT_REMINDER_HOURS).join(', '),
  );
  const [savingSettings, setSavingSettings] = useState(false);

  const submittedReqIds = useMemo(
    () => new Set(feedbackRequests.filter((r) => r.status === 'Submitted').map((r) => r.id)),
    [feedbackRequests],
  );

  const filtered = useMemo(
    () =>
      smsNotifications
        .filter((n) => (!statusFilter ? true : n.status === statusFilter))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    [smsNotifications, statusFilter],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      Pending: 0,
      Sent: 0,
      Delivered: 0,
      Failed: 0,
      InvalidNumber: 0,
      Cancelled: 0,
    };
    smsNotifications.forEach((n) => {
      map[n.status] = (map[n.status] || 0) + 1;
    });
    return map;
  }, [smsNotifications]);

  const handleDispatchSms = async (notif: SmsNotification) => {
    if (!firebaseUser || !isAdmin) return;
    if (submittedReqIds.has(notif.feedbackRequestId)) {
      await updateDoc(doc(db, 'sms_notifications', notif.id), {
        status: 'Cancelled',
        errorMessage: 'Cancelled automatically: feedback already submitted.',
        updatedAt: new Date().toISOString(),
      });
      notify('info', 'Reminder cancelled', 'Feedback has already been submitted by this employee.');
      return;
    }

    setSendingId(notif.id);
    try {
      const resp = await fetch('/api/sms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobileNumber: notif.mobileNumber,
          message:
            notif.messageBody ||
            `MOIL Training Feedback link: ${window.location.origin}/?feedback=${notif.feedbackRequestId}`,
          dltTemplateId: dltTemplateId || undefined,
          senderId: senderId || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        status: string;
        provider?: 'MSG91' | 'Twilio';
        providerMessageId?: string;
        error?: string;
      };

      const now = new Date().toISOString();
      const nextStatus =
        data.status === 'Sent'
          ? 'Sent'
          : data.status === 'InvalidNumber'
            ? 'InvalidNumber'
            : 'Failed';

      await updateDoc(doc(db, 'sms_notifications', notif.id), {
        status: nextStatus,
        provider: data.provider || notif.provider,
        providerMessageId: data.providerMessageId || '',
        errorMessage: data.error || '',
        sentAt: data.ok ? now : notif.sentAt || '',
        retryCount: (notif.retryCount || 0) + 1,
        updatedAt: now,
      });

      await setDoc(doc(db, 'sms_delivery_logs', `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`), {
        smsNotificationId: notif.id,
        status: data.status,
        providerResponse: (data.error || data.providerMessageId || 'OK').slice(0, 900),
        recordedBy: firebaseUser.uid,
        timestamp: now,
      });

      await logAuditEvent({
        action: data.ok ? 'SMS_SENT' : 'SMS_FAILED',
        entityType: 'sms_notifications',
        entityId: notif.id,
        description: data.ok
          ? `Sent SMS to Emp No. ${notif.empNo} via ${data.provider}`
          : `SMS attempt failed for Emp No. ${notif.empNo}: ${data.error || data.status}`,
        userRole: role || 'admin',
      });

      if (data.ok) {
        notify('success', 'SMS handed off to provider', `ID: ${data.providerMessageId}`);
      } else {
        notify('error', 'SMS not sent', data.error || 'Provider rejected or unconfigured.');
      }
    } catch (err) {
      notify('error', 'SMS dispatch error', err instanceof Error ? err.message : undefined);
    } finally {
      setSendingId(null);
    }
  };

  const handleCancelSubmittedReminders = async () => {
    const stale = smsNotifications.filter(
      (n) => n.status === 'Pending' && submittedReqIds.has(n.feedbackRequestId),
    );
    if (stale.length === 0) {
      notify('info', 'No stale pending reminders found');
      return;
    }
    const now = new Date().toISOString();
    await Promise.all(
      stale.map((n) =>
        updateDoc(doc(db, 'sms_notifications', n.id), {
          status: 'Cancelled',
          errorMessage: 'Cancelled: feedback already submitted.',
          updatedAt: now,
        }),
      ),
    );
    notify('success', `Cancelled ${stale.length} pending reminders`);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !isAdmin) return;
    setSavingSettings(true);
    try {
      const hours = reminderHoursText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0 && n <= 720);
      await setDoc(
        doc(db, 'app_settings', 'config'),
        {
          smsProvider: integrationStatus?.sms.provider || 'msg91',
          smsSenderId: senderId.trim(),
          dltEntityId: dltEntityId.trim(),
          dltTemplateId: dltTemplateId.trim(),
          reminderScheduleHours: hours.length > 0 ? hours : DEFAULT_REMINDER_HOURS,
          autoSendOnComplete: true,
          updatedBy: firebaseUser.uid,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
      notify('success', 'SMS & DLT reminder settings saved');
    } catch {
      notify('error', 'Failed to save SMS settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const smsCfg = integrationStatus?.sms;
  const emailCfg = integrationStatus?.email;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">
            SMS, Email &amp; Deadline Alerts
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            MSG91 / Twilio SMS &amp; Resend / SendGrid Email gateways · Never fakes delivery status
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={refreshIntegrationStatus}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check Gateways
          </button>
          <button
            type="button"
            onClick={handleCancelSubmittedReminders}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Ban className="w-3.5 h-3.5" />
            Stop Submitted Reminders
          </button>
        </div>
      </div>

      {/* Gateway Readiness Notices (SMS + Email) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          className={`p-4 rounded-lg border text-xs flex items-start gap-2.5 ${
            smsCfg?.configured
              ? 'bg-green-50/60 border-green-200 text-slate-800'
              : 'bg-amber-50/70 border-amber-200 text-amber-900'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              smsCfg?.configured ? 'text-[#15803D]' : 'text-amber-700'
            }`}
          />
          <div>
            <p className="font-semibold">
              {smsCfg?.configured
                ? `SMS Gateway Configured: ${smsCfg.provider.toUpperCase()} (${smsCfg.senderId})`
                : `SMS Gateway Not Configured (${(smsCfg?.provider || 'msg91').toUpperCase()})`}
            </p>
            <p className="mt-1">
              {smsCfg?.configured
                ? 'Live server-side SMS dispatch is ready.'
                : `Missing in Settings > Secrets: ${(smsCfg?.missingVars || ['MSG91_AUTH_KEY', 'MSG91_SENDER_ID']).join(', ')}.`}
            </p>
          </div>
        </div>

        <div
          className={`p-4 rounded-lg border text-xs flex items-start gap-2.5 ${
            emailCfg?.configured
              ? 'bg-green-50/60 border-green-200 text-slate-800'
              : 'bg-amber-50/70 border-amber-200 text-amber-900'
          }`}
        >
          <Mail
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              emailCfg?.configured ? 'text-[#15803D]' : 'text-amber-700'
            }`}
          />
          <div>
            <p className="font-semibold">
              {emailCfg?.configured
                ? `Email Gateway Configured: ${emailCfg.provider.toUpperCase()} (${emailCfg.fromAddress})`
                : `Email Gateway Not Configured (${(emailCfg?.provider || 'resend').toUpperCase()})`}
            </p>
            <p className="mt-1">
              {emailCfg?.configured
                ? 'Live server-side email dispatch is ready.'
                : `Missing in Settings > Secrets: ${(emailCfg?.missingVars || ['EMAIL_FROM', 'RESEND_API_KEY']).join(', ')}. You can still use Mail Draft links below.`}
            </p>
          </div>
        </div>
      </div>

      {/* Deadline Alerts Panel */}
      {urgentAlerts.length > 0 && (
        <div className="bg-white border border-red-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-red-50 border-b border-red-200 flex items-center gap-2 text-xs font-semibold text-[#B91C1C]">
            <BellRing className="w-4 h-4" />
            <span>Unfilled Feedback Deadline Alerts ({urgentAlerts.length})</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {urgentAlerts.map(({ req, dl, emp }) => {
              const fbUrl = buildFeedbackQrUrl(req.id);
              const mailHref = emp?.emailId
                ? buildMailtoFeedbackUrl(
                    emp.emailId,
                    `ALERT (${dl.label}): MOIL Training Feedback — ${req.trainingName}`,
                    `Dear ${req.employeeName},\n\nYour feedback form for "${req.trainingName}" is ${dl.label} (deadline: ${formatDisplayDate(dl.deadlineIso)}):\n${fbUrl}\n\nRegards,\nMOIL Training Cell`,
                  )
                : null;
              return (
                <div key={req.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {req.employeeName} <span className="font-mono text-slate-500">({req.empNo})</span>
                    </p>
                    <p className="text-slate-600">{req.trainingName}</p>
                    <p className={dl.status === 'Overdue' ? 'text-[#B91C1C] font-medium' : 'text-amber-700 font-medium'}>
                      {dl.label} · Deadline {formatDisplayDate(dl.deadlineIso)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {mailHref && (
                      <a
                        href={mailHref}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-[#0F2744] border border-slate-200 rounded hover:bg-slate-50"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email Draft
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Status Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {Object.entries(counts).map(([label, val]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-lg p-3">
            <p className="text-[11px] text-slate-500">{label}</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">{val}</p>
          </div>
        ))}
      </div>

      {/* DLT & Reminder Settings */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
      >
        <label className="block">
          <span className="text-xs font-medium text-slate-700">Approved Sender ID</span>
          <input
            value={senderId}
            onChange={(e) => setSenderId(e.target.value)}
            placeholder="MOILIN"
            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-700">Indian DLT Entity ID</span>
          <input
            value={dltEntityId}
            onChange={(e) => setDltEntityId(e.target.value)}
            placeholder="Principal Entity ID"
            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-700">DLT Template ID</span>
          <input
            value={dltTemplateId}
            onChange={(e) => setDltTemplateId(e.target.value)}
            placeholder="Approved Template ID"
            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-700">Reminder Hours</span>
          <input
            value={reminderHoursText}
            onChange={(e) => setReminderHoursText(e.target.value)}
            placeholder="24, 48, 72"
            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
          />
        </label>
        <button
          type="submit"
          disabled={savingSettings}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F2744] rounded-md cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          Save Settings
        </button>
      </form>

      {/* Queue Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">SMS Notification Queue</h3>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white"
          >
            <option value="">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Sent">Sent</option>
            <option value="Delivered">Delivered</option>
            <option value="Failed">Failed</option>
            <option value="InvalidNumber">Invalid Number</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>
        {filtered.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No SMS notifications queued yet. Issue feedback requests from Training Management to queue invitations.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Employee</th>
                  <th className="py-2.5 px-3 font-medium">Mobile</th>
                  <th className="py-2.5 px-3 font-medium">Training</th>
                  <th className="py-2.5 px-3 font-medium">Provider</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Details</th>
                  <th className="py-2.5 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((n) => (
                  <tr key={n.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{n.employeeName || n.empNo}</span>
                      <span className="text-slate-400 font-mono ml-1">({n.empNo})</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                      {n.mobileNumber}
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px] truncate text-slate-600">
                      {n.trainingName || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{n.provider}</td>
                    <td className="py-2.5 px-3 font-medium">
                      <span
                        className={
                          n.status === 'Delivered' || n.status === 'Sent'
                            ? 'text-[#15803D]'
                            : n.status === 'Failed' || n.status === 'InvalidNumber'
                              ? 'text-[#B91C1C]'
                              : n.status === 'Cancelled'
                                ? 'text-slate-400'
                                : 'text-amber-700'
                        }
                      >
                        {n.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 max-w-[220px] truncate">
                      {n.errorMessage || n.providerMessageId || formatTimestamp(n.sentAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {n.status !== 'Cancelled' && n.status !== 'Delivered' && (
                        <button
                          type="button"
                          disabled={sendingId === n.id}
                          onClick={() => handleDispatchSms(n)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#0F2744] rounded hover:bg-[#1A3A63] disabled:opacity-50 cursor-pointer"
                        >
                          {sendingId === n.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          {n.status === 'Failed' ? 'Retry' : 'Send'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Delivery Logs */}
      {smsDeliveryLogs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Recent Provider Delivery Logs</h3>
          <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
            {smsDeliveryLogs.slice(0, 20).map((log) => (
              <div key={log.id} className="flex justify-between gap-4 border-b border-slate-100 pb-1.5">
                <span className="font-medium text-slate-700">{log.status}</span>
                <span className="flex-1 text-slate-500 truncate">{log.providerResponse}</span>
                <span className="tabular-nums text-slate-400 whitespace-nowrap">
                  {formatTimestamp(log.timestamp)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
