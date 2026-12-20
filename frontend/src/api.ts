// API client: HttpOnly cookie auth + CSRF protection, 401 handling, idempotent offline outbox, CSV export, formatters.
export class ApiError extends Error {
  status: number; code: string; details?: any;
  constructor(code: string, message: string, status = 0, details?: any) {
    super(message);
    this.code = code; this.status = status; this.details = details;
  }
}

const LEGACY_TOKEN_KEY = 'ma_token';
const CSRF_COOKIE = 'ma_csrf';

// Clear any legacy localStorage JWT from older versions (safe migration to HttpOnly cookies).
export const getToken = () => '';
export const setToken = (_t: string) => {
  try { localStorage.removeItem(LEGACY_TOKEN_KEY); } catch {}
};
export const clearToken = () => {
  try { localStorage.removeItem(LEGACY_TOKEN_KEY); } catch {}
};

function readCookie(name: string): string {
  try {
    const parts = document.cookie ? document.cookie.split(';') : [];
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
    }
  } catch {}
  return '';
}

function csrfHeaders(method: string): Record<string, string> {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return {};
  const csrf = readCookie(CSRF_COOKIE);
  return csrf ? { 'x-csrf-token': csrf } : {};
}

// ---- resilient auth ----
type ReauthFn = () => Promise<void>;
let reauthFn: ReauthFn | null = null;
let reauthFlight: Promise<void> | null = null;
export const setReauthHandler = (fn: ReauthFn | null) => { reauthFn = fn; };

async function silentReauth(): Promise<boolean> {
  if (!reauthFn) return false;
  try {
    if (!reauthFlight) {
      reauthFlight = reauthFn().finally(() => { reauthFlight = null; });
    }
    await reauthFlight;
    return true;
  } catch {
    return false;
  }
}

export async function api<T = any>(
  method: string,
  path: string,
  body?: any,
  _retried = false,
  extraHeaders?: Record<string, string>
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        ...csrfHeaders(method),
        ...(extraHeaders || {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError('NETWORK', 'Network unavailable. Please check your connection.', 0);
  }
  const json: any = await res.json().catch(() => ({}));
  if (res.status === 401 && !_retried && !path.startsWith('/api/auth/')) {
    if (await silentReauth()) return api<T>(method, path, body, true, extraHeaders);
  }
  if (res.status === 401) {
    clearToken();
    window.dispatchEvent(new Event('ma:unauthorized'));
  }
  if (!res.ok) {
    throw new ApiError(
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `Request failed (${res.status})`,
      res.status,
      json?.error?.details
    );
  }
  return json as T;
}

export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: any, h?: Record<string, string>) => api<T>('POST', p, b, false, h);
export const put = <T = any>(p: string, b?: any, h?: Record<string, string>) => api<T>('PUT', p, b, false, h);
export const del = <T = any>(p: string) => api<T>('DELETE', p);

// ---------------- Hardened Offline Outbox ----------------
// Mutations that fail with a NETWORK error are queued here with an Idempotency-Key.
// Queued items ALWAYS display their true sync status (pending/syncing/failed/conflict)
// and are NEVER presented as successfully recorded on the server.
export type OutboxStatus = 'pending' | 'syncing' | 'failed' | 'conflict';
export interface OutboxItem {
  id: string;
  idempotencyKey: string;
  ts: number;
  method: string;
  path: string;
  body: any;
  label: string;
  status: OutboxStatus;
  attempts: number;
  lastAttempt?: number;
  error?: string;
}
const OUTBOX_KEY = 'ma_outbox';
type Listener = () => void;
const listeners = new Set<Listener>();
export const onOutboxChange = (cb: Listener) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};
const emit = () => listeners.forEach(l => l());

function validateOutboxItem(item: any): item is OutboxItem {
  return Boolean(
    item &&
    typeof item.id === 'string' &&
    typeof item.method === 'string' &&
    typeof item.path === 'string' &&
    item.path.startsWith('/api/') &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(item.method.toUpperCase())
  );
}

