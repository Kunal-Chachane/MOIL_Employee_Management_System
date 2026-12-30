import React, { useMemo, useState } from 'react';
import {
  Clock,
  Play,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Mail,
  MessageSquare,
  Loader2,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  buildMailtoFeedbackUrl,
  formatDisplayDate,
  formatTimestamp,
  getFeedbackDeadlineState,
  safeRandomToken,
} from '../lib/utils';
import { buildFeedbackQrUrl } from '../lib/qr';
import { logAuditEvent } from '../lib/audit';
import { useToast } from './Toast';

type SweepChannel = 'Both' | 'SMS' | 'Email';

interface SweepHistoryEntry {
  id: string;
  timestamp: string;
  mode: 'Dry-Run' | 'Manual Trigger';
  channel: SweepChannel;
  eligible: number;
  smsSent: number;
  smsUnconfigured: number;
  smsFailed: number;
  emailSent: number;
  emailUnconfigured: number;
  emailFailed: number;
  skippedNoContact: number;
}

interface EndpointCheckState {
  checkedAt: string;
  httpStatus: number;
  ok: boolean;
  message: string;
}

export function CronSchedulerPanel() {
  const { isAdmin, role } = useAuth();
  const { employees, feedbackRequests, integrationStatus, settings } = useData();
  const { notify } = useToast();

  const [channel, setChannel] = useState<SweepChannel>('Both');
  const [includeDueSoon, setIncludeDueSoon] = useState(true);
  const [running, setRunning] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [checkingEndpoint, setCheckingEndpoint] = useState(false);
  const [endpointCheck, setEndpointCheck] = useState<EndpointCheckState | null>(null);
  const [dryRunResult, setDryRunResult] = useState<SweepHistoryEntry | null>(null);
  const [history, setHistory] = useState<SweepHistoryEntry[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const empMap = useMemo(() => {
    const m = new Map<string, (typeof employees)[number]>();
    employees.forEach((e) => m.set(e.empNo, e));
    return m;
  }, [employees]);

  const scheduleHours: number[] =
    settings?.reminderScheduleHours && settings.reminderScheduleHours.length > 0
      ? settings.reminderScheduleHours
      : [24, 48, 72];

  const smsConfigured = Boolean(integrationStatus?.sms.configured);
  const smsProviderLabel =
    integrationStatus?.sms.provider === 'twilio'
      ? 'Twilio'
      : integrationStatus?.sms.provider === 'fast2sms'
        ? 'Fast2SMS'
        : 'MSG91';
  const emailConfigured = Boolean(integrationStatus?.email.configured);
  const emailProviderLabel =
    integrationStatus?.email.provider === 'sendgrid'
      ? 'SendGrid'
      : integrationStatus?.email.provider === 'gmail'
        ? 'Gmail'
        : 'Resend';

  const queueItems = useMemo(() => {
    return feedbackRequests
      .filter((r) => r.status !== 'Submitted')
      .map((req) => {
        const dl = getFeedbackDeadlineState(req);
        const emp = empMap.get(req.empNo);
        const mobile = (emp?.mobileNumber || '').trim();
        const email = (emp?.emailId || '').trim();
        const validMobile = mobile.replace(/\D/g, '').length >= 10;
        const validEmail = Boolean(email && email.includes('@'));
        const maxReminders = req.maxReminders ?? 3;
        const remCount = req.reminderCount ?? 0;
        const capped = remCount >= maxReminders;
        const qualifies =
          dl.status === 'Overdue' || (includeDueSoon && dl.status === 'DueSoon');

        return {
          req,
          dl,
          mobile,
          email,
          validMobile,
          validEmail,
          remCount,
          maxReminders,
          capped,
          qualifies,
        };
      })
      .filter((item) => item.qualifies)
      .sort((a, b) => a.dl.hoursRemaining - b.dl.hoursRemaining);
  }, [feedbackRequests, empMap, includeDueSoon]);

  const summaryCounts = useMemo(() => {
    const overdue = queueItems.filter((i) => i.dl.status === 'Overdue').length;
    const dueSoon = queueItems.filter((i) => i.dl.status === 'DueSoon').length;
    const smsReachable = queueItems.filter((i) => !i.capped && i.validMobile).length;
    const emailReachable = queueItems.filter((i) => !i.capped && i.validEmail).length;
    const cappedCount = queueItems.filter((i) => i.capped).length;
    const submittedCount = feedbackRequests.filter((r) => r.status === 'Submitted').length;
    return { overdue, dueSoon, smsReachable, emailReachable, cappedCount, submittedCount };
  }, [queueItems, feedbackRequests]);

  const handleCheckCronEndpoint = async () => {
    setCheckingEndpoint(true);
    try {
      const resp = await fetch('/api/sms/cron-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await resp.json().catch(() => ({}));
      const msg = resp.ok
        ? `Cron endpoint reachable · SMS: ${data.smsConfigured ? 'Ready' : 'Not Configured'} · Email: ${data.emailConfigured ? 'Ready' : 'Not Configured'}`
        : data.error ||
          `HTTP ${resp.status}: Set CRON_JOB_SECRET in Settings > Secrets to authorize external cron callers.`;
      setEndpointCheck({
        checkedAt: new Date().toISOString(),
        httpStatus: resp.status,
        ok: resp.ok,
        message: msg,
      });
    } catch (err) {
      setEndpointCheck({
        checkedAt: new Date().toISOString(),
        httpStatus: 0,
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to reach /api/sms/cron-check.',
      });
    } finally {
      setCheckingEndpoint(false);
    }
  };

  const handleDryRun = () => {
    setSimulating(true);
    const activeTargets = queueItems.filter((i) => !i.capped);
    let smsSent = 0;
    let smsUnconfigured = 0;
    let emailSent = 0;
    let emailUnconfigured = 0;
    let skippedNoContact = 0;

    activeTargets.forEach((item) => {
      let touched = false;
      if ((channel === 'Both' || channel === 'SMS') && item.validMobile) {
        touched = true;
        if (smsConfigured) smsSent++;
        else smsUnconfigured++;
      }
      if ((channel === 'Both' || channel === 'Email') && item.validEmail) {
        touched = true;
        if (emailConfigured) emailSent++;
        else emailUnconfigured++;
      }
      if (!touched) skippedNoContact++;
    });

    const entry: SweepHistoryEntry = {
      id: `sim_${safeRandomToken(6)}`,
      timestamp: new Date().toISOString(),
      mode: 'Dry-Run',
      channel,
      eligible: activeTargets.length,
      smsSent,
      smsUnconfigured,
      smsFailed: 0,
      emailSent,
      emailUnconfigured,
      emailFailed: 0,
      skippedNoContact,
    };
    setDryRunResult(entry);
    setHistory((prev) => [entry, ...prev].slice(0, 10));
    setSimulating(false);
    notify(
      'info',
      'Dry-run simulation complete',
      `${entry.eligible} alert(s) simulated with zero messages dispatched.`,
    );
  };

  const handleTriggerAlerts = async () => {
    if (!isAdmin) return;
    const targets = queueItems.filter((i) => !i.capped);
    if (targets.length === 0) {
      notify('info', 'No eligible alerts', 'All pending overdue feedback items are either sent or capped.');
      return;
    }

    setRunning(true);
    setProgress({ done: 0, total: targets.length });

    let smsSent = 0;
    let smsUnconfigured = 0;
    let smsFailed = 0;
    let emailSent = 0;
    let emailUnconfigured = 0;
    let emailFailed = 0;
    let skippedNoContact = 0;
    let completed = 0;

    const sendOne = async (item: (typeof targets)[number]) => {
      const { req, dl, mobile, email, validMobile, validEmail } = item;
      const now = new Date().toISOString();
      const feedbackUrl = buildFeedbackQrUrl(req.id);
      const alertText =
        dl.status === 'Overdue'
          ? `REMINDER (${dl.label}): Dear ${req.employeeName}, your feedback for "${req.trainingName}" is past deadline (${formatDisplayDate(dl.deadlineIso)}). Please submit immediately: ${feedbackUrl}`
          : `REMINDER (${dl.label}): Dear ${req.employeeName}, please submit your feedback for "${req.trainingName}" before ${formatDisplayDate(dl.deadlineIso)}: ${feedbackUrl}`;

      const wantSms = channel === 'Both' || channel === 'SMS';
      const wantEmail = channel === 'Both' || channel === 'Email';
      let anySent = false;
      let nextSmsStatus = req.smsStatus || 'Pending';
      let nextEmailStatus = req.emailStatus || 'Pending';

      if (wantSms && validMobile) {
        if (!smsConfigured) {
          smsUnconfigured++;
          nextSmsStatus = 'NotConfigured';
          await setDoc(doc(db, 'sms_notifications', `sms_${safeRandomToken(10)}`), {
            feedbackRequestId: req.id,
            empNo: req.empNo,
            employeeName: req.employeeName,
            mobileNumber: mobile,
            mineName: req.mineName || '',
            trainingProgrammeId: req.trainingProgrammeId,
            trainingName: req.trainingName,
            messageType: dl.status === 'Overdue' ? 'Reminder_72h' : 'Reminder_24h',
            messageBody: alertText,
            provider: 'NotConfigured',
            status: 'Pending',
            errorMessage: 'SMS gateway secrets not configured on server.',
            scheduledAt: now,
            retryCount: item.remCount,
            createdAt: now,
            updatedAt: now,
          });
        } else {
          try {
            const resp = await fetch('/api/sms/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ to: mobile, message: alertText }),
            });
            const data = await resp.json().catch(() => ({}));
            if (resp.ok && data.ok) {
              smsSent++;
              anySent = true;
              nextSmsStatus = 'Sent';
            } else {
              smsFailed++;
              nextSmsStatus = resp.status === 503 ? 'NotConfigured' : 'Failed';
            }
            await setDoc(doc(db, 'sms_notifications', `sms_${safeRandomToken(10)}`), {
              feedbackRequestId: req.id,
              empNo: req.empNo,
              employeeName: req.employeeName,
              mobileNumber: mobile,
              mineName: req.mineName || '',
              trainingProgrammeId: req.trainingProgrammeId,
              trainingName: req.trainingName,
              messageType: dl.status === 'Overdue' ? 'Reminder_72h' : 'Reminder_24h',
              messageBody: alertText,
              provider: smsProviderLabel,
              status: resp.ok && data.ok ? 'Sent' : 'Failed',
              providerMessageId: data.messageId || '',
              errorMessage: resp.ok && data.ok ? '' : data.error || `HTTP ${resp.status}`,
              sentAt: resp.ok && data.ok ? now : '',
              scheduledAt: now,
              retryCount: item.remCount + 1,
              createdAt: now,
              updatedAt: now,
            });
          } catch (err) {
            smsFailed++;
            nextSmsStatus = 'Failed';
          }
        }
      }

      if (wantEmail && validEmail) {
        if (!emailConfigured) {
          emailUnconfigured++;
          nextEmailStatus = 'NotConfigured';
        } else {
          try {
            const resp = await fetch('/api/email/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: email,
                subject: `MOIL Feedback Alert (${dl.label}): ${req.trainingName}`,
                text: alertText,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (resp.ok && data.ok) {
              emailSent++;
              anySent = true;
              nextEmailStatus = 'Sent';
            } else {
              emailFailed++;
              nextEmailStatus = resp.status === 503 ? 'NotConfigured' : 'Failed';
            }
          } catch {
            emailFailed++;
            nextEmailStatus = 'Failed';
          }
        }
      }

      if (!(wantSms && validMobile) && !(wantEmail && validEmail)) {
        skippedNoContact++;
      } else {
        await updateDoc(doc(db, 'feedback_requests', req.id), {
          smsStatus: nextSmsStatus,
          emailStatus: nextEmailStatus,
          lastAlertChannel: channel,
          lastReminderAt: anySent ? now : req.lastReminderAt || '',
          reminderCount: anySent ? item.remCount + 1 : item.remCount,
          updatedAt: now,
        }).catch(() => {
          // ignore individual doc errors so sweep continues
        });
      }

      completed++;
      setProgress({ done: completed, total: targets.length });
    };

    // Process in controlled concurrency pool of 4
    const CONCURRENCY = 4;
    for (let i = 0; i < targets.length; i += CONCURRENCY) {
      await Promise.all(targets.slice(i, i + CONCURRENCY).map(sendOne));
    }

    const entry: SweepHistoryEntry = {
      id: `run_${safeRandomToken(6)}`,
      timestamp: new Date().toISOString(),
      mode: 'Manual Trigger',
      channel,
      eligible: targets.length,
      smsSent,
      smsUnconfigured,
      smsFailed,
      emailSent,
      emailUnconfigured,
      emailFailed,
      skippedNoContact,
    };
    setHistory((prev) => [entry, ...prev].slice(0, 10));
    setDryRunResult(null);

    await logAuditEvent({
      action: 'CRON_ALERTS_TRIGGERED',
      entityType: 'feedback_requests',
      description: `Manual cron sweep (${channel}): ${targets.length} eligible · SMS sent ${smsSent}, unconfigured ${smsUnconfigured}, failed ${smsFailed} · Email sent ${emailSent}, unconfigured ${emailUnconfigured}, failed ${emailFailed}`,
      userRole: role || 'admin',
    });

    setRunning(false);
    setProgress(null);

    if (smsSent > 0 || emailSent > 0) {
      notify(
        'success',
        'Overdue alert sweep completed',
        `Sent ${smsSent} SMS and ${emailSent} Email alerts.`,
      );
    } else {
      notify(
        'info',
        'Sweep processed (gateways unconfigured or failed)',
        `SMS unconfigured: ${smsUnconfigured} · Email unconfigured: ${emailUnconfigured}. Configure API keys in Secrets for live sending.`,
      );
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-md bg-[#0F2744]/10 text-[#0F2744] flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Background Cron Scheduler Simulation (Overdue Feedback Alerts)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Schedule cadence: <strong className="font-mono">{scheduleHours.map((h) => `${h}h`).join(' · ')}</strong>{' '}
              · Endpoint: <code className="font-mono text-[11px]">POST /api/sms/cron-check</code>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleCheckCronEndpoint}
          disabled={checkingEndpoint}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer self-start sm:self-auto"
        >
          {checkingEndpoint ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          Check Cron Endpoint
        </button>
      </div>

      <div className="p-5 space-y-5">
        {endpointCheck && (
          <div
            className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
              endpointCheck.ok
                ? 'bg-green-50 border-green-200 text-[#15803D]'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {endpointCheck.ok ? (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-medium">{endpointCheck.message}</p>
              <p className="text-[11px] opacity-80 mt-0.5">
                Checked {formatTimestamp(endpointCheck.checkedAt)}
              </p>
            </div>
          </div>
        )}

        {/* Gateway Readiness & KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">Overdue</p>
            <p className="text-xl font-semibold text-[#B91C1C] tabular-nums mt-0.5">
              {summaryCounts.overdue}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">Due Soon (≤48h)</p>
            <p className="text-xl font-semibold text-amber-700 tabular-nums mt-0.5">
              {summaryCounts.dueSoon}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">SMS Ready</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
              {summaryCounts.smsReachable}
            </p>
            <p className={`text-[10px] mt-0.5 font-medium ${smsConfigured ? 'text-[#15803D]' : 'text-amber-700'}`}>
              {smsConfigured ? `${smsProviderLabel} live` : 'Not configured'}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">Email Ready</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">
              {summaryCounts.emailReachable}
            </p>
            <p className={`text-[10px] mt-0.5 font-medium ${emailConfigured ? 'text-[#15803D]' : 'text-amber-700'}`}>
              {emailConfigured ? `${emailProviderLabel} live` : 'Not configured'}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">Skipped (Maxed)</p>
            <p className="text-xl font-semibold text-slate-700 tabular-nums mt-0.5">
              {summaryCounts.cappedCount}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-[11px] text-slate-500">Already Submitted</p>
            <p className="text-xl font-semibold text-[#15803D] tabular-nums mt-0.5">
              {summaryCounts.submittedCount}
            </p>
          </div>
        </div>

        {/* Simulation Controls */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-medium text-slate-700">Channel:</span>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as SweepChannel)}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white text-xs"
              >
                <option value="Both">SMS + Email</option>
                <option value="SMS">SMS Only</option>
                <option value="Email">Email Only</option>
              </select>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={includeDueSoon}
                onChange={(e) => setIncludeDueSoon(e.target.checked)}
              />
              <span>Include Due Soon (≤48h before deadline)</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDryRun}
              disabled={simulating || running}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F2744] bg-white border border-[#0F2744] rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              Run Dry-Run Simulation
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={handleTriggerAlerts}
                disabled={running || queueItems.filter((i) => !i.capped).length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md disabled:opacity-50 cursor-pointer"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {running
                  ? 'Dispatching...'
                  : `Trigger Pending Alerts (${queueItems.filter((i) => !i.capped).length})`}
              </button>
            )}
          </div>
        </div>

        {!smsConfigured && !emailConfigured && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-md flex items-start gap-2 text-xs text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Live SMS &amp; Email API credentials are not configured yet. Dry-run simulation works
              instantly, and manual trigger records honest <strong>NotConfigured</strong> statuses
              without pretending messages were sent. You can also open pre-filled email drafts below.
            </span>
          </div>
        )}

        {running && progress && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center justify-between text-xs text-slate-700 mb-1.5">
              <span>Running alert sweep...</span>
              <span className="tabular-nums font-medium">
                {progress.done} / {progress.total}
              </span>
            </div>
            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#B91C1C] transition-all"
                style={{
                  width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        {dryRunResult && (
          <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-md text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-[#0F2744]">
              <CheckCircle2 className="w-4 h-4" />
              <span>Dry-Run Preview ({formatTimestamp(dryRunResult.timestamp)}) — Zero messages sent</span>
            </div>
            <p className="text-slate-700 tabular-nums">
              Eligible targets: <strong>{dryRunResult.eligible}</strong> · SMS would send:{' '}
              <strong>{dryRunResult.smsSent}</strong> (unconfigured: {dryRunResult.smsUnconfigured}) ·
              Email would send: <strong>{dryRunResult.emailSent}</strong> (unconfigured:{' '}
              {dryRunResult.emailUnconfigured}) · Skipped (missing contact):{' '}
              <strong>{dryRunResult.skippedNoContact}</strong>
            </p>
          </div>
        )}

        {/* Preview Queue Table */}
        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <p className="text-xs font-medium text-slate-700">
              Pending Alert Queue Preview ({queueItems.length} item{queueItems.length === 1 ? '' : 's'})
            </p>
          </div>
          {queueItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No overdue or due-soon unsubmitted feedback forms right now.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-medium">Emp No.</th>
                    <th className="py-2 px-3 font-medium">Employee</th>
                    <th className="py-2 px-3 font-medium">Mine</th>
                    <th className="py-2 px-3 font-medium">Training</th>
                    <th className="py-2 px-3 font-medium">Deadline Alert</th>
                    <th className="py-2 px-3 font-medium">Reminders</th>
                    <th className="py-2 px-3 font-medium">Channels</th>
                    <th className="py-2 px-3 font-medium">Draft</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {queueItems.slice(0, 50).map((item) => {
                    const fbUrl = buildFeedbackQrUrl(item.req.id);
                    const mailHref = item.validEmail
                      ? buildMailtoFeedbackUrl(
                          item.email,
                          `MOIL Feedback Reminder: ${item.req.trainingName}`,
                          `Dear ${item.req.employeeName},\n\nPlease submit your feedback for "${item.req.trainingName}" before ${formatDisplayDate(item.dl.deadlineIso)}:\n${fbUrl}\n\nRegards,\nMOIL Training Cell`,
                        )
                      : null;
                    return (
                      <tr key={item.req.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-900">
                          {item.req.empNo}
                        </td>
                        <td className="py-2 px-3 text-slate-900 whitespace-nowrap">
                          {item.req.employeeName}
                        </td>
                        <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                          {item.req.mineName || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-700 max-w-[180px] truncate">
                          {item.req.trainingName}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              item.dl.status === 'Overdue' ? 'text-[#B91C1C]' : 'text-amber-700'
                            }`}
                          >
                            {item.dl.label}
                          </span>
                        </td>
                        <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                          {item.remCount}/{item.maxReminders}
                          {item.capped ? ' (max)' : ''}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2 text-[11px]">
                            <span
                              className={`inline-flex items-center gap-0.5 ${
                                item.validMobile ? 'text-[#0F2744]' : 'text-slate-300'
                              }`}
                            >
                              <MessageSquare className="w-3 h-3" />
                              SMS
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 ${
                                item.validEmail ? 'text-[#0F2744]' : 'text-slate-300'
                              }`}
                            >
                              <Mail className="w-3 h-3" />
                              Email
                            </span>
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {mailHref ? (
                            <a
                              href={mailHref}
                              className="text-[#0F2744] hover:underline font-medium"
                            >
                              Email Draft
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Sweep Execution History */}
        {history.length > 0 && (
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700">
              Recent Sweep Execution History (this session)
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{h.mode}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-600">{h.channel}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-500">{formatTimestamp(h.timestamp)}</span>
                  </div>
                  <div className="tabular-nums text-slate-700">
                    {h.eligible} eligible · SMS {h.smsSent} sent / {h.smsUnconfigured} uncfg /{' '}
                    {h.smsFailed} fail · Email {h.emailSent} sent / {h.emailUnconfigured} uncfg /{' '}
                    {h.emailFailed} fail
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
