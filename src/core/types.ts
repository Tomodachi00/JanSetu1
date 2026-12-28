export type SupportedLanguage = 'en' | 'hi' | 'mr';

export type UrgencyLevel = 'low' | 'medium' | 'high' | 'critical';

export type SentimentLabel = 'calm' | 'frustrated' | 'urgent' | 'distressed';

export type TicketStatus =
  | 'draft'
  | 'open'
  | 'auto_resolved'
  | 'human_review_hold'
  | 'in_progress'
  | 'escalated'
  | 'resolved'
  | 'disputed';

export type SlaRiskLevel = 'nominal' | 'at_risk' | 'breach_likely';

export interface GrievanceCategory {
  category_id: string;
  category_name: string;
  subcategory: string;
  department_id: string;
  default_assignee: string;
  sla_days: number;
  is_sensitive: boolean;
  identity_hidden: boolean;
  auto_resolve_allowed: boolean;
  description: string;
}

export interface Department {
  department_id: string;
  department_name: string;
  head_officer: string;
  talukas_covered: string[];
  contact_email: string;
  whatsapp_number: string;
  webhook_endpoint: string;
  escalation_tier: string;
}

export interface HistoricalGrievance {
  case_id: string;
  category_id: string;
  department_id: string;
  taluka: string;
  language: SupportedLanguage;
  complaint_text: string;
  resolution_summary: string;
  submitted_at: string;
  resolved_at: string;
  resolution_hours: number;
  status: 'resolved' | 'escalated' | 'reopened';
  satisfaction_score: number;
  citizen_feedback: string;
}

export interface DraftComplaint {
  draft_id: string;
  language: SupportedLanguage;
  raw_text: string;
  transcript?: string;
  input_mode: 'text' | 'voice';
  category_id: string;
  category_name: string;
  subcategory: string;
  description: string;
  taluka: string;
  locality: string;
  urgency: UrgencyLevel;
  sentiment: SentimentLabel;
  confidence: number;
  missing_details: string[];
  follow_up_question?: string;
  ai_summary: string;
  citizen_name?: string;
  citizen_contact?: string;
  category_unknown?: boolean;
  taluka_unknown?: boolean;
}

export interface RagEvidence {
  case_id: string;
  category_id: string;
  taluka: string;
  similarity: number;
  resolution_hours: number;
  resolution_summary: string;
  complaint_excerpt: string;
  status: string;
  source: 'hybrid_embedding' | 'tfidf_vector';
}

export interface PolicyGateResult {
  allowed_auto_action: boolean;
  action: 'auto_resolve' | 'human_review_hold' | 'standard_route';
  is_sensitive: boolean;
  identity_hidden: boolean;
  masked_citizen_id: string;
  confidence_threshold: number;
  confidence_actual: number;
  reasons: string[];
  policy_source: string;
}

export interface SlaPrediction {
  sla_days: number;
  sla_hours: number;
  elapsed_hours: number;
  historical_avg_hours: number;
  historical_p90_hours: number;
  remaining_hours: number;
  predicted_total_hours: number;
  risk_level: SlaRiskLevel;
  alert_message: string;
}

export interface IncidentGroup {
  incident_id: string;
  title: string;
  category_id: string;
  department_id: string;
  taluka: string;
  window_hours: number;
  created_at: string;
  updated_at: string;
  ticket_refs: string[];
  status: 'active' | 'escalated' | 'resolved';
  severity: 'medium' | 'high' | 'critical';
  root_cause_note: string;
}

export interface Ticket {
  ref_number: string;
  created_at: string;
  updated_at: string;
  status: TicketStatus;
  language: SupportedLanguage;
  input_mode: 'text' | 'voice';
  raw_text: string;
  description: string;
  ai_summary: string;
  category_id: string;
  category_name: string;
  subcategory: string;
  department_id: string;
  department_name: string;
  assigned_officer: string;
  taluka: string;
  locality: string;
  urgency: UrgencyLevel;
  sentiment: SentimentLabel;
  confidence: number;
  citizen_display_name: string;
  citizen_contact_masked: string;
  is_sensitive: boolean;
  identity_hidden: boolean;
  root_incident_id?: string;
  duplicate_similarity?: number;
  policy_gate: PolicyGateResult;
  rag_evidence: RagEvidence[];
  sla_prediction: SlaPrediction;
  trace_id: string;
  resolution_note?: string;
  dispute_reason?: string;
  dispute_count: number;
  citizen_confirmed?: boolean;
  embedding?: number[];
  /** SHA-256 hash of citizen's private tracking code. Stripped before API responses. */
  citizen_access_hash?: string;
}

