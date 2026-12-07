import {
  DeskcommNormalizedEvent,
  DeskcommSettings,
  McpJsonRpcRequest,
  McpJsonRpcResponse,
  McpToolDefinition,
  McpResourceDefinition,
} from '../types/deskcomm';

/**
 * Normalizes numbers and currency strings (e.g. "R$ 1.500,50", "1500.50", "1500,50") into number
 */
export function parseCurrencyValue(raw: unknown): number {
  if (typeof raw === 'number') {
    return isNaN(raw) ? 0 : Math.round(raw * 100) / 100;
  }
  if (!raw) return 0;
  const str = String(raw).trim();
  // Remove "R$", spaces, and convert Brazilian format 1.500,50 -> 1500.50
  const clean = str.replace(/[R$\s]/g, '');
  if (clean.includes(',') && clean.includes('.')) {
    // Format 1.250,50 -> 1250.50
    const normalized = clean.replace(/\./g, '').replace(',', '.');
    const val = parseFloat(normalized);
    return isNaN(val) ? 0 : Math.round(val * 100) / 100;
  }
  if (clean.includes(',')) {
    // Format 1250,50 -> 1250.50
    const val = parseFloat(clean.replace(',', '.'));
    return isNaN(val) ? 0 : Math.round(val * 100) / 100;
  }
  const val = parseFloat(clean);
  return isNaN(val) ? 0 : Math.round(val * 100) / 100;
}

/**
 * Normalizes payment methods from CRM strings
 */
export function normalizePaymentMethod(method?: string): 'pix' | 'cartao_credito' | 'cartao_debito' | 'dinheiro' | 'transferencia' | 'boleto' | 'outro' {
  if (!method) return 'pix';
  const m = method
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (m.includes('pix')) return 'pix';
  if (m.includes('boleto')) return 'boleto';
  if (m.includes('credito') || m.includes('credit')) return 'cartao_credito';
  if (m.includes('debito') || m.includes('debit')) return 'cartao_debito';
  if (m.includes('dinheiro') || m.includes('cash')) return 'dinheiro';
  if (m.includes('transf') || m.includes('ted') || m.includes('doc')) return 'transferencia';
  return 'outro';
}

/**
 * Parses and normalizes incoming Deskcomm CRM Webhook payloads.
 * Supports various payload schemas:
 * 1. Standard Deskcomm { event: "deal.won", data: { title, value, contact: {...} } }
 * 2. Flat Deskcomm / CRM { event: "lead.won", deal_name: "...", amount: 350, customer_name: "..." }
 * 3. Generic transaction { type, description, amount, payee }
 */
