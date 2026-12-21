export type SectionId =
  | 'command'
  | 'agents'
  | 'workflows'
  | 'approvals'
  | 'email'
  | 'documents'
  | 'data-lab'
  | 'memory'
  | 'monitoring'
  | 'audit'
  | 'connections'
  | 'settings';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: 'admin' | 'operator' | 'viewer';
  created_at?: string;
}

export interface ProviderInfo {
  provider: string;
  display_name: string;
  category: 'llm' | 'integration';
  env_var_name: string;
  configured: boolean;
  key_source: 'database' | 'env' | 'none';
  key_hint: string;
  selected_model: string;
  supported_models: string[];
  is_active_default: boolean;
  connection_status: 'connected' | 'testing' | 'not_configured' | 'untested' | 'auth_failed' | 'rate_limited' | 'unavailable';
  last_tested_at: string | null;
  last_latency_ms: number | null;
  last_error: string | null;
  last_model_verified: string | null;
  extra_config?: {
    host?: string;
    port?: number;
    username?: string;
    from_email?: string;
    use_tls?: boolean;
  } | null;
}

export interface WorkflowStep {
  id: number;
  step_key: string;
  order_index: number;
  agent_name: string;
  title: string;
  description: string;
  tool_name: string | null;
  depends_on: string[];
  parallel_group: string | null;
  requires_approval: boolean;
  status: 'pending' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'skipped' | 'cancelled';
  input_data: Record<string, unknown> | null;
  output_data: Record<string, unknown> | null;
  error_message: string | null;
  duration_ms: number | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface TaskEvent {
  id: number | null;
  workflow_id: string;
  event_type: string;
  agent_name: string | null;
  step_key: string | null;
  level: string;
  message: string;
  payload: Record<string, unknown> | null;
  timestamp: string | null;
}

export interface WorkflowItem {
  id: string;
  title: string;
  instruction: string;
  status: 'queued' | 'planning' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  provider: string | null;
  model: string | null;
  is_dev_mode: boolean;
  attached_document_ids: string[];
  plan_json: { goal?: string; reasoning?: string; steps?: unknown[] } | null;
  final_output: string | null;
  error_message: string | null;
  total_prompt_tokens: number | null;
  total_completion_tokens: number | null;
  total_tokens: number | null;
  provider_latency_ms: number | null;
  duration_ms: number | null;
  retry_count: number;
  created_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps?: WorkflowStep[];
  events?: TaskEvent[];
}

export interface AgentInfo {
  name: string;
  display_name: string;
  role: string;
  color: string;
  description: string;
  capabilities: string[];
  connections: string[];
  current_status: 'active' | 'idle';
  active_tasks: number;
  metrics: {
    total_steps: number;
    completed_steps: number;
    failed_steps: number;
    avg_duration_ms: number | null;
  };
  recent_history: Array<{
    workflow_id: string;
    title: string;
    status: string;
    tool_name: string | null;
    duration_ms: number | null;
    completed_at: string | null;
  }>;
}

export interface DocumentItem {
  id: string;
  filename: string;
  file_type: string;
  file_size_bytes: number;
  page_count: number | null;
  row_count: number | null;
  column_count: number | null;
  columns: string[] | null;
  chunk_count: number;
  index_method: string;
  summary: string | null;
  created_at: string | null;
}

export interface DataProfile {
  document_id: string;
  filename: string;
  row_count: number;
  column_count: number;
  columns: string[];
  dtypes: Record<string, string>;
  missing_values: Record<string, number>;
  duplicate_rows: number;
  numeric_stats: Record<string, { count: number; mean: number; median: number; std: number; min: number; max: number; sum: number }>;
  top_rankings: Array<{ dimension: string; label: string; metric: string; value: number }>;
  correlations: Array<{ a: string; b: string; r: number }>;
  anomalies?: Array<{ column: string; row_index: number; value: number; lower_bound: number; upper_bound: number; direction: 'high' | 'low' }>;
  trend_series?: Array<{ period: string; metric: string; value: number }>;
  sample_rows: Array<Record<string, unknown>>;
}

export interface EmailConnectionStatus {
  oauth_app_configured: boolean;
  gmail_connected: boolean;
  gmail_email: string | null;
  gmail_last_verified_at: string | null;
  gmail_last_error: string | null;
  smtp_configured: boolean;
  smtp_email: string | null;
  smtp_host: string | null;
  active_provider: 'gmail_oauth' | 'smtp' | null;
  connected_email: string | null;
  redirect_uri: string;
}

export interface EmailRecordItem {
  id: string;
  workflow_id: string | null;
  approval_id: string | null;
  provider_used: string | null;
  sender_email: string | null;
  recipient_email: string;
  is_external_recipient: boolean;
  subject: string;
  body: string;
  attachment_report_ids: string[];
  attachment_document_ids: string[];
  status: 'draft' | 'pending_approval' | 'sent' | 'failed' | 'rejected';
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string | null;
  sent_at: string | null;
}

export interface ReportItem {
  id: string;
  workflow_id: string | null;
  document_id: string | null;
  title: string;
  format: string;
  download_url: string;
  created_at: string | null;
}

export interface WorkflowTemplateItem {
  id: string;
  name: string;
  category: string;
  description: string;
  instruction_template: string;
  default_agents: string[];
  requires_document: boolean;
  requires_approval: boolean;
  is_builtin: boolean;
}

export interface ApprovalItem {
  id: string;
  workflow_id: string | null;
  step_key: string | null;
  action_type: string;
  title: string;
  description: string;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  requested_by_agent: string;
  payload: Record<string, unknown> | null;
  status: 'pending' | 'approved' | 'rejected';
  review_note: string | null;
  created_at: string | null;
  reviewed_at: string | null;
}

export interface MemoryItem {
  id: string;
  memory_type: 'conversation' | 'task' | 'preference';
  title: string;
  content: string;
  tags: string[];
  workflow_id: string | null;
  user_approved: boolean;
  created_at: string | null;
}

export interface AuditRecord {
  id: number;
  workflow_id: string | null;
  actor_email: string | null;
  actor_role: string | null;
  agent_name: string | null;
  tool_name: string;
  action: string;
  status: string;
  risk_level: string;
  duration_ms: number | null;
  input_summary: Record<string, unknown> | null;
  output_summary: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string | null;
}

export interface MonitoringMetrics {
  total_executions: number;
  successful_executions: number;
  failed_executions: number;
  cancelled_executions: number;
  awaiting_approval: number;
  active_executions: number;
  avg_execution_duration_ms: number | null;
  total_real_llm_requests: number;
  avg_provider_latency_ms: number | null;
  prompt_tokens_total: number | null;
  completion_tokens_total: number | null;
  total_tokens_reported: number | null;
  tool_invocations: number;
  tool_success_rate_pct: number | null;
  email_stats?: { draft: number; pending_approval: number; sent: number; failed: number };
  provider_breakdown: Array<{ provider: string; requests: number; success_count: number; avg_latency_ms: number | null; total_tokens: number | null }>;
  agent_breakdown: Array<{ agent_name: string; total_steps: number; completed_steps: number; failed_steps: number; avg_duration_ms: number | null }>;
  recent_history: Array<{
    id: string;
    title: string;
    status: string;
    provider: string | null;
    model: string | null;
    is_dev_mode: boolean;
    duration_ms: number | null;
    provider_latency_ms: number | null;
    total_tokens: number | null;
    created_at: string | null;
  }>;
}
