import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  DEMO_SCENARIOS,
  SEED_CATEGORIES,
  SEED_DEPARTMENTS,
  TALUKAS,
  categoriesToCsv,
  departmentsToCsv,
  generateHistoricalGrievances,
  historyToCsv,
} from '../src/core/csvSeed.ts';
import {
  detectDuplicateGroup,
  evaluatePolicyGate,
  maskCitizenIdentity,
  predictSlaRisk,
  retrieveSimilarCases,
} from '../src/core/grievanceLogic.ts';
import type {
  AppStatePayload,
  AuditLogEntry,
  CitizenTicketView,
  Department,
  DraftComplaint,
  GrievanceCategory,
  HistoricalGrievance,
  IncidentGroup,
  NotificationEvent,
  OverviewMetrics,
  PipelineTrace,
  PublicBootstrapPayload,
  Ticket,
  TraceSpan,
  WebhookEvent,
} from '../src/core/types.ts';
import {
  createOfficerSession,
  generateTrackingCode,
  hashPassword,
  hashTrackingCode,
  loadPersistedOfficerSessions,
  revokeOfficerSession,
  sha256Hex,
  timingSafeEqualHex,
  verifyPassword,
  verifyTrackingCode,
} from './auth.ts';
import { isGeminiConfigured } from './gemini.ts';
import { PostgresDatabase, type DatabaseState } from './postgres.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'jansetu_db.json');

export class GrievanceStore {
  public readonly categories: GrievanceCategory[] = SEED_CATEGORIES;
  public readonly departments: Department[] = SEED_DEPARTMENTS;
  public readonly history: HistoricalGrievance[] = generateHistoricalGrievances(800);
  private db: DatabaseState;
  private pgDb: PostgresDatabase | null = null;
  private storageBackend: 'postgres' | 'json_file' = 'json_file';
  private storageError: string | undefined;
  private saveChain: Promise<void> = Promise.resolve();

  constructor() {
    this.ensureCsvFiles();
    this.db = this.createEmptyState();
  }

  private createEmptyState(): DatabaseState {
    return {
      sequence: 1000,
      incident_sequence: 100,
      tickets: [],
      incident_groups: [],
      audit_logs: [],
      traces: [],
      webhooks: [],
      notifications: [],
      officer_auth: null,
    };
  }

  public getOfficerAuthStatus(): { needs_setup: boolean; env_configured: boolean } {
    const envPassword = (process.env.OFFICER_ADMIN_PASSWORD ?? '').trim();
    if (envPassword.length > 0) {
      return { needs_setup: false, env_configured: true };
    }
    if (this.db.officer_auth?.password_hash) {
      return { needs_setup: false, env_configured: false };
    }
    return { needs_setup: true, env_configured: false };
  }

  public async claimInitialOfficerAuth(
    email: string,
    password: string,
  ): Promise<{ email: string }> {
    const status = this.getOfficerAuthStatus();
    if (status.env_configured) {
      throw new Error('Officer login is already configured via server environment variables.');
    }
    if (!status.needs_setup) {
      throw new Error('Officer account has already been set up. Please sign in.');
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid officer email address.');
    }
    if (password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }
    this.db.officer_auth = {
      email: cleanEmail,
      password_hash: hashPassword(password),
      created_at: new Date().toISOString(),
    };
    await this.persist({ delta: { includeOfficerAuth: true } });
    return { email: cleanEmail };
  }

  public verifyOfficerLogin(email: string, password: string): { ok: boolean; email?: string } {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) return { ok: false };

    const envPassword = (process.env.OFFICER_ADMIN_PASSWORD ?? '').trim();
    if (envPassword.length > 0) {
      const expectedEmail = (process.env.OFFICER_ADMIN_EMAIL ?? 'officer@jansetu.local')
        .trim()
        .toLowerCase();
      const emailMatches = cleanEmail === expectedEmail;
      const passwordMatches = timingSafeEqualHex(sha256Hex(password), sha256Hex(envPassword));
      if (emailMatches && passwordMatches) {
        return { ok: true, email: expectedEmail };
      }
      return { ok: false };
    }

