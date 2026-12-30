import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getAppUrl,
  getQrSecret,
  getRedirectUri,
  getSession,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
  sha256Hex,
  webhookQueue,
} from './oauthHelpers.ts';

const SM_AUTHORIZE_URL = 'https://api.surveymonkey.com/oauth/authorize';
const SM_TOKEN_URL = 'https://api.surveymonkey.com/oauth/token';
const SM_API_BASE = 'https://api.surveymonkey.com/v3';

export const app = express();
// Required so Express trusts X-Forwarded-Proto from Vercel / Nginx and emits Secure cookies
app.set('trust proxy', 1);

// Keep raw body for SurveyMonkey webhook HMAC signature verification
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);
app.use(cookieParser());

const BASE_COOKIE_OPTIONS: express.CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/',
  partitioned: true,
} as express.CookieOptions;

const STATE_COOKIE_BASE: express.CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/auth/callback',
  partitioned: true,
} as express.CookieOptions;

function getSmsConfigStatus() {
  const rawProvider = (process.env['SMS_PROVIDER'] || '').toLowerCase().trim();
  const hasTwilio = Boolean(
    process.env['TWILIO_ACCOUNT_SID'] &&
      process.env['TWILIO_AUTH_TOKEN'] &&
      process.env['TWILIO_PHONE_NUMBER'],
  );
  const hasFast2Sms = Boolean(process.env['FAST2SMS_API_KEY']);
  const hasMsg91 = Boolean(process.env['MSG91_AUTH_KEY'] && process.env['MSG91_SENDER_ID']);

  const provider: 'msg91' | 'twilio' | 'fast2sms' =
    rawProvider === 'twilio' || (!rawProvider && hasTwilio)
      ? 'twilio'
      : rawProvider === 'fast2sms' || (!rawProvider && hasFast2Sms)
        ? 'fast2sms'
        : rawProvider === 'msg91' || hasMsg91
          ? 'msg91'
          : 'msg91';

  if (provider === 'twilio') {
    const missing: string[] = [];
    if (!process.env['TWILIO_ACCOUNT_SID']) missing.push('TWILIO_ACCOUNT_SID');
    if (!process.env['TWILIO_AUTH_TOKEN']) missing.push('TWILIO_AUTH_TOKEN');
    if (!process.env['TWILIO_PHONE_NUMBER']) missing.push('TWILIO_PHONE_NUMBER');
    return {
      provider: 'twilio' as const,
      configured: missing.length === 0,
      missingVars: missing,
      dltConfigured: false,
      senderId: process.env['TWILIO_PHONE_NUMBER'] || null,
    };
  }
  if (provider === 'fast2sms') {
    const missing: string[] = [];
    if (!process.env['FAST2SMS_API_KEY']) missing.push('FAST2SMS_API_KEY');
    return {
      provider: 'fast2sms' as const,
      configured: missing.length === 0,
      missingVars: missing,
      dltConfigured: false,
      senderId: 'Fast2SMS',
    };
  }
  const missing: string[] = [];
  if (!process.env['MSG91_AUTH_KEY']) missing.push('MSG91_AUTH_KEY');
  if (!process.env['MSG91_SENDER_ID']) missing.push('MSG91_SENDER_ID');
  const dltConfigured = Boolean(
    process.env['MSG91_DLT_ENTITY_ID'] && process.env['MSG91_DLT_TEMPLATE_ID'],
  );
  return {
    provider: 'msg91' as const,
    configured: missing.length === 0,
    missingVars: missing,
    dltConfigured,
    senderId: process.env['MSG91_SENDER_ID'] || null,
  };
}

function getSurveyMonkeyConfigStatus(
  sessionCookie: string | undefined,
  req: express.Request,
) {
  const missing: string[] = [];
  if (!process.env['SURVEYMONKEY_CLIENT_ID']) missing.push('SURVEYMONKEY_CLIENT_ID');
  if (!process.env['SURVEYMONKEY_CLIENT_SECRET']) missing.push('SURVEYMONKEY_CLIENT_SECRET');
  const session = getSession(sessionCookie);
  return {
    configured: missing.length === 0,
    connected: Boolean(session),
    missingVars: missing,
    callbackUrl: getRedirectUri('/auth/callback', req),
    webhookSecretConfigured: Boolean(process.env['SURVEYMONKEY_WEBHOOK_SECRET']),
  };
}

