export function sanitizeDocId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return (cleaned || 'doc').slice(0, 110);
}

export function employeeDocIdFromEmpNo(empNo: string): string {
  const normalized = empNo.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `emp_${normalized}`.slice(0, 120);
}

export function programmeDocIdFromKey(name: string, dateFrom?: string): string {
  const base = `${name}_${dateFrom || 'undated'}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return `trg_${base || 'programme'}`.slice(0, 120);
}

export function maskMobileNumber(mobile?: string): string {
  if (!mobile) return '—';
  const digits = mobile.replace(/\D/g, '');
  if (digits.length < 4) return 'XXXX';
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskEmail(email?: string): string {
  if (!email) return '—';
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${parts[1]}`;
}

export type GenderCategory = 'Male' | 'Female' | 'Transgender' | 'Unspecified';

export function normalizeGenderCategory(raw?: string): GenderCategory {
  const s = String(raw || '').trim();
  if (!s) return 'Unspecified';
  const upper = s.toUpperCase().replace(/[^A-Z]/g, '');
  if (
    upper === 'T' ||
    upper === 'TG' ||
    upper === 'TRANS' ||
    upper === 'TRANSGENDER' ||
    upper === 'NONBINARY' ||
    upper === 'NB' ||
    upper === 'THIRD' ||
    upper === 'THIRDGENDER' ||
    upper === 'OTHER' ||
    upper.startsWith('TRANS')
  ) {
    return 'Transgender';
  }
  if (upper === 'F' || upper === 'FEMALE' || upper === 'WOMAN' || upper === 'GIRL' || upper === 'W') {
    return 'Female';
  }
  if (upper === 'M' || upper === 'MALE' || upper === 'MAN' || upper === 'BOY') {
    return 'Male';
  }
  return 'Unspecified';
}