export function parseDeskcommWebhookPayload(
  body: any,
  defaultSettings?: Partial<DeskcommSettings>
): DeskcommNormalizedEvent {
  if (!body || typeof body !== 'object') {
    throw new Error('Payload do webhook inválido: corpo vazio ou não é um objeto JSON.');
  }

  const rawEvent = (body.event || body.type || body.action || 'deal.won').toString();
  const data = (body.data && typeof body.data === 'object')
    ? body.data
    : (body.deal && typeof body.deal === 'object')
      ? body.deal
      : body;

  // Extract amount
  const rawValue = data.value ?? data.amount ?? data.valor ?? data.price ?? data.total ?? 0;
  const amount = parseCurrencyValue(rawValue);
  if (amount <= 0) {
    throw new Error('Valor da transação inválido ou zerado no payload do Deskcomm.');
  }

  // Extract contact / client
  const clientObj = data.contact || data.customer || data.cliente || data.lead || {};
  const clientName = (
    (typeof clientObj === 'object' ? (clientObj.name || clientObj.nome || clientObj.full_name) : clientObj) ||
    data.customer_name ||
    data.contact_name ||
    data.cliente_nome ||
    data.lead_name ||
    data.payee ||
    ''
  ).toString().trim();

  const clientEmail = (
    (typeof clientObj === 'object' ? clientObj.email : '') ||
    data.customer_email ||
    data.contact_email ||
    data.email ||
    ''
  ).toString().trim();

  const clientPhone = (
    (typeof clientObj === 'object' ? (clientObj.phone || clientObj.telefone || clientObj.celular) : '') ||
    data.customer_phone ||
    data.contact_phone ||
    data.phone ||
    data.telefone ||
    ''
  ).toString().trim();

  const externalDealId = (data.deal_id || data.id || data.codigo || data.lead_id || body.id || '').toString();

  // Extract description
  const dealTitle = (data.title || data.deal_name || data.titulo || data.descricao || data.description || '').toString().trim();
  let description = dealTitle;
  if (!description) {
    if (clientName) {
      description = `Venda Deskcomm - ${clientName}`;
    } else {
      description = `Venda Deskcomm (${rawEvent})`;
    }
  } else if (clientName && !description.toLowerCase().includes(clientName.toLowerCase())) {
    description = `${description} (${clientName})`;
  }

  // Transaction type: deals won, sales, and payments received are 'receita'
  const isExpense = (
    rawEvent.includes('expense') ||
    rawEvent.includes('despesa') ||
    rawEvent.includes('refund') ||
    rawEvent.includes('estorno') ||
    String(data.type).toLowerCase() === 'despesa'
  );
  const type: 'receita' | 'despesa' = isExpense ? 'despesa' : 'receita';

  // Payment method
  const rawMethod = data.payment_method || data.metodo_pagamento || data.forma_pagamento || 'pix';
  const payment_method = normalizePaymentMethod(rawMethod);

  // Status: auto confirm or pending
  const autoConfirm = defaultSettings?.auto_confirm_transactions ?? true;
  const status: 'realizado' | 'pendente' = (
    data.status === 'pendente' || data.status === 'pending' || !autoConfirm
  ) ? 'pendente' : 'realizado';

  // Date
  const rawDate = data.transaction_date || data.date || data.data || new Date().toISOString().slice(0, 10);
  let transaction_date = String(rawDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transaction_date)) {
    transaction_date = new Date().toISOString().slice(0, 10);
  }

  // Build notes
  const notesLines: string[] = ['Origem: Deskcomm CRM (Webhook)'];
  if (externalDealId) notesLines.push(`ID Deskcomm: ${externalDealId}`);
  if (clientName) notesLines.push(`Cliente: ${clientName}`);
  if (clientEmail) notesLines.push(`E-mail: ${clientEmail}`);
  if (clientPhone) notesLines.push(`Telefone: ${clientPhone}`);
  if (data.notes || data.observacoes) notesLines.push(`Obs: ${data.notes || data.observacoes}`);

  return {
    event_type: rawEvent,
    description,
    amount,
    amount_cents: Math.round(amount * 100),
    type,
    transaction_date,
    payment_method,
    status,
    client_name: clientName || undefined,
    client_email: clientEmail || undefined,
    client_phone: clientPhone || undefined,
    external_deal_id: externalDealId || undefined,
    notes: notesLines.join(' | '),
    account_id: data.account_id || defaultSettings?.default_account_id,
    category_id: data.category_id || defaultSettings?.default_category_id,
  };
}

/**
 * Validates incoming webhook signature/secret
 */
export function verifyDeskcommSignature(
  configuredSecret: string,
  providedHeaders: Record<string, string | string[] | undefined>,
  queryToken?: string
): boolean {
  if (!configuredSecret) return true; // If no secret configured, open
  const secret = configuredSecret.trim();

  // Check query token
  if (queryToken && queryToken.trim() === secret) {
    return true;
  }

  // Check headers: x-deskcomm-signature, x-deskcomm-token, or Authorization
  const getHeader = (name: string): string | undefined => {
    const val = providedHeaders[name.toLowerCase()] || providedHeaders[name];
    if (Array.isArray(val)) return val[0];
    return val;
  };

  const xToken = getHeader('x-deskcomm-token') || getHeader('x-deskcomm-signature') || getHeader('x-webhook-token');
  if (xToken && xToken.trim() === secret) {
    return true;
  }

  const auth = getHeader('authorization');
  if (auth) {
    const cleanAuth = auth.replace(/^Bearer\s+/i, '').trim();
    if (cleanAuth === secret) {
      return true;
    }
  }

  return false;
}

