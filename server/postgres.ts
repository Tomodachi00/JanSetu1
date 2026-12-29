import { Pool, type PoolConfig } from 'pg';
import type {
  AuditLogEntry,
  IncidentGroup,
  NotificationEvent,
  PipelineTrace,
  Ticket,
  WebhookEvent,
} from '../src/core/types.ts';

import type { OfficerCredentialRecord, OfficerSessionRecord } from './auth.ts';

export interface DatabaseState {
  sequence: number;
  incident_sequence: number;
  tickets: Ticket[];
  incident_groups: IncidentGroup[];
  audit_logs: AuditLogEntry[];
  traces: PipelineTrace[];
  webhooks: WebhookEvent[];
  notifications: NotificationEvent[];
  officer_auth?: OfficerCredentialRecord | null;
  officer_sessions?: OfficerSessionRecord[];
}

function resolveSslConfig(connectionString: string): PoolConfig['ssl'] {
  if (process.env.DATABASE_SSL?.trim().toLowerCase() === 'false') {
    return false;
  }
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable' || host === 'localhost' || host === '127.0.0.1') {
      return false;
    }
  } catch {
    // Fall through to TLS default for managed cloud Postgres URLs
  }
  return { rejectUnauthorized: false };
}

function safeIso(value?: string): string {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
}

