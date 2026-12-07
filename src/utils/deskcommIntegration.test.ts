import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCurrencyValue,
  normalizePaymentMethod,
  parseDeskcommWebhookPayload,
  verifyDeskcommSignature,
  formatOutboundDeskcommEvent,
  handleMcpJsonRpcRequest
} from './deskcommIntegration';

test('parseCurrencyValue parses numbers and Brazilian currency strings accurately', () => {
  assert.equal(parseCurrencyValue(1500.5), 1500.5);
  assert.equal(parseCurrencyValue('R$ 1.500,50'), 1500.5);
  assert.equal(parseCurrencyValue('350,00'), 350);
  assert.equal(parseCurrencyValue('1250.75'), 1250.75);
  assert.equal(parseCurrencyValue(''), 0);
  assert.equal(parseCurrencyValue(null), 0);
});

test('normalizePaymentMethod maps variations to standard types', () => {
  assert.equal(normalizePaymentMethod('PIX'), 'pix');
  assert.equal(normalizePaymentMethod('Boleto Bancário'), 'boleto');
  assert.equal(normalizePaymentMethod('Cartão de Crédito 12x'), 'cartao_credito');
  assert.equal(normalizePaymentMethod('Cartão Débito'), 'cartao_debito');
  assert.equal(normalizePaymentMethod('TED / DOC'), 'transferencia');
  assert.equal(normalizePaymentMethod('Dinheiro Vivo'), 'dinheiro');
  assert.equal(normalizePaymentMethod('outro-metodo'), 'outro');
});

test('parseDeskcommWebhookPayload: parses standard Deskcomm deal.won payload', () => {
  const payload = {
    event: 'deal.won',
    data: {
      id: 'deal-9982',
      title: 'Contrato Consultoria Mensal',
      value: 1850.50,
      contact: {
        name: 'Roberto Alcantara',
        email: 'roberto@empresa.com.br',
        phone: '11988887777',
      },
      payment_method: 'pix',
      date: '2026-11-09',
    },
  };

  const parsed = parseDeskcommWebhookPayload(payload, {
    auto_confirm_transactions: true,
    default_account_id: 'acc-1',
    default_category_id: 'cat-sales',
  });

  assert.equal(parsed.event_type, 'deal.won');
  assert.equal(parsed.amount, 1850.50);
  assert.equal(parsed.amount_cents, 185050);
  assert.equal(parsed.type, 'receita');
  assert.equal(parsed.status, 'realizado');
  assert.equal(parsed.client_name, 'Roberto Alcantara');
  assert.equal(parsed.client_email, 'roberto@empresa.com.br');
  assert.equal(parsed.client_phone, '11988887777');
  assert.equal(parsed.account_id, 'acc-1');
  assert.equal(parsed.category_id, 'cat-sales');
  assert.match(parsed.notes || '', /Deskcomm/);
});

test('parseDeskcommWebhookPayload: parses flat CRM lead.won payload with string currency', () => {
  const payload = {
    event: 'lead.won',
    deal_name: 'Plano Pro Anual',
    amount: 'R$ 2.400,00',
    customer_name: 'Ana Paula Rocha',
    payment_method: 'cartao_credito',
  };

  const parsed = parseDeskcommWebhookPayload(payload, {
    auto_confirm_transactions: false,
  });

  assert.equal(parsed.amount, 2400);
  assert.equal(parsed.type, 'receita');
  assert.equal(parsed.status, 'pendente');
  assert.equal(parsed.client_name, 'Ana Paula Rocha');
  assert.equal(parsed.payment_method, 'cartao_credito');
});

test('parseDeskcommWebhookPayload: maps refund / expense to type despesa', () => {
  const payload = {
    event: 'refund.processed',
    value: 120.00,
    title: 'Estorno de taxa',
  };

  const parsed = parseDeskcommWebhookPayload(payload);
  assert.equal(parsed.type, 'despesa');
  assert.equal(parsed.amount, 120);
});

