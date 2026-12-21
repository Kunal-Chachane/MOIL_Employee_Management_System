import crypto from 'node:crypto';
import type { Request } from 'express';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

export interface SessionEntry {
  accessToken: string;
  refreshToken?: string;
  connectedAt: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __smPendingStates?: Map<string, PendingStateEntry>;
  __smSessions?: Map<string, SessionEntry>;
  __smWebhookQueue?: Array<{
    eventId: string;
    surveyId: string;
    responseId?: string;
    eventType: string;
    receivedAt: string;
  }>;
  __qrFallbackSecret?: string;
  __sessionFallbackSecret?: Buffer;
};

const pendingStates = (globalStore.__smPendingStates ??= new Map());
const sessions = (globalStore.__smSessions ??= new Map());
export const webhookQueue = (globalStore.__smWebhookQueue ??= []);

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(req?: Request): string {
  const configured = process.env['APP_URL'];
  if (configured && configured.trim() && configured !== 'MY_APP_URL') {
    return configured.trim().replace(/\/+$/, '');
  }
  const vercelProd = process.env['VERCEL_PROJECT_PRODUCTION_URL'];
  if (vercelProd && vercelProd.trim()) {
    return `https://${vercelProd.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }
  const vercelPreview = process.env['VERCEL_URL'];
  if (vercelPreview && vercelPreview.trim()) {
    return `https://${vercelPreview.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }
  if (req) {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host;
    const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
    const rawProto = req.headers['x-forwarded-proto'];
    const proto = (Array.isArray(rawProto) ? rawProto[0] : rawProto) || 'https';
    if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
      return `${proto === 'http' ? 'http' : 'https'}://${host}`;
    }
  }
  return 'http://localhost:3000';
}

export function getExpectedOrigin(req?: Request): string {
  try {
    return new URL(getAppUrl(req)).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(originHeader: string | undefined, req?: Request): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin(req)) return true;
  if (req) {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host;
    const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
    if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
      const rawProto = req.headers['x-forwarded-proto'];
      const proto = (Array.isArray(rawProto) ? rawProto[0] : rawProto) === 'http' ? 'http' : 'https';
      if (originHeader === `${proto}://${host}`) return true;
    }
  }
  return false;
}

export function getRedirectUri(callbackPath = '/auth/callback', req?: Request): string {
  return `${getAppUrl(req)}${callbackPath}`;
}

export function getQrSecret(): string {
  if (process.env['QR_TOKEN_SECRET'] && process.env['QR_TOKEN_SECRET'].length >= 16) {
    return process.env['QR_TOKEN_SECRET'];
  }
  if (!globalStore.__qrFallbackSecret) {
    globalStore.__qrFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__qrFallbackSecret;
}

function getEncryptionKey(): Buffer {
  const secretSource =
    (process.env['SESSION_SECRET'] && process.env['SESSION_SECRET'].length >= 16
      ? process.env['SESSION_SECRET']
      : '') ||
    (process.env['QR_TOKEN_SECRET'] && process.env['QR_TOKEN_SECRET'].length >= 16
      ? process.env['QR_TOKEN_SECRET']
      : '') ||
    (process.env['SURVEYMONKEY_CLIENT_SECRET'] && process.env['SURVEYMONKEY_CLIENT_SECRET'].length >= 16
      ? process.env['SURVEYMONKEY_CLIENT_SECRET']
      : '');
  if (secretSource) {
    return crypto.createHash('sha256').update(secretSource, 'utf8').digest();
  }
  if (!globalStore.__sessionFallbackSecret) {
    globalStore.__sessionFallbackSecret = crypto.randomBytes(32);
  }
  return globalStore.__sessionFallbackSecret;
}

function encryptCookiePayload(payload: object): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptCookiePayload<T>(token: string | undefined): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const authTag = Buffer.from(parts[1], 'base64url');
    const encrypted = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || authTag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Generates an OAuth state + browser-bound nonce.
 * The nonce cookie value is also AES-256-GCM sealed so CSRF verification
 * succeeds cleanly even across Vercel serverless cold starts.
 */
export function createOAuthState(): { state: string; nonceCookieValue: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const rawNonce = crypto.randomBytes(24).toString('hex');
  const expiresAt = now + STATE_TTL_MS;
  pendingStates.set(state, {
    nonceHash: sha256Hex(rawNonce),
    expiresAt,
  });
  const nonceCookieValue = encryptCookiePayload({
    s: sha256Hex(state),
    n: rawNonce,
    e: expiresAt,
  });
  return { state, nonceCookieValue };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieValue: string | undefined,
): boolean {
  if (!incomingState || !cookieValue) return false;

  const sealed = decryptCookiePayload<{ s: string; n: string; e: number }>(cookieValue);
  if (sealed) {
    if (sealed.e <= Date.now()) {
      pendingStates.delete(incomingState);
      return false;
    }
    const expectedStateHash = Buffer.from(sealed.s, 'utf8');
    const actualStateHash = Buffer.from(sha256Hex(incomingState), 'utf8');
    const stateOk =
      expectedStateHash.length === actualStateHash.length &&
      crypto.timingSafeEqual(expectedStateHash, actualStateHash);
    pendingStates.delete(incomingState);
    return stateOk;
  }

  // Fallback to same-instance in-memory verification if cookie was minted before rotation
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;
  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieValue), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

/**
 * Stores SurveyMonkey session both in memory (for instant single-instance lookup)
 * and as an AES-256-GCM encrypted cookie value (for Vercel multi-instance persistence).
 */
export function saveSessionToken(
  sessionId: string,
  accessToken: string,
  refreshToken?: string,
): string {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const entry: SessionEntry = {
    accessToken,
    refreshToken,
    connectedAt: new Date().toISOString(),
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(sessionId, entry);
  return encryptCookiePayload({
    id: sessionId,
    at: accessToken,
    rt: refreshToken,
    ca: entry.connectedAt,
    ex: entry.expiresAt,
  });
}

export function getSession(cookieOrId: string | undefined): SessionEntry | null {
  if (!cookieOrId) return null;
  const sealed = decryptCookiePayload<{
    id: string;
    at: string;
    rt?: string;
    ca: string;
    ex: number;
  }>(cookieOrId);
  if (sealed) {
    if (sealed.ex <= Date.now()) {
      sessions.delete(sealed.id);
      return null;
    }
    return {
      accessToken: sealed.at,
      refreshToken: sealed.rt,
      connectedAt: sealed.ca,
      expiresAt: sealed.ex,
    };
  }
  const entry = sessions.get(cookieOrId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(cookieOrId);
    return null;
  }
  return entry;
}

export function deleteSessionToken(cookieOrId: string | undefined): void {
  if (!cookieOrId) return;
  const sealed = decryptCookiePayload<{ id: string }>(cookieOrId);
  if (sealed?.id) sessions.delete(sealed.id);
  sessions.delete(cookieOrId);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'SurveyMonkey connected successfully. This window will close automatically.'
    : 'SurveyMonkey authorization could not be completed. You may close this window.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>SurveyMonkey OAuth</title></head>
  <body style="font-family:system-ui,sans-serif;padding:32px;color:#0F172A;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
