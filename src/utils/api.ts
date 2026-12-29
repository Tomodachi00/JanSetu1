import type {
  AppStatePayload,
  CitizenTicketView,
  DraftComplaint,
  HistoricalGrievance,
  PipelineTrace,
  PublicBootstrapPayload,
  SupportedLanguage,
  Ticket,
} from '../core/types';

const RAW_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/$/, '');

function resolveApiBaseUrl(): string {
  if (!RAW_API_BASE_URL || typeof window === 'undefined') {
    return RAW_API_BASE_URL;
  }
  const host = window.location.hostname.toLowerCase();
  const isLocalOrPreviewHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-');
  if (isLocalOrPreviewHost || RAW_API_BASE_URL === window.location.origin) {
    return '';
  }
  return RAW_API_BASE_URL;
}

export const API_BASE_URL = resolveApiBaseUrl();

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

// Keep the officer session token strictly in JS memory (never localStorage/sessionStorage).
let officerToken: string | null = null;

export function setOfficerToken(token: string | null): void {
  officerToken = token;
}

export function getOfficerToken(): string | null {
  return officerToken;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (officerToken) {
    headers.Authorization = `Bearer ${officerToken}`;
  }
  return headers;
}

export class ApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function fetchPublicBootstrap(
  signal?: AbortSignal,
): Promise<PublicBootstrapPayload> {
  const res = await fetch(apiUrl('/api/public/bootstrap'), { signal });
  return handleJson<PublicBootstrapPayload>(res);
}

export async function setupOfficerAccount(payload: {
  email: string;
  password: string;
}): Promise<{
  token: string;
  expires_at: string;
  email: string;
  officer_auth: { needs_setup: boolean; env_configured: boolean };
}> {
  const res = await fetch(apiUrl('/api/auth/setup-officer'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function loginOfficer(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; expires_at: string; email: string }> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function logoutOfficer(): Promise<void> {
  await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    headers: authHeaders(),
  }).catch(() => undefined);
  setOfficerToken(null);
}

export async function fetchCurrentOfficer(): Promise<{
  authenticated: boolean;
  email: string;
}> {
  const res = await fetch(apiUrl('/api/auth/me'), {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function fetchAppState(signal?: AbortSignal): Promise<AppStatePayload> {
  const res = await fetch(apiUrl('/api/state'), {
    signal,
    headers: authHeaders(),
  });
  return handleJson<AppStatePayload>(res);
}

export async function submitIntakeDraft(payload: {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  preferredLanguage?: SupportedLanguage;
  citizenName?: string;
  citizenContact?: string;
}): Promise<{ draft: DraftComplaint; model: string; latencyMs: number }> {
  const res = await fetch(apiUrl('/api/intake/draft'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function transcribeVoiceNote(payload: {
  audioBase64: string;
  audioMimeType: string;
  preferredLanguage?: SupportedLanguage;
}): Promise<{ transcript: string; language: SupportedLanguage; model: string; latencyMs: number }> {
  const res = await fetch(apiUrl('/api/intake/transcribe'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function confirmGrievanceDraft(draft: DraftComplaint): Promise<{
  ticket: CitizenTicketView;
  tracking_code: string;
  ack_message?: string;
}> {
  const res = await fetch(apiUrl('/api/tickets/confirm'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draft }),
  });
  return handleJson(res);
}

export async function trackCitizenTicket(payload: {
  refNumber: string;
  trackingCode: string;
}): Promise<{ ticket: CitizenTicketView }> {
  const res = await fetch(apiUrl('/api/tickets/track'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ref_number: payload.refNumber.trim(),
      tracking_code: payload.trackingCode.trim(),
    }),
  });
  return handleJson(res);
}

export async function submitCitizenAction(params: {
  refNumber: string;
  trackingCode: string;
  action: 'confirm' | 'dispute';
  reason?: string;
  citizenName?: string;
}): Promise<{ ticket: CitizenTicketView }> {
  const res = await fetch(
    apiUrl(`/api/tickets/${encodeURIComponent(params.refNumber)}/citizen-action`),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: params.action,
        tracking_code: params.trackingCode.trim(),
        reason: params.reason,
        citizenName: params.citizenName,
      }),
    },
  );
  return handleJson(res);
}

export async function submitOfficerAction(params: {
  refNumber: string;
  action: 'in_progress' | 'resolve' | 'escalate' | 'reopen';
  note?: string;
  officerName?: string;
}): Promise<{ ticket: Ticket; state: AppStatePayload }> {
  const res = await fetch(
    apiUrl(`/api/tickets/${encodeURIComponent(params.refNumber)}/officer-action`),
    {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        action: params.action,
        note: params.note,
        officerName: params.officerName,
      }),
    },
  );
  return handleJson(res);
}

export async function fetchHistoryPage(params: {
  search?: string;
  category?: string;
  taluka?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; offset: number; limit: number; items: HistoricalGrievance[] }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.category) qs.set('category', params.category);
  if (params.taluka) qs.set('taluka', params.taluka);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const res = await fetch(apiUrl(`/api/history?${qs.toString()}`), {
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function downloadProtectedDataset(
  name: 'history',
  filename: string,
): Promise<void> {
  const res = await fetch(apiUrl(`/api/datasets/${encodeURIComponent(name)}`), {
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Download failed with status ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function resetDemoState(): Promise<AppStatePayload> {
  const res = await fetch(apiUrl('/api/reset-demo'), {
    method: 'POST',
    headers: authHeaders(),
  });
  return handleJson(res);
}

export async function syncTraceToLangfuse(traceId: string): Promise<{
  trace: PipelineTrace;
  state: AppStatePayload;
}> {
  const res = await fetch(apiUrl(`/api/traces/${encodeURIComponent(traceId)}/sync-langfuse`), {
    method: 'POST',
    headers: authHeaders(),
  });
  return handleJson(res);
}