function getEmailConfigStatus() {
  const rawProvider = (process.env['EMAIL_PROVIDER'] || '').toLowerCase().trim();
  const hasGmail = Boolean(process.env['GMAIL_USER'] && process.env['GMAIL_APP_PASSWORD']);
  const hasSendGrid = Boolean(process.env['SENDGRID_API_KEY'] && process.env['EMAIL_FROM']);
  const hasResend = Boolean(process.env['RESEND_API_KEY'] && process.env['EMAIL_FROM']);

  const provider: 'gmail' | 'resend' | 'sendgrid' =
    rawProvider === 'gmail' || (!rawProvider && hasGmail)
      ? 'gmail'
      : rawProvider === 'sendgrid' || (!rawProvider && hasSendGrid)
        ? 'sendgrid'
        : rawProvider === 'resend' || hasResend
          ? 'resend'
          : 'gmail';

  if (provider === 'gmail') {
    const missing: string[] = [];
    if (!process.env['GMAIL_USER']) missing.push('GMAIL_USER');
    if (!process.env['GMAIL_APP_PASSWORD']) missing.push('GMAIL_APP_PASSWORD');
    return {
      provider: 'gmail' as const,
      configured: missing.length === 0,
      missingVars: missing,
      fromAddress: process.env['EMAIL_FROM'] || process.env['GMAIL_USER'] || null,
    };
  }
  const missing: string[] = [];
  if (!process.env['EMAIL_FROM']) missing.push('EMAIL_FROM');
  if (provider === 'sendgrid') {
    if (!process.env['SENDGRID_API_KEY']) missing.push('SENDGRID_API_KEY');
  } else {
    if (!process.env['RESEND_API_KEY']) missing.push('RESEND_API_KEY');
  }
  return {
    provider: provider as 'resend' | 'sendgrid',
    configured: missing.length === 0,
    missingVars: missing,
    fromAddress: process.env['EMAIL_FROM'] || null,
  };
}

// ---------------------------------------------------------------------------
// Integration Readiness Status (No Secrets Exposed)
// ---------------------------------------------------------------------------
app.get('/api/integrations/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  res.json({
    sms: getSmsConfigStatus(),
    email: getEmailConfigStatus(),
    surveyMonkey: getSurveyMonkeyConfigStatus(sid, req),
    appUrl: getAppUrl(req),
  });
});

// ---------------------------------------------------------------------------
// Secure Server-Side QR Token Generator
// ---------------------------------------------------------------------------
app.post('/api/qr/generate-token', (_req, res) => {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const signature = crypto
    .createHmac('sha256', getQrSecret())
    .update(rawToken, 'utf8')
    .digest('hex')
    .slice(0, 16);
  res.json({
    token: rawToken,
    tokenHash,
    tokenPreview: `${rawToken.slice(0, 6)}...${rawToken.slice(-4)}`,
    signature,
  });
});

// ---------------------------------------------------------------------------
// SMS Gateway Dispatch Proxy (MSG91 / Twilio — Never Fakes Delivery)
// ---------------------------------------------------------------------------
const sendSmsSchema = z.object({
  mobileNumber: z.string().min(7).max(20),
  message: z.string().min(1).max(600),
  dltTemplateId: z.string().max(80).optional(),
  senderId: z.string().max(24).optional(),
});

function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