/**
 * Formats an outbound event payload for Deskcomm CRM
 */
export function formatOutboundDeskcommEvent(
  eventType: 'transaction.created' | 'transaction.paid' | 'payable.due_soon' | 'goal.achieved',
  data: any
) {
  return {
    event: eventType,
    source: 'gestor-financeiro-pwa',
    timestamp: new Date().toISOString(),
    data,
  };
}

/**
 * Returns available MCP tools for Deskcomm CRM agents
 */
export function getMcpToolDefinitions(): McpToolDefinition[] {
  return [
    {
      name: 'get_financial_summary',
      description: 'Obtém o resumo financeiro mensal atual (receitas, despesas, resultado líquido, saldo consolidado e projetado).',
      inputSchema: {
        type: 'object',
        properties: {
          month: {
            type: 'number',
            description: 'Mês de competência (1-12). Se omitido, usa o mês atual.',
          },
          year: {
            type: 'number',
            description: 'Ano de competência (ex: 2026). Se omitido, usa o ano atual.',
          },
        },
      },
    },
    {
      name: 'list_accounts',
      description: 'Lista todas as carteiras e contas bancárias com seus respectivos saldos atuais calculados.',
      inputSchema: {
        type: 'object',
        properties: {
          active_only: {
            type: 'boolean',
            description: 'Se verdadeiro, lista apenas contas ativas. Padrão: true.',
          },
        },
      },
    },
    {
      name: 'create_account',
      description: 'Cadastra uma nova carteira ou conta bancária (banco, dinheiro, poupança, cartão ou investimento).',
      inputSchema: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Nome da carteira ou conta (ex: Nubank, Reserva Dinheiro).',
          },
          account_type: {
            type: 'string',
            enum: ['banco', 'dinheiro', 'poupanca', 'cartao_credito', 'investimento', 'outro'],
            description: 'Tipo da carteira.',
          },
          initial_balance: {
            type: 'number',
            description: 'Saldo inicial da carteira em reais (padrão: 0).',
          },
          initial_balance_date: {
            type: 'string',
            description: 'Data de referência do saldo inicial YYYY-MM-DD (padrão: 1º dia do mês atual).',
          },
          color: {
            type: 'string',
            description: 'Cor em hexadecimal (ex: #10B981).',
          },
        },
        required: ['name', 'account_type'],
      },
    },
    {
      name: 'list_categories',
      description: 'Lista todas as categorias de receitas e despesas disponíveis com seus IDs.',
      inputSchema: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: ['receita', 'despesa'],
            description: 'Filtrar por receita ou despesa (opcional).',
          },
        },
      },
    },
    {
      name: 'create_category',
      description: 'Cadastra uma nova categoria financeira de receita ou despesa.',
      inputSchema: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Nome da nova categoria (ex: Assinaturas, Freelance).',
          },
          type: {
            type: 'string',
            enum: ['receita', 'despesa'],
            description: 'Tipo da categoria: receita ou despesa.',
          },
          color: {
            type: 'string',
            description: 'Cor em hexadecimal (ex: #10B981).',
          },
        },
        required: ['name', 'type'],
      },
    },
    {
      name: 'create_transaction',
      description: 'Cria uma movimentação financeira avulsa (receita ou despesa) diretamente no livro-razão.',
      inputSchema: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Descrição da transação (ex: Venda Plano Anual - Cliente XYZ).',
          },
          amount: {
            type: 'number',
            description: 'Valor monetário em reais (ex: 250.00).',
          },
          type: {
            type: 'string',
            enum: ['receita', 'despesa'],
            description: 'Tipo da transação: receita ou despesa.',
          },
          account_id: {
            type: 'string',
            description: 'ID da conta bancária de destino/origem. Se não informado, usa a conta padrão configurada.',
          },
          category_id: {
            type: 'string',
            description: 'ID da categoria. Se não informado, usa a categoria padrão ou compatível.',
          },
          transaction_date: {
            type: 'string',
            description: 'Data da transação no formato YYYY-MM-DD. Padrão: data atual.',
          },
          client_name: {
            type: 'string',
            description: 'Nome do cliente ou favorecido vinculado.',
          },
          status: {
            type: 'string',
            enum: ['realizado', 'pendente'],
            description: 'Status da transação (realizado ou pendente). Padrão: realizado.',
          },
          payment_method: {
            type: 'string',
            enum: ['pix', 'cartao_credito', 'cartao_debito', 'dinheiro', 'transferencia', 'boleto', 'outro'],
            description: 'Forma de pagamento utilizada.',
          },
        },
        required: ['description', 'amount', 'type'],
      },
    },
    {
      name: 'transfer_between_accounts',
      description: 'Realiza uma transferência financeira entre duas carteiras do usuário sem distorcer receitas ou despesas.',
      inputSchema: {
        type: 'object',
        properties: {
          source_account_id: {
            type: 'string',
            description: 'ID da carteira de origem (onde o valor será debitado).',
          },
          destination_account_id: {
            type: 'string',
            description: 'ID da carteira de destino (onde o valor será creditado).',
          },
          amount: {
            type: 'number',
            description: 'Valor da transferência em reais maior que zero.',
          },
          description: {
            type: 'string',
            description: 'Descrição opcional da transferência.',
          },
          transaction_date: {
            type: 'string',
            description: 'Data da transferência YYYY-MM-DD (padrão: hoje).',
          },
          status: {
            type: 'string',
            enum: ['realizado', 'pendente'],
            description: 'Status da transferência (padrão: realizado).',
          },
          notes: {
            type: 'string',
            description: 'Observações adicionais (opcional).',
          },
        },
        required: ['source_account_id', 'destination_account_id', 'amount'],
      },
    },
    {
      name: 'create_installment_purchase',
      description: 'Registra uma compra ou lançamento parcelado em múltiplas parcelas mensais (Movimentações + Contas a Pagar).',
      inputSchema: {
        type: 'object',
        properties: {
          account_id: {
            type: 'string',
            description: 'ID da carteira ou cartão onde a compra parcelada foi lançada.',
          },
          description: {
            type: 'string',
            description: 'Descrição da compra parcelada (ex: Notebook Pro).',
          },
          total_amount: {
            type: 'number',
            description: 'Valor total da compra em reais maior que zero.',
          },
          installments_count: {
            type: 'number',
            description: 'Quantidade de parcelas (2 a 120).',
          },
          purchase_date: {
            type: 'string',
            description: 'Data da 1ª parcela no formato YYYY-MM-DD (padrão: hoje).',
          },
          category_id: {
            type: 'string',
            description: 'ID da categoria (opcional).',
          },
          payment_method: {
            type: 'string',
            enum: ['cartao_credito', 'pix', 'boleto', 'transferencia', 'outro'],
            description: 'Forma de pagamento (padrão: cartao_credito).',
          },
          initial_status: {
            type: 'string',
            enum: ['realizado', 'pendente'],
            description: 'Status da 1ª parcela (padrão: realizado).',
          },
        },
        required: ['account_id', 'description', 'total_amount', 'installments_count'],
      },
    },
    {
      name: 'delete_transaction',
      description: 'Exclui uma movimentação pelo ID (ou todo o grupo de parcelas vinculadas quando delete_group=true).',
      inputSchema: {
        type: 'object',
        properties: {
          transaction_id: {
            type: 'string',
            description: 'ID da movimentação a excluir.',
          },
          delete_group: {
            type: 'boolean',
            description: 'Se verdadeiro, exclui também todas as parcelas do mesmo grupo.',
          },
        },
        required: ['transaction_id'],
      },
    },
    {
      name: 'list_pending_payables',
      description: 'Lista contas a pagar pendentes e vencidas para verificar cobranças, fornecedores e pendências financeiras.',
      inputSchema: {
        type: 'object',
        properties: {
          overdue_only: {
            type: 'boolean',
            description: 'Se true, lista apenas contas já vencidas.',
          },
        },
      },
    },
    {
      name: 'create_payable',
      description: 'Registra uma nova conta a pagar pendente com data de vencimento e categoria opcional.',
      inputSchema: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Descrição da conta a pagar (ex: Energia Elétrica).',
          },
          amount: {
            type: 'number',
            description: 'Valor em reais maior que zero.',
          },
          due_date: {
            type: 'string',
            description: 'Data de vencimento no formato YYYY-MM-DD.',
          },
          expected_account_id: {
            type: 'string',
            description: 'ID da carteira prevista para pagamento (opcional).',
          },
          category_id: {
            type: 'string',
            description: 'ID da categoria de despesa (opcional).',
          },
          notes: {
            type: 'string',
            description: 'Observações adicionais (opcional).',
          },
        },
        required: ['description', 'amount', 'due_date'],
      },
    },
    {
      name: 'pay_payable',
      description: 'Liquida uma conta a pagar pendente e gera/efetiva atomicamente a despesa correspondente na carteira escolhida.',
      inputSchema: {
        type: 'object',
        properties: {
          payable_id: {
            type: 'string',
            description: 'ID da conta a pagar pendente.',
          },
          account_id: {
            type: 'string',
            description: 'ID da carteira usada para pagamento (se omitido, usa a conta prevista ou padrão).',
          },
          payment_date: {
            type: 'string',
            description: 'Data do pagamento YYYY-MM-DD (padrão: hoje).',
          },
          payment_method: {
            type: 'string',
            enum: ['pix', 'cartao_credito', 'cartao_debito', 'dinheiro', 'transferencia', 'boleto', 'outro'],
            description: 'Meio de pagamento utilizado.',
          },
        },
        required: ['payable_id'],
      },
    },
    {
      name: 'search_transactions',
      description: 'Pesquisa transações no histórico financeiro por nome do cliente, descrição ou observações.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Termo de busca (nome do cliente, produto, estabelecimento).',
          },
          limit: {
            type: 'number',
            description: 'Limite máximo de resultados retornados (padrão: 10).',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'list_budgets_and_goals',
      description: 'Consulta os limites de orçamento por categoria no mês e o progresso das metas financeiras cadastradas.',
      inputSchema: {
        type: 'object',
        properties: {
          month: {
            type: 'number',
            description: 'Mês de referência (1-12). Padrão: mês atual.',
          },
          year: {
            type: 'number',
            description: 'Ano de referência (ex: 2026). Padrão: ano atual.',
          },
        },
      },
    },
    {
      name: 'create_budget',
      description: 'Define ou atualiza o teto de orçamento mensal de uma categoria de despesa.',
      inputSchema: {
        type: 'object',
        properties: {
          category_id: {
            type: 'string',
            description: 'ID da categoria de despesa.',
          },
          budget_amount: {
            type: 'number',
            description: 'Valor limite em reais maior que zero.',
          },
          month: {
            type: 'number',
            description: 'Mês de referência (1-12). Padrão: mês atual.',
          },
          year: {
            type: 'number',
            description: 'Ano de referência (ex: 2026). Padrão: ano atual.',
          },
          alert_threshold_percentage: {
            type: 'number',
            description: 'Percentual para alerta (padrão: 80).',
          },
        },
        required: ['category_id', 'budget_amount'],
      },
    },
    {
      name: 'create_goal',
      description: 'Cadastra uma nova meta financeira com valor-alvo e saldo inicial opcional.',
      inputSchema: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Título da meta (ex: Reserva de Emergência).',
          },
          target_amount: {
            type: 'number',
            description: 'Valor objetivo em reais maior que zero.',
          },
          current_amount: {
            type: 'number',
            description: 'Valor inicial já acumulado (padrão: 0).',
          },
          deadline: {
            type: 'string',
            description: 'Prazo alvo YYYY-MM-DD (opcional).',
          },
          account_id: {
            type: 'string',
            description: 'ID da carteira associada (opcional).',
          },
        },
        required: ['title', 'target_amount'],
      },
    },
    {
      name: 'contribute_goal',
      description: 'Registra um aporte ou resgate em uma meta financeira existente.',
      inputSchema: {
        type: 'object',
        properties: {
          goal_id: {
            type: 'string',
            description: 'ID da meta financeira.',
          },
          type: {
            type: 'string',
            enum: ['aporte', 'resgate'],
            description: 'Tipo da operação: aporte ou resgate.',
          },
          amount: {
            type: 'number',
            description: 'Valor em reais maior que zero.',
          },
          date: {
            type: 'string',
            description: 'Data da operação YYYY-MM-DD (padrão: hoje).',
          },
          notes: {
            type: 'string',
            description: 'Observações (opcional).',
          },
        },
        required: ['goal_id', 'type', 'amount'],
      },
    },
  ];
}

