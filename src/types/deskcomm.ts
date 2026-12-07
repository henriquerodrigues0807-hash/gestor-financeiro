export interface DeskcommSettings {
  user_id: string;
  enabled: boolean;
  webhook_secret: string;
  default_account_id?: string;
  default_category_id?: string;
  auto_confirm_transactions: boolean;
  // MCP (Model Context Protocol) config
  mcp_enabled: boolean;
  mcp_api_key: string;
  // Outbound Webhook config (System -> Deskcomm CRM)
  outbound_webhook_url?: string;
  outbound_token?: string;
  outbound_events: {
    on_income: boolean;
    on_expense: boolean;
    on_payable_due: boolean;
    on_goal_achieved: boolean;
  };
  created_at?: string;
  updated_at?: string;
}

export interface DeskcommLog {
  id: string;
  user_id: string;
  direction: 'inbound' | 'outbound' | 'mcp';
  event: string;
  status: 'success' | 'error' | 'ignored';
  status_code: number;
  payload: any;
  response?: any;
  created_at: string;
}

export interface DeskcommNormalizedEvent {
  event_type: string;
  description: string;
  amount: number;
  amount_cents: number;
  type: 'receita' | 'despesa';
  transaction_date: string;
  payment_method: 'pix' | 'cartao_credito' | 'cartao_debito' | 'dinheiro' | 'transferencia' | 'boleto' | 'outro';
  status: 'realizado' | 'pendente';
  client_name?: string;
  client_email?: string;
  client_phone?: string;
  external_deal_id?: string;
  notes?: string;
  account_id?: string;
  category_id?: string;
}

// MCP JSON-RPC 2.0 Protocol Types
export interface McpJsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id?: string | number | null;
  result?: any;
  error?: {
    code: number;
    message: string;
    data?: any;
  };
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, {
      type: string;
      description?: string;
      enum?: string[];
    }>;
    required?: string[];
  };
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export type McpScheduleFrequency = 'daily' | 'weekly' | 'monthly' | 'once';
export type McpScheduleTargetKind = 'tool' | 'resource';

export interface McpSchedule {
  id: string;
  user_id: string;
  name: string;
  command_text?: string;
  target_kind: McpScheduleTargetKind;
  tool_name?: string;
  tool_args?: Record<string, any>;
  resource_uri?: string;
  frequency: McpScheduleFrequency;
  day_of_month?: number;
  day_of_week?: number;
  run_time: string;
  run_date?: string;
  is_active: boolean;
  next_run_at: string | null;
  last_run_at?: string | null;
  last_status?: 'success' | 'error' | null;
  last_summary?: string | null;
  last_output?: any;
  run_count: number;
  created_at: string;
  updated_at: string;
}