app.post('/api/sms/send', async (req, res) => {
  const parsed = sendSmsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, status: 'InvalidPayload', error: 'Invalid SMS payload.' });
    return;
  }

  const normalizedPhone = normalizeIndianPhone(parsed.data.mobileNumber);
  if (!normalizedPhone) {
    res.status(400).json({
      ok: false,
      status: 'InvalidNumber',
      error: 'Mobile number is invalid. Provide a valid 10-digit Indian or E.164 number.',
    });
    return;
  }

  const smsCfg = getSmsConfigStatus();
  if (!smsCfg.configured) {
    res.status(503).json({
      ok: false,
      status: 'NotConfigured',
      provider:
        smsCfg.provider === 'twilio'
          ? 'Twilio'
          : smsCfg.provider === 'fast2sms'
            ? 'Fast2SMS'
            : 'MSG91',
      error: `SMS provider (${smsCfg.provider.toUpperCase()}) credentials are missing: ${smsCfg.missingVars.join(', ')}. Configure them in your hosting environment variables.`,
    });
    return;
  }

  try {
    if (smsCfg.provider === 'fast2sms') {
      const indian10 = normalizedPhone.startsWith('91') && normalizedPhone.length === 12
        ? normalizedPhone.slice(2)
        : normalizedPhone;
      if (!/^[6-9]\d{9}$/.test(indian10)) {
        res.status(400).json({
          ok: false,
          status: 'InvalidNumber',
          provider: 'Fast2SMS',
          error: 'Fast2SMS requires a valid 10-digit Indian mobile number.',
        });
        return;
      }

      const response = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: process.env['FAST2SMS_API_KEY']!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          route: 'q',
          message: parsed.data.message,
          language: 'english',
          flash: 0,
          numbers: indian10,
        }),
      });
      const data = (await response.json()) as {
        return?: boolean;
        request_id?: string;
        message?: string | string[];
      };
      if (!response.ok || !data.return) {
        const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        res.status(502).json({
          ok: false,
          status: 'Failed',
          provider: 'Fast2SMS',
          error: msg || `Fast2SMS rejected request (HTTP ${response.status})`,
        });
        return;
      }
      res.json({
        ok: true,
        status: 'Sent',
        provider: 'Fast2SMS',
        providerMessageId: data.request_id || 'submitted',
      });
      return;
    }

    if (smsCfg.provider === 'twilio') {
      const accountSid = process.env['TWILIO_ACCOUNT_SID']!;
      const authToken = process.env['TWILIO_AUTH_TOKEN']!;
      const fromNumber = process.env['TWILIO_PHONE_NUMBER']!;
      const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            To: `+${normalizedPhone}`,
            From: fromNumber,
            Body: parsed.data.message,
          }),
        },
      );

      const data = (await response.json()) as { sid?: string; message?: string; status?: string };
      if (!response.ok || !data.sid) {
        res.status(502).json({
          ok: false,
          status: 'Failed',
          provider: 'Twilio',
          error: data.message || `Twilio rejected request (HTTP ${response.status})`,
        });
        return;
      }

      res.json({
        ok: true,
        status: 'Sent',
        provider: 'Twilio',
        providerMessageId: data.sid,
        providerStatus: data.status || 'queued',
      });
      return;
    }

    // MSG91 Flow / SMS API (supports Indian DLT registration)
    const authKey = process.env['MSG91_AUTH_KEY']!;
    const senderId = parsed.data.senderId || process.env['MSG91_SENDER_ID']!;
    const templateId = parsed.data.dltTemplateId || process.env['MSG91_DLT_TEMPLATE_ID'] || '';

    const payload: Record<string, unknown> = {
      sender: senderId,
      route: '4',
      country: '91',
      sms: [
        {
          message: parsed.data.message,
          to: [normalizedPhone],
        },
      ],
    };
    if (templateId) {
      payload['DLT_TE_ID'] = templateId;
    }

    const response = await fetch('https://control.msg91.com/api/v2/sendsms', {
      method: 'POST',
      headers: {
        authkey: authKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const rawText = await response.text();
    let parsedResp: { type?: string; message?: string } = {};
    try {
      parsedResp = JSON.parse(rawText) as { type?: string; message?: string };
    } catch {
      parsedResp = { message: rawText.slice(0, 200) };
    }

    if (!response.ok || parsedResp.type === 'error') {
      res.status(502).json({
        ok: false,
        status: 'Failed',
        provider: 'MSG91',
        error: parsedResp.message || `MSG91 rejected request (HTTP ${response.status})`,
      });
      return;
    }

    res.json({
      ok: true,
      status: 'Sent',
      provider: 'MSG91',
      providerMessageId: parsedResp.message || 'submitted',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: 'Failed',
      error: err instanceof Error ? err.message : 'SMS gateway request failed',
    });
  }
});

// ---------------------------------------------------------------------------
// Email Gateway Dispatch Proxy (Resend / SendGrid — Never Fakes Delivery)
// ---------------------------------------------------------------------------
const sendEmailSchema = z.object({
  to: z.string().email().max(200),
  subject: z.string().min(1).max(200),
  message: z.string().min(1).max(4000),
  feedbackUrl: z.string().url().max(500).optional(),
});

function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

