import type {
  AppStatePayload,
  DraftComplaint,
  HistoricalGrievance,
  PipelineTrace,
  SupportedLanguage,
  Ticket,
} from '../core/types';

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchAppState(): Promise<AppStatePayload> {
  const res = await fetch('/api/state');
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
  const res = await fetch('/api/intake/draft', {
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
  const res = await fetch('/api/tickets/confirm', {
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
  const res = await fetch(`/api/tickets/${encodeURIComponent(params.refNumber)}/citizen-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: params.action,
      reason: params.reason,
      citizenName: params.citizenName,
    }),
  });
  return handleJson(res);
}

export async function submitOfficerAction(params: {
  refNumber: string;
  action: 'in_progress' | 'resolve' | 'escalate' | 'reopen';
  note?: string;
  officerName?: string;
}): Promise<{ ticket: Ticket; state: AppStatePayload }> {
  const res = await fetch(`/api/tickets/${encodeURIComponent(params.refNumber)}/officer-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: params.action,
      note: params.note,
      officerName: params.officerName,
    }),
  });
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
  const res = await fetch(`/api/history?${qs.toString()}`);
  return handleJson(res);
}

export async function resetDemoState(): Promise<AppStatePayload> {
  const res = await fetch('/api/reset-demo', { method: 'POST' });
  return handleJson(res);
}

export async function syncTraceToLangfuse(traceId: string): Promise<{
  trace: PipelineTrace;
  state: AppStatePayload;
}> {
  const res = await fetch(`/api/traces/${encodeURIComponent(traceId)}/sync-langfuse`, {
    method: 'POST',
  });
  return handleJson(res);
}