test('verifyDeskcommSignature validates headers and query tokens', () => {
  const secret = 'whsec_deskcomm_super_segredo_123';

  // Valid header x-deskcomm-token
  assert.equal(verifyDeskcommSignature(secret, { 'x-deskcomm-token': secret }), true);

  // Valid Bearer auth
  assert.equal(verifyDeskcommSignature(secret, { authorization: `Bearer ${secret}` }), true);

  // Valid query token
  assert.equal(verifyDeskcommSignature(secret, {}, secret), true);

  // Invalid token
  assert.equal(verifyDeskcommSignature(secret, { 'x-deskcomm-token': 'wrong' }), false);
  assert.equal(verifyDeskcommSignature(secret, {}, 'wrong'), false);
});

test('formatOutboundDeskcommEvent builds structured event with timestamp and source', () => {
  const event = formatOutboundDeskcommEvent('transaction.created', {
    id: 'tx-1',
    description: 'Venda Consultoria',
    amount: 1500,
  });

  assert.equal(event.event, 'transaction.created');
  assert.equal(event.source, 'gestor-financeiro-pwa');
  assert.ok(event.timestamp);
  assert.equal(event.data.amount, 1500);
});

test('handleMcpJsonRpcRequest: handles initialize and ping', async () => {
  const dummyContext = {
    getSummary: async () => ({ revenue: 5000, expenses: 3000 }),
    listAccounts: async () => [{ name: 'Conta Principal', balance: 2000 }],
    createTransaction: async (p: any) => ({ id: 'tx-123', ...p }),
    listPendingPayables: async () => [],
    searchTransactions: async () => [],
  };

  // Initialize
  const initRes = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, dummyContext);
  assert.equal(initRes.id, 1);
  assert.equal(initRes.result.serverInfo.name, 'financial-deskcomm-mcp');
  assert.ok(initRes.result.capabilities.tools);

  // Ping
  const pingRes = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 2, method: 'ping' }, dummyContext);
  assert.equal(pingRes.id, 2);
  assert.deepEqual(pingRes.result, {});
});

test('handleMcpJsonRpcRequest: handles tools/list and tools/call', async () => {
  let createdPayload: any = null;
  const dummyContext = {
    getSummary: async () => ({ revenue: 5000, expenses: 3000, net: 2000 }),
    listAccounts: async () => [{ name: 'Carteira Principal', balance: 1500 }],
    createTransaction: async (p: any) => {
      createdPayload = p;
      return { id: 'tx-created-1', ...p };
    },
    listPendingPayables: async () => [{ description: 'Internet', amount: 150 }],
    searchTransactions: async (q: string) => [{ description: `Match for ${q}`, amount: 80 }],
  };

  // Tools list
  const listRes = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 10, method: 'tools/list' }, dummyContext);
  assert.equal(listRes.id, 10);
  assert.ok(listRes.result.tools.length >= 4);

  // Call get_financial_summary
  const callSummary = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'get_financial_summary', arguments: {} },
  }, dummyContext);
  assert.ok(callSummary.result.content[0].text.includes('5000'));

  // Call create_transaction
  const callCreate = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: {
      name: 'create_transaction',
      arguments: {
        description: 'Venda Deskcomm Lead #44',
        amount: 350.00,
        type: 'receita',
        client_name: 'Empresa Alpha',
      },
    },
  }, dummyContext);
  assert.ok(callCreate.result.content[0].text.includes('Venda Deskcomm Lead #44'));
  assert.equal(createdPayload.amount, 350);
});

