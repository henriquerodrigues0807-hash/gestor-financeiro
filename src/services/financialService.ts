import {
  FinancialAccount,
  Transaction,
  PayableItem,
  Category,
  UserProfile,
  WhatsAppInstanceStatus,
  CategoryBudget,
  FinancialGoal,
  GoalContribution,
  CompraParcelada,
  Parcela
} from '../types/financial';
import { McpSchedule } from '../types/deskcomm';
import { lerTokenSalvoDoNavegador } from '../utils/authSession';

class FinancialService {
  private supabaseSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private supabaseSyncInFlight = false;
  private supabaseSyncPending = false;

  private getAuthHeader(): Record<string, string> {
    const token = lerTokenSalvoDoNavegador();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  private async fetchApi<T>(url: string, options: RequestInit = {}): Promise<T> {
    const headers = {
      'Content-Type': 'application/json',
      ...this.getAuthHeader(),
      ...(options.headers || {}),
    };

    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const errorMsg = data?.error || `Erro HTTP ${res.status}: ${res.statusText}`;
      throw new Error(errorMsg);
    }

    if (options.method && options.method.toUpperCase() !== 'GET') {
      this.scheduleSupabaseSync();
    }

    return data as T;
  }

  private scheduleSupabaseSync(): void {
    if (typeof window === 'undefined' || !lerTokenSalvoDoNavegador()) return;
    if (this.supabaseSyncTimer) clearTimeout(this.supabaseSyncTimer);
    this.supabaseSyncTimer = setTimeout(() => {
      this.supabaseSyncTimer = null;
      void this.pushCurrentDataToSupabase();
    }, 800);
  }

  private async pushCurrentDataToSupabase(): Promise<void> {
    if (this.supabaseSyncInFlight) {
      this.supabaseSyncPending = true;
      return;
    }

    const token = lerTokenSalvoDoNavegador();
    if (!token) return;

    this.supabaseSyncInFlight = true;
    try {
      const response = await fetch('/api/financial/supabase/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || `HTTP ${response.status}`);
      }

      const skipped = Object.entries<any>(result.results || {})
        .filter(([, tableResult]) => tableResult.skipped > 0)
        .map(([table, tableResult]) => `${table}:${tableResult.skipped}`);
      if (skipped.length) {
        console.warn('[Supabase sync] Alguns registros não foram enviados:', skipped.join(', '));
      }
    } catch (error) {
      console.warn('[Supabase sync] Falha ao sincronizar alterações:', error);
    } finally {
      this.supabaseSyncInFlight = false;
      if (this.supabaseSyncPending) {
        this.supabaseSyncPending = false;
        this.scheduleSupabaseSync();
      }
    }
  }

  syncToSupabase(): void {
    void this.pushCurrentDataToSupabase();
  }

  // ==========================================================================
  // ACCOUNTS
  // ==========================================================================

  async getAccounts(): Promise<FinancialAccount[]> {
    return this.fetchApi<FinancialAccount[]>('/api/financial/accounts');
  }

  async createAccount(account: Omit<FinancialAccount, 'id' | 'user_id' | 'created_at' | 'updated_at'>): Promise<FinancialAccount> {
    return this.fetchApi<FinancialAccount>('/api/financial/accounts', {
      method: 'POST',
      body: JSON.stringify(account),
    });
  }

