import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { transitionTicketStatus } from './src/core/grievanceLogic.ts';
import type { DraftComplaint, SupportedLanguage } from './src/core/types.ts';
import { verifyOfficerSession } from './server/auth.ts';
import {
  generateCitizenAckMessage,
  generateEmbeddingVector,
  isGeminiConfigured,
  runIntakeAgent,
  transcribeVoiceAudio,
} from './server/gemini.ts';
import { GrievanceStore } from './server/store.ts';

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3000);
const store = new GrievanceStore();

interface RateLimitBucket {
  timestamps: number[];
}

function createRateLimiter(options: { windowMs: number; max: number; label: string }) {
  const buckets = new Map<string, RateLimitBucket>();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';

    // Periodic cleanup to keep memory bounded
    if (buckets.size > 2000) {
      for (const [k, b] of buckets.entries()) {
        b.timestamps = b.timestamps.filter((ts) => ts > cutoff);
        if (b.timestamps.length === 0) buckets.delete(k);
      }
    }

    const bucket = buckets.get(ip) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.max) {
      const oldest = bucket.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests for ${options.label}. Please wait ${retryAfterSec}s and try again.`,
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(ip, bucket);
    next();
  };
}

const intakeLimiter = createRateLimiter({ windowMs: 60_000, max: 12, label: 'complaint analysis' });
const transcribeLimiter = createRateLimiter({ windowMs: 60_000, max: 12, label: 'voice transcription' });
const confirmLimiter = createRateLimiter({ windowMs: 60_000, max: 10, label: 'complaint submission' });
const trackLimiter = createRateLimiter({ windowMs: 60_000, max: 20, label: 'complaint tracking' });
const authLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 10, label: 'officer sign-in' });

function requireOfficerAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) {
  const session = verifyOfficerSession(req.headers.authorization);
  if (!session) {
    res.status(401).json({ error: 'Officer sign-in required.' });
    return;
  }
  res.locals.officerEmail = session.email;
  next();
}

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
    category_id: z.string(),
    category_name: z.string(),
    subcategory: z.string(),
    description: z.string().min(3),
    taluka: z.string(),
    locality: z.string().min(1),
    urgency: z.enum(['low', 'medium', 'high', 'critical']),
    sentiment: z.enum(['calm', 'frustrated', 'urgent', 'distressed']),
    confidence: z.number().min(0).max(1),
    missing_details: z.array(z.string()),
    follow_up_question: z.string().optional(),
    ai_summary: z.string().min(1),
    citizen_name: z.string().optional(),
    citizen_contact: z.string().optional(),
    category_unknown: z.boolean().optional(),
    taluka_unknown: z.boolean().optional(),
  }),
});

const CitizenActionSchema = z.object({
  action: z.enum(['confirm', 'dispute']),
  tracking_code: z.string().min(4).max(64),
  reason: z.string().max(1000).optional(),
  citizenName: z.string().max(120).optional(),
});

const TrackTicketSchema = z.object({
  ref_number: z.string().min(3).max(64),
  tracking_code: z.string().min(4).max(64),
});

const OfficerLoginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

const OfficerSetupSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(200),
});

const OfficerActionSchema = z.object({
  action: z.enum(['in_progress', 'resolve', 'escalate', 'reopen']),
  note: z.string().max(1000).optional(),
  officerName: z.string().max(120).optional(),
});

app.get('/api/health', (_req, res) => {
  const database = store.getStorageBackend();
  const databaseError = store.getStorageError();
  const isProdJsonFallback = process.env.NODE_ENV === 'production' && database === 'json_file';
  res.json({
    ok: true,
    database,
    ...(databaseError ? { database_error: databaseError } : {}),
    ...(isProdJsonFallback
      ? {
          warning:
            'Running in production with local JSON storage. Attach PostgreSQL via DATABASE_URL so tickets persist across restarts and redeploys.',
        }
      : {}),
    gemini_configured: isGeminiConfigured(),
    historical_records: store.history.length,
    officer_auth: store.getOfficerAuthStatus(),
  });
});

app.get('/api/public/bootstrap', (_req, res) => {
  res.json(store.getPublicBootstrap());
});

app.post('/api/auth/setup-officer', authLimiter, async (req, res) => {
  const parsed = OfficerSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and a password of at least 8 characters.' });
    return;
  }
  try {
    const claimed = await store.claimInitialOfficerAuth(parsed.data.email, parsed.data.password);
    const session = await store.createPersistedOfficerSession(claimed.email);
    res.status(201).json({
      token: session.token,
      expires_at: session.expiresAt,
      email: claimed.email,
      officer_auth: store.getOfficerAuthStatus(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not set up officer account.';
    const status = /already/i.test(message) ? 409 : 400;
    res.status(status).json({ error: message });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const parsed = OfficerLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const authStatus = store.getOfficerAuthStatus();
  if (authStatus.needs_setup) {
    res.status(409).json({
      error: 'No officer account has been configured yet. Complete first-time setup first.',
      needs_setup: true,
    });
    return;
  }
  const result = store.verifyOfficerLogin(parsed.data.email, parsed.data.password);
  if (!result.ok || !result.email) {
    res.status(401).json({ error: 'Invalid officer email or password.' });
    return;
  }
  const session = await store.createPersistedOfficerSession(result.email);
  res.json({
    token: session.token,
    expires_at: session.expiresAt,
    email: result.email,
  });
});

app.post('/api/auth/logout', async (req, res) => {
  await store.revokePersistedOfficerSession(req.headers.authorization);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireOfficerAuth, (_req, res) => {
  res.json({
    authenticated: true,
    email: res.locals.officerEmail,
  });
});

app.get('/api/state', requireOfficerAuth, (_req, res) => {
  res.json(store.getAppState());
});

app.get('/api/history', requireOfficerAuth, (req, res) => {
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
  const requested = req.params.name;
  if (requested === 'history' || requested === 'mock_grievance_history.csv') {
    const session = verifyOfficerSession(req.headers.authorization);
    if (!session) {
      res.status(401).json({ error: 'Officer sign-in required to download historical case records.' });
      return;
    }
  }
  const result = store.getCsvContent(requested);
  if (!result) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.send(result.content);
});

app.post('/api/intake/draft', intakeLimiter, async (req, res) => {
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

app.post('/api/intake/transcribe', transcribeLimiter, async (req, res) => {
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

app.post('/api/tickets/track', trackLimiter, (req, res) => {
  const parsed = TrackTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter both your reference number and private tracking code.' });
    return;
  }
  const view = store.trackCitizenTicket(parsed.data.ref_number, parsed.data.tracking_code);
  if (!view) {
    res.status(404).json({
      error: 'No matching complaint found for that reference number and tracking code.',
    });
    return;
  }
  res.json({ ticket: view });
});

app.post('/api/tickets/confirm', confirmLimiter, async (req, res) => {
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

  const { ticket, trace, ackMessage, trackingCode } = await store.insertTicketFromDraft(draft, {
    embedding,
    modelName: intakeModel,
    deferLangfuseSync: true,
  });

  // Return ONLY the citizen's own sanitized receipt view and private tracking code (never full app state)
  res.status(201).json({
    ticket: store.toCitizenTicketView(ticket),
    tracking_code: trackingCode,
    ack_message: ackMessage,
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

app.get('/api/tickets/:ref', requireOfficerAuth, (req, res) => {
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `No grievance found with reference ${req.params.ref}.` });
    return;
  }
  const state = store.getAppState();
  res.json({
    ticket: store.sanitizeTicketForOfficer(ticket),
    trace: state.traces.find((t) => t.trace_id === ticket.trace_id) ?? null,
    audits: state.audit_logs.filter((a) => a.ticket_ref === ticket.ref_number),
    notifications: state.notifications.filter((n) => n.ticket_ref === ticket.ref_number),
  });
});

app.post('/api/tickets/:ref/citizen-action', trackLimiter, async (req, res) => {
  const parsed = CitizenActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid citizen action payload. Include your private tracking code.' });
    return;
  }
  const ticket = store.verifyCitizenOwnership(req.params.ref, parsed.data.tracking_code);
  if (!ticket) {
    res.status(403).json({
      error: 'Invalid reference number or private tracking code.',
    });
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
    res.json({ ticket: store.toCitizenTicketView(updated) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to persist citizen action.';
    console.error('[POST /api/tickets/:ref/citizen-action]', message);
    res.status(500).json({ error: 'Failed to save ticket update to database.' });
  }
});

app.post('/api/tickets/:ref/officer-action', requireOfficerAuth, async (req, res) => {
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
      actorName: parsed.data.officerName || res.locals.officerEmail || ticket.assigned_officer,
      nextStatus: transition.nextStatus,
      summary: transition.summary,
      note: parsed.data.note,
    });
    await store.flushPendingSaves();
    res.json({ ticket: store.sanitizeTicketForOfficer(updated), state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to persist officer action.';
    console.error('[POST /api/tickets/:ref/officer-action]', message);
    res.status(500).json({ error: 'Failed to save officer action to database.' });
  }
});

app.post('/api/traces/:traceId/sync-langfuse', requireOfficerAuth, async (req, res) => {
  try {
    const trace = await store.syncTraceToLangfuse(req.params.traceId);
    res.json({ trace, state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to sync trace to Langfuse.';
    const status = /not found/i.test(message) ? 404 : /not set|must start with/i.test(message) ? 400 : 502;
    res.status(status).json({ error: message });
  }
});

app.post('/api/reset-demo', requireOfficerAuth, async (_req, res) => {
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