test('handleMcpJsonRpcRequest: handles notifications/initialized, extended tools, resources, and error codes', async () => {
  const extendedContext = {
    getSummary: async () => ({ currentTotalBalance: 199.18, projectedBalance: -634.14 }),
    listAccounts: async (activeOnly?: boolean) => [{ id: 'acc-1', name: 'Conta Principal', activeOnly }],
    createTransaction: async (p: any) => ({ id: 'tx-1', ...p }),
    listPendingPayables: async () => [{ id: 'pay-1', description: 'Internet', amount: 150 }],
    searchTransactions: async () => [],
    createPayable: async (p: any) => ({ id: 'pay-new', status: 'pendente', ...p }),
    payPayable: async (p: any) => ({
      payable: { id: p.payable_id, status: 'pago' },
      transaction: { id: 'tx-paid', status: 'realizado', account_id: p.account_id },
      updated_existing_transaction: false,
    }),
    listBudgetsAndGoals: async (month?: number, year?: number) => ({
      month: month || 11,
      year: year || 2026,
      budgets: { totalBudget: 1000, totalSpent: 400, items: [] },
      goals: [{ id: 'g-1', title: 'Reserva', progress_percentage: 50 }],
    }),
  };

  // Lifecycle notification
  const notifRes = await handleMcpJsonRpcRequest(
    { jsonrpc: '2.0', id: 20, method: 'notifications/initialized' },
    extendedContext
  );
  assert.deepEqual(notifRes.result, {});

  // create_payable
  const createPayableRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 21,
    method: 'tools/call',
    params: {
      name: 'create_payable',
      arguments: { description: 'Aluguel', amount: 1200, due_date: '2026-12-10' },
    },
  }, extendedContext);
  assert.ok(createPayableRes.result.content[0].text.includes('Aluguel'));

  // pay_payable
  const payPayableRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 22,
    method: 'tools/call',
    params: {
      name: 'pay_payable',
      arguments: { payable_id: 'pay-1', account_id: 'acc-1' },
    },
  }, extendedContext);
  assert.ok(payPayableRes.result.content[0].text.includes('tx-paid'));

  // list_budgets_and_goals
  const budgetsRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 23,
    method: 'tools/call',
    params: { name: 'list_budgets_and_goals', arguments: { month: 11, year: 2026 } },
  }, extendedContext);
  assert.ok(budgetsRes.result.content[0].text.includes('Reserva'));

  // resources/list & resources/read
  const resList = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 24, method: 'resources/list' }, extendedContext);
  assert.equal(resList.result.resources.length, 6);

  const readBudgets = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 25,
    method: 'resources/read',
    params: { uri: 'financial://budgets/current' },
  }, extendedContext);
  assert.ok(readBudgets.result.contents[0].text.includes('1000'));

  const readGoals = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 26,
    method: 'resources/read',
    params: { uri: 'financial://goals' },
  }, extendedContext);
  assert.ok(readGoals.result.contents[0].text.includes('Reserva'));

  // Unknown tool returns -32601
  const unknownTool = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 27,
    method: 'tools/call',
    params: { name: 'does_not_exist', arguments: {} },
  }, extendedContext);
  assert.equal(unknownTool.error?.code, -32601);

  // Unknown resource returns -32602
  const unknownRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 28,
    method: 'resources/read',
    params: { uri: 'financial://invalid' },
  }, extendedContext);
  assert.equal(unknownRes.error?.code, -32602);
});