export class PostgresDatabase {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      ssl: resolveSslConfig(connectionString),
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  public async initSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sequence INTEGER NOT NULL,
        incident_sequence INTEGER NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tickets (
        ref_number TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        category_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        taluka TEXT NOT NULL,
        is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
        root_incident_id TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incident_groups (
        incident_id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL,
        taluka TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        actor TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS traces (
        trace_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        langfuse_synced BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        event_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        department_id TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        notification_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        channel TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS officer_auth (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS officer_sessions (
        token_hash TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'officer',
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets (status);
      CREATE INDEX IF NOT EXISTS idx_tickets_taluka ON tickets (taluka);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_ticket_ref ON audit_logs (ticket_ref);
      CREATE INDEX IF NOT EXISTS idx_traces_ticket_ref ON traces (ticket_ref);
      CREATE INDEX IF NOT EXISTS idx_notifications_ticket_ref ON notifications (ticket_ref);
      CREATE INDEX IF NOT EXISTS idx_officer_sessions_expires_at ON officer_sessions (expires_at);
    `);
  }

  public async loadState(): Promise<DatabaseState | null> {
    const metaRes = await this.pool.query<{ sequence: number; incident_sequence: number }>(
      'SELECT sequence, incident_sequence FROM app_meta WHERE id = 1',
    );
    const ticketsRes = await this.pool.query<{ data: Ticket }>(
      'SELECT data FROM tickets ORDER BY created_at DESC',
    );

    if (metaRes.rowCount === 0 || ticketsRes.rows.length === 0) {
      return null;
    }

    const [groupsRes, auditsRes, tracesRes, webhooksRes, notificationsRes, authRes, sessionsRes] =
      await Promise.all([
        this.pool.query<{ data: IncidentGroup }>(
          'SELECT data FROM incident_groups ORDER BY updated_at DESC',
        ),
        this.pool.query<{ data: AuditLogEntry }>(
          'SELECT data FROM audit_logs ORDER BY timestamp DESC',
        ),
        this.pool.query<{ data: PipelineTrace }>(
          'SELECT data FROM traces ORDER BY created_at DESC',
        ),
        this.pool.query<{ data: WebhookEvent }>(
          'SELECT data FROM webhooks ORDER BY timestamp DESC',
        ),
        this.pool.query<{ data: NotificationEvent }>(
          'SELECT data FROM notifications ORDER BY timestamp DESC',
        ),
        this.pool.query<{ email: string; password_hash: string; created_at: string }>(
          'SELECT email, password_hash, created_at FROM officer_auth WHERE id = 1',
        ),
        this.pool.query<{
          token_hash: string;
          email: string;
          role: string;
          expires_at: string;
          created_at: string;
        }>(
          'SELECT token_hash, email, role, expires_at, created_at FROM officer_sessions WHERE expires_at > NOW()',
        ),
      ]);

    const authRow = authRes.rows[0];
    return {
      sequence: Number(metaRes.rows[0].sequence),
      incident_sequence: Number(metaRes.rows[0].incident_sequence),
      tickets: ticketsRes.rows.map((r) => r.data),
      incident_groups: groupsRes.rows.map((r) => r.data),
      audit_logs: auditsRes.rows.map((r) => r.data),
      traces: tracesRes.rows.map((r) => r.data),
      webhooks: webhooksRes.rows.map((r) => r.data),
      notifications: notificationsRes.rows.map((r) => r.data),
      officer_auth: authRow
        ? {
            email: authRow.email,
            password_hash: authRow.password_hash,
            created_at: new Date(authRow.created_at).toISOString(),
          }
        : null,
      officer_sessions: sessionsRes.rows.map((r) => ({
        token_hash: r.token_hash,
        email: r.email,
        role: 'officer',
        expires_at: new Date(r.expires_at).toISOString(),
        created_at: new Date(r.created_at).toISOString(),
      })),
    };
  }

  public async saveState(state: DatabaseState, options?: { replaceAll?: boolean }): Promise<void> {
    await this.saveDelta(
      state,
      {
        includeMeta: true,
        includeOfficerAuth: Boolean(state.officer_auth),
        ticketRefs: state.tickets.map((t) => t.ref_number),
        incidentIds: state.incident_groups.map((g) => g.incident_id),
        auditIds: state.audit_logs.map((a) => a.audit_id),
        traceIds: state.traces.map((t) => t.trace_id),
        webhookIds: state.webhooks.map((w) => w.event_id),
        notificationIds: state.notifications.map((n) => n.notification_id),
      },
      options,
    );
  }

  public async saveDelta(
    state: DatabaseState,
    delta: {
      includeMeta?: boolean;
      includeOfficerAuth?: boolean;
      ticketRefs?: string[];
      incidentIds?: string[];
      auditIds?: string[];
      traceIds?: string[];
      webhookIds?: string[];
      notificationIds?: string[];
    },
    options?: { replaceAll?: boolean },
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      if (options?.replaceAll) {
        // Note: officer_auth is intentionally preserved across demo resets
        await client.query(
          'TRUNCATE TABLE notifications, webhooks, traces, audit_logs, incident_groups, tickets, app_meta',
        );
      }

      if (delta.includeMeta) {
        await client.query(
          `INSERT INTO app_meta (id, sequence, incident_sequence, updated_at)
           VALUES (1, $1, $2, NOW())
           ON CONFLICT (id) DO UPDATE SET
             sequence = EXCLUDED.sequence,
             incident_sequence = EXCLUDED.incident_sequence,
             updated_at = NOW()`,
          [state.sequence, state.incident_sequence],
        );
      }

      if (delta.includeOfficerAuth && state.officer_auth) {
        await client.query(
          `INSERT INTO officer_auth (id, email, password_hash, created_at)
           VALUES (1, $1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET
             email = EXCLUDED.email,
             password_hash = EXCLUDED.password_hash`,
          [
            state.officer_auth.email,
            state.officer_auth.password_hash,
            safeIso(state.officer_auth.created_at),
          ],
        );
      }

      const ticketSet = new Set(delta.ticketRefs ?? []);
      const incidentSet = new Set(delta.incidentIds ?? []);
      const auditSet = new Set(delta.auditIds ?? []);
      const traceSet = new Set(delta.traceIds ?? []);
      const webhookSet = new Set(delta.webhookIds ?? []);
      const notificationSet = new Set(delta.notificationIds ?? []);

      for (const ticket of state.tickets) {
        if (!ticketSet.has(ticket.ref_number)) continue;
        await client.query(
          `INSERT INTO tickets (
             ref_number, status, category_id, department_id, taluka,
             is_sensitive, root_incident_id, created_at, updated_at, data
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
           ON CONFLICT (ref_number) DO UPDATE SET
             status = EXCLUDED.status,
             category_id = EXCLUDED.category_id,
             department_id = EXCLUDED.department_id,
             taluka = EXCLUDED.taluka,
             is_sensitive = EXCLUDED.is_sensitive,
             root_incident_id = EXCLUDED.root_incident_id,
             updated_at = EXCLUDED.updated_at,
             data = EXCLUDED.data`,
          [
            ticket.ref_number,
            ticket.status,
            ticket.category_id,
            ticket.department_id,
            ticket.taluka,
            Boolean(ticket.is_sensitive),
            ticket.root_incident_id ?? null,
            safeIso(ticket.created_at),
            safeIso(ticket.updated_at),
            JSON.stringify(ticket),
          ],
        );
      }

      for (const group of state.incident_groups) {
        if (!incidentSet.has(group.incident_id)) continue;
        await client.query(
          `INSERT INTO incident_groups (incident_id, category_id, taluka, status, updated_at, data)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (incident_id) DO UPDATE SET
             category_id = EXCLUDED.category_id,
             taluka = EXCLUDED.taluka,
             status = EXCLUDED.status,
             updated_at = EXCLUDED.updated_at,
             data = EXCLUDED.data`,
          [
            group.incident_id,
            group.category_id,
            group.taluka,
            group.status,
            safeIso(group.updated_at),
            JSON.stringify(group),
          ],
        );
      }

      for (const audit of state.audit_logs) {
        if (!auditSet.has(audit.audit_id)) continue;
        await client.query(
          `INSERT INTO audit_logs (audit_id, ticket_ref, actor, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (audit_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             actor = EXCLUDED.actor,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            audit.audit_id,
            audit.ticket_ref,
            audit.actor,
            safeIso(audit.timestamp),
            JSON.stringify(audit),
          ],
        );
      }

      for (const trace of state.traces) {
        if (!traceSet.has(trace.trace_id)) continue;
        await client.query(
          `INSERT INTO traces (trace_id, ticket_ref, langfuse_synced, created_at, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (trace_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             langfuse_synced = EXCLUDED.langfuse_synced,
             data = EXCLUDED.data`,
          [
            trace.trace_id,
            trace.ticket_ref,
            Boolean(trace.langfuse_synced),
            safeIso(trace.created_at),
            JSON.stringify(trace),
          ],
        );
      }

      for (const wh of state.webhooks) {
        if (!webhookSet.has(wh.event_id)) continue;
        await client.query(
          `INSERT INTO webhooks (event_id, ticket_ref, department_id, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (event_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             department_id = EXCLUDED.department_id,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            wh.event_id,
            wh.ticket_ref,
            wh.department_id,
            safeIso(wh.timestamp),
            JSON.stringify(wh),
          ],
        );
      }

      for (const ntf of state.notifications) {
        if (!notificationSet.has(ntf.notification_id)) continue;
        await client.query(
          `INSERT INTO notifications (notification_id, ticket_ref, channel, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (notification_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             channel = EXCLUDED.channel,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            ntf.notification_id,
            ntf.ticket_ref,
            ntf.channel,
            safeIso(ntf.timestamp),
            JSON.stringify(ntf),
          ],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  public async upsertOfficerSession(session: OfficerSessionRecord): Promise<void> {
    await this.pool.query('DELETE FROM officer_sessions WHERE expires_at <= NOW()');
    await this.pool.query(
      `INSERT INTO officer_sessions (token_hash, email, role, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (token_hash) DO UPDATE SET
         email = EXCLUDED.email,
         role = EXCLUDED.role,
         expires_at = EXCLUDED.expires_at`,
      [
        session.token_hash,
        session.email,
        session.role,
        safeIso(session.expires_at),
        safeIso(session.created_at),
      ],
    );
  }

  public async deleteOfficerSession(tokenHash: string): Promise<void> {
    await this.pool.query('DELETE FROM officer_sessions WHERE token_hash = $1', [tokenHash]);
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}