/**
 * Returns available MCP resources
 */
export function getMcpResourceDefinitions(): McpResourceDefinition[] {
  return [
    {
      uri: 'financial://summary/current',
      name: 'Resumo Financeiro Atual',
      description: 'Snapshot consolidado de receitas, despesas e resultado do mês.',
      mimeType: 'application/json',
    },
    {
      uri: 'financial://accounts',
      name: 'Carteiras & Contas Bancárias',
      description: 'Lista de contas ativas e saldos em tempo real.',
      mimeType: 'application/json',
    },
    {
      uri: 'financial://categories',
      name: 'Categorias Financeiras',
      description: 'Catálogo de categorias de receitas e despesas.',
      mimeType: 'application/json',
    },
    {
      uri: 'financial://payables/pending',
      name: 'Contas a Pagar Pendentes',
      description: 'Contas pendentes de liquidação organizadas por vencimento.',
      mimeType: 'application/json',
    },
    {
      uri: 'financial://budgets/current',
      name: 'Orçamentos do Mês Atual',
      description: 'Consumo real versus limites definidos por categoria.',
      mimeType: 'application/json',
    },
    {
      uri: 'financial://goals',
      name: 'Metas Financeiras',
      description: 'Objetivos ativos, valores acumulados e progresso percentual.',
      mimeType: 'application/json',
    },
  ];
}