app.post('/api/email/send', async (req, res) => {
  const parsed = sendEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      ok: false,
      status: 'InvalidPayload',
      error: 'Provide a valid recipient email, subject, and message.',
    });
    return;
  }

  if (parsed.data.feedbackUrl && !isSafeHttpUrl(parsed.data.feedbackUrl)) {
    res.status(400).json({
      ok: false,
      status: 'InvalidUrl',
      error: 'Feedback link must use HTTP or HTTPS.',
    });
    return;
  }

  const emailCfg = getEmailConfigStatus();
  if (!emailCfg.configured) {
    res.status(503).json({
      ok: false,
      status: 'NotConfigured',
      provider:
        emailCfg.provider === 'sendgrid'
          ? 'SendGrid'
          : emailCfg.provider === 'gmail'
            ? 'Gmail'
            : 'Resend',
      error: `Email provider (${emailCfg.provider.toUpperCase()}) credentials are missing: ${emailCfg.missingVars.join(', ')}. Configure them in your hosting environment variables.`,
    });
    return;
  }

  const safeBody = escapeHtmlText(parsed.data.message).replace(/\n/g, '<br/>');
  const ctaHtml = parsed.data.feedbackUrl
    ? `<p style="margin-top:20px;"><a href="${escapeHtmlText(parsed.data.feedbackUrl)}" style="display:inline-block;padding:10px 18px;background:#0F2744;color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;">Open Training Feedback Form</a></p>`
    : '';
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1E293B;max-width:560px;">${safeBody}${ctaHtml}<hr style="margin-top:24px;border:none;border-top:1px solid #E2E8F0;"/><p style="font-size:11px;color:#64748B;">MOIL Employee 360 — Training Feedback &amp; Alert System</p></div>`;

  try {
    if (emailCfg.provider === 'gmail') {
      const gmailUser = process.env['GMAIL_USER']!;
      const gmailPass = process.env['GMAIL_APP_PASSWORD']!.replace(/\s+/g, '');
      const fromAddress = process.env['EMAIL_FROM'] || gmailUser;
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: gmailUser,
          pass: gmailPass,
        },
      });
      const info = await transporter.sendMail({
        from: `MOIL Employee 360 <${fromAddress}>`,
        to: parsed.data.to,
        subject: parsed.data.subject,
        text: parsed.data.message,
        html,
      });
      res.json({
        ok: true,
        status: 'Sent',
        provider: 'Gmail',
        providerMessageId: info.messageId || 'submitted',
      });
      return;
    }

    if (emailCfg.provider === 'sendgrid') {
      const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env['SENDGRID_API_KEY']!}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: parsed.data.to }] }],
          from: { email: process.env['EMAIL_FROM']! },
          subject: parsed.data.subject,
          content: [
            { type: 'text/plain', value: parsed.data.message },
            { type: 'text/html', value: html },
          ],
        }),
      });
      if (!response.ok) {
        const errText = await response.text();
        res.status(502).json({
          ok: false,
          status: 'Failed',
          provider: 'SendGrid',
          error: errText.slice(0, 300) || `SendGrid rejected request (HTTP ${response.status})`,
        });
        return;
      }
      res.json({
        ok: true,
        status: 'Sent',
        provider: 'SendGrid',
        providerMessageId: response.headers.get('x-message-id') || 'submitted',
      });
      return;
    }

    // Resend API
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env['RESEND_API_KEY']!}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env['EMAIL_FROM']!,
        to: [parsed.data.to],
        subject: parsed.data.subject,
        text: parsed.data.message,
        html,
      }),
    });
    const data = (await response.json()) as { id?: string; message?: string };
    if (!response.ok || !data.id) {
      res.status(502).json({
        ok: false,
        status: 'Failed',
        provider: 'Resend',
        error: data.message || `Resend rejected request (HTTP ${response.status})`,
      });
      return;
    }
    res.json({
      ok: true,
      status: 'Sent',
      provider: 'Resend',
      providerMessageId: data.id,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: 'Failed',
      error: err instanceof Error ? err.message : 'Email gateway request failed',
    });
  }
});