    const record = this.db.officer_auth;
    if (!record?.password_hash) return { ok: false };
    const emailMatches = cleanEmail === record.email.toLowerCase();
    const passwordMatches = verifyPassword(password, record.password_hash);
    if (emailMatches && passwordMatches) {
      return { ok: true, email: record.email };
    }
    return { ok: false };
  }

  public async createPersistedOfficerSession(
    email: string,
  ): Promise<{ token: string; expiresAt: string }> {
    const created = createOfficerSession(email);
    const now = Date.now();
    const activeSessions = (this.db.officer_sessions ?? []).filter((s) => {
      const exp = Date.parse(s.expires_at);
      return Number.isFinite(exp) && exp > now;
    });
    activeSessions.push(created.record);
    this.db.officer_sessions = activeSessions;

    if (this.pgDb) {
      await this.pgDb.upsertOfficerSession(created.record);
    } else {
      await this.persist();
    }
    return { token: created.token, expiresAt: created.expiresAt };
  }

  public async revokePersistedOfficerSession(authHeader?: string): Promise<void> {
    const tokenHash = revokeOfficerSession(authHeader);
    if (!tokenHash) return;
    this.db.officer_sessions = (this.db.officer_sessions ?? []).filter(
      (s) => s.token_hash !== tokenHash,
    );
    if (this.pgDb) {
      await this.pgDb.deleteOfficerSession(tokenHash);
    } else {
      await this.persist();
    }
  }

  public sanitizeTicketForOfficer(ticket: Ticket): Ticket {
    const { citizen_access_hash: _hash, embedding: _emb, ...safe } = ticket;
    return safe;
  }

  public toCitizenTicketView(ticket: Ticket): CitizenTicketView {
    return {
      ref_number: ticket.ref_number,
      created_at: ticket.created_at,
      updated_at: ticket.updated_at,
      status: ticket.status,
      language: ticket.language,
      description: ticket.description,
      category_name: ticket.category_name,
      subcategory: ticket.subcategory,
      department_name: ticket.department_name,
      taluka: ticket.taluka,
      locality: ticket.locality,
      citizen_display_name: ticket.citizen_display_name,
      is_sensitive: ticket.is_sensitive,
      identity_hidden: ticket.identity_hidden,
      sla_days: ticket.sla_prediction.sla_days,
      resolution_note: ticket.resolution_note,
      dispute_reason: ticket.dispute_reason,
      citizen_confirmed: ticket.citizen_confirmed,
    };
  }

  public getStorageBackend(): 'postgres' | 'json_file' {
    return this.storageBackend;
  }

  public getStorageError(): string | undefined {
    return this.storageError;
  }

  private formatPostgresInitError(databaseUrl: string, err: unknown): string {
    let host = '';
    try {
      host = new URL(databaseUrl).hostname;
    } catch {
      return 'DATABASE_URL is not a valid PostgreSQL connection string.';
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/ENOTFOUND/i.test(rawMsg) && /^dpg-[a-z0-9-]+$/i.test(host)) {
      return `Cannot resolve Render internal host "${host}" from this network. Use Render's External Database URL (ending in .render.com) outside Render, or remove DATABASE_URL here to use local storage.`;
    }
    if (/ENOTFOUND/i.test(rawMsg)) {
      return `Could not resolve PostgreSQL host "${host}". Check DATABASE_URL.`;
    }
    if (/ECONNREFUSED|ETIMEDOUT|timeout/i.test(rawMsg)) {
      return `Could not connect to PostgreSQL host "${host}". Verify the database is running and accessible from this network.`;
    }
    return `PostgreSQL connection failed at "${host}". Verify DATABASE_URL and SSL settings.`;
  }

  public async init(): Promise<void> {
    const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
    if (databaseUrl) {
      const candidate = new PostgresDatabase(databaseUrl);
      try {
        await candidate.initSchema();
        this.pgDb = candidate;
        this.storageBackend = 'postgres';
        this.storageError = undefined;
        const loaded = await candidate.loadState();
        if (loaded) {
          const sanitized = this.sanitizeLoadedTraces(loaded);
          this.db = loaded;
          loadPersistedOfficerSessions(loaded.officer_sessions ?? []);
          if (sanitized) {
            await this.persist();
          }
        } else {
          this.seedDemoRecords();
          await this.persist({ replaceAll: true });
        }
        console.log('JanSetu storage ready: PostgreSQL');
        return;
      } catch (err) {
        await candidate.close().catch(() => undefined);
        this.pgDb = null;
        this.storageError = this.formatPostgresInitError(databaseUrl, err);
        console.warn(`[JanSetu DB] ${this.storageError} Falling back to local JSON storage.`);
      }
    } else {
      this.storageError = undefined;
    }

    this.storageBackend = 'json_file';
    this.db = this.loadOrSeedJsonDatabase();
    loadPersistedOfficerSessions(this.db.officer_sessions ?? []);
    console.log('JanSetu storage ready: local JSON file (data/jansetu_db.json)');
  }

  public async close(): Promise<void> {
    await this.flushPendingSaves();
    if (this.pgDb) {
      await this.pgDb.close();
      this.pgDb = null;
    }
  }

  private ensureCsvFiles(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const files: Array<{ name: string; content: string }> = [
      { name: 'grievance_category_master.csv', content: categoriesToCsv(this.categories) },
      { name: 'department_directory.csv', content: departmentsToCsv(this.departments) },
      { name: 'mock_grievance_history.csv', content: historyToCsv(this.history) },
    ];
    for (const file of files) {
      const target = path.join(DATA_DIR, file.name);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, file.content, 'utf-8');
      }
    }
  }

  public getCsvContent(datasetName: string): { filename: string; content: string } | null {
    if (datasetName === 'categories' || datasetName === 'grievance_category_master.csv') {
      return {
        filename: 'grievance_category_master.csv',
        content: categoriesToCsv(this.categories),
      };
    }
    if (datasetName === 'departments' || datasetName === 'department_directory.csv') {
      return {
        filename: 'department_directory.csv',
        content: departmentsToCsv(this.departments),
      };
    }
    if (datasetName === 'history' || datasetName === 'mock_grievance_history.csv') {
      return {
        filename: 'mock_grievance_history.csv',
        content: historyToCsv(this.history),
      };
    }
    return null;
  }

  private persist(options?: {
    replaceAll?: boolean;
    delta?: {
      includeMeta?: boolean;
      includeOfficerAuth?: boolean;
      ticketRefs?: string[];
      incidentIds?: string[];
      auditIds?: string[];
      traceIds?: string[];
      webhookIds?: string[];
      notificationIds?: string[];
    };
  }): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify(this.db)) as DatabaseState;
    if (this.pgDb) {
      const pg = this.pgDb;
      const job = this.saveChain
        .catch(() => undefined)
        .then(() =>
          options?.delta && !options?.replaceAll
            ? pg.saveDelta(snapshot, options.delta)
            : pg.saveState(snapshot, { replaceAll: options?.replaceAll }),
        );
      this.saveChain = job;
      return job;
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(snapshot, null, 2), 'utf-8');
    return Promise.resolve();
  }

  public async flushPendingSaves(): Promise<void> {
    await this.saveChain;
  }

  public async updateNotificationMessage(
    ticketRef: string,
    channel: NotificationEvent['channel'],
    message: string,
  ): Promise<void> {
    const target = this.db.notifications.find(
      (n) => n.ticket_ref === ticketRef && n.channel === channel,
    );
    if (target) {
      target.message = message;
      await this.persist({ delta: { notificationIds: [target.notification_id] } });
    }
  }

  private maskContact(contact?: string): string {
    const clean = (contact ?? '').trim();
    if (!clean) return '+91-*****-0000';
    const digits = clean.replace(/\D/g, '');
    if (digits.length < 4) return '+91-*****-' + digits;
    return `+91-*****-${digits.slice(-4)}`;
  }

  private toOtelTraceId(id: string): string {
    return crypto.createHash('sha256').update(`trace:${id}`).digest('hex').slice(0, 32);
  }

  private toOtelSpanId(id: string): string {
    return crypto.createHash('sha256').update(`span:${id}`).digest('hex').slice(0, 16);
  }

  private toUnixNano(ms: number): string {
    const safeMs = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : Date.now();
    return String(BigInt(safeMs) * 1000000n);
  }

  public getLangfuseConfigStatus(): {
    configured: boolean;
    issue?: string;
    host: string;
    projectId?: string;
    resolvedProjectId?: string;
    authMode?: 'bearer' | 'basic';
  } {
    const pub = (process.env.LANGFUSE_PUBLIC_KEY ?? '').trim();
    const sec = (process.env.LANGFUSE_SECRET_KEY ?? '').trim();
    const host = (
      process.env.LANGFUSE_BASE_URL ||
      process.env.LANGFUSE_HOST ||
      'https://cloud.langfuse.com'
    )
      .trim()
      .replace(/\/$/, '');
    const projectId = (process.env.LANGFUSE_PROJECT_ID ?? '').trim() || undefined;
    const isClassicPublicKey = pub.startsWith('pk-lf-');
    const isValidProjectId = (val?: string): val is string =>
      Boolean(val && /^[a-z0-9_-]{8,}$/i.test(val));
    const resolvedProjectId = isValidProjectId(projectId)
      ? projectId
      : !isClassicPublicKey && isValidProjectId(pub)
        ? pub
        : undefined;

    if (!sec || (!pub && !projectId)) {
      return {
        configured: false,
        host,
        projectId,
        resolvedProjectId,
        issue:
          'Set LANGFUSE_SECRET_KEY along with LANGFUSE_PROJECT_ID (or LANGFUSE_PUBLIC_KEY) in runtime environment (Settings > Secrets or .env).',
      };
    }
    return {
      configured: true,
      host,
      projectId,
      resolvedProjectId,
      authMode: isClassicPublicKey ? 'basic' : 'bearer',
    };
  }

  private buildVerifiedLangfuseUrl(
    otelTraceId: string,
    host: string,
    projectId?: string,
  ): string {
    if (projectId) {
      return `${host}/project/${encodeURIComponent(projectId)}/traces/${encodeURIComponent(otelTraceId)}`;
    }
    return `${host}/trace/${encodeURIComponent(otelTraceId)}`;
  }

  public async emitLangfuseTrace(
    trace: PipelineTrace,
  ): Promise<{ synced: boolean; error?: string }> {
    const cfg = this.getLangfuseConfigStatus();
    const attemptedAt = new Date().toISOString();
    trace.langfuse_last_attempt_at = attemptedAt;

    if (!cfg.configured) {
      trace.langfuse_synced = false;
      trace.langfuse_error = cfg.issue;
      trace.langfuse_url = `#trace-${trace.trace_id}`;
      return { synced: false, error: cfg.issue };
    }

    const pub = (process.env.LANGFUSE_PUBLIC_KEY ?? '').trim();
    const sec = (process.env.LANGFUSE_SECRET_KEY ?? '').trim();

    try {
      const otelTraceId = this.toOtelTraceId(trace.trace_id);
      const rootSpanId = this.toOtelSpanId(`root:${trace.trace_id}`);

      const childSpans = trace.spans.map((span, idx) => {
        const startMs = Date.parse(span.started_at) || Date.parse(trace.created_at) || Date.now();
        const endMs = startMs + Math.max(1, span.duration_ms);
        const isGeneration = Boolean(span.model && span.model.toLowerCase().includes('gemini'));
        const attributes: Array<{
          key: string;
          value: { stringValue?: string; boolValue?: boolean; intValue?: string };
        }> = [
          { key: 'langfuse.observation.type', value: { stringValue: isGeneration ? 'generation' : 'span' } },
          { key: 'langfuse.observation.input', value: { stringValue: span.input_summary } },
          { key: 'langfuse.observation.output', value: { stringValue: span.output_summary } },
          {
            key: 'langfuse.observation.level',
            value: {
              stringValue:
                span.status === 'blocked' ? 'ERROR' : span.status === 'warning' ? 'WARNING' : 'DEFAULT',
            },
          },
          { key: 'langfuse.observation.metadata.stage', value: { stringValue: span.stage } },
          { key: 'langfuse.observation.metadata.status', value: { stringValue: span.status } },
          { key: 'langfuse.observation.metadata.span_id', value: { stringValue: span.span_id } },
        ];
        if (span.model) {
          attributes.push({ key: 'langfuse.observation.model.name', value: { stringValue: span.model } });
        }
        return {
          traceId: otelTraceId,
          spanId: this.toOtelSpanId(`${trace.trace_id}:${span.span_id}:${idx}`),
          parentSpanId: rootSpanId,
          name: span.name,
          kind: 1,
          startTimeUnixNano: this.toUnixNano(startMs),
          endTimeUnixNano: this.toUnixNano(endMs),
          attributes,
          status: { code: span.status === 'blocked' ? 2 : 1 },
          _startMs: startMs,
          _endMs: endMs,
        };
      });

      const fallbackStartMs = Date.parse(trace.created_at) || Date.now();
      const rootStartMs =
        childSpans.length > 0 ? Math.min(...childSpans.map((s) => s._startMs)) : fallbackStartMs;
      const rootEndMs =
        childSpans.length > 0
          ? Math.max(...childSpans.map((s) => s._endMs))
          : fallbackStartMs + Math.max(1, trace.total_duration_ms);
      const hasBlocked = trace.spans.some((s) => s.status === 'blocked');

      const rootSpan = {
        traceId: otelTraceId,
        spanId: rootSpanId,
        name: `jansetu-grievance-pipeline:${trace.ticket_ref}`,
        kind: 1,
        startTimeUnixNano: this.toUnixNano(rootStartMs),
        endTimeUnixNano: this.toUnixNano(Math.max(rootEndMs, rootStartMs + 1)),
        attributes: [
          {
            key: 'langfuse.trace.name',
            value: { stringValue: `jansetu-grievance-pipeline:${trace.ticket_ref}` },
          },
          { key: 'langfuse.trace.public', value: { boolValue: true } },
          { key: 'langfuse.observation.type', value: { stringValue: 'chain' } },
          {
            key: 'langfuse.observation.input',
            value: { stringValue: trace.spans[0]?.input_summary ?? `Ticket ${trace.ticket_ref}` },
          },
          {
            key: 'langfuse.observation.output',
            value: {
              stringValue:
                trace.spans[trace.spans.length - 1]?.output_summary ?? `Completed ${trace.ticket_ref}`,
            },
          },
          { key: 'langfuse.trace.metadata.ticket_ref', value: { stringValue: trace.ticket_ref } },
          { key: 'langfuse.trace.metadata.trace_id', value: { stringValue: trace.trace_id } },
          {
            key: 'langfuse.trace.metadata.total_duration_ms',
            value: { intValue: String(Math.round(trace.total_duration_ms)) },
          },
        ],
        status: { code: hasBlocked ? 2 : 1 },
      };

      const otlpPayload = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'jansetu-grievance-ecosystem' } },
              ],
            },
            scopeSpans: [
              {
                scope: { name: 'jansetu-pipeline', version: '1.0.0' },
                spans: [
                  rootSpan,
                  ...childSpans.map(({ _startMs: _s, _endMs: _e, ...rest }) => rest),
                ],
              },
            ],
          },
        ],
      };

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-langfuse-ingestion-version': '4',
      };
      if (cfg.authMode === 'basic') {
        headers.Authorization = `Basic ${Buffer.from(`${pub}:${sec}`).toString('base64')}`;
        if (cfg.resolvedProjectId) {
          headers['langfuse-project-id'] = cfg.resolvedProjectId;
        }
      } else {
        headers.Authorization = `Bearer ${sec}`;
        if (cfg.resolvedProjectId) {
          headers['langfuse-project-id'] = cfg.resolvedProjectId;
        }
      }

      const res = await fetch(`${cfg.host}/api/public/otel/v1/traces`, {
        method: 'POST',
        headers,
        body: JSON.stringify(otlpPayload),
        signal: AbortSignal.timeout(8000),
      });

      const rawBody = await res.text();
      if (!res.ok) {
        const authHint =
          cfg.authMode === 'bearer'
            ? ' Verify LANGFUSE_SECRET_KEY (sk-lf-...) and langfuse-project-id match your project at this region host.'
            : ' Verify LANGFUSE_PUBLIC_KEY (pk-lf-...) and LANGFUSE_SECRET_KEY (sk-lf-...) match your project at this region host.';
        const msg =
          res.status === 401 || res.status === 403
            ? `Langfuse rejected credentials at ${cfg.host} (HTTP ${res.status}).${authHint}`
            : `Langfuse OTEL ingestion failed at ${cfg.host} (HTTP ${res.status}): ${rawBody.slice(0, 220)}`;
        trace.langfuse_synced = false;
        trace.langfuse_error = msg;
        trace.langfuse_url = `#trace-${trace.trace_id}`;
        console.warn('[Langfuse]', msg);
        return { synced: false, error: msg };
      }

      let parsedBody: { partialSuccess?: { rejectedSpans?: string | number; errorMessage?: string } } = {};
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        // Empty or non-JSON 2xx response is valid in OTLP/HTTP
      }

      const rejectedCount = Number(parsedBody.partialSuccess?.rejectedSpans ?? 0);
      if (rejectedCount > 0) {
        const msg = `Langfuse OTEL rejected ${rejectedCount} span(s): ${parsedBody.partialSuccess?.errorMessage || 'unknown validation error'}.`;
        trace.langfuse_synced = false;
        trace.langfuse_error = msg;
        trace.langfuse_url = `#trace-${trace.trace_id}`;
        console.warn('[Langfuse]', msg);
        return { synced: false, error: msg };
      }

      trace.langfuse_synced = true;
      trace.langfuse_error = undefined;
      trace.langfuse_url = this.buildVerifiedLangfuseUrl(
        otelTraceId,
        cfg.host,
        cfg.resolvedProjectId,
      );
      return { synced: true };
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Could not reach Langfuse at ${cfg.host}: ${err.message}`
          : 'Could not reach Langfuse OTEL ingestion endpoint.';
      trace.langfuse_synced = false;
      trace.langfuse_error = msg;
      trace.langfuse_url = `#trace-${trace.trace_id}`;
      console.warn('[Langfuse]', msg);
      return { synced: false, error: msg };
    }
  }

  public async syncTraceToLangfuse(traceId: string): Promise<PipelineTrace> {
    const trace = this.db.traces.find((t) => t.trace_id === traceId);
    if (!trace) {
      throw new Error(`Trace ${traceId} not found.`);
    }
    const result = await this.emitLangfuseTrace(trace);
    await this.persist({ delta: { traceIds: [trace.trace_id] } });
    if (!result.synced) {
      throw new Error(result.error || 'Langfuse trace sync failed.');
    }
    return trace;
  }

  private sanitizeLoadedTraces(parsed: DatabaseState): boolean {
    let dirty = false;
    if (Array.isArray(parsed.traces)) {
      for (const tr of parsed.traces) {
        if (tr.langfuse_synced && !tr.langfuse_last_attempt_at) {
          tr.langfuse_synced = false;
          tr.langfuse_url = `#trace-${tr.trace_id}`;
          dirty = true;
        }
      }
    }
    return dirty;
  }

  private loadOrSeedJsonDatabase(): DatabaseState {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as DatabaseState;
        if (parsed && Array.isArray(parsed.tickets) && parsed.tickets.length > 0) {
          if (this.sanitizeLoadedTraces(parsed)) {
            fs.writeFileSync(DB_FILE, JSON.stringify(parsed, null, 2), 'utf-8');
          }
          return parsed;
        }
      } catch {
        // Re-seed if file is unreadable
      }
    }

    this.seedDemoRecords();
    fs.writeFileSync(DB_FILE, JSON.stringify(this.db, null, 2), 'utf-8');
    return this.db;
  }

  private seedDemoRecords(): void {
    this.db = this.createEmptyState();

    const now = Date.now();
    // Seed 4 realistic demonstration records covering all 3 HackFusion 4 required scenarios:
    // 1. Routine auto-resolved streetlight (Marathi)
    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-1',
        language: 'mr',
        raw_text: 'नांदेड मधील प्रभाग २, शिवाजीनगर चौकातील LED स्ट्रीट लाईट बंद आहे, कृपया दुरुस्त करा.',
        input_mode: 'text',
        category_id: 'CAT-01',
        category_name: 'Street Lighting',
        subcategory: 'Non-Functional Streetlight',
        description: 'LED streetlight near Shivajinagar Chowk, Nanded Ward 2 has been off for 2 nights.',
        taluka: 'Nanded',
        locality: 'Ward 2 Shivajinagar Chowk',
        urgency: 'low',
        sentiment: 'calm',
        confidence: 0.93,
        missing_details: [],
        ai_summary: 'Non-functional LED streetlight in Nanded Ward 2; high confidence routine repair.',
        citizen_name: 'Anil Kulkarni',
        citizen_contact: '+91-98220-21004',
      },
      {
        createdAtIso: new Date(now - 5 * 3600 * 1000).toISOString(),
        elapsedHours: 5,
        modelName: 'gemini-helium',
      },
    );

    // 2. Sensitive case held in Human Review with Identity Hidden (Hindi)
    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-2',
        language: 'hi',
        raw_text: 'गोपनीय शिकायत: किनवट बस स्टैंड के पास शाम को महिलाओं से छेड़छाड़ की घटना हो रही है। मेरा नाम और फोन नंबर गुप्त रखें।',
        input_mode: 'voice',
        category_id: 'CAT-14',
        category_name: 'Women & Child Safety',
        subcategory: 'Harassment / Unsafe Zone',
        description: 'Confidential report of repeated evening harassment near Kinwat Bus Stand unsafe zone.',
        taluka: 'Kinwat',
        locality: 'Bus Stand Approach Lane',
        urgency: 'critical',
        sentiment: 'distressed',
        confidence: 0.95,
        missing_details: [],
        ai_summary: 'Confidential harassment report near Kinwat Bus Stand; mandatory human protection review.',
        citizen_name: 'Confidential Caller',
        citizen_contact: '+91-98220-90011',
      },
      {
        createdAtIso: new Date(now - 7 * 3600 * 1000).toISOString(),
        elapsedHours: 7,
        modelName: 'gemini-helium',
      },
    );

    // 3. Duplicate Incident Cluster (Water pipeline burst in Nanded Ward 4) — 2 existing active tickets + aging SLA risk
    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-3A',
        language: 'en',
        raw_text: 'Drinking water pipeline burst near Main Market Road in Nanded Ward 4 flooding the entire street.',
        input_mode: 'text',
        category_id: 'CAT-03',
        category_name: 'Water Supply',
        subcategory: 'Pipeline Leakage',
        description: 'Major main water pipeline burst causing road flooding near Main Market Road.',
        taluka: 'Nanded',
        locality: 'Ward 4 Main Market Road',
        urgency: 'high',
        sentiment: 'frustrated',
        confidence: 0.91,
        missing_details: [],
        ai_summary: 'Main drinking water pipeline burst flooding Main Market Road in Nanded Ward 4.',
        citizen_name: 'Prakash Jadhav',
        citizen_contact: '+91-98220-55110',
      },
      {
        createdAtIso: new Date(now - 38 * 3600 * 1000).toISOString(),
        elapsedHours: 38,
        modelName: 'gemini-helium',
      },
    );

    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-3B',
        language: 'mr',
        raw_text: 'नांदेड प्रभाग ४ मेन मार्केट रोडजवळ पिण्याच्या पाण्याची पाईपलाईन फुटली असून रस्त्यावर पाणी साचले आहे.',
        input_mode: 'voice',
        category_id: 'CAT-03',
        category_name: 'Water Supply',
        subcategory: 'Pipeline Leakage',
        description: 'Second report of drinking water pipeline leak flooding Main Market Road, Nanded Ward 4.',
        taluka: 'Nanded',
        locality: 'Ward 4 Main Market Road',
        urgency: 'high',
        sentiment: 'urgent',
        confidence: 0.89,
        missing_details: [],
        ai_summary: 'Duplicate pipeline burst report near Main Market Road, linked to active incident cluster.',
        citizen_name: 'Kavita Pawar',
        citizen_contact: '+91-98220-55188',
      },
      {
        createdAtIso: new Date(now - 14 * 3600 * 1000).toISOString(),
        elapsedHours: 14,
        modelName: 'gemini-helium',
      },
    );

    // 4. Aging Pothole ticket triggering pre-emptive SLA warning
    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-4',
        language: 'en',
        raw_text: 'Deep waterlogged potholes on Bhokar bypass road opposite PHC gate causing daily scooter accidents.',
        input_mode: 'text',
        category_id: 'CAT-08',
        category_name: 'Roads & Infrastructure',
        subcategory: 'Potholes / Damaged Road',
        description: 'Severe potholes outside PHC gate on Bhokar bypass road posing commuter danger.',
        taluka: 'Bhokar',
        locality: 'PHC Gate Bypass Road',
        urgency: 'high',
        sentiment: 'frustrated',
        confidence: 0.86,
        missing_details: [],
        ai_summary: 'Severe bypass road potholes near Bhokar PHC approaching SLA deadline.',
        citizen_name: 'Suresh More',
        citizen_contact: '+91-98220-77412',
      },
      {
        createdAtIso: new Date(now - 142 * 3600 * 1000).toISOString(),
        elapsedHours: 142,
        modelName: 'gemini-helium',
      },
    );

    // 5. Low-confidence ambiguous complaint routed to Human Review
    this.insertTicketFromDraftInternal(
      {
        draft_id: 'SEED-5',
        language: 'en',
        raw_text: 'Issue near community hall since last week, nobody answers at local counter.',
        input_mode: 'text',
        category_id: 'CAT-29',
        category_name: 'Citizen Certificates',
        subcategory: 'Caste / Income Certificate Delay',
        description: 'Ambiguous delay complaint at local counter without application ID or clear service type.',
        taluka: 'Loha',
        locality: 'Community Hall Counter',
        urgency: 'medium',
        sentiment: 'frustrated',
        confidence: 0.61,
        missing_details: ['Application Reference ID', 'Exact certificate or service name'],
        ai_summary: 'Low-confidence ambiguous complaint; routed to human review for clarification.',
        citizen_name: 'Neha Chavan',
        citizen_contact: '+91-98220-66320',
      },
      {
        createdAtIso: new Date(now - 18 * 3600 * 1000).toISOString(),
        elapsedHours: 18,
        modelName: 'gemini-helium',
      },
    );
  }

  public async insertTicketFromDraft(
    draft: DraftComplaint,
    options?: {
      embedding?: number[];
      modelName?: string;
      customAckMessage?: string;
      deferLangfuseSync?: boolean;
    },
  ): Promise<{ ticket: Ticket; trace: PipelineTrace; ackMessage: string; trackingCode: string }> {
    const res = this.insertTicketFromDraftInternal(draft, {
      createdAtIso: new Date().toISOString(),
      elapsedHours: 0,
      embedding: options?.embedding,
      modelName: options?.modelName ?? 'gemini-3.5-flash-lite',
      customAckMessage: options?.customAckMessage,
      generateTrackingCode: true,
    });
    if (!options?.deferLangfuseSync) {
      await this.emitLangfuseTrace(res.trace);
    }
    const waNotification = this.db.notifications.find(
      (n) => n.ticket_ref === res.ticket.ref_number && n.channel === 'whatsapp',
    );
    const emailNotification = this.db.notifications.find(
      (n) => n.ticket_ref === res.ticket.ref_number && n.channel === 'email',
    );
    const latestAudit = this.db.audit_logs.find((a) => a.ticket_ref === res.ticket.ref_number);
    const latestWebhook = this.db.webhooks.find((w) => w.ticket_ref === res.ticket.ref_number);
    const ticketRefs = [res.ticket.ref_number];
    const incidentIds: string[] = [];
    if (res.ticket.root_incident_id) {
      incidentIds.push(res.ticket.root_incident_id);
      const grp = this.db.incident_groups.find(
        (g) => g.incident_id === res.ticket.root_incident_id,
      );
      if (grp) {
        for (const ref of grp.ticket_refs) {
          if (!ticketRefs.includes(ref)) ticketRefs.push(ref);
        }
      }
    }
    await this.persist({
      delta: {
        includeMeta: true,
        ticketRefs,
        incidentIds,
        auditIds: latestAudit ? [latestAudit.audit_id] : [],
        traceIds: [res.trace.trace_id],
        webhookIds: latestWebhook ? [latestWebhook.event_id] : [],
        notificationIds: [
          ...(waNotification ? [waNotification.notification_id] : []),
          ...(emailNotification ? [emailNotification.notification_id] : []),
        ],
      },
    });
    return {
      ticket: this.sanitizeTicketForOfficer(res.ticket),
      trace: res.trace,
      ackMessage: waNotification?.message ?? '',
      trackingCode: res.trackingCode ?? '',
    };
  }

  private insertTicketFromDraftInternal(
    draft: DraftComplaint,
    opts: {
      createdAtIso: string;
      elapsedHours: number;
      embedding?: number[];
      modelName: string;
      customAckMessage?: string;
      generateTrackingCode?: boolean;
    },
  ): { ticket: Ticket; trace: PipelineTrace; trackingCode?: string } {
    this.db.sequence += 1;
    const refNumber = `GRV-2026-${this.db.sequence}`;
    const traceId = `TRC-${Date.now().toString(36).toUpperCase()}-${this.db.sequence}`;
    const matchedCategory = this.categories.find((c) => c.category_id === draft.category_id);
    const categoryUnknown = !matchedCategory || Boolean(draft.category_unknown);
    const matchedTaluka = TALUKAS.find(
      (t) => t.toLowerCase() === (draft.taluka ?? '').trim().toLowerCase(),
    );
    const talukaUnknown = !matchedTaluka || Boolean(draft.taluka_unknown);
    const resolvedTaluka = matchedTaluka ?? 'Unconfirmed';
    const category = matchedCategory ?? this.categories[0];
    const department =
      this.departments.find((d) => d.department_id === category.department_id) ?? this.departments[0];
    const trackingCode = opts.generateTrackingCode ? generateTrackingCode() : undefined;

    const spans: TraceSpan[] = [];
    const baseMs = Date.parse(opts.createdAtIso);
    let offsetMs = 0;

    const addSpan = (span: Omit<TraceSpan, 'span_id' | 'started_at'>) => {
      const started_at = new Date(baseMs + offsetMs).toISOString();
      offsetMs += span.duration_ms;
      spans.push({
        span_id: `SPN-${this.db.sequence}-${spans.length + 1}`,
        started_at,
        ...span,
      });
    };

    // Stage 1: Intake span
    addSpan({
      name: '1. Multilingual Intake Agent',
      stage: 'intake',
      duration_ms: draft.input_mode === 'voice' ? 840 : 480,
      status: categoryUnknown || talukaUnknown ? 'warning' : 'ok',
      model: opts.modelName,
      input_summary: `${draft.input_mode.toUpperCase()} (${draft.language}): "${draft.raw_text.slice(0, 90)}"`,
      output_summary: `Extracted ${categoryUnknown ? 'UNCONFIRMED' : category.category_id} (${categoryUnknown ? 'Needs classification' : category.subcategory}) in ${resolvedTaluka}, urgency=${draft.urgency}, confidence=${Math.round(draft.confidence * 100)}%.`,
    });

    // Stage 2: RAG Case Memory
    const ragEvidence = retrieveSimilarCases({
      queryText: `${draft.raw_text} ${draft.description} ${draft.taluka}`,
      categoryId: category.category_id,
      taluka: draft.taluka,
      history: this.history,
      topK: 4,
    }).map((ev) => ({
      ...ev,
      source: opts.embedding ? ('hybrid_embedding' as const) : ('tfidf_vector' as const),
    }));

    addSpan({
      name: '2. Case Memory (RAG Retrieval)',
      stage: 'rag',
      duration_ms: opts.embedding ? 320 : 65,
      status: 'ok',
      model: opts.embedding ? 'gemini-embedding-2 + tfidf-cosine' : 'tfidf-cosine-index',
      input_summary: `Query vector across ${this.history.length} historical cases (taluka=${draft.taluka}, cat=${category.category_id}).`,
      output_summary: `Retrieved top-${ragEvidence.length} evidence cases (best similarity ${ragEvidence[0]?.similarity ?? 0}). Supporting evidence only.`,
    });

    // Stage 3: Duplicate Detection & Grouping (only when category & taluka are confirmed)
    const dupCheck =
      categoryUnknown || talukaUnknown
        ? { isDuplicate: false, similarity: 0, matchedTicket: undefined, matchedGroup: undefined }
        : detectDuplicateGroup({
            text: `${draft.raw_text} ${draft.description} ${draft.locality}`,
            categoryId: category.category_id,
            taluka: resolvedTaluka,
            createdAtIso: opts.createdAtIso,
            existingTickets: this.db.tickets,
            existingGroups: this.db.incident_groups,
            embedding: opts.embedding,
          });

    let rootIncidentId: string | undefined;
    let duplicateClusterSize = 1;

    if (dupCheck.isDuplicate && dupCheck.matchedTicket) {
      if (dupCheck.matchedGroup) {
        dupCheck.matchedGroup.ticket_refs.push(refNumber);
        dupCheck.matchedGroup.updated_at = opts.createdAtIso;
        dupCheck.matchedGroup.severity =
          dupCheck.matchedGroup.ticket_refs.length >= 3 ? 'critical' : 'high';
        rootIncidentId = dupCheck.matchedGroup.incident_id;
        duplicateClusterSize = dupCheck.matchedGroup.ticket_refs.length;
      } else {
        this.db.incident_sequence += 1;
        const incId = `INC-2026-${this.db.incident_sequence}`;
        const newGroup: IncidentGroup = {
          incident_id: incId,
          title: `${category.subcategory} — ${draft.taluka} (${draft.locality})`,
          category_id: category.category_id,
          department_id: department.department_id,
          taluka: draft.taluka,
          window_hours: 48,
          created_at: dupCheck.matchedTicket.created_at,
          updated_at: opts.createdAtIso,
          ticket_refs: [dupCheck.matchedTicket.ref_number, refNumber],
          status: 'active',
          severity: 'high',
          root_cause_note: `Clustered automatically via semantic similarity (${dupCheck.similarity}) + location (${draft.taluka}) + 48h window. All citizen reference IDs remain individually active.`,
        };
        dupCheck.matchedTicket.root_incident_id = incId;
        this.db.incident_groups.unshift(newGroup);
        rootIncidentId = incId;
        duplicateClusterSize = newGroup.ticket_refs.length;
      }
      // Update matched ticket SLA if cluster surged
      const matchedCat = this.categories.find((c) => c.category_id === dupCheck.matchedTicket!.category_id) ?? category;
      dupCheck.matchedTicket.sla_prediction = predictSlaRisk({
        category: matchedCat,
        taluka: dupCheck.matchedTicket.taluka,
        elapsedHours: dupCheck.matchedTicket.sla_prediction.elapsed_hours,
        history: this.history,
        duplicateClusterSize,
      });
    }

    addSpan({
      name: '3. Duplicate Detection & Grouping',
      stage: 'duplicate',
      duration_ms: 95,
      status: dupCheck.isDuplicate ? 'warning' : 'ok',
      model: opts.embedding ? 'gemini-embedding-2 + hybrid-cosine' : 'lexical-cosine-48h',
      input_summary: `Checked active open tickets in ${draft.taluka} within 48h window.`,
      output_summary: dupCheck.isDuplicate
        ? `Linked ${refNumber} to Root Incident ${rootIncidentId} (similarity ${dupCheck.similarity}, cluster size ${duplicateClusterSize}). Zero silent drop.`
        : `No duplicate above threshold (max similarity ${dupCheck.similarity}). Unique incident tracking created.`,
    });

    // Stage 4: Safety & Policy Gatekeeper
    const policyGate = evaluatePolicyGate({
      category,
      confidence: draft.confidence,
      rawText: `${draft.raw_text} ${draft.description}`,
      refSeed: refNumber,
      citizenName: draft.citizen_name,
    });

    if (categoryUnknown || talukaUnknown) {
      policyGate.allowed_auto_action = false;
      policyGate.action = 'human_review_hold';
      if (categoryUnknown) {
        policyGate.reasons.push('Complaint category could not be matched automatically; held for officer verification.');
      }
      if (talukaUnknown) {
        policyGate.reasons.push('Taluka/area could not be matched automatically; held for officer verification.');
      }
    }

    const { displayName } = maskCitizenIdentity(
      draft.citizen_name,
      refNumber,
      policyGate.identity_hidden,
    );

    const status =
      policyGate.action === 'human_review_hold'
        ? 'human_review_hold'
        : policyGate.action === 'auto_resolve' && !dupCheck.isDuplicate
          ? 'auto_resolved'
          : 'open';

    addSpan({
      name: '4. Policy & Safety Gatekeeper',
      stage: 'policy',
      duration_ms: 42,
      status: policyGate.is_sensitive || policyGate.action === 'human_review_hold' ? 'blocked' : 'ok',
      model: 'deterministic-policy-engine',
      input_summary: `Master CSV check on ${categoryUnknown ? 'UNCONFIRMED' : category.category_id}: sensitive=${policyGate.is_sensitive}, hide_id=${policyGate.identity_hidden}, conf=${Math.round(draft.confidence * 100)}%.`,
      output_summary: `Decision: ${policyGate.action}. ${policyGate.reasons[policyGate.reasons.length - 1]}`,
    });

    // Stage 5: Predictive SLA Engine
    const slaPrediction = predictSlaRisk({
      category,
      taluka: draft.taluka,
      elapsedHours: opts.elapsedHours,
      history: this.history,
      duplicateClusterSize,
    });

    addSpan({
      name: '5. Predictive SLA Intelligence',
      stage: 'sla',
      duration_ms: 38,
      status: slaPrediction.risk_level === 'nominal' ? 'ok' : 'warning',
      model: 'historical-p90-forecaster',
      input_summary: `Comparing elapsed ${slaPrediction.elapsed_hours}h vs ${slaPrediction.sla_hours}h SLA and historical avg ${slaPrediction.historical_avg_hours}h.`,
      output_summary: `Risk=${slaPrediction.risk_level.toUpperCase()}. ${slaPrediction.alert_message}`,
    });

    const ticket: Ticket = {
      ref_number: refNumber,
      created_at: opts.createdAtIso,
      updated_at: opts.createdAtIso,
      status,
      language: draft.language,
      input_mode: draft.input_mode,
      raw_text: draft.raw_text,
      description: draft.description,
      ai_summary: draft.ai_summary,
      category_id: categoryUnknown ? 'UNCONFIRMED' : category.category_id,
      category_name: categoryUnknown ? 'Unconfirmed — Officer Review' : category.category_name,
      subcategory: categoryUnknown ? 'Needs classification' : category.subcategory,
      department_id: department.department_id,
      department_name: department.department_name,
      assigned_officer: department.head_officer,
      taluka: resolvedTaluka,
      locality: draft.locality,
      urgency: policyGate.is_sensitive ? 'critical' : draft.urgency,
      sentiment: draft.sentiment,
      confidence: draft.confidence,
      citizen_display_name: displayName,
      citizen_contact_masked: policyGate.identity_hidden
        ? 'HIDDEN-BY-POLICY'
        : this.maskContact(draft.citizen_contact),
      is_sensitive: policyGate.is_sensitive,
      identity_hidden: policyGate.identity_hidden,
      root_incident_id: rootIncidentId,
      duplicate_similarity: dupCheck.isDuplicate ? dupCheck.similarity : undefined,
      policy_gate: policyGate,
      rag_evidence: ragEvidence,
      sla_prediction: slaPrediction,
      trace_id: traceId,
      resolution_note:
        status === 'auto_resolved'
          ? `Work order dispatched to ${category.default_assignee} under routine policy (${category.category_id}). Repair is pending confirmation — use Confirm Fixed or Reopen anytime.`
          : undefined,
      dispute_count: 0,
      embedding: opts.embedding,
      citizen_access_hash: trackingCode ? hashTrackingCode(trackingCode) : undefined,
    };

    this.db.tickets.unshift(ticket);

    // Stage 6: Real-World Actions (Webhook + Notification + Audit Log)
    const webhookEvent: WebhookEvent = {
      event_id: `WH-${this.db.sequence}`,
      ticket_ref: refNumber,
      department_id: department.department_id,
      endpoint: department.webhook_endpoint,
      timestamp: opts.createdAtIso,
      status_code: 202,
      event_type:
        status === 'human_review_hold'
          ? 'confidential.human_review_required'
          : status === 'auto_resolved'
            ? 'ticket.auto_resolved_dispatch'
            : dupCheck.isDuplicate
              ? 'incident.duplicate_linked'
              : 'ticket.assigned',
      payload: {
        ticket_ref: refNumber,
        department_id: department.department_id,
        taluka: draft.taluka,
        category_id: category.category_id,
        root_incident_id: rootIncidentId ?? null,
        masked_citizen_id: policyGate.masked_citizen_id,
        priority: ticket.urgency,
        sla_risk: slaPrediction.risk_level,
      },
    };
    this.db.webhooks.unshift(webhookEvent);

    const defaultAck =
      draft.language === 'mr'
        ? status === 'auto_resolved'
          ? `तुमची तक्रार ${refNumber} (${department.department_name}) स्वीकारली आहे आणि दुरुस्तीचे काम विभागाकडे पाठवले आहे. काम पूर्ण झाल्याची खात्री होईपर्यंत तुम्ही पुन्हा तक्रार उघडू शकता.`
          : `तुमची तक्रार ${refNumber} ${department.department_name} कडे अधिकारी तपासणीसाठी सुपूर्द करण्यात आली आहे. ${policyGate.identity_hidden ? 'तुमची ओळख पूर्णपणे गुप्त ठेवली आहे.' : ''}`
        : draft.language === 'hi'
          ? status === 'auto_resolved'
            ? `आपकी शिकायत ${refNumber} (${department.department_name}) दर्ज कर ली गई है और कार्य आदेश संबंधित टीम को भेज दिया गया है। मरम्मत न होने पर आप इसे दोबारा खोल सकते हैं।`
            : `आपकी शिकायत ${refNumber} ${department.department_name} को वरिष्ठ अधिकारी की समीक्षा के लिए भेजी गई है। ${policyGate.identity_hidden ? 'आपकी पहचान पूरी तरह गोपनीय रखी गई है।' : ''}`
          : status === 'auto_resolved'
            ? `Grievance ${refNumber} has been dispatched to ${department.department_name} (work order sent — awaiting repair confirmation). Use your tracking code anytime to confirm or reopen.`
            : `Grievance ${refNumber} has been routed to ${department.department_name} (${status === 'human_review_hold' ? 'under officer review' : status.replace(/_/g, ' ')}). Expected response: ${category.sla_days} day(s).`;

    const waNotification: NotificationEvent = {
      notification_id: `NTF-WA-${this.db.sequence}`,
      ticket_ref: refNumber,
      channel: 'whatsapp',
      recipient: ticket.citizen_contact_masked,
      language: draft.language,
      timestamp: opts.createdAtIso,
      message: opts.customAckMessage || defaultAck,
      status: 'delivered',
    };

    const emailNotification: NotificationEvent = {
      notification_id: `NTF-EM-${this.db.sequence}`,
      ticket_ref: refNumber,
      channel: 'email',
      recipient: department.contact_email,
      language: 'en',
      timestamp: opts.createdAtIso,
      message: `[${status.toUpperCase()}] ${refNumber} assigned in ${draft.taluka} — ${ticket.ai_summary}`,
      status: 'delivered',
    };

    this.db.notifications.unshift(waNotification, emailNotification);

    this.db.audit_logs.unshift({
      audit_id: `AUD-${this.db.sequence}-1`,
      ticket_ref: refNumber,
      actor: 'AI_SYSTEM',
      actor_name: 'JanSetu Orchestrator',
      model: opts.modelName,
      confidence: draft.confidence,
      timestamp: opts.createdAtIso,
      action:
        status === 'human_review_hold'
          ? 'policy_hold_human_review'
          : status === 'auto_resolved'
            ? 'auto_resolve_dispatch'
            : 'department_assigned',
      reasoning: policyGate.reasons.join(' '),
      metadata: {
        category_id: category.category_id,
        department_id: department.department_id,
        rag_top_case: ragEvidence[0]?.case_id ?? null,
        root_incident_id: rootIncidentId ?? null,
        sla_risk: slaPrediction.risk_level,
      },
    });

    addSpan({
      name: '6. Action Execution & Audit Logger',
      stage: 'action',
      duration_ms: 112,
      status: 'ok',
      model: 'mock-webhook-dispatcher',
      input_summary: `Dispatching to ${department.webhook_endpoint} + WhatsApp/Email outbox.`,
      output_summary: `HTTP 202 logged (${webhookEvent.event_id}), 2 notifications delivered, immutable AI audit entry written.`,
    });

    const trace: PipelineTrace = {
      trace_id: traceId,
      ticket_ref: refNumber,
      created_at: opts.createdAtIso,
      total_duration_ms: offsetMs,
      langfuse_url: `#trace-${traceId}`,
      langfuse_synced: false,
      spans,
    };
    this.db.traces.unshift(trace);

    return { ticket, trace, trackingCode };
  }

  public getTicket(refNumber: string): Ticket | undefined {
    return this.db.tickets.find((t) => t.ref_number.toLowerCase() === refNumber.trim().toLowerCase());
  }

  public verifyCitizenOwnership(refNumber: string, trackingCode: string): Ticket | null {
    const ticket = this.getTicket(refNumber);
    if (!ticket) return null;
    if (!verifyTrackingCode(trackingCode, ticket.citizen_access_hash)) return null;
    return ticket;
  }

  public trackCitizenTicket(refNumber: string, trackingCode: string): CitizenTicketView | null {
    const ticket = this.verifyCitizenOwnership(refNumber, trackingCode);
    if (!ticket) return null;
    return this.toCitizenTicketView(ticket);
  }

  public recordOfficerOrCitizenAction(params: {
    refNumber: string;
    actor: 'HUMAN_OFFICER' | 'CITIZEN';
    actorName: string;
    nextStatus: Ticket['status'];
    summary: string;
    note?: string;
    isDispute?: boolean;
    isConfirm?: boolean;
  }): Ticket {
    const ticket = this.getTicket(params.refNumber);
    if (!ticket) {
      throw new Error(`Ticket ${params.refNumber} not found.`);
    }
    const nowIso = new Date().toISOString();
    ticket.status = params.nextStatus;
    ticket.updated_at = nowIso;

    if (params.isDispute) {
      ticket.dispute_count += 1;
      ticket.dispute_reason = params.note;
      ticket.citizen_confirmed = false;
      const cat = this.categories.find((c) => c.category_id === ticket.category_id) ?? this.categories[0];
      ticket.sla_prediction = predictSlaRisk({
        category: cat,
        taluka: ticket.taluka,
        elapsedHours: ticket.sla_prediction.elapsed_hours + 2,
        history: this.history,
        duplicateClusterSize: ticket.root_incident_id
          ? this.db.incident_groups.find((g) => g.incident_id === ticket.root_incident_id)?.ticket_refs.length ?? 1
          : 1,
        isDisputed: true,
      });
    } else if (params.isConfirm) {
      ticket.citizen_confirmed = true;
    } else if (params.nextStatus === 'resolved' && params.note) {
      ticket.resolution_note = params.note;
    }

    const dept = this.departments.find((d) => d.department_id === ticket.department_id) ?? this.departments[0];

    const auditId = `AUD-${Date.now().toString(36).toUpperCase()}`;
    this.db.audit_logs.unshift({
      audit_id: auditId,
      ticket_ref: ticket.ref_number,
      actor: params.actor,
      actor_name: params.actorName,
      timestamp: nowIso,
      action: params.isDispute
        ? 'citizen_dispute_reopened'
        : params.isConfirm
          ? 'citizen_resolution_confirmed'
          : `officer_${params.nextStatus}`,
      reasoning: params.summary,
    });

    const trace = this.db.traces.find((tr) => tr.trace_id === ticket.trace_id);
    if (trace) {
      trace.spans.push({
        span_id: `SPN-ACT-${Date.now().toString(36)}`,
        name: params.isDispute
          ? 'Citizen Dispute & Auto-Reopen'
          : params.isConfirm
            ? 'Citizen Confirmation'
            : 'Officer Action',
        stage: 'dispute',
        started_at: nowIso,
        duration_ms: 45,
        status: params.isDispute ? 'blocked' : 'ok',
        input_summary: `${params.actor} (${params.actorName}) requested ${params.nextStatus}.`,
        output_summary: params.summary,
      });
    }

    const webhookIds: string[] = [];
    const notificationIds: string[] = [];
    if (params.isDispute || params.nextStatus === 'escalated' || params.nextStatus === 'resolved') {
      const eventId = `WH-${Date.now().toString(36).toUpperCase()}`;
      const notificationId = `NTF-${Date.now().toString(36).toUpperCase()}`;
      webhookIds.push(eventId);
      notificationIds.push(notificationId);
      this.db.webhooks.unshift({
        event_id: eventId,
        ticket_ref: ticket.ref_number,
        department_id: dept.department_id,
        endpoint: dept.webhook_endpoint,
        timestamp: nowIso,
        status_code: 200,
        event_type: params.isDispute ? 'ticket.disputed_reopened' : `ticket.${params.nextStatus}`,
        payload: {
          ticket_ref: ticket.ref_number,
          actor: params.actor,
          status: params.nextStatus,
          note: params.note ?? params.summary,
        },
      });
      this.db.notifications.unshift({
        notification_id: notificationId,
        ticket_ref: ticket.ref_number,
        channel: params.isDispute ? 'email' : 'whatsapp',
        recipient: params.isDispute ? dept.contact_email : ticket.citizen_contact_masked,
        language: ticket.language,
        timestamp: nowIso,
        message: params.isDispute
          ? `[REOPENED DISPUTE] ${ticket.ref_number} disputed by citizen and returned for urgent human review: ${params.note}`
          : `Update on ${ticket.ref_number}: Status is now ${ticket.status.replace(/_/g, ' ')}. ${params.note ?? ''}`,
        status: 'delivered',
      });
    }

    void this.persist({
      delta: {
        ticketRefs: [ticket.ref_number],
        auditIds: [auditId],
        traceIds: trace ? [trace.trace_id] : [],
        webhookIds,
        notificationIds,
      },
    });
    return ticket;
  }

  public getMetrics(): OverviewMetrics {
    const tickets = this.db.tickets;
    return {
      total_tickets: tickets.length,
      open_count: tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length,
      human_review_count: tickets.filter((t) => t.status === 'human_review_hold').length,
      auto_resolved_count: tickets.filter((t) => t.status === 'auto_resolved').length,
      disputed_count: tickets.filter((t) => t.status === 'disputed').length,
      sla_alert_count: tickets.filter(
        (t) =>
          t.status !== 'resolved' &&
          t.status !== 'auto_resolved' &&
          (t.sla_prediction.risk_level === 'breach_likely' || t.sla_prediction.risk_level === 'at_risk'),
      ).length,
      duplicate_group_count: this.db.incident_groups.length,
      total_historical_cases: this.history.length,
      total_categories: this.categories.length,
      total_departments: this.departments.length,
      total_talukas: TALUKAS.length,
    };
  }

  public getPublicBootstrap(): PublicBootstrapPayload {
    return {
      categories: this.categories.map((c) => ({
        category_id: c.category_id,
        category_name: c.category_name,
        subcategory: c.subcategory,
        is_sensitive: c.is_sensitive,
        identity_hidden: c.identity_hidden,
        sla_days: c.sla_days,
      })),
      departments: this.departments.map((d) => ({
        department_id: d.department_id,
        department_name: d.department_name,
        talukas_covered: d.talukas_covered,
      })),
      talukas: TALUKAS,
      demo_scenarios: DEMO_SCENARIOS,
      gemini_configured: isGeminiConfigured(),
      officer_auth: this.getOfficerAuthStatus(),
    };
  }

  public getAppState(): AppStatePayload {
    return {
      tickets: this.db.tickets.map((t) => this.sanitizeTicketForOfficer(t)),
      incident_groups: this.db.incident_groups,
      audit_logs: this.db.audit_logs,
      traces: this.db.traces,
      webhooks: this.db.webhooks,
      notifications: this.db.notifications,
      categories: this.categories,
      departments: this.departments,
      talukas: TALUKAS,
      metrics: this.getMetrics(),
      demo_scenarios: DEMO_SCENARIOS,
      langfuse_configured: this.getLangfuseConfigStatus().configured,
      langfuse_config_issue: this.getLangfuseConfigStatus().issue,
      gemini_configured: isGeminiConfigured(),
    };
  }

  public async resetDemoState(): Promise<AppStatePayload> {
    const preservedAuth = this.db.officer_auth ?? null;
    const preservedSessions = this.db.officer_sessions ?? [];
    if (this.pgDb) {
      this.seedDemoRecords();
      this.db.officer_auth = preservedAuth;
      this.db.officer_sessions = preservedSessions;
      await this.persist({ replaceAll: true });
      return this.getAppState();
    }
    this.seedDemoRecords();
    this.db.officer_auth = preservedAuth;
    this.db.officer_sessions = preservedSessions;
    fs.writeFileSync(DB_FILE, JSON.stringify(this.db, null, 2), 'utf-8');
    return this.getAppState();
  }
}