export function formatGenderFull(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const cat = normalizeGenderCategory(s);
  if (cat !== 'Unspecified') return cat;
  return s
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function isRetiredEmployee(status?: string, dateOfRetirement?: string): boolean {
  if (status && /retir|superann|inactive|exit|resign|separat/i.test(status)) {
    return true;
  }
  if (dateOfRetirement) {
    const parsed = parseFlexibleDate(dateOfRetirement);
    if (parsed && parsed.getTime() < Date.now()) {
      return true;
    }
  }
  return false;
}

export function parseFlexibleDate(raw?: string): Date | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    const year = Number(dmy[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export function formatDisplayDate(raw?: string): string {
  if (!raw) return '—';
  const d = parseFlexibleDate(raw);
  if (!d) return raw;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function toUtcDayMs(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Computes inclusive training duration in calendar days.
 * Single-date entries (only start date provided or start == end) count as 1 day.
 * Returns null if dates are missing/unparseable or if end date precedes start date.
 */
export function getTrainingDurationDays(from?: string, to?: string): number | null {
  const start = parseFlexibleDate(from);
  const end = parseFlexibleDate(to);
  if (!start && !end) return null;
  if (start && !end) return 1;
  if (!start && end) return 1;
  const diffDays = Math.round((toUtcDayMs(end!) - toUtcDayMs(start!)) / 86400000);
  if (diffDays < 0) return null;
  return diffDays + 1;
}

export function formatTrainingDuration(from?: string, to?: string): string {
  const days = getTrainingDurationDays(from, to);
  if (days === null) return '—';
  return days === 1 ? '1 day' : `${days} days`;
}

export function isInvalidTrainingDateRange(from?: string, to?: string): boolean {
  const start = parseFlexibleDate(from);
  const end = parseFlexibleDate(to);
  if (!start || !end) return false;
  return toUtcDayMs(end) < toUtcDayMs(start);
}

export function sumTrainingDurationDays(
  items: Array<{ trainingDateFrom?: string; trainingDateTo?: string }>,
): number {
  let total = 0;
  for (const item of items) {
    const d = getTrainingDurationDays(item.trainingDateFrom, item.trainingDateTo);
    if (d !== null) total += d;
  }
  return total;
}

export function formatTimestamp(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function clampString(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}

export function safeRandomToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256HexClient(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export type WorkforceCategory = 'Executive' | 'Non-Executive' | 'PR Worker';

export interface WorkforceRecordInput {
  executiveCategory?: string;
  employeeGroup?: string;
  employeeSubgroup?: string;
  employeeSubgroupText?: string;
  grade?: string;
  designation?: string;
}

const PR_PRIMARY_RE = /piece[\s_-]*rat/i;
const PR_TOKEN_RE = /\bp\.?\s*r\.?\b/i;
const PR_LABELED_RE = /\bpr[\s_-]*(worker|wkr|emp|staff|grp|group|cat|cadre|mazdoor|helper|loader)/i;
const PR_DESIGNATION_RE = /\b(pr|p\.r\.)[\s_-]*(worker|wkr|mazdoor|helper|loader|miner|trammer|driller)\b/i;

export function classifyWorkforceCategory(input?: WorkforceRecordInput | string): WorkforceCategory {
  if (!input) return 'Non-Executive';
  if (typeof input === 'string') {
    const val = input.trim();
    if (PR_PRIMARY_RE.test(val) || PR_TOKEN_RE.test(val) || PR_LABELED_RE.test(val)) {
      return 'PR Worker';
    }
    if (/non[\s_-]*exec/i.test(val) || /^ne$/i.test(val)) return 'Non-Executive';
    if (/exec/i.test(val) || /^ex$/i.test(val)) return 'Executive';
    return 'Non-Executive';
  }

  const primaryFields = [
    input.executiveCategory,
    input.employeeGroup,
    input.employeeSubgroup,
    input.employeeSubgroupText,
    input.grade,
  ];
  for (const field of primaryFields) {
    const val = String(field || '').trim();
    if (!val) continue;
    if (PR_PRIMARY_RE.test(val) || PR_TOKEN_RE.test(val) || PR_LABELED_RE.test(val)) {
      return 'PR Worker';
    }
  }

  const desig = String(input.designation || '').trim();
  if (desig && (PR_PRIMARY_RE.test(desig) || PR_DESIGNATION_RE.test(desig))) {
    return 'PR Worker';
  }

  const execRaw = String(input.executiveCategory || '').trim();
  if (execRaw) {
    if (/non[\s_-]*exec/i.test(execRaw) || /^ne$/i.test(execRaw)) return 'Non-Executive';
    if (/exec/i.test(execRaw) || /^ex$/i.test(execRaw)) return 'Executive';
  }

  const fallbackFields = [input.employeeGroup, input.employeeSubgroupText];
  for (const field of fallbackFields) {
    const val = String(field || '').trim();
    if (!val) continue;
    if (/non[\s_-]*exec/i.test(val) || /^ne$/i.test(val)) return 'Non-Executive';
    if (/exec/i.test(val) || /^ex$/i.test(val)) return 'Executive';
  }

  return 'Non-Executive';
}

export function classifyExecutiveCategory(
  raw?: string,
): 'Executive' | 'Non-Executive' | 'PR Worker' | 'Unspecified' {
  const val = String(raw || '').trim();
  if (!val) return 'Unspecified';
  if (PR_PRIMARY_RE.test(val) || PR_TOKEN_RE.test(val) || PR_LABELED_RE.test(val)) {
    return 'PR Worker';
  }
  if (/non[\s_-]*exec/i.test(val) || /^ne$/i.test(val)) return 'Non-Executive';
  if (/exec/i.test(val) || /^ex$/i.test(val)) return 'Executive';
  return 'Non-Executive';
}

export function isExecutiveEmployee(raw?: string): boolean {
  return classifyExecutiveCategory(raw) === 'Executive';
}

export interface DeadlineState {
  status: 'Submitted' | 'Overdue' | 'DueSoon' | 'OnTrack';
  deadlineIso: string;
  label: string;
  hoursRemaining: number;
}

export function getFeedbackDeadlineState(
  req: { status: string; createdAt?: string; deadlineAt?: string },
  defaultDays = 7,
): DeadlineState {
  const baseDate = req.deadlineAt
    ? new Date(req.deadlineAt)
    : req.createdAt
      ? new Date(new Date(req.createdAt).getTime() + defaultDays * 86400000)
      : new Date(Date.now() + defaultDays * 86400000);

  const safeDeadline = Number.isNaN(baseDate.getTime())
    ? new Date(Date.now() + defaultDays * 86400000)
    : baseDate;
  const deadlineIso = safeDeadline.toISOString();

  if (req.status === 'Submitted') {
    return { status: 'Submitted', deadlineIso, label: 'Submitted', hoursRemaining: 0 };
  }

  const diffMs = safeDeadline.getTime() - Date.now();
  const hoursRemaining = diffMs / 3600000;

  if (diffMs < 0) {
    const overdueHours = Math.abs(hoursRemaining);
    const label =
      overdueHours >= 24
        ? `Overdue by ${Math.floor(overdueHours / 24)}d`
        : `Overdue by ${Math.max(1, Math.floor(overdueHours))}h`;
    return { status: 'Overdue', deadlineIso, label, hoursRemaining };
  }

  if (hoursRemaining <= 48) {
    const label =
      hoursRemaining >= 24
        ? `Due in ${Math.floor(hoursRemaining / 24)}d`
        : `Due in ${Math.max(1, Math.ceil(hoursRemaining))}h`;
    return { status: 'DueSoon', deadlineIso, label, hoursRemaining };
  }

  const days = Math.ceil(hoursRemaining / 24);
  return { status: 'OnTrack', deadlineIso, label: `${days}d left`, hoursRemaining };
}

export function buildMailtoFeedbackUrl(
  email: string,
  subject: string,
  body: string,
): string {
  const safeEmail = email.trim();
  const params = new URLSearchParams({ subject, body });
  return `mailto:${encodeURIComponent(safeEmail)}?${params.toString().replace(/\+/g, '%20')}`;
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