export interface McpExecutionContext {
  getSummary: (month?: number, year?: number) => Promise<any> | any;
  listAccounts: (activeOnly?: boolean) => Promise<any> | any;
  createAccount?: (params: any) => Promise<any> | any;
  listCategories?: (type?: string) => Promise<any> | any;
  createCategory?: (params: any) => Promise<any> | any;
  createTransaction: (params: any) => Promise<any> | any;
  transferBetweenAccounts?: (params: any) => Promise<any> | any;
  createInstallmentPurchase?: (params: any) => Promise<any> | any;
  deleteTransaction?: (params: any) => Promise<any> | any;
  listPendingPayables: (overdueOnly?: boolean) => Promise<any> | any;
  searchTransactions: (query: string, limit?: number) => Promise<any> | any;
  createPayable?: (params: any) => Promise<any> | any;
  payPayable?: (params: any) => Promise<any> | any;
  listBudgetsAndGoals?: (month?: number, year?: number) => Promise<any> | any;
  createBudget?: (params: any) => Promise<any> | any;
  createGoal?: (params: any) => Promise<any> | any;
  contributeGoal?: (params: any) => Promise<any> | any;
}

/**
 * Handles JSON-RPC 2.0 / MCP (Model Context Protocol) messages
 */
export async function handleMcpJsonRpcRequest(
  req: McpJsonRpcRequest,
  context: McpExecutionContext
): Promise<McpJsonRpcResponse> {
  const id = req.id ?? null;
  const method = req.method;

  try {
    // 1. Initialize
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: {
            name: 'financial-deskcomm-mcp',
            version: '1.2.0',
            description: 'Servidor MCP oficial do Gestor Financeiro Pessoal',
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
          },
          instructions: 'Use estas ferramentas para cadastrar carteiras/categorias/orçamentos/metas, registrar movimentações, transferências e compras parceladas, e liquidar contas a pagar.',
        },
      };
    }

    // 1b. Lifecycle notification acknowledged
    if (method === 'notifications/initialized') {
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };
    }

    // 2. Ping
    if (method === 'ping') {
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };
    }

    // 3. Tools / List
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: getMcpToolDefinitions(),
        },
      };
    }

    // 4. Tools / Call
    if (method === 'tools/call') {
      const toolName = req.params?.name;
      const args = req.params?.arguments || {};

      let textResult = '';

      if (toolName === 'get_financial_summary') {
        const summary = await context.getSummary(args.month, args.year);
        textResult = JSON.stringify(summary, null, 2);
      } else if (toolName === 'list_accounts') {
        const accounts = await context.listAccounts(args.active_only);
        textResult = JSON.stringify(accounts, null, 2);
      } else if (toolName === 'create_account') {
        if (!context.createAccount) {
          throw new Error('Cadastro de carteiras não configurado neste contexto MCP.');
        }
        const account = await context.createAccount(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Carteira cadastrada com sucesso via servidor MCP',
          account,
        }, null, 2);
      } else if (toolName === 'list_categories') {
        if (!context.listCategories) {
          throw new Error('Listagem de categorias não configurada neste contexto MCP.');
        }
        const categories = await context.listCategories(args.type);
        textResult = JSON.stringify(categories, null, 2);
      } else if (toolName === 'create_category') {
        if (!context.createCategory) {
          throw new Error('Cadastro de categorias não configurado neste contexto MCP.');
        }
        const category = await context.createCategory(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Categoria cadastrada com sucesso via servidor MCP',
          category,
        }, null, 2);
      } else if (toolName === 'create_transaction') {
        const created = await context.createTransaction(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Transação criada com sucesso via servidor MCP',
          transaction: created,
        }, null, 2);
      } else if (toolName === 'transfer_between_accounts') {
        if (!context.transferBetweenAccounts) {
          throw new Error('Transferência entre carteiras não configurada neste contexto MCP.');
        }
        const transfer = await context.transferBetweenAccounts(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Transferência realizada com sucesso via servidor MCP',
          transaction: transfer,
        }, null, 2);
      } else if (toolName === 'create_installment_purchase') {
        if (!context.createInstallmentPurchase) {
          throw new Error('Compra parcelada não configurada neste contexto MCP.');
        }
        const pack = await context.createInstallmentPurchase(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Compra parcelada registrada com sucesso via servidor MCP',
          ...pack,
        }, null, 2);
      } else if (toolName === 'delete_transaction') {
        if (!context.deleteTransaction) {
          throw new Error('Exclusão de movimentações não configurada neste contexto MCP.');
        }
        const result = await context.deleteTransaction(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Movimentação excluída com sucesso via servidor MCP',
          ...result,
        }, null, 2);
      } else if (toolName === 'list_pending_payables') {
        const payables = await context.listPendingPayables(args.overdue_only);
        textResult = JSON.stringify(payables, null, 2);
      } else if (toolName === 'create_payable') {
        if (!context.createPayable) {
          throw new Error('Criação de contas a pagar não configurada neste contexto MCP.');
        }
        const payable = await context.createPayable(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Conta a pagar registrada com sucesso via servidor MCP',
          payable,
        }, null, 2);
      } else if (toolName === 'pay_payable') {
        if (!context.payPayable) {
          throw new Error('Liquidação de contas a pagar não configurada neste contexto MCP.');
        }
        const paid = await context.payPayable(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Conta a pagar liquidada com sucesso via servidor MCP',
          ...paid,
        }, null, 2);
      } else if (toolName === 'search_transactions') {
        const txs = await context.searchTransactions(args.query, args.limit);
        textResult = JSON.stringify(txs, null, 2);
      } else if (toolName === 'list_budgets_and_goals') {
        if (!context.listBudgetsAndGoals) {
          throw new Error('Consulta de orçamentos e metas não configurada neste contexto MCP.');
        }
        const report = await context.listBudgetsAndGoals(args.month, args.year);
        textResult = JSON.stringify(report, null, 2);
      } else if (toolName === 'create_budget') {
        if (!context.createBudget) {
          throw new Error('Cadastro de orçamentos não configurado neste contexto MCP.');
        }
        const budget = await context.createBudget(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Orçamento configurado com sucesso via servidor MCP',
          budget,
        }, null, 2);
      } else if (toolName === 'create_goal') {
        if (!context.createGoal) {
          throw new Error('Cadastro de metas não configurado neste contexto MCP.');
        }
        const goal = await context.createGoal(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Meta financeira cadastrada com sucesso via servidor MCP',
          goal,
        }, null, 2);
      } else if (toolName === 'contribute_goal') {
        if (!context.contributeGoal) {
          throw new Error('Movimentação de meta não configurada neste contexto MCP.');
        }
        const res = await context.contributeGoal(args);
        textResult = JSON.stringify({
          success: true,
          message: 'Movimentação registrada na meta financeira via servidor MCP',
          ...res,
        }, null, 2);
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: `Ferramenta '${toolName}' não encontrada no servidor MCP.`,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: textResult,
            },
          ],
        },
      };
    }

    // 5. Resources / List
    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: getMcpResourceDefinitions(),
        },
      };
    }

    // 6. Resources / Read
    if (method === 'resources/read') {
      const uri = req.params?.uri;
      let text = '';
      if (uri === 'financial://summary/current') {
        const summary = await context.getSummary();
        text = JSON.stringify(summary, null, 2);
      } else if (uri === 'financial://accounts') {
        const accounts = await context.listAccounts(true);
        text = JSON.stringify(accounts, null, 2);
      } else if (uri === 'financial://categories') {
        if (!context.listCategories) {
          throw new Error('Recurso de categorias não disponível.');
        }
        const categories = await context.listCategories();
        text = JSON.stringify(categories, null, 2);
      } else if (uri === 'financial://payables/pending') {
        const payables = await context.listPendingPayables(false);
        text = JSON.stringify(payables, null, 2);
      } else if (uri === 'financial://budgets/current') {
        if (!context.listBudgetsAndGoals) {
          throw new Error('Recurso de orçamentos não disponível.');
        }
        const data = await context.listBudgetsAndGoals();
        text = JSON.stringify(data.budgets, null, 2);
      } else if (uri === 'financial://goals') {
        if (!context.listBudgetsAndGoals) {
          throw new Error('Recurso de metas não disponível.');
        }
        const data = await context.listBudgetsAndGoals();
        text = JSON.stringify(data.goals, null, 2);
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Recurso '${uri}' não reconhecido.`,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text,
            },
          ],
        },
      };
    }

    // Unrecognized method
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Método '${method}' não suportado pelo servidor MCP.`,
      },
    };
  } catch (err: any) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32000,
        message: err?.message || 'Erro interno ao processar requisição MCP.',
      },
    };
  }
}
