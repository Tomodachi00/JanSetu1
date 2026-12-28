import type {
  AppStatePayload,
  DraftComplaint,
  HistoricalGrievance,
  PipelineTrace,
  SupportedLanguage,
  Ticket,
} from '../core/types';

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/$/, '');

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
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

export async function fetchAppState(signal?: AbortSignal): Promise<AppStatePayload> {
  const res = await fetch(apiUrl('/api/state'), { signal });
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
  ticket: Ticket;
  trace: PipelineTrace;
  ack_message?: string;
  state: AppStatePayload;
}> {
  const res = await fetch(apiUrl('/api/tickets/confirm'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draft }),
  });
  return handleJson(res);
}

export async function submitCitizenAction(params: {
  refNumber: string;
  action: 'confirm' | 'dispute';
  reason?: string;
  citizenName?: string;
}): Promise<{ ticket: Ticket; state: AppStatePayload }> {
  const res = await fetch(
    apiUrl(`/api/tickets/${encodeURIComponent(params.refNumber)}/citizen-action`),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: params.action,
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
      headers: { 'Content-Type': 'application/json' },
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
  const res = await fetch(apiUrl(`/api/history?${qs.toString()}`));
  return handleJson(res);
}

export async function resetDemoState(): Promise<AppStatePayload> {
  const res = await fetch(apiUrl('/api/reset-demo'), { method: 'POST' });
  return handleJson(res);
}

export async function syncTraceToLangfuse(traceId: string): Promise<{
  trace: PipelineTrace;
  state: AppStatePayload;
}> {
  const res = await fetch(apiUrl(`/api/traces/${encodeURIComponent(traceId)}/sync-langfuse`), {
    method: 'POST',
  });
  return handleJson(res);
}