export interface AuditLogEntry {
  audit_id: string;
  ticket_ref: string;
  actor: 'AI_SYSTEM' | 'HUMAN_OFFICER' | 'CITIZEN';
  actor_name: string;
  model?: string;
  confidence?: number;
  timestamp: string;
  action: string;
  reasoning: string;
  metadata?: Record<string, unknown>;
}

export interface TraceSpan {
  span_id: string;
  name: string;
  stage: 'intake' | 'rag' | 'duplicate' | 'policy' | 'sla' | 'action' | 'dispute';
  started_at: string;
  duration_ms: number;
  status: 'ok' | 'warning' | 'blocked';
  model?: string;
  input_summary: string;
  output_summary: string;
  metadata?: Record<string, unknown>;
}

export interface PipelineTrace {
  trace_id: string;
  ticket_ref: string;
  created_at: string;
  total_duration_ms: number;
  langfuse_url: string;
  langfuse_synced: boolean;
  langfuse_error?: string;
  langfuse_last_attempt_at?: string;
  spans: TraceSpan[];
}

export interface WebhookEvent {
  event_id: string;
  ticket_ref: string;
  department_id: string;
  endpoint: string;
  timestamp: string;
  status_code: number;
  event_type: string;
  payload: Record<string, unknown>;
}

export interface NotificationEvent {
  notification_id: string;
  ticket_ref: string;
  channel: 'whatsapp' | 'email' | 'sms';
  recipient: string;
  language: SupportedLanguage;
  timestamp: string;
  message: string;
  status: 'delivered' | 'queued';
}

export interface DemoScenario {
  id: string;
  label: string;
  subtitle: string;
  language: SupportedLanguage;
  text: string;
  citizen_name: string;
  citizen_contact: string;
  expected_outcome: string;
}

export interface OverviewMetrics {
  total_tickets: number;
  open_count: number;
  human_review_count: number;
  auto_resolved_count: number;
  disputed_count: number;
  sla_alert_count: number;
  duplicate_group_count: number;
  total_historical_cases: number;
  total_categories: number;
  total_departments: number;
  total_talukas: number;
}

export interface DatasetBundle {
  categories: GrievanceCategory[];
  departments: Department[];
  history: HistoricalGrievance[];
}

export interface AppStatePayload {
  tickets: Ticket[];
  incident_groups: IncidentGroup[];
  audit_logs: AuditLogEntry[];
  traces: PipelineTrace[];
  webhooks: WebhookEvent[];
  notifications: NotificationEvent[];
  categories: GrievanceCategory[];
  departments: Department[];
  talukas: string[];
  metrics: OverviewMetrics;
  demo_scenarios: DemoScenario[];
  langfuse_configured: boolean;
  langfuse_config_issue?: string;
  gemini_configured: boolean;
}

export interface CitizenTicketView {
  ref_number: string;
  created_at: string;
  updated_at: string;
  status: TicketStatus;
  language: SupportedLanguage;
  description: string;
  category_name: string;
  subcategory: string;
  department_name: string;
  taluka: string;
  locality: string;
  citizen_display_name: string;
  is_sensitive: boolean;
  identity_hidden: boolean;
  sla_days: number;
  resolution_note?: string;
  dispute_reason?: string;
  citizen_confirmed?: boolean;
}

export interface PublicDepartmentInfo {
  department_id: string;
  department_name: string;
  talukas_covered: string[];
}

export interface PublicBootstrapPayload {
  categories: Array<
    Pick<
      GrievanceCategory,
      'category_id' | 'category_name' | 'subcategory' | 'is_sensitive' | 'identity_hidden' | 'sla_days'
    >
  >;
  departments: PublicDepartmentInfo[];
  talukas: string[];
  demo_scenarios: DemoScenario[];
  gemini_configured: boolean;
  officer_auth: {
    needs_setup: boolean;
    env_configured: boolean;
  };
}