export function listOutbox(): OutboxItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(validateOutboxItem).map(item => ({
      ...item,
      idempotencyKey: item.idempotencyKey || item.id,
      status: item.status || (item.error ? 'failed' : 'pending'),
      attempts: Number(item.attempts) || 0
    }));
  } catch {
    return [];
  }
}
function saveOutbox(items: OutboxItem[]) {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(items)); } catch {}
  emit();
}
function makeId(prefix: string) {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  return `${prefix}-${rand}`;
}
export function queueOffline(method: string, path: string, body: any, label: string): OutboxItem {
  const items = listOutbox();
  const id = makeId('ob');
  const item: OutboxItem = {
    id,
    idempotencyKey: id,
    ts: Date.now(),
    method: method.toUpperCase(),
    path,
    body,
    label,
    status: 'pending',
    attempts: 0
  };
  items.push(item);
  saveOutbox(items);
  return item;
}
export function removeOutbox(id: string) {
  saveOutbox(listOutbox().filter(i => i.id !== id));
}
export async function syncOutbox(): Promise<{
  synced: number;
  pausedAuth: boolean;
  failed: { item: OutboxItem; error: string }[];
  conflicts: { item: OutboxItem; error: string }[];
}> {
  const items = listOutbox();
  let synced = 0;
  let pausedAuth = false;
  const failed: { item: OutboxItem; error: string }[] = [];
  const conflicts: { item: OutboxItem; error: string }[] = [];
  const remaining: OutboxItem[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    if (!validateOutboxItem(item)) continue;
    try {
      await api(item.method, item.path, item.body, false, {
        'idempotency-key': item.idempotencyKey || item.id
      });
      synced++;
    } catch (e: any) {
      const now = Date.now();
      if (e instanceof ApiError && e.code === 'NETWORK') {
        remaining.push({ ...item, status: 'pending', lastAttempt: now });
        for (const rest of items.slice(idx + 1)) remaining.push(rest);
        break;
      }
      if (e instanceof ApiError && e.status === 401) {
        // Expired session: preserve EVERY queued item safely and pause replay.
        pausedAuth = true;
        remaining.push({ ...item, status: 'failed', attempts: item.attempts + 1, lastAttempt: now, error: 'Session expired — sign in to resume sync.' });
        for (const rest of items.slice(idx + 1)) remaining.push(rest);
        break;
      }
      const msg = e?.message || 'Sync failed';
      if (e instanceof ApiError && e.status === 409) {
        const updated: OutboxItem = { ...item, status: 'conflict', attempts: item.attempts + 1, lastAttempt: now, error: msg };
        conflicts.push({ item: updated, error: msg });
        remaining.push(updated);
      } else {
        const updated: OutboxItem = { ...item, status: 'failed', attempts: item.attempts + 1, lastAttempt: now, error: msg };
        failed.push({ item: updated, error: msg });
        remaining.push(updated);
      }
    }
  }
  saveOutbox(remaining);
  return { synced, pausedAuth, failed, conflicts };
}

// POST/PUT/DELETE with automatic offline queuing and Idempotency-Key. Returns {_queued:true} when stored offline.
export async function mutate<T = any>(method: string, path: string, body: any, label: string): Promise<T & { _queued?: boolean }> {
  const idemKey = makeId('req');
  try {
    return await api<T>(method, path, body, false, { 'idempotency-key': idemKey });
  } catch (e: any) {
    if (e instanceof ApiError && e.code === 'NETWORK') {
      queueOffline(method, path, body, label);
      return { _queued: true } as any;
    }
    throw e;
  }
}

// ---------------- CSV export ----------------
export function downloadCsv(filename: string, rows: Record<string, any>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: any) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------------- formatters (Africa/Nairobi EAT business timezone) ----------------
export const BUSINESS_TIMEZONE = 'Africa/Nairobi';
export const fmtMoney = (n: number | string | null | undefined, cur = 'KES') => {
  const v = Number(n) || 0;
  return `${cur} ${v.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
export const fmtNum = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString('en-KE');
export function fmtDT(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    timeZone: BUSINESS_TIMEZONE, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  });
}
export function fmtD(iso: string | null | undefined): string {
  if (!iso) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-GB', {
      timeZone: BUSINESS_TIMEZONE, day: '2-digit', month: 'short', year: 'numeric'
    });
  }
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', {
    timeZone: BUSINESS_TIMEZONE, day: '2-digit', month: 'short', year: 'numeric'
  });
}
export function fmtDur(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes || 0));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${mm}m`;
  return `${mm}m`;
}
export const todayStr = () => {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const get = (t: string) => (parts.find(p => p.type === t) || {}).value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
};
export const errMsg = (e: any) => (e instanceof ApiError ? e.message : (e?.message || 'Unexpected error'));