test('handleMcpJsonRpcRequest: executes full catalog of cadastros, transferencias, parcelamentos, orcamentos, metas e exclusao', async () => {
  const fullContext = {
    getSummary: async () => ({ currentTotalBalance: 500 }),
    listAccounts: async () => [{ id: 'acc-1', name: 'Conta 1' }, { id: 'acc-2', name: 'Conta 2' }],
    createAccount: async (p: any) => ({ id: 'acc-new', ...p }),
    listCategories: async (type?: string) => [
      { id: 'cat-exp', name: 'Alimentação', type: 'despesa' },
      { id: 'cat-inc', name: 'Vendas', type: 'receita' },
    ].filter(c => !type || c.type === type),
    createCategory: async (p: any) => ({ id: 'cat-new', ...p }),
    createTransaction: async (p: any) => ({ id: 'tx-1', ...p }),
    transferBetweenAccounts: async (p: any) => ({
      id: 'tx-transfer',
      type: 'transferencia',
      account_id: p.source_account_id,
      destination_account_id: p.destination_account_id,
      amount: p.amount,
    }),
    createInstallmentPurchase: async (p: any) => ({
      compra: { id: 'cmp-1', ...p },
      parcelas_count: p.installments_count,
    }),
    deleteTransaction: async (p: any) => ({
      deleted_count: p.delete_group ? 3 : 1,
      transaction_id: p.transaction_id,
    }),
    listPendingPayables: async () => [],
    searchTransactions: async () => [],
    createPayable: async (p: any) => ({ id: 'pay-new', ...p }),
    payPayable: async (p: any) => ({ payable: { id: p.payable_id, status: 'paga' } }),
    listBudgetsAndGoals: async () => ({ budgets: { totalBudgeted: 500 }, goals: [] }),
    createBudget: async (p: any) => ({ id: 'bdg-1', ...p }),
    createGoal: async (p: any) => ({ id: 'goal-1', ...p }),
    contributeGoal: async (p: any) => ({
      goal: { id: p.goal_id, current_amount: p.amount },
      contribution: { id: 'contrib-1', ...p },
    }),
  };

  // Verify tools/list returns all 17 tools
  const toolsList = await handleMcpJsonRpcRequest({ jsonrpc: '2.0', id: 30, method: 'tools/list' }, fullContext);
  assert.equal(toolsList.result.tools.length, 17);

  // create_account
  const accRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 31,
    method: 'tools/call',
    params: { name: 'create_account', arguments: { name: 'Nubank PJ', account_type: 'banco', initial_balance: 1000 } },
  }, fullContext);
  assert.ok(accRes.result.content[0].text.includes('Nubank PJ'));

  // list_categories + create_category + financial://categories
  const listCatRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 32,
    method: 'tools/call',
    params: { name: 'list_categories', arguments: { type: 'despesa' } },
  }, fullContext);
  assert.ok(listCatRes.result.content[0].text.includes('Alimentação'));
  assert.ok(!listCatRes.result.content[0].text.includes('Vendas'));

  const createCatRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 33,
    method: 'tools/call',
    params: { name: 'create_category', arguments: { name: 'Software', type: 'despesa' } },
  }, fullContext);
  assert.ok(createCatRes.result.content[0].text.includes('Software'));

  const readCatRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 34,
    method: 'resources/read',
    params: { uri: 'financial://categories' },
  }, fullContext);
  assert.ok(readCatRes.result.contents[0].text.includes('Alimentação'));

  // transfer_between_accounts
  const transferRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 35,
    method: 'tools/call',
    params: {
      name: 'transfer_between_accounts',
      arguments: { source_account_id: 'acc-1', destination_account_id: 'acc-2', amount: 250 },
    },
  }, fullContext);
  assert.ok(transferRes.result.content[0].text.includes('tx-transfer'));
  assert.ok(transferRes.result.content[0].text.includes('acc-2'));

  // create_installment_purchase & delete_transaction
  const instRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 36,
    method: 'tools/call',
    params: {
      name: 'create_installment_purchase',
      arguments: { account_id: 'acc-1', description: 'Monitor', total_amount: 1200, installments_count: 6 },
    },
  }, fullContext);
  assert.ok(instRes.result.content[0].text.includes('cmp-1'));

  const delRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 37,
    method: 'tools/call',
    params: { name: 'delete_transaction', arguments: { transaction_id: 'tx-1', delete_group: true } },
  }, fullContext);
  assert.ok(delRes.result.content[0].text.includes('"deleted_count": 3'));

  // create_budget, create_goal, contribute_goal
  const bdgRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 38,
    method: 'tools/call',
    params: { name: 'create_budget', arguments: { category_id: 'cat-exp', budget_amount: 800 } },
  }, fullContext);
  assert.ok(bdgRes.result.content[0].text.includes('bdg-1'));

  const goalRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 39,
    method: 'tools/call',
    params: { name: 'create_goal', arguments: { title: 'Férias', target_amount: 5000 } },
  }, fullContext);
  assert.ok(goalRes.result.content[0].text.includes('goal-1'));

  const contribRes = await handleMcpJsonRpcRequest({
    jsonrpc: '2.0',
    id: 40,
    method: 'tools/call',
    params: { name: 'contribute_goal', arguments: { goal_id: 'goal-1', type: 'aporte', amount: 300 } },
  }, fullContext);
  assert.ok(contribRes.result.content[0].text.includes('contrib-1'));
});


