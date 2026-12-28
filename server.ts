import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { transitionTicketStatus } from './src/core/grievanceLogic';
import type { DraftComplaint, SupportedLanguage } from './src/core/types';
import {
  generateCitizenAckMessage,
  generateEmbeddingVector,
  isGeminiConfigured,
  runIntakeAgent,
  transcribeVoiceAudio,
} from './server/gemini';
import { GrievanceStore } from './server/store';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const store = new GrievanceStore();

const CORS_ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
);
const ALLOW_VERCEL_PREVIEWS =
  (process.env.ALLOW_VERCEL_PREVIEWS ?? '').trim().toLowerCase() === 'true';

function isAllowedCorsOrigin(origin: string): boolean {
  const normalized = origin.trim().replace(/\/$/, '');
  if (CORS_ALLOWED_ORIGINS.has(normalized)) return true;
  if (ALLOW_VERCEL_PREVIEWS) {
    try {
      const parsed = new URL(normalized);
      return parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app');
    } catch {
      return false;
    }
  }
  return false;
}

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');

  if (typeof origin === 'string' && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  if (req.method === 'OPTIONS') {
    if (typeof origin === 'string' && !isAllowedCorsOrigin(origin)) {
      res.status(403).end();
      return;
    }
    res.status(204).end();
    return;
  }

  next();
});

app.use(express.json({ limit: '12mb' }));

const IntakeSchema = z.object({
  text: z.string().max(4000).optional(),
  audioBase64: z.string().max(10_000_000).optional(),
  audioMimeType: z.string().max(120).optional(),
  preferredLanguage: z.enum(['en', 'hi', 'mr']).optional(),
  citizenName: z.string().max(120).optional(),
  citizenContact: z.string().max(80).optional(),
});

const ConfirmDraftSchema = z.object({
  draft: z.object({
    draft_id: z.string().min(1),
    language: z.enum(['en', 'hi', 'mr']),
    raw_text: z.string().min(3),
    transcript: z.string().optional(),
    input_mode: z.enum(['text', 'voice']),
    category_id: z.string().min(1),
    category_name: z.string().min(1),
    subcategory: z.string().min(1),
    description: z.string().min(3),
    taluka: z.string().min(1),
    locality: z.string().min(1),
    urgency: z.enum(['low', 'medium', 'high', 'critical']),
    sentiment: z.enum(['calm', 'frustrated', 'urgent', 'distressed']),
    confidence: z.number().min(0).max(1),
    missing_details: z.array(z.string()),
    follow_up_question: z.string().optional(),
    ai_summary: z.string().min(1),
    citizen_name: z.string().optional(),
    citizen_contact: z.string().optional(),
  }),
});

const CitizenActionSchema = z.object({
  action: z.enum(['confirm', 'dispute']),
  reason: z.string().max(1000).optional(),
  citizenName: z.string().max(120).optional(),
});

const OfficerActionSchema = z.object({
  action: z.enum(['in_progress', 'resolve', 'escalate', 'reopen']),
  note: z.string().max(1000).optional(),
  officerName: z.string().max(120).optional(),
});

app.get('/api/health', (_req, res) => {
  const databaseError = store.getStorageError();
  res.json({
    ok: true,
    database: store.getStorageBackend(),
    ...(databaseError ? { database_error: databaseError } : {}),
    gemini_configured: isGeminiConfigured(),
    historical_records: store.history.length,
  });
});

app.get('/api/state', (_req, res) => {
  res.json(store.getAppState());
});

app.get('/api/history', (req, res) => {
  const search = String(req.query.search ?? '').trim().toLowerCase();
  const category = String(req.query.category ?? '').trim();
  const taluka = String(req.query.taluka ?? '').trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 40)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));

  let rows = store.history;
  if (category && category !== 'all') {
    rows = rows.filter((r) => r.category_id === category);
  }
  if (taluka && taluka !== 'all') {
    rows = rows.filter((r) => r.taluka === taluka);
  }
  if (search) {
    rows = rows.filter(
      (r) =>
        r.case_id.toLowerCase().includes(search) ||
        r.complaint_text.toLowerCase().includes(search) ||
        r.resolution_summary.toLowerCase().includes(search) ||
        r.taluka.toLowerCase().includes(search),
    );
  }

  res.json({
    total: rows.length,
    offset,
    limit,
    items: rows.slice(offset, offset + limit),
  });
});

