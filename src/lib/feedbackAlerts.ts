import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { Employee, FeedbackRequest, ServerIntegrationStatus, UserRole } from '../types';
import {
  classifyExecutiveCategory,
  formatDisplayDate,
  maskEmail,
  maskMobileNumber,
  safeRandomToken,
  sanitizeDocId,
} from './utils';
import { buildFeedbackQrUrl } from './qr';
import { logAuditEvent } from './audit';

export interface FeedbackDispatchResult {
  smsAttempted: boolean;
  smsOk: boolean;
  smsProvider?: string;
  smsError?: string;
  emailAttempted: boolean;
  emailOk: boolean;
  emailProvider?: string;
  emailError?: string;
}

function resolveSmsProviderLabel(
  integrationStatus: ServerIntegrationStatus | null,
): 'MSG91' | 'Twilio' | 'Fast2SMS' | 'NotConfigured' {
  if (!integrationStatus?.sms.configured) return 'NotConfigured';
  if (integrationStatus.sms.provider === 'twilio') return 'Twilio';
  if (integrationStatus.sms.provider === 'fast2sms') return 'Fast2SMS';
  return 'MSG91';
}

export async function dispatchFeedbackInvitation(options: {
  feedbackRequestId: string;
  empNo: string;
  employeeName: string;
  mineName?: string;
  trainingProgrammeId?: string;
  trainingName: string;
  mobileNumber?: string;
  emailId?: string;
  deadlineIso: string;
  messageType?: 'Invitation' | 'Reminder_24h' | 'Reminder_48h' | 'Manual';
  integrationStatus: ServerIntegrationStatus | null;
  firebaseUid: string;
  userRole?: UserRole;
  existingSmsDocId?: string;
}): Promise<FeedbackDispatchResult> {
  const {
    feedbackRequestId,
    empNo,
    employeeName,
    mineName = '',
    trainingProgrammeId = '',
    trainingName,
    mobileNumber = '',
    emailId = '',
    deadlineIso,
    messageType = 'Invitation',
    integrationStatus,
    firebaseUid,
    userRole = 'admin',
    existingSmsDocId,
  } = options;

  const now = new Date().toISOString();
  const feedbackUrl = buildFeedbackQrUrl(feedbackRequestId);
  const cleanMobile = mobileNumber.trim();
  const cleanEmail = emailId.trim();
  const smsConfigured = Boolean(integrationStatus?.sms.configured);
  const emailConfigured = Boolean(integrationStatus?.email.configured);
  const providerLabel = resolveSmsProviderLabel(integrationStatus);

  const isWarning24 = messageType === 'Reminder_24h';
  const isWarning48 = messageType === 'Reminder_48h';

  const smsText = isWarning48
    ? `FINAL WARNING (48h): Dear ${employeeName}, your feedback for "${trainingName}" is still pending. Please submit now: ${feedbackUrl}`
    : isWarning24
      ? `WARNING (24h): Dear ${employeeName}, you have not submitted feedback for "${trainingName}". Please fill it now: ${feedbackUrl}`
      : `MOIL Employee 360: Dear ${employeeName}, please submit your feedback form for "${trainingName}": ${feedbackUrl}`;

  const emailSubject = isWarning48
    ? `FINAL WARNING (48h Pending): Submit Feedback — ${trainingName}`
    : isWarning24
      ? `WARNING (24h Pending): Please Submit Feedback — ${trainingName}`
      : `Action Required: MOIL Training Feedback Form — ${trainingName}`;

  const emailBody = isWarning48
    ? `Dear ${employeeName},\n\nFINAL WARNING: 48 hours have passed and we have not received your feedback for "${trainingName}".\n\nPlease click the button below immediately to submit your feedback form (deadline: ${formatDisplayDate(deadlineIso)}).\n\nIf you have already submitted, please ignore this message.\n\nRegards,\nMOIL Training Cell, Nagpur`
    : isWarning24
      ? `Dear ${employeeName},\n\nWARNING: 24 hours have passed and your feedback form for "${trainingName}" has not been filled yet.\n\nPlease complete your feedback form at the earliest using the button below (deadline: ${formatDisplayDate(deadlineIso)}).\n\nRegards,\nMOIL Training Cell, Nagpur`
      : `Dear ${employeeName},\n\nThank you for participating in "${trainingName}". Please submit your feedback form using the button below (deadline: ${formatDisplayDate(deadlineIso)}).\n\nNote: Automatic reminder warnings will be sent after 24 hours and 48 hours if the form remains unfilled.\n\nRegards,\nMOIL Training Cell, Nagpur`;

  const result: FeedbackDispatchResult = {
    smsAttempted: false,
    smsOk: false,
    emailAttempted: false,
    emailOk: false,
  };

  let nextSmsStatus = smsConfigured ? 'Pending' : 'NotConfigured';
  let nextEmailStatus = cleanEmail ? (emailConfigured ? 'Pending' : 'NotConfigured') : 'NoEmail';

  // --- Dispatch SMS ---
  if (cleanMobile) {
    const validMobile = cleanMobile.replace(/\D/g, '').length >= 10;
    const smsDocId = existingSmsDocId || `sms_${safeRandomToken(10)}`;

    if (!validMobile) {
      nextSmsStatus = 'InvalidNumber';
      result.smsError = 'Invalid mobile number (<10 digits)';
      await setDoc(
        doc(db, 'sms_notifications', smsDocId),
        {
          feedbackRequestId,
          empNo,
          employeeName,
          mobileNumber: cleanMobile,
          mineName,
          trainingProgrammeId,
          trainingName,
          messageType,
          messageBody: smsText,
          provider: providerLabel,
          status: 'InvalidNumber',
          errorMessage: result.smsError,
          scheduledAt: now,
          retryCount: 1,
          createdAt: now,
          updatedAt: now,
        },
        { merge: true },
      );
    } else if (smsConfigured) {
      result.smsAttempted = true;
      try {
        const resp = await fetch('/api/sms/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mobileNumber: cleanMobile,
            message: smsText,
          }),
        });
        const data = (await resp.json()) as {
          ok: boolean;
          status?: string;
          provider?: 'MSG91' | 'Twilio' | 'Fast2SMS';
          providerMessageId?: string;
          error?: string;
        };
        result.smsOk = Boolean(data.ok);
        result.smsProvider = data.provider || providerLabel;
        result.smsError = data.error;
        nextSmsStatus = data.ok ? 'Sent' : data.status === 'InvalidNumber' ? 'InvalidNumber' : 'Failed';

        await setDoc(
          doc(db, 'sms_notifications', smsDocId),
          {
            feedbackRequestId,
            empNo,
            employeeName,
            mobileNumber: cleanMobile,
            mineName,
            trainingProgrammeId,
            trainingName,
            messageType,
            messageBody: smsText,
            provider: data.provider || providerLabel,
            providerMessageId: data.providerMessageId || '',
            status: nextSmsStatus,
            errorMessage: data.error || '',
            scheduledAt: now,
            sentAt: data.ok ? now : '',
            retryCount: 1,
            createdAt: now,
            updatedAt: now,
          },
          { merge: true },
        );

        await setDoc(
          doc(db, 'sms_delivery_logs', `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          {
            smsNotificationId: smsDocId,
            status: nextSmsStatus,
            providerResponse: (data.error || data.providerMessageId || 'OK').slice(0, 900),
            recordedBy: firebaseUid,
            timestamp: now,
          },
        );
      } catch (err) {
        nextSmsStatus = 'Failed';
        result.smsError = err instanceof Error ? err.message : 'SMS request error';
      }
    } else {
      result.smsError = 'SMS gateway not configured';
      if (!existingSmsDocId) {
        await setDoc(doc(db, 'sms_notifications', smsDocId), {
          feedbackRequestId,
          empNo,
          employeeName,
          mobileNumber: cleanMobile,
          mineName,
          trainingProgrammeId,
          trainingName,
          messageType,
          messageBody: smsText,
          provider: 'NotConfigured',
          status: 'Pending',
          scheduledAt: now,
          retryCount: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  } else {
    nextSmsStatus = 'NoMobile';
  }

  // --- Dispatch Email ---
  if (cleanEmail && cleanEmail.includes('@')) {
    if (emailConfigured) {
      result.emailAttempted = true;
      try {
        const resp = await fetch('/api/email/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: cleanEmail,
            subject: emailSubject,
            message: emailBody,
            feedbackUrl,
          }),
        });
        const data = (await resp.json()) as {
          ok: boolean;
          provider?: string;
          providerMessageId?: string;
          error?: string;
        };
        result.emailOk = Boolean(data.ok);
        result.emailProvider = data.provider;
        result.emailError = data.error;
        nextEmailStatus = data.ok ? 'Sent' : 'Failed';
      } catch (err) {
        nextEmailStatus = 'Failed';
        result.emailError = err instanceof Error ? err.message : 'Email request error';
      }
    } else {
      result.emailError = 'Email gateway not configured';
    }
  }

  // --- Update feedback_request status ---
  const reqUpdates: Record<string, unknown> = {
    smsStatus: nextSmsStatus,
    emailStatus: nextEmailStatus,
    updatedAt: now,
  };
  if (isWarning24 || isWarning48) {
    reqUpdates.lastReminderAt = now;
  }
  await updateDoc(doc(db, 'feedback_requests', feedbackRequestId), reqUpdates).catch(() => {
    // Non-fatal if caller is about to create or doc deleted concurrently
  });

  if (result.smsOk || result.emailOk) {
    await logAuditEvent({
      action: isWarning24 || isWarning48 ? 'FEEDBACK_WARNING_SENT' : 'FEEDBACK_INVITE_SENT',
      entityType: 'feedback_requests',
      entityId: feedbackRequestId,
      description: `${messageType} sent to Emp No. ${empNo} (${employeeName}): SMS=${nextSmsStatus}, Email=${nextEmailStatus}`,
      userRole,
    });
  }

  return result;
}

export async function createEmployeeFeedbackAndNotify(options: {
  employee: Employee;
  trainingName: string;
  integrationStatus: ServerIntegrationStatus | null;
  firebaseUid: string;
  userRole?: UserRole;
  defaultFormId?: string;
}): Promise<{ feedbackRequestId: string; dispatch: FeedbackDispatchResult }> {
  const {
    employee,
    trainingName,
    integrationStatus,
    firebaseUid,
    userRole = 'admin',
    defaultFormId = '',
  } = options;
  const now = new Date().toISOString();
  const feedbackRequestId = `fb_${safeRandomToken(12)}`;
  const deadlineIso = new Date(Date.now() + 7 * 86400000).toISOString();
  const mobile = (employee.mobileNumber || '').trim();
  const email = (employee.emailId || '').trim();
  const smsConfigured = Boolean(integrationStatus?.sms.configured);
  const emailConfigured = Boolean(integrationStatus?.email.configured);

  await setDoc(doc(db, 'feedback_requests', feedbackRequestId), {
    employeeDocId: employee.id || `emp_${sanitizeDocId(employee.empNo)}`,
    empNo: employee.empNo,
    employeeName: employee.employeeName,
    mineName: employee.mineName || '',
    department: employee.nameOfDepartment || employee.department || '',
    executiveCategory: classifyExecutiveCategory(employee.executiveCategory),
    maskedMobile: maskMobileNumber(mobile),
    maskedEmail: maskEmail(email),
    trainingProgrammeId: '',
    trainingId: 'GENERAL',
    trainingName: trainingName.trim() || 'MOIL Safety & Induction Training',
    feedbackFormId: defaultFormId,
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

  const dispatch = await dispatchFeedbackInvitation({
    feedbackRequestId,
    empNo: employee.empNo,
    employeeName: employee.employeeName,
    mineName: employee.mineName,
    trainingName: trainingName.trim() || 'MOIL Safety & Induction Training',
    mobileNumber: mobile,
    emailId: email,
    deadlineIso,
    messageType: 'Invitation',
    integrationStatus,
    firebaseUid,
    userRole,
  });

  return { feedbackRequestId, dispatch };
}

export interface AutoWarningSweepSummary {
  checked: number;
  warnings24Sent: number;
  warnings48Sent: number;
  smsSent: number;
  emailSent: number;
  skippedUnconfigured: number;
  failed: number;
}

/**
 * Checks pending feedback requests and automatically sends:
 *  - 24-hour Warning (when elapsed >= 24h and reminderCount < 1)
 *  - 48-hour Final Warning (when elapsed >= 48h and reminderCount < 2)
 * Never sends warnings to employees who already submitted feedback.
 */
export async function run24And48HourWarningSweep(options: {
  feedbackRequests: FeedbackRequest[];
  employees: Employee[];
  integrationStatus: ServerIntegrationStatus | null;
  firebaseUid: string;
  userRole?: UserRole;
  forceIncludePending?: boolean;
}): Promise<AutoWarningSweepSummary> {
  const {
    feedbackRequests,
    employees,
    integrationStatus,
    firebaseUid,
    userRole = 'admin',
  } = options;

  const summary: AutoWarningSweepSummary = {
    checked: 0,
    warnings24Sent: 0,
    warnings48Sent: 0,
    smsSent: 0,
    emailSent: 0,
    skippedUnconfigured: 0,
    failed: 0,
  };

  const smsReady = Boolean(integrationStatus?.sms.configured);
  const emailReady = Boolean(integrationStatus?.email.configured);
  const empByNo = new Map<string, Employee>();
  employees.forEach((e) => empByNo.set(e.empNo, e));

  const nowMs = Date.now();
  const pending = feedbackRequests.filter((r) => r.status !== 'Submitted');

  for (const req of pending) {
    summary.checked++;
    const createdMs = Date.parse(req.createdAt || '');
    if (Number.isNaN(createdMs)) continue;
    const hoursElapsed = (nowMs - createdMs) / 3600000;
    const currentRemCount = req.reminderCount ?? 0;

    let stage: 'Reminder_24h' | 'Reminder_48h' | null = null;
    let nextRemCount = currentRemCount;

    if (hoursElapsed >= 48 && currentRemCount < 2) {
      stage = 'Reminder_48h';
      nextRemCount = 2;
    } else if (hoursElapsed >= 24 && currentRemCount < 1) {
      stage = 'Reminder_24h';
      nextRemCount = 1;
    }

    if (!stage) continue;

    if (!smsReady && !emailReady) {
      summary.skippedUnconfigured++;
      continue;
    }

    const emp = empByNo.get(req.empNo);
    const mobile = (emp?.mobileNumber || '').trim();
    const email = (emp?.emailId || '').trim();
    const deadlineIso = req.deadlineAt || new Date(createdMs + 7 * 86400000).toISOString();

    // Claim reminderCount first to prevent duplicate sends across concurrent tabs
    await updateDoc(doc(db, 'feedback_requests', req.id), {
      reminderCount: nextRemCount,
      lastReminderAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const res = await dispatchFeedbackInvitation({
      feedbackRequestId: req.id,
      empNo: req.empNo,
      employeeName: req.employeeName,
      mineName: req.mineName || emp?.mineName || '',
      trainingProgrammeId: req.trainingProgrammeId || '',
      trainingName: req.trainingName || 'MOIL Training',
      mobileNumber: mobile,
      emailId: email,
      deadlineIso,
      messageType: stage,
      integrationStatus,
      firebaseUid,
      userRole,
    });

    if (res.smsOk) summary.smsSent++;
    if (res.emailOk) summary.emailSent++;

    if (res.smsOk || res.emailOk) {
      if (stage === 'Reminder_48h') summary.warnings48Sent++;
      else summary.warnings24Sent++;
    } else {
      // Revert reminderCount if nothing succeeded so it can retry once gateway is fixed
      await updateDoc(doc(db, 'feedback_requests', req.id), {
        reminderCount: currentRemCount,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
      summary.failed++;
    }
  }

  return summary;
}