// Server-side scheduled cron hook for automated reminder verification (Vercel Cron / external cron)
app.post('/api/sms/cron-check', (req, res) => {
  const cronSecret = process.env['CRON_JOB_SECRET'];
  if (!cronSecret) {
    res.status(503).json({
      ok: false,
      status: 'NotConfigured',
      error: 'Set CRON_JOB_SECRET in your environment variables to authorize scheduled reminder sweeps.',
    });
    return;
  }
  const authHeader = req.headers.authorization || '';
  const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const expectedBuf = Buffer.from(cronSecret, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    res.status(401).json({ ok: false, error: 'Unauthorized cron token.' });
    return;
  }
  const smsCfg = getSmsConfigStatus();
  const emailCfg = getEmailConfigStatus();
  res.json({
    ok: smsCfg.configured || emailCfg.configured,
    smsProvider: smsCfg.provider,
    smsConfigured: smsCfg.configured,
    emailProvider: emailCfg.provider,
    emailConfigured: emailCfg.configured,
    checkedAt: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// SurveyMonkey OAuth 2.0 Flow (Serverless-safe sealed cookies)
// ---------------------------------------------------------------------------
app.get('/api/auth/url', (req, res) => {
  const clientId = process.env['SURVEYMONKEY_CLIENT_ID'];
  if (!clientId) {
    res.status(400).json({
      error: 'SURVEYMONKEY_CLIENT_ID is not configured in environment variables.',
    });
    return;
  }

  const { state, nonceCookieValue } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonceCookieValue, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback', req),
    state,
  });

  res.json({ url: `${SM_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
    return;
  }

  try {
    const tokenResp = await fetch(SM_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: process.env['SURVEYMONKEY_CLIENT_ID'] || '',
        client_secret: process.env['SURVEYMONKEY_CLIENT_SECRET'] || '',
        redirect_uri: getRedirectUri('/auth/callback', req),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      error_description?: string;
      error?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const sealedCookie = saveSessionToken(
      sessionId,
      tokenData.access_token,
      tokenData.refresh_token,
    );
    res.cookie(SESSION_COOKIE_NAME, sealedCookie, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('SurveyMonkey OAuth callback error:', err);
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Token exchange failed'));
  }
});

app.get('/api/auth/status', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  res.json({
    connected: Boolean(session),
    connectedAt: session?.connectedAt || null,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin, req)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// SurveyMonkey REST API Proxy (Surveys, Details, Responses)
// ---------------------------------------------------------------------------
app.get('/api/surveymonkey/surveys', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  if (!session) {
    res.status(401).json({ error: 'SurveyMonkey account is not connected.' });
    return;
  }
  try {
    const response = await fetch(
      `${SM_API_BASE}/surveys?per_page=50&include=response_count,question_count`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: 'application/json',
        },
      },
    );
    if (!response.ok) {
      res.status(response.status).json({ error: `SurveyMonkey API error (${response.status})` });
      return;
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch surveys' });
  }
});

app.get('/api/surveymonkey/surveys/:surveyId/responses', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSession(sid);
  if (!session) {
    res.status(401).json({ error: 'SurveyMonkey account is not connected.' });
    return;
  }
  const surveyId = req.params['surveyId'];
  if (!/^\d{3,20}$/.test(surveyId)) {
    res.status(400).json({ error: 'Invalid SurveyMonkey survey ID format.' });
    return;
  }
  try {
    const response = await fetch(
      `${SM_API_BASE}/surveys/${encodeURIComponent(surveyId)}/responses/bulk?per_page=100`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: 'application/json',
        },
      },
    );
    if (!response.ok) {
      res.status(response.status).json({ error: `SurveyMonkey API error (${response.status})` });
      return;
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch responses' });
  }
});

// SurveyMonkey Webhook Endpoint (HMAC-SHA1 Signature Verification)
app.post('/api/webhooks/surveymonkey', (req, res) => {
  const secret = process.env['SURVEYMONKEY_WEBHOOK_SECRET'];
  if (!secret) {
    res.status(503).json({ error: 'SURVEYMONKEY_WEBHOOK_SECRET is not configured.' });
    return;
  }

  const signatureHeader = req.headers['sm-signature'];
  const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
  if (typeof signatureHeader !== 'string' || !rawBody) {
    res.status(401).json({ error: 'Missing webhook signature.' });
    return;
  }

  const expectedSig = crypto.createHmac('sha1', secret).update(rawBody).digest('base64');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  if (
    expectedBuf.length !== receivedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, receivedBuf)
  ) {
    res.status(401).json({ error: 'Invalid webhook signature.' });
    return;
  }

  const body = req.body as {
    event_type?: string;
    resources?: { survey_id?: string; respondent_id?: string };
  };

  if (body?.resources?.survey_id) {
    webhookQueue.unshift({
      eventId: crypto.randomBytes(12).toString('hex'),
      surveyId: String(body.resources.survey_id),
      responseId: body.resources.respondent_id ? String(body.resources.respondent_id) : undefined,
      eventType: String(body.event_type || 'response_completed'),
      receivedAt: new Date().toISOString(),
    });
    if (webhookQueue.length > 200) webhookQueue.length = 200;
  }

  res.json({ received: true });
});

app.get('/api/surveymonkey/webhook-events', (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!getSession(sid)) {
    res.json({ events: [] });
    return;
  }
  res.json({ events: webhookQueue.slice(0, 50) });
});

export default app;