app.get('/api/datasets/:name', (req, res) => {
  const result = store.getCsvContent(req.params.name);
  if (!result) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.send(result.content);
});

app.post('/api/intake/draft', async (req, res) => {
  const parsed = IntakeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid intake request payload.', details: parsed.error.flatten() });
    return;
  }

  const { text, audioBase64, audioMimeType, preferredLanguage, citizenName, citizenContact } =
    parsed.data;

  if (!text?.trim() && !audioBase64) {
    res.status(400).json({ error: 'Please provide a text complaint or a voice recording.' });
    return;
  }

  if (!isGeminiConfigured()) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured. Please verify your API key in Settings > Secrets to run live multilingual intake.',
      code: 'GEMINI_NOT_CONFIGURED',
    });
    return;
  }

  try {
    const result = await runIntakeAgent({
      text,
      audioBase64,
      audioMimeType,
      preferredLanguage: preferredLanguage as SupportedLanguage | undefined,
      categories: store.categories,
      citizenName,
      citizenContact,
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to process complaint with Gemini.';
    console.error('[POST /api/intake/draft]', message);
    res.status(502).json({ error: message });
  }
});

app.post('/api/intake/transcribe', async (req, res) => {
  const TranscribeSchema = z.object({
    audioBase64: z.string().min(10).max(10_000_000),
    audioMimeType: z.string().min(3).max(120),
    preferredLanguage: z.enum(['en', 'hi', 'mr']).optional(),
  });
  const parsed = TranscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid voice recording payload.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured for server-side voice transcription.',
      code: 'GEMINI_NOT_CONFIGURED',
    });
    return;
  }
  try {
    const result = await transcribeVoiceAudio({
      audioBase64: parsed.data.audioBase64,
      audioMimeType: parsed.data.audioMimeType,
      preferredLanguage: parsed.data.preferredLanguage as SupportedLanguage | undefined,
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to transcribe voice note.';
    console.error('[POST /api/intake/transcribe]', message);
    res.status(502).json({ error: message });
  }
});

app.post('/api/tickets/confirm', async (req, res) => {
  const parsed = ConfirmDraftSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid draft payload.', details: parsed.error.flatten() });
    return;
  }

  const draft = parsed.data.draft as DraftComplaint;

  // Bounded 2.5s embedding call so submission never stalls on upstream embedding latency
  const embedding = await generateEmbeddingVector(
    `${draft.raw_text} ${draft.description} ${draft.taluka} ${draft.locality}`,
    2500,
  );

  const cat = store.categories.find((c) => c.category_id === draft.category_id) ?? store.categories[0];
  const dept = store.departments.find((d) => d.department_id === cat.department_id) ?? store.departments[0];
  const intakeModel = isGeminiConfigured()
    ? draft.input_mode === 'voice'
      ? 'gemini-helium'
      : 'gemini-3.5-flash-lite'
    : 'deterministic-policy';

  const { ticket, trace, ackMessage } = await store.insertTicketFromDraft(draft, {
    embedding,
    modelName: intakeModel,
    deferLangfuseSync: true,
  });

  // Return immediately with instant localized acknowledgment while Langfuse & optional AI ack finish in background
  res.status(201).json({
    ticket,
    trace,
    ack_message: ackMessage,
    state: store.getAppState(),
  });

  const bgTasks: Array<Promise<unknown>> = [
    store.syncTraceToLangfuse(trace.trace_id).catch((err) => {
      console.warn('[Langfuse background sync]', err instanceof Error ? err.message : err);
    }),
  ];

  if (isGeminiConfigured()) {
    bgTasks.push(
      generateCitizenAckMessage({
        language: ticket.language,
        refNumber: ticket.ref_number,
        departmentName: dept.department_name,
        status: ticket.status,
        slaDays: cat.sla_days,
        isSensitive: ticket.is_sensitive,
        identityHidden: ticket.identity_hidden,
        ragEvidence: ticket.rag_evidence,
      })
        .then((ack) => store.updateNotificationMessage(ticket.ref_number, 'whatsapp', ack.message))
        .catch((err) => {
          console.warn(
            '[gemini-3.5-flash-lite] Background ack skipped:',
            err instanceof Error ? err.message : err,
          );
        }),
    );
  }

  void Promise.allSettled(bgTasks);
});