  async updateAccount(id: string, updates: Partial<FinancialAccount>): Promise<FinancialAccount> {
    return this.fetchApi<FinancialAccount>(`/api/financial/accounts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteAccount(id: string, force = false): Promise<{ success: boolean; deactivated?: boolean; message?: string }> {
    const url = force ? `/api/financial/accounts/${id}?force=true` : `/api/financial/accounts/${id}`;
    return this.fetchApi<{ success: boolean; deactivated?: boolean; message?: string }>(
      url,
      { method: 'DELETE' }
    );
  }

  // ==========================================================================
  // CATEGORIES
  // ==========================================================================

  async getCategories(): Promise<Category[]> {
    return this.fetchApi<Category[]>('/api/financial/categories');
  }

  async createCategory(cat: Omit<Category, 'id' | 'user_id' | 'created_at' | 'updated_at'>): Promise<Category> {
    return this.fetchApi<Category>('/api/financial/categories', {
      method: 'POST',
      body: JSON.stringify(cat),
    });
  }

  async updateCategory(id: string, updates: Partial<Category>): Promise<Category> {
    return this.fetchApi<Category>(`/api/financial/categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteCategory(id: string): Promise<{ success: boolean; message?: string }> {
    return this.fetchApi<{ success: boolean; message?: string }>(`/api/financial/categories/${id}`, {
      method: 'DELETE',
    });
  }

  // ==========================================================================
  // TRANSACTIONS
  // ==========================================================================

  async getTransactions(params?: {
    month?: number;
    year?: number;
    accountId?: string;
    categoryId?: string;
    type?: string;
    status?: string;
    search?: string;
  }): Promise<Transaction[]> {
    const query = new URLSearchParams();
    if (params?.month) query.set('month', params.month.toString());
    if (params?.year) query.set('year', params.year.toString());
    if (params?.accountId) query.set('account_id', params.accountId);
    if (params?.categoryId) query.set('category_id', params.categoryId);
    if (params?.type) query.set('type', params.type);
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);

    const queryString = query.toString();
    const url = `/api/financial/transactions${queryString ? `?${queryString}` : ''}`;
    return this.fetchApi<Transaction[]>(url);
  }

  async createTransaction(tx: Omit<Transaction, 'id' | 'user_id' | 'created_at' | 'updated_at'> & { generate_installments?: boolean }): Promise<Transaction & { transactions?: Transaction[]; is_installment_group?: boolean }> {
    return this.fetchApi<Transaction & { transactions?: Transaction[]; is_installment_group?: boolean }>('/api/financial/transactions', {
      method: 'POST',
      body: JSON.stringify(tx),
    });
  }

  async updateTransaction(id: string, updates: Partial<Transaction>): Promise<Transaction> {
    return this.fetchApi<Transaction>(`/api/financial/transactions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteTransaction(id: string, deleteGroup = false): Promise<{ success: boolean; deleted_count?: number; deleted_group?: boolean; message?: string }> {
    const url = deleteGroup ? `/api/financial/transactions/${id}?delete_group=true` : `/api/financial/transactions/${id}`;
    return this.fetchApi<{ success: boolean; deleted_count?: number; deleted_group?: boolean; message?: string }>(url, {
      method: 'DELETE',
    });
  }

  async importTransactionsBatch(transactions: Array<Record<string, any>>): Promise<{
    success: boolean;
    count: number;
    transactions: Transaction[];
    message?: string;
  }> {
    return this.fetchApi<{
      success: boolean;
      count: number;
      transactions: Transaction[];
      message?: string;
    }>('/api/financial/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ transactions }),
    });
  }

  // ==========================================================================
  // PAYABLES (Contas a Pagar)
  // ==========================================================================

  async getPayables(status?: string): Promise<PayableItem[]> {
    const query = status ? `?status=${status}` : '';
    return this.fetchApi<PayableItem[]>(`/api/financial/payables${query}`);
  }

  async createPayable(item: Omit<PayableItem, 'id' | 'user_id' | 'created_at' | 'updated_at'>): Promise<PayableItem> {
    return this.fetchApi<PayableItem>('/api/financial/payables', {
      method: 'POST',
      body: JSON.stringify(item),
    });
  }

  async updatePayable(id: string, updates: Partial<PayableItem>): Promise<PayableItem> {
    return this.fetchApi<PayableItem>(`/api/financial/payables/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deletePayable(id: string): Promise<{ success: boolean }> {
    return this.fetchApi<{ success: boolean }>(`/api/financial/payables/${id}`, {
      method: 'DELETE',
    });
  }

  async payPayableItem(
    payableId: string,
    accountId: string,
    paymentDate: string,
    paymentMethod: string = 'pix'
  ): Promise<{ payable: PayableItem; transaction: Transaction }> {
    return this.fetchApi<{ payable: PayableItem; transaction: Transaction }>(
      `/api/financial/payables/${payableId}/pay`,
      {
        method: 'POST',
        body: JSON.stringify({
          account_id: accountId,
          payment_date: paymentDate,
          payment_method: paymentMethod,
        }),
      }
    );
  }

  async payPayable(
    payableId: string,
    accountId: string,
    paymentDate: string,
    paymentMethod: string = 'pix'
  ): Promise<{ payable: PayableItem; transaction: Transaction }> {
    return this.payPayableItem(payableId, accountId, paymentDate, paymentMethod);
  }

  // ==========================================================================
  // COMPRAS PARCELADAS & PARCELAS
  // ==========================================================================

  async getComprasParceladas(): Promise<CompraParcelada[]> {
    return this.fetchApi<CompraParcelada[]>('/api/financial/compras-parceladas');
  }

  async getParcelas(params?: { conta_id?: string; mes?: string; status?: string }): Promise<Parcela[]> {
    const query = new URLSearchParams();
    if (params?.conta_id) query.set('conta_id', params.conta_id);
    if (params?.mes) query.set('mes', params.mes);
    if (params?.status) query.set('status', params.status);
    const queryString = query.toString();
    return this.fetchApi<Parcela[]>(`/api/financial/parcelas${queryString ? `?${queryString}` : ''}`);
  }

  async createCompraParcelada(data: {
    conta_id: string;
    descricao: string;
    valor_total: number;
    qtd_parcelas: number;
    data_compra: string;
  }): Promise<{ success: boolean; compra: CompraParcelada; parcelas: Parcela[]; message?: string }> {
    return this.fetchApi<{ success: boolean; compra: CompraParcelada; parcelas: Parcela[]; message?: string }>(
      '/api/financial/compras-parceladas',
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    );
  }

  async quitarDivida(data: {
    conta_id: string;
    compra_id?: string;
    data_pagamento?: string;
  }): Promise<{
    success: boolean;
    valor_quitado: number;
    parcelas_quitadas_count: number;
    transaction: Transaction;
    message?: string;
  }> {
    return this.fetchApi<{
      success: boolean;
      valor_quitado: number;
      parcelas_quitadas_count: number;
      transaction: Transaction;
      message?: string;
    }>('/api/financial/compras-parceladas/quitar', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // ==========================================================================
  // DASHBOARD SUMMARY
  // ==========================================================================

  async getDashboardSummary(month: number, year: number) {
    return this.fetchApi<any>(`/api/financial/dashboard-summary?month=${month}&year=${year}`);
  }

  // ==========================================================================
  // RECURRING & SAMPLE DATA
  // ==========================================================================

  async replicateRecurringItems(month: number, year: number): Promise<{ success: boolean; message: string; createdPayablesCount: number; createdTransactionsCount: number }> {
    return this.fetchApi<{ success: boolean; message: string; createdPayablesCount: number; createdTransactionsCount: number }>(
      '/api/financial/recurring/replicate',
      {
        method: 'POST',
        body: JSON.stringify({ month, year }),
      }
    );
  }

  async generateDemoData(month: number, year: number): Promise<{ success: boolean; message: string; addedTransactions: number; addedPayables: number }> {
    return this.fetchApi<{ success: boolean; message: string; addedTransactions: number; addedPayables: number }>(
      '/api/financial/demo-data',
      {
        method: 'POST',
        body: JSON.stringify({ month, year }),
      }
    );
  }

  // ==========================================================================
  // USER PROFILE
  // ==========================================================================

  async getProfile(): Promise<UserProfile | null> {
    return this.fetchApi<UserProfile>('/api/financial/profile');
  }

  async updateProfile(updates: Partial<UserProfile>): Promise<UserProfile> {
    return this.fetchApi<UserProfile>('/api/financial/profile', {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  // ==========================================================================
  // BIDIRECTIONAL FULL STATE SYNC
  // ==========================================================================

  async getSyncData(): Promise<{
    accounts: FinancialAccount[];
    categories: Category[];
    transactions: Transaction[];
    payables: PayableItem[];
    compras_parceladas?: CompraParcelada[];
    parcelas?: Parcela[];
  }> {
    return this.fetchApi('/api/financial/sync');
  }

  async pushSyncData(payload: {
    accounts?: FinancialAccount[];
    categories?: Category[];
    transactions?: Transaction[];
    payables?: PayableItem[];
    compras_parceladas?: CompraParcelada[];
    parcelas?: Parcela[];
  }): Promise<any> {
    return this.fetchApi('/api/financial/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ==========================================================================
  // WHATSAPP ASSISTANT
  // ==========================================================================

  async getWhatsAppSettings(): Promise<any> {
    return this.fetchApi('/api/wa/settings');
  }

  async updateWhatsAppSettings(updates: any): Promise<any> {
    return this.fetchApi('/api/wa/settings', {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async requestPhoneLink(phone_e164: string): Promise<any> {
    return this.fetchApi('/api/wa/link/request', {
      method: 'POST',
      body: JSON.stringify({ phone_e164 }),
    });
  }

  async confirmPhoneLink(code: string): Promise<any> {
    return this.fetchApi('/api/wa/link/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  async deletePhoneLink(): Promise<any> {
    return this.fetchApi('/api/wa/link', {
      method: 'DELETE',
    });
  }

  async simulateWhatsApp(text: string): Promise<any> {
    return this.fetchApi('/api/wa/simulate', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  }

  // ==========================================================================
  // WHATSAPP QR CODE & INSTANCE CONNECTION
  // ==========================================================================

  async getWhatsAppInstanceStatus(): Promise<WhatsAppInstanceStatus> {
    return this.fetchApi('/api/wa/instance/status');
  }

  async connectWhatsAppInstance(): Promise<WhatsAppInstanceStatus> {
    return this.fetchApi('/api/wa/instance/connect', {
      method: 'POST',
    });
  }

  async disconnectWhatsAppInstance(): Promise<{ success: boolean; message: string }> {
    return this.fetchApi('/api/wa/instance/disconnect', {
      method: 'POST',
    });
  }

  async simulateWhatsAppScan(phone?: string, profileName?: string): Promise<WhatsAppInstanceStatus> {
    return this.fetchApi('/api/wa/instance/simulate-scan', {
      method: 'POST',
      body: JSON.stringify({ phone, profileName }),
    });
  }

  async sendWhatsAppTestMessage(phone?: string): Promise<{ success: boolean; message: string }> {
    return this.fetchApi('/api/wa/instance/test-message', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    });
  }

  async saveWhatsAppInstanceConfig(config: {
    evolutionUrl?: string;
    apiKey?: string;
    instanceName?: string;
  }): Promise<any> {
    return this.fetchApi('/api/wa/instance/config', {
      method: 'POST',
      body: JSON.stringify(config),
    });
  }

  // ==========================================================================
  // HARD RESET / WIPE ALL DATA
  // ==========================================================================

  async resetAllData(): Promise<{ success: boolean; message: string; counts: any }> {
    return this.fetchApi('/api/financial/reset-all', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    });
  }

  // ==========================================================================
  // BUDGETS & GOALS
  // ==========================================================================

  async getBudgets(month?: number, year?: number): Promise<CategoryBudget[]> {
    const params = new URLSearchParams();
    if (month !== undefined) params.append('month', String(month));
    if (year !== undefined) params.append('year', String(year));
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.fetchApi<CategoryBudget[]>(`/api/financial/budgets${query}`);
  }

  async saveBudget(budget: {
    id?: string;
    category_id: string;
    month: number;
    year: number;
    budget_amount: number;
    alert_threshold_percentage?: number;
  }): Promise<CategoryBudget> {
    return this.fetchApi<CategoryBudget>('/api/financial/budgets', {
      method: 'POST',
      body: JSON.stringify(budget),
    });
  }

  async deleteBudget(id: string): Promise<{ success: boolean }> {
    return this.fetchApi<{ success: boolean }>(`/api/financial/budgets/${id}`, {
      method: 'DELETE',
    });
  }

  async getGoals(): Promise<(FinancialGoal & { contributions?: GoalContribution[] })[]> {
    return this.fetchApi<(FinancialGoal & { contributions?: GoalContribution[] })[]>('/api/financial/goals');
  }

  async createGoal(goal: {
    title: string;
    description?: string;
    target_amount: number;
    current_amount?: number;
    deadline?: string;
    category_id?: string;
    account_id?: string;
    color?: string;
    icon?: string;
    status?: 'em_andamento' | 'concluida' | 'pausada';
  }): Promise<FinancialGoal> {
    return this.fetchApi<FinancialGoal>('/api/financial/goals', {
      method: 'POST',
      body: JSON.stringify(goal),
    });
  }

  async updateGoal(id: string, updates: Partial<FinancialGoal>): Promise<FinancialGoal> {
    return this.fetchApi<FinancialGoal>(`/api/financial/goals/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteGoal(id: string): Promise<{ success: boolean }> {
    return this.fetchApi<{ success: boolean }>(`/api/financial/goals/${id}`, {
      method: 'DELETE',
    });
  }

  async contributeToGoal(
    id: string,
    data: {
      type: 'aporte' | 'resgate';
      amount: number;
      date?: string;
      notes?: string;
      account_id?: string;
    }
  ): Promise<{ success: boolean; goal: FinancialGoal; contribution: GoalContribution }> {
    return this.fetchApi<{ success: boolean; goal: FinancialGoal; contribution: GoalContribution }>(
      `/api/financial/goals/${id}/contribute`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    );
  }

  // ==========================================================================
  // GEMINI AI ASSISTANT CHAT
  // ==========================================================================

  async sendGeminiChatMessage(params: {
    messages: Array<{ role: 'user' | 'model'; content: string }>;
    model?: string;
    period?: { month: number; year: number };
    confirmed?: boolean;
    pendingActions?: Array<{
      id?: string;
      name: string;
      args: any;
      title?: string;
      description?: string;
    }>;
  }): Promise<{
    success: boolean;
    reply: string;
    modelUsed: string;
    actionsExecuted?: Array<{
      type: string;
      title: string;
      description: string;
      details?: any;
    }>;
    pendingActions?: Array<{
      id: string;
      name: string;
      args: any;
      title: string;
      description: string;
    }>;
    errors?: string[];
  }> {
    return this.fetchApi<{
      success: boolean;
      reply: string;
      modelUsed: string;
      actionsExecuted?: Array<{
        type: string;
        title: string;
        description: string;
        details?: any;
      }>;
      pendingActions?: Array<{
        id: string;
        name: string;
        args: any;
        title: string;
        description: string;
      }>;
      errors?: string[];
    }>('/api/gemini/chat', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  // ==========================================================================
  // DESKCOMM CRM & MCP INTEGRATION
  // ==========================================================================

  async getDeskcommSettings(): Promise<any> {
    return this.fetchApi<any>('/api/integrations/deskcomm/settings');
  }

  async updateDeskcommSettings(settings: any): Promise<any> {
    return this.fetchApi<any>('/api/integrations/deskcomm/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  }

  async regenerateDeskcommSecret(type: 'webhook' | 'mcp'): Promise<{ secret?: string; mcp_api_key?: string }> {
    return this.fetchApi<{ secret?: string; mcp_api_key?: string }>(
      '/api/integrations/deskcomm/regenerate-secret',
      {
        method: 'POST',
        body: JSON.stringify({ type }),
      }
    );
  }

  async getDeskcommLogs(direction?: 'inbound' | 'outbound' | 'mcp'): Promise<any[]> {
    const query = direction ? `?direction=${encodeURIComponent(direction)}` : '';
    return this.fetchApi<any[]>(`/api/integrations/deskcomm/logs${query}`);
  }

  async clearDeskcommLogs(direction?: 'inbound' | 'outbound' | 'mcp'): Promise<{ success: boolean; removed: number }> {
    const query = direction ? `?direction=${encodeURIComponent(direction)}` : '';
    return this.fetchApi<{ success: boolean; removed: number }>(`/api/integrations/deskcomm/logs${query}`, {
      method: 'DELETE',
    });
  }

  async testDeskcommOutbound(payload?: any): Promise<any> {
    return this.fetchApi<any>('/api/integrations/deskcomm/test-outbound', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  }

  async simulateDeskcommInbound(payload: any): Promise<any> {
    return this.fetchApi<any>('/api/integrations/deskcomm/simulate-inbound', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async callMcpRpc(
    rpcPayload: { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any },
    mcpApiKey?: string
  ): Promise<{ status: number; ok: boolean; durationMs: number; body: any }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(mcpApiKey ? { Authorization: `Bearer ${mcpApiKey}` } : this.getAuthHeader()),
    };

    const start = performance.now();
    const res = await fetch('/api/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify(rpcPayload),
    });
    const durationMs = Math.max(1, Math.round(performance.now() - start));
    const body = await res.json().catch(() => ({
      jsonrpc: '2.0',
      id: rpcPayload.id ?? null,
      error: { code: -32700, message: `Resposta inválida (HTTP ${res.status})` },
    }));

    return { status: res.status, ok: res.ok && !body?.error, durationMs, body };
  }

  async testMcpCall(toolName: string, args: any = {}): Promise<any> {
    return this.fetchApi<any>('/api/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: args,
        },
      }),
    });
  }

  async getLastUpdateTimestamp(): Promise<number> {
    const res = await this.fetchApi<{ timestamp: number }>('/api/financial/last-update');
    return Number(res.timestamp) || 0;
  }

  async getMcpSchedules(): Promise<McpSchedule[]> {
    return this.fetchApi<McpSchedule[]>('/api/integrations/mcp/schedules');
  }

  async createMcpSchedule(payload: {
    name: string;
    command_text?: string;
    target_kind: 'tool' | 'resource';
    tool_name?: string;
    tool_args?: Record<string, any>;
    resource_uri?: string;
    frequency: 'daily' | 'weekly' | 'monthly' | 'once';
    day_of_month?: number;
    day_of_week?: number;
    run_time: string;
    run_date?: string;
    is_active?: boolean;
  }): Promise<McpSchedule> {
    return this.fetchApi<McpSchedule>('/api/integrations/mcp/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateMcpSchedule(id: string, updates: Partial<McpSchedule>): Promise<McpSchedule> {
    return this.fetchApi<McpSchedule>(`/api/integrations/mcp/schedules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  async deleteMcpSchedule(id: string): Promise<{ success: boolean }> {
    return this.fetchApi<{ success: boolean }>(`/api/integrations/mcp/schedules/${id}`, {
      method: 'DELETE',
    });
  }

  async runMcpScheduleNow(id: string): Promise<{ schedule: McpSchedule; rpcResponse: any; durationMs: number }> {
    return this.fetchApi<{ schedule: McpSchedule; rpcResponse: any; durationMs: number }>(
      `/api/integrations/mcp/schedules/${id}/run`,
      { method: 'POST' }
    );
  }
}

export const financialService = new FinancialService();