app.get('/api/tickets/:ref', (req, res) => {
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `No grievance found with reference ${req.params.ref}.` });
    return;
  }
  const state = store.getAppState();
  res.json({
    ticket,
    trace: state.traces.find((t) => t.trace_id === ticket.trace_id) ?? null,
    audits: state.audit_logs.filter((a) => a.ticket_ref === ticket.ref_number),
    notifications: state.notifications.filter((n) => n.ticket_ref === ticket.ref_number),
  });
});

app.post('/api/tickets/:ref/citizen-action', async (req, res) => {
  const parsed = CitizenActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid citizen action payload.' });
    return;
  }
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `Ticket ${req.params.ref} not found.` });
    return;
  }

  const transition = transitionTicketStatus({
    ticket,
    action: parsed.data.action,
    actor: 'CITIZEN',
    reason: parsed.data.reason,
  });

  if (!transition.ok) {
    res.status(400).json({ error: transition.error });
    return;
  }

  try {
    const updated = store.recordOfficerOrCitizenAction({
      refNumber: ticket.ref_number,
      actor: 'CITIZEN',
      actorName: ticket.identity_hidden
        ? ticket.policy_gate.masked_citizen_id
        : parsed.data.citizenName || ticket.citizen_display_name,
      nextStatus: transition.nextStatus,
      summary: transition.summary,
      note: parsed.data.reason,
      isDispute: parsed.data.action === 'dispute',
      isConfirm: parsed.data.action === 'confirm',
    });
    await store.flushPendingSaves();
    res.json({ ticket: updated, state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to persist citizen action.';
    console.error('[POST /api/tickets/:ref/citizen-action]', message);
    res.status(500).json({ error: 'Failed to save ticket update to database.' });
  }
});

app.post('/api/tickets/:ref/officer-action', async (req, res) => {
  const parsed = OfficerActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid officer action payload.' });
    return;
  }
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `Ticket ${req.params.ref} not found.` });
    return;
  }

  const transition = transitionTicketStatus({
    ticket,
    action: parsed.data.action,
    actor: 'HUMAN_OFFICER',
    reason: parsed.data.note,
  });

  if (!transition.ok) {
    res.status(400).json({ error: transition.error });
    return;
  }

  try {
    const updated = store.recordOfficerOrCitizenAction({
      refNumber: ticket.ref_number,
      actor: 'HUMAN_OFFICER',
      actorName: parsed.data.officerName || ticket.assigned_officer,
      nextStatus: transition.nextStatus,
      summary: transition.summary,
      note: parsed.data.note,
    });
    await store.flushPendingSaves();
    res.json({ ticket: updated, state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to persist officer action.';
    console.error('[POST /api/tickets/:ref/officer-action]', message);
    res.status(500).json({ error: 'Failed to save officer action to database.' });
  }
});

app.post('/api/traces/:traceId/sync-langfuse', async (req, res) => {
  try {
    const trace = await store.syncTraceToLangfuse(req.params.traceId);
    res.json({ trace, state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to sync trace to Langfuse.';
    const status = /not found/i.test(message) ? 404 : /not set|must start with/i.test(message) ? 400 : 502;
    res.status(status).json({ error: message });
  }
});

app.post('/api/reset-demo', async (_req, res) => {
  try {
    res.json(await store.resetDemoState());
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to reset demo data.';
    console.error('[POST /api/reset-demo]', message);
    res.status(500).json({ error: 'Failed to reset database state.' });
  }
});

async function startServer() {
  await store.init();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`JanSetu server listening on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

void startServer();
