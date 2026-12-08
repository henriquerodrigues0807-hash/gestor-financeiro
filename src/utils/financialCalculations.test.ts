import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAccountBalance,
  calculateTotalBalance,
  calculateWalletBalancesSummary,
  calculateAccountsOverview,
  calculateMonthlyKPIs,
  calculateCategoryBreakdown,
  formatCurrencyBRL,
  parseCurrencyInput,
  formatDateBR,
  generateInstallmentSchedule,
  addMonthsToDate,
  calculateCategoryBudgetStatuses,
  calculateForwardProjection,
  calculatePeriodFlowSummary,
  filterAndSummarizeTransactions,
  filterAndSummarizePayables,
  filterDashboardRecentTransactions,
  sortPendingObligationsForDashboard
} from './financialCalculations';
import { FinancialAccount, Transaction, PayableItem, Category, CategoryBudget } from '../types/financial';

test('calculateAccountBalance: only realized transactions alter balance', () => {
  const account: FinancialAccount = {
    id: 'acc-1',
    user_id: 'user-1',
    name: 'Nubank',
    account_type: 'digital',
    initial_balance: 1000.00,
    initial_balance_date: '2026-10-01',
    color: '#8A05BE',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
  };

  const transactions: Transaction[] = [
    {
      id: 'tx-1',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Salário',
      amount: 4000.00,
      type: 'receita',
      transaction_date: '2026-10-05',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-2',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Supermercado',
      amount: 650.50,
      type: 'despesa',
      transaction_date: '2026-10-10',
      payment_method: 'cartao_debito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-3',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Despesa Pendente (não deve abater)',
      amount: 300.00,
      type: 'despesa',
      transaction_date: '2026-10-20',
      payment_method: 'boleto',
      status: 'pendente', // PENDING MUST NOT AFFECT
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-4',
      user_id: 'user-1',
      account_id: 'acc-2', // Other account
      description: 'Outra conta',
      amount: 999.00,
      type: 'despesa',
      transaction_date: '2026-10-10',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  // Initial: 1000 + 4000 (realized receita) - 650.50 (realized despesa) = 4349.50
  const balance = calculateAccountBalance(account, transactions);
  assert.equal(balance, 4349.50);
});

test('calculateMonthlyKPIs: calculates revenues, expenses, result and pending obligations', () => {
  const accounts: FinancialAccount[] = [
    {
      id: 'acc-1',
      user_id: 'user-1',
      name: 'Banco',
      account_type: 'banco',
      initial_balance: 2000.00,
      initial_balance_date: '2026-10-01',
      color: '#10B981',
      icon: 'landmark',
      is_active: true,
      created_at: '',
      updated_at: '',
    }
  ];

  const transactions: Transaction[] = [
    {
      id: 'tx-oct-1',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Freela Outubro',
      amount: 1500.00,
      type: 'receita',
      transaction_date: '2026-10-15',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-oct-2',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Luz Outubro',
      amount: 250.00,
      type: 'despesa',
      transaction_date: '2026-10-18',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Transaction in September (should not count in October monthly KPIs)
    {
      id: 'tx-sep-1',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Luz Setembro',
      amount: 200.00,
      type: 'despesa',
      transaction_date: '2026-09-15',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  const payables: PayableItem[] = [
    {
      id: 'pay-1',
      user_id: 'user-1',
      description: 'Aluguel Pendente',
      amount: 1200.00,
      due_date: '2026-10-28',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-2',
      user_id: 'user-1',
      description: 'Internet Paga (não conta como pendente)',
      amount: 120.00,
      due_date: '2026-10-10',
      status: 'paga',
      created_at: '',
      updated_at: '',
    }
  ];

  const kpis = calculateMonthlyKPIs(accounts, transactions, payables, 10, 2026, '2026-10-26');

  // Total balance: Initial 2000 + 1500 (Oct revenue) - 250 (Oct expense) = 3250.00
  // Note: tx-sep-1 (Sept) is before initial_balance_date (2026-10-01) and is correctly ignored per PRD v2.6 Section 5.2
  assert.equal(kpis.currentTotalBalance, 3250.00);
  // Monthly revenue for October: 1500.00
  assert.equal(kpis.monthlyRevenue, 1500.00);
  // Monthly expense for October: 250.00
  assert.equal(kpis.monthlyExpense, 250.00);
  // Monthly result: 1500 - 250 = 1250.00
  assert.equal(kpis.monthlyResult, 1250.00);
  // Pending payables: 1200.00 (pay-1)
  assert.equal(kpis.pendingPayablesTotal, 1200.00);
  assert.equal(kpis.pendingPayablesCount, 1);
  // Projected balance: 3250 - 1200 = 2050.00
  assert.equal(kpis.projectedBalance, 2050.00);
});

test('calculateCategoryBreakdown: groups and computes percentages', () => {
  const categories: Category[] = [
    { id: 'cat-1', user_id: 'u1', name: 'Alimentação', type: 'despesa', color: '#EF4444', icon: 'utensils', is_system: true, created_at: '', updated_at: '' },
    { id: 'cat-2', user_id: 'u1', name: 'Transporte', type: 'despesa', color: '#F59E0B', icon: 'car', is_system: true, created_at: '', updated_at: '' }
  ];

  const transactions: Transaction[] = [
    { id: '1', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Restaurante', amount: 300, type: 'despesa', transaction_date: '2026-10-01', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
    { id: '2', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Padaria', amount: 100, type: 'despesa', transaction_date: '2026-10-02', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
    { id: '3', user_id: 'u1', account_id: 'a1', category_id: 'cat-2', description: 'Combustível', amount: 100, type: 'despesa', transaction_date: '2026-10-03', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' }
  ];

  const breakdown = calculateCategoryBreakdown(transactions, categories, 'despesa', 10, 2026);
  assert.equal(breakdown.length, 2);
  // cat-1 total = 400 (80%), cat-2 total = 100 (20%)
  assert.equal(breakdown[0].categoryId, 'cat-1');
  assert.equal(breakdown[0].totalAmount, 400);
  assert.equal(breakdown[0].percentage, 80);
  assert.equal(breakdown[1].categoryId, 'cat-2');
  assert.equal(breakdown[1].totalAmount, 100);
  assert.equal(breakdown[1].percentage, 20);
});

test('formatting and input parsing utilities', () => {
  assert.equal(formatCurrencyBRL(1250.5), 'R$ 1.250,50');
  assert.equal(formatCurrencyBRL(-150), '- R$ 150,00');
  assert.equal(formatDateBR('2026-10-26'), '26/10/2026');

  assert.equal(parseCurrencyInput('1.250,50'), 1250.5);
  assert.equal(parseCurrencyInput('R$ 350,00'), 350);
  assert.equal(parseCurrencyInput('99.90'), 99.9);
  assert.equal(parseCurrencyInput(''), 0);
});

test('canonical monetary precision and decimal parsing per PRD v2.6', () => {
  // Direct inputs
  assert.equal(parseCurrencyInput('1499,00'), 1499);
  assert.equal(parseCurrencyInput('1499'), 1499);
  assert.equal(parseCurrencyInput(1499), 1499);
  assert.equal(parseCurrencyInput('30,00'), 30);
  assert.equal(parseCurrencyInput('30'), 30);
  assert.equal(parseCurrencyInput(30), 30);
  assert.equal(parseCurrencyInput('400'), 400);
  assert.equal(parseCurrencyInput('400.00'), 400);
  assert.equal(parseCurrencyInput('400.000'), 400); // 3 trailing decimal zeros must not multiply into thousands!
  assert.equal(parseCurrencyInput('40.000'), 40);   // 3 trailing decimal zeros must not multiply into thousands!
  assert.equal(parseCurrencyInput('503,69'), 503.69);
  assert.equal(parseCurrencyInput('503.69'), 503.69);
  assert.equal(parseCurrencyInput('1.499,00'), 1499);
  assert.equal(parseCurrencyInput('1,499.00'), 1499);
  assert.equal(parseCurrencyInput('650,00'), 650);
  assert.equal(parseCurrencyInput('277,00'), 277);
  assert.equal(parseCurrencyInput('90,00'), 90);
  assert.equal(parseCurrencyInput('55,00'), 55);
  assert.equal(parseCurrencyInput('40,00'), 40);
});

test('Transferência entre contas (carteiras): debita origem, credita destino e não afeta receita/despesa mensal', () => {
  const accountOrigin: FinancialAccount = {
    id: 'acc-origem',
    user_id: 'user-1',
    name: 'Conta Corrente',
    account_type: 'banco',
    initial_balance: 1000.00,
    initial_balance_date: '2026-10-01',
    color: '#3B82F6',
    icon: 'building',
    is_active: true,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
  };

  const accountDest: FinancialAccount = {
    id: 'acc-destino',
    user_id: 'user-1',
    name: 'Carteira Física',
    account_type: 'dinheiro',
    initial_balance: 100.00,
    initial_balance_date: '2026-10-01',
    color: '#10B981',
    icon: 'banknote',
    is_active: true,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
  };

  const transferTx: Transaction = {
    id: 'tx-transf-1',
    user_id: 'user-1',
    account_id: 'acc-origem',
    destination_account_id: 'acc-destino',
    description: 'Saque para carteira física',
    amount: 350.00,
    type: 'transferencia',
    transaction_date: '2026-10-15',
    payment_method: 'transferencia',
    status: 'realizado',
    created_at: '2026-10-15T10:00:00Z',
    updated_at: '2026-10-15T10:00:00Z',
  };

  const txs = [transferTx];

  // Balance calculations
  const originBalance = calculateAccountBalance(accountOrigin, txs);
  const destBalance = calculateAccountBalance(accountDest, txs);
  const totalBalance = calculateTotalBalance([accountOrigin, accountDest], txs);

  // Origin: 1000 - 350 = 650
  assert.equal(originBalance, 650.00);
  // Destination: 100 + 350 = 450
  assert.equal(destBalance, 450.00);
  // Total across all wallets remains invariant: 1100
  assert.equal(totalBalance, 1100.00);

  // Monthly KPIs: Transfers MUST NOT enter as revenue or expense
  const kpis = calculateMonthlyKPIs([accountOrigin, accountDest], txs, [], 10, 2026);
  assert.equal(kpis.monthlyRevenue, 0);
  assert.equal(kpis.monthlyExpense, 0);
  assert.equal(kpis.currentTotalBalance, 1100.00);
});

test('Orçamento por Categoria: cálculo de teto, gasto e margem restante', () => {
  const budgetAmount = 800.00;
  const spentAmount = 600.00;
  const pct = Math.round((spentAmount / budgetAmount) * 100);
  const remaining = budgetAmount - spentAmount;

  assert.equal(pct, 75);
  assert.equal(remaining, 200.00);

  // Test overbudget
  const overSpent = 950.00;
  const overPct = Math.round((overSpent / budgetAmount) * 100);
  const overRemaining = budgetAmount - overSpent;

  assert.equal(overPct, 119);
  assert.equal(overRemaining, -150.00);
});

test('Despesas parceladas: divisão exata e centavos residuais sem distorcer o saldo da conta', () => {
  // Test 1: Divisão exata de R$ 1.200,00 em 12x
  const schedule12x = generateInstallmentSchedule(1200, 12, '2026-11-02', 'Smartphone Samsung', 'realizado');
  assert.equal(schedule12x.length, 12);
  assert.equal(schedule12x[0].amount, 100);
  assert.equal(schedule12x[0].status, 'realizado');
  assert.equal(schedule12x[0].description, 'Smartphone Samsung (1/12)');
  assert.equal(schedule12x[0].date, '2026-11-02');

  // Parcelas 2 a 12 devem ser pendentes nos meses seguintes
  assert.equal(schedule12x[1].amount, 100);
  assert.equal(schedule12x[1].status, 'pendente');
  assert.equal(schedule12x[1].description, 'Smartphone Samsung (2/12)');
  assert.equal(schedule12x[1].date, '2026-12-02');
  assert.equal(schedule12x[11].amount, 100);
  assert.equal(schedule12x[11].status, 'pendente');
  assert.equal(schedule12x[11].description, 'Smartphone Samsung (12/12)');
  assert.equal(schedule12x[11].date, '2027-10-02');

  // Soma total de todas as parcelas deve ser estritamente igual a 1200
  const sum12x = schedule12x.reduce((acc, cur) => acc + cur.amount, 0);
  assert.equal(Math.round(sum12x * 100) / 100, 1200);

  // Test 2: Divisão com dízima/centavos residuais (R$ 100 em 3x = 33,34 + 33,33 + 33,33)
  const schedule3x = generateInstallmentSchedule(100, 3, '2026-11-15', 'Tênis de Corrida', 'realizado');
  assert.equal(schedule3x.length, 3);
  assert.equal(schedule3x[0].amount, 33.34);
  assert.equal(schedule3x[1].amount, 33.33);
  assert.equal(schedule3x[2].amount, 33.33);
  const sum3x = schedule3x.reduce((acc, cur) => acc + cur.amount, 0);
  assert.equal(Math.round(sum3x * 100) / 100, 100);

  // Test 3: Impacto no saldo bancário: apenas a 1ª parcela realizada (R$ 100) debita o saldo
  const account: FinancialAccount = {
    id: 'acc-teste-parcelas',
    user_id: 'user-1',
    name: 'Conta Corrente',
    account_type: 'banco',
    initial_balance: 1000.00,
    initial_balance_date: '2026-11-01',
    color: '#10B981',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const installmentTxs: Transaction[] = schedule12x.map((item, idx) => ({
    id: `tx-parc-${idx + 1}`,
    user_id: 'user-1',
    account_id: account.id,
    description: item.description,
    amount: item.amount,
    amount_cents: item.amountCents,
    type: 'despesa',
    transaction_date: item.date,
    payment_method: 'cartao_credito',
    status: item.status,
    installment_number: item.installmentNumber,
    total_installments: item.totalInstallments,
    created_at: '2026-11-02T10:00:00Z',
    updated_at: '2026-11-02T10:00:00Z',
  }));

  const currentBalance = calculateAccountBalance(account, installmentTxs);
  // O saldo deve ser 1000 - 100 = 900 (e NÃO 1000 - 1200 = -200)
  assert.equal(currentBalance, 900.00);
});

test('calculateCategoryBudgetStatuses: identifies warning (80%) and exceeded (100%) thresholds accurately', () => {
  const categories: Category[] = [
    {
      id: 'cat-alimentacao',
      user_id: 'user-1',
      name: 'Alimentação',
      type: 'despesa',
      color: '#10B981',
      icon: 'utensils',
      is_system: true,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'cat-lazer',
      user_id: 'user-1',
      name: 'Lazer',
      type: 'despesa',
      color: '#F59E0B',
      icon: 'gamepad',
      is_system: false,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'cat-transporte',
      user_id: 'user-1',
      name: 'Transporte',
      type: 'despesa',
      color: '#3B82F6',
      icon: 'car',
      is_system: true,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'cat-salario',
      user_id: 'user-1',
      name: 'Salário',
      type: 'receita', // Receita deve ser ignorada em orçamentos de despesa
      color: '#10B981',
      icon: 'wallet',
      is_system: true,
      created_at: '',
      updated_at: '',
    }
  ];

  const budgets: CategoryBudget[] = [
    {
      id: 'b-alim',
      user_id: 'user-1',
      category_id: 'cat-alimentacao',
      month: 11,
      year: 2026,
      budget_amount: 1000.00,
      spent_amount: 0,
      alert_threshold_percentage: 80,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'b-lazer',
      user_id: 'user-1',
      category_id: 'cat-lazer',
      month: 11,
      year: 2026,
      budget_amount: 500.00,
      spent_amount: 0,
      alert_threshold_percentage: 80,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'b-transp',
      user_id: 'user-1',
      category_id: 'cat-transporte',
      month: 11,
      year: 2026,
      budget_amount: 400.00,
      spent_amount: 0,
      alert_threshold_percentage: 80,
      created_at: '',
      updated_at: '',
    }
  ];

  const transactions: Transaction[] = [
    // Alimentação: gastou 850 de 1000 (85% -> warning)
    {
      id: 'tx-1',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-alimentacao',
      description: 'Supermercado Mensal',
      amount: 850.00,
      type: 'despesa',
      transaction_date: '2026-11-10',
      payment_method: 'cartao_credito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Lazer: gastou 600 de 500 (120% -> exceeded)
    {
      id: 'tx-2',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-lazer',
      description: 'Show de Música',
      amount: 600.00,
      type: 'despesa',
      transaction_date: '2026-11-12',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Transporte: gastou 150 de 400 (37.5% -> ok)
    {
      id: 'tx-3',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-transporte',
      description: 'Combustível',
      amount: 150.00,
      type: 'despesa',
      transaction_date: '2026-11-05',
      payment_method: 'cartao_debito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Transação pendente não deve contar nos gastos do orçamento
    {
      id: 'tx-4',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-transporte',
      description: 'Manutenção futura',
      amount: 500.00,
      type: 'despesa',
      transaction_date: '2026-11-28',
      payment_method: 'boleto',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    // Transação de outro mês (outubro) não deve contar em novembro
    {
      id: 'tx-5',
      user_id: 'user-1',
      account_id: 'acc-1',
      category_id: 'cat-transporte',
      description: 'Combustível Outubro',
      amount: 300.00,
      type: 'despesa',
      transaction_date: '2026-10-25',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  const result = calculateCategoryBudgetStatuses(categories, transactions, budgets, 11, 2026);

  assert.equal(result.totalBudgeted, 1900.00); // 1000 + 500 + 400
  assert.equal(result.totalSpentInBudgeted, 1600.00); // 850 + 600 + 150
  assert.equal(result.totalRemaining, 300.00); // 1900 - 1600
  assert.equal(result.warningCount, 1);
  assert.equal(result.exceededCount, 1);
  assert.equal(result.hasWarnings, true);
  assert.equal(result.hasExceeded, true);

  const alimItem = result.items.find(i => i.categoryId === 'cat-alimentacao');
  assert.ok(alimItem);
  assert.equal(alimItem?.status, 'warning');
  assert.equal(alimItem?.percentage, 85);
  assert.equal(alimItem?.remainingAmount, 150.00);

  const lazerItem = result.items.find(i => i.categoryId === 'cat-lazer');
  assert.ok(lazerItem);
  assert.equal(lazerItem?.status, 'exceeded');
  assert.equal(lazerItem?.percentage, 120);
  assert.equal(lazerItem?.remainingAmount, -100.00);

  const transpItem = result.items.find(i => i.categoryId === 'cat-transporte');
  assert.ok(transpItem);
  assert.equal(transpItem?.status, 'ok');
  assert.equal(transpItem?.percentage, 38);
  assert.equal(transpItem?.remainingAmount, 250.00);
});

test('Caso do Usuário: Conta Vitória com compras parceladas (óculos 66.66 e exame 50.00) deve debitar -116.66 e NUNCA -34.72 ou -400', () => {
  // Cenário 1 (Real do Usuário): Conta Vitória com saldo zerado e 2 parcelas realizadas no mês:
  // - Óculos: R$ 66,66 (1ª de 3x)
  // - Exame: R$ 50,00 (1ª de 4x)
  // O saldo deve debitar estritamente o valor das parcelas realizadas: 66.66 + 50.00 = -116.66 (e NUNCA dividir duas vezes gerando -34.72)
  const accountVitoria: FinancialAccount = {
    id: '112a71e5-d880-418d-a223-d4ff47e24d05',
    user_id: 'user-1',
    name: 'Vitoria',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-11-01',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const txsVitoriaReal: Transaction[] = [
    {
      id: 'd5764341-9480-4f8c-b39c-093aba567abd',
      user_id: 'user-1',
      account_id: '112a71e5-d880-418d-a223-d4ff47e24d05',
      description: 'oculos',
      amount: 66.66,
      amount_cents: 6666,
      total_installments: 3,
      installment_number: 1,
      installment_group_id: 'compra-oculos-vitoria',
      type: 'despesa',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: '1ee0699c-eedf-4948-bd4d-228b261ab447',
      user_id: 'user-1',
      account_id: '112a71e5-d880-418d-a223-d4ff47e24d05',
      description: 'exame',
      amount: 50.00,
      amount_cents: 5000,
      total_installments: 4,
      installment_number: 1,
      installment_group_id: 'compra-exame-vitoria',
      type: 'despesa',
      transaction_date: '2026-11-02',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  const saldoVitoriaReal = calculateAccountBalance(accountVitoria, txsVitoriaReal, '2026-11');
  // Saldo = (0 + 0) - (0 + (66.66 + 50.00)) = -116.66
  assert.equal(saldoVitoriaReal, -116.66);
  assert.notEqual(saldoVitoriaReal, -34.72);

  // Cenário Legado (Compras não-desmembradas com valor total de 200.00):
  const txsVitoriaLegado: Transaction[] = [
    {
      id: 'tx-unsplit-3x',
      user_id: 'user-1',
      account_id: '112a71e5-d880-418d-a223-d4ff47e24d05',
      description: 'Compra 200 em 3x',
      amount: 200.00,
      amount_cents: 20000,
      total_installments: 3,
      type: 'despesa',
      transaction_date: '2026-11-10',
      payment_method: 'cartao_credito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-unsplit-4x',
      user_id: 'user-1',
      account_id: '112a71e5-d880-418d-a223-d4ff47e24d05',
      description: 'Compra 200 em 4x',
      amount: 200.00,
      amount_cents: 20000,
      total_installments: 4,
      type: 'despesa',
      transaction_date: '2026-11-12',
      payment_method: 'cartao_credito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  const saldoLegado = calculateAccountBalance(accountVitoria, txsVitoriaLegado, '2026-11');
  // 200 / 3 = 66.67, 200 / 4 = 50.00 => Saldo = -116.67
  assert.equal(saldoLegado, -116.67);

  // Cenário 2: Conta com Saldo Inicial + Entradas - (Saídas Avulsas + Parcela do mês)
  const accountCompleta: FinancialAccount = {
    id: 'acc-completa',
    user_id: 'user-1',
    name: 'Conta Principal',
    account_type: 'banco',
    initial_balance: 1000.00,
    initial_balance_date: '2026-11-01',
    color: '#10B981',
    icon: 'landmark',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const txsCompleta: Transaction[] = [
    // Entrada: Salário R$ 3.000,00
    {
      id: 'tx-salario',
      user_id: 'user-1',
      account_id: 'acc-completa',
      description: 'Salário',
      amount: 3000.00,
      amount_cents: 300000,
      type: 'receita',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Saída Avulsa: Mercado R$ 600,00
    {
      id: 'tx-mercado',
      user_id: 'user-1',
      account_id: 'acc-completa',
      description: 'Mercado',
      amount: 600.00,
      amount_cents: 60000,
      type: 'despesa',
      transaction_date: '2026-11-08',
      payment_method: 'cartao_debito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Compra Parcelada: Notebook R$ 2.400 em 12x (Parcela do mês = R$ 200,00)
    {
      id: 'tx-notebook-total',
      user_id: 'user-1',
      account_id: 'acc-completa',
      description: 'Notebook 12x',
      amount: 2400.00,
      amount_cents: 240000,
      total_installments: 12,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-15',
      payment_method: 'cartao_credito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  // Saldo = (Saldo Inicial [1000] + Entradas [3000]) - (Saídas Avulsas [600] + Parcela do mês [200])
  // Saldo = 4000 - 800 = 3200.00
  const saldoCompleto = calculateAccountBalance(accountCompleta, txsCompleta, '2026-11');
  assert.equal(saldoCompleto, 3200.00);
});

test('Reconciliação e Auditoria: Carteiras (R$ 1.393,23 + R$ 250,00 + R$ 80,00 - R$ 150,00) vs Resultado de Novembro (- R$ 206,77)', () => {
  // Contas reais do usuário
  const accCC: FinancialAccount = {
    id: 'acc-cc',
    user_id: 'user-real',
    name: 'Conta Corrente Principal',
    account_type: 'banco',
    initial_balance: 1550.00,
    initial_balance_date: '2026-10-31',
    color: '#10B981',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const accVale: FinancialAccount = {
    id: 'acc-vale',
    user_id: 'user-real',
    name: 'Vale',
    account_type: 'dinheiro',
    initial_balance: 250.00,
    initial_balance_date: '2026-10-31',
    color: '#3B82F6',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const accHenrique: FinancialAccount = {
    id: 'acc-henrique',
    user_id: 'user-real',
    name: 'Henrique',
    account_type: 'dinheiro',
    initial_balance: 80.00,
    initial_balance_date: '2026-10-31',
    color: '#F59E0B',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const accVitoria: FinancialAccount = {
    id: 'acc-vitoria',
    user_id: 'user-real',
    name: 'Vitoria',
    account_type: 'banco',
    initial_balance: 0.00,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'credit-card',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const accounts = [accCC, accVale, accHenrique, accVitoria];

  // Movimentações de Novembro/2026:
  // Receitas: R$ 3.675,00
  // Despesas da CC: R$ 3.831,77
  // Parcela dos Óculos na conta de Vitória: R$ 50,00
  // Total de Despesas de Novembro = R$ 3.831,77 + R$ 50,00 = R$ 3.881,77
  // Resultado = 3675 - 3881.77 = -206.77
  const txs: Transaction[] = [
    {
      id: 'tx-rec-1',
      user_id: 'user-real',
      account_id: 'acc-cc',
      description: 'Salário Vitória',
      amount: 1499.00,
      type: 'receita',
      transaction_date: '2026-11-30',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-rec-2',
      user_id: 'user-real',
      account_id: 'acc-cc',
      description: 'Salário Henrique',
      amount: 1499.00,
      type: 'receita',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-rec-3',
      user_id: 'user-real',
      account_id: 'acc-cc',
      description: 'FAXIMA igreja',
      amount: 400.00,
      type: 'receita',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-rec-4',
      user_id: 'user-real',
      account_id: 'acc-cc',
      description: 'Vale alimentação',
      amount: 277.00,
      type: 'receita',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Despesas acumuladas da Conta Corrente: R$ 3.831,77
    {
      id: 'tx-desp-cc',
      user_id: 'user-real',
      account_id: 'acc-cc',
      description: 'Despesas diversas CC',
      amount: 3831.77,
      type: 'despesa',
      transaction_date: '2026-11-15',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    // Parcela 1/4 dos Óculos na conta de Vitória: R$ 50,00
    {
      id: 'tx-oculos-1',
      user_id: 'user-real',
      account_id: 'acc-vitoria',
      description: 'Óculos (1/4x)',
      amount: 50.00,
      total_installments: 4,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-28',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    }
  ];

  // 1. Cálculo de Saldo por Carteira
  const saldoCC = calculateAccountBalance(accCC, txs, '2026-11');
  const saldoVale = calculateAccountBalance(accVale, txs, '2026-11');
  const saldoHenrique = calculateAccountBalance(accHenrique, txs, '2026-11');
  const saldoVitoria = calculateAccountBalance(accVitoria, txs, '2026-11');

  // Conta Corrente: 1550 + 3675 - 3831.77 = 1393.23
  assert.equal(saldoCC, 1393.23);
  assert.equal(saldoVale, 250.00);
  assert.equal(saldoHenrique, 80.00);
  assert.equal(saldoVitoria, -50.00);

  // 2. Cálculo dos KPIs Mensais de Novembro/2026
  const kpis = calculateMonthlyKPIs(accounts, txs, [], 11, 2026);
  assert.equal(kpis.monthlyRevenue, 3675.00);
  assert.equal(kpis.monthlyExpense, 3881.77);
  assert.equal(kpis.monthlyResult, -206.77);

  // 3. Saldo Total Consolidado das Carteiras no Mês:
  // Saldo Total = 1393.23 + 250.00 + 80.00 + (-50.00) = 1673.23
  const saldoTotalAtual = calculateTotalBalance(accounts, txs, '2026-11');
  assert.equal(saldoTotalAtual, 1673.23);

  // Com as 3 parcelas restantes da dívida de Vitória (-150,00):
  // 1393.23 + 250.00 + 80.00 - 150.00 = 1573.23
  const dividaFuturaVitoria = 150.00;
  const saldoAposQuitarDividaRestante = Math.round((saldoTotalAtual + 50.00 - dividaFuturaVitoria) * 100) / 100;
  assert.equal(saldoAposQuitarDividaRestante, 1573.23);
});

test('Movimentação parcelada editada com origem=parcela (Guarda roupa 55 em 11x) debita valor exato da parcela e não 55/11', () => {
  const acc: FinancialAccount = {
    id: 'acc-cc',
    user_id: 'u1',
    name: 'Conta Corrente Principal',
    account_type: 'banco',
    initial_balance: 1600,
    initial_balance_date: '2026-10-31',
    color: '#10B981',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const txs: any[] = [
    {
      id: 'tx-guarda-roupa',
      user_id: 'u1',
      account_id: 'acc-cc',
      description: 'Guarda roupa',
      amount: 55,
      amount_cents: 5500,
      installment_number: 1,
      total_installments: 11,
      total_amount: 605,
      origem: 'parcela',
      type: 'despesa',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
  ];

  assert.equal(calculateAccountBalance(acc, txs, '2026-11'), 1545.00);
});

test('calculateCategoryBreakdown: ignora excluídos (deleted_at) e soma sem erro de ponto flutuante', () => {
  const categories: Category[] = [
    { id: 'cat-1', user_id: 'u1', name: 'Alimentação', type: 'despesa', color: '#F97316', icon: 'utensils', is_system: true, created_at: '', updated_at: '' },
  ];
  const txs: any[] = [
    { id: '1', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Café', amount: 0.10, type: 'despesa', transaction_date: '2026-11-05', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
    { id: '2', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Lanche', amount: 0.20, type: 'despesa', transaction_date: '2026-11-06', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
    { id: '3', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Deletado', amount: 999, type: 'despesa', transaction_date: '2026-11-07', payment_method: 'pix', status: 'realizado', deleted_at: '2026-11-08', created_at: '', updated_at: '' },
  ];

  const result = calculateCategoryBreakdown(txs, categories, 'despesa', 11, 2026);
  assert.equal(result.length, 1);
  assert.equal(result[0].totalAmount, 0.30);
  assert.equal(result[0].count, 2);
});

test('calculateForwardProjection: não duplica contas futuras entre Mês 0 e Mês 1 e incorpora parcelas pendentes únicas', () => {
  const txs: any[] = [
    {
      id: 'tx-rec',
      user_id: 'u1',
      account_id: 'a1',
      description: 'Salário Fixo',
      amount: 1000,
      type: 'receita',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      is_recurring: true,
      recurrence_period: 'mensal',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-deleted-rec',
      user_id: 'u1',
      account_id: 'a1',
      description: 'Deletado',
      amount: 5000,
      type: 'receita',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      is_recurring: true,
      deleted_at: '2026-11-06',
      created_at: '',
      updated_at: '',
    },
  ];

  const payables: any[] = [
    { id: 'p-nov', user_id: 'u1', description: 'Conta Nov', amount: 100, due_date: '2026-11-20', status: 'pendente', created_at: '', updated_at: '' },
    { id: 'p-dec', user_id: 'u1', description: 'Óculos (2/3)', amount: 200, due_date: '2026-12-20', status: 'pendente', created_at: '', updated_at: '' },
  ];

  const parcelas = [
    // Already represented by payable p-dec ('Óculos') -> should not double-count
    { id: 'parc-1', compra_id: 'c1', valor: 200, mes_competencia: '2026-12', status: 'pendente', descricao: 'Óculos (2/3x)' },
    // Unique future installment ('Exame') -> should be deducted in Dec
    { id: 'parc-2', compra_id: 'c2', valor: 50, mes_competencia: '2026-12', status: 'pendente', descricao: 'Exame (2/4x)' },
  ];

  const proj = calculateForwardProjection(1000, 1000, txs, payables, 11, 2026, parcelas);
  // Mês 0 (Nov): current balance 1000 already includes realized 1000 rev, so remaining inflows = 0, obligations = 100 => netFlow -100 => 900
  assert.equal(proj.months[0].projectedIncome, 0);
  assert.equal(proj.months[0].projectedExpenses, 100);
  assert.equal(proj.months[0].netFlow, -100);
  assert.equal(proj.months[0].projectedBalance, 900);
  // Mês 1 (Dec): 900 + 1000 - (200 payable + 50 unique parcela) = 1650
  assert.equal(proj.months[1].projectedExpenses, 250);
  assert.equal(proj.months[1].projectedBalance, 1650);
  // Mês 2 (Jan): 1650 + 1000 - 0 = 2650
  assert.equal(proj.months[2].projectedBalance, 2650);
});

test('filterAndSummarizeTransactions: filtro por carteira inclui transferências recebidas no líquido', () => {
  const txs: any[] = [
    { id: 't1', user_id: 'u1', account_id: 'acc-cc', destination_account_id: 'acc-vit', description: 'Pix para Vitoria', amount: 150, type: 'transferencia', transaction_date: '2026-11-10', payment_method: 'transferencia', status: 'realizado', created_at: '', updated_at: '' },
    { id: 't2', user_id: 'u1', account_id: 'acc-vit', description: 'Exame', amount: 50, type: 'despesa', transaction_date: '2026-11-11', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
    { id: 't3', user_id: 'u1', account_id: 'acc-vit', description: 'Excluída', amount: 900, type: 'despesa', transaction_date: '2026-11-12', payment_method: 'pix', status: 'realizado', deleted_at: '2026-11-13', created_at: '', updated_at: '' },
  ];

  // Filtering by destination wallet Vitoria: sees transfer IN (+150) and expense (-50) => net +100
  const vitSummary = filterAndSummarizeTransactions(txs, {
    periodMode: 'selected',
    selectedMonth: 11,
    selectedYear: 2026,
    typeFilter: 'all',
    statusFilter: 'all',
    accountFilter: 'acc-vit',
    categoryFilter: 'all',
    search: '',
  });
  assert.equal(vitSummary.count, 2);
  assert.equal(vitSummary.transfersIn, 150);
  assert.equal(vitSummary.expense, 50);
  assert.equal(vitSummary.net, 100);

  // Global view ('all'): transfer does not inflate net (-50)
  const globalSummary = filterAndSummarizeTransactions(txs, {
    periodMode: 'selected',
    selectedMonth: 11,
    selectedYear: 2026,
    typeFilter: 'all',
    statusFilter: 'all',
    accountFilter: 'all',
    categoryFilter: 'all',
    search: '',
  });
  assert.equal(globalSummary.count, 2);
  assert.equal(globalSummary.net, -50);
});

test('calculateCategoryBudgetStatuses: 100% exato é marcado como exceeded', () => {
  const categories: Category[] = [
    { id: 'cat-1', user_id: 'u1', name: 'Mercado', type: 'despesa', color: '#10B981', icon: 'cart', is_system: true, created_at: '', updated_at: '' },
  ];
  const budgets: CategoryBudget[] = [
    { id: 'b1', user_id: 'u1', category_id: 'cat-1', month: 11, year: 2026, budget_amount: 500, spent_amount: 0, alert_threshold_percentage: 80, created_at: '', updated_at: '' },
  ];
  const txs: Transaction[] = [
    { id: '1', user_id: 'u1', account_id: 'a1', category_id: 'cat-1', description: 'Compra', amount: 500, type: 'despesa', transaction_date: '2026-11-10', payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '' },
  ];
  const res = calculateCategoryBudgetStatuses(categories, txs, budgets, 11, 2026);
  assert.equal(res.exceededCount, 1);
  assert.equal(res.items[0].status, 'exceeded');
});

test('calculateAccountBalance: parcela 1/3 realizada em Nov não bloqueia parcelas futuras (2/3, 3/3) na projeção Dez/Jan', () => {
  const acc: any = { id: 'acc-vit', initial_balance: 0, initial_balance_date: '2026-10-31' };
  const txs: any[] = [
    {
      id: 'tx-oculos-1',
      account_id: 'acc-vit',
      description: 'oculos',
      amount: 66.66,
      type: 'despesa',
      transaction_date: '2026-11-01',
      status: 'realizado',
      total_installments: 3,
      installment_number: 1,
      compra_id: 'compra-oculos',
      origem: 'parcela',
    },
  ];
  const parcelas = [
    { id: 'p1', conta_id: 'acc-vit', compra_id: 'compra-oculos', valor: 66.66, mes_competencia: '2026-11', status: 'paga' },
    { id: 'p2', conta_id: 'acc-vit', compra_id: 'compra-oculos', valor: 66.67, mes_competencia: '2026-12', status: 'pendente' },
    { id: 'p3', conta_id: 'acc-vit', compra_id: 'compra-oculos', valor: 66.67, mes_competencia: '2027-01', status: 'pendente' },
  ];

  assert.equal(calculateAccountBalance(acc, txs, '2026-11', parcelas), -66.66);
  assert.equal(calculateAccountBalance(acc, txs, '2026-12', parcelas), -133.33);
  assert.equal(calculateAccountBalance(acc, txs, '2027-01', parcelas), -200);
});

test('filterAndSummarizePayables: filtra obrigações e totais pelo mês selecionado por padrão', () => {
  const payables: PayableItem[] = [
    {
      id: 'pay-nov-pending',
      user_id: 'u1',
      description: 'Energia Novembro',
      amount: 180.50,
      due_date: '2026-11-15',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-nov-paid',
      user_id: 'u1',
      description: 'Internet Novembro',
      amount: 120.00,
      due_date: '2026-11-10',
      status: 'paga',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-dec-1',
      user_id: 'u1',
      description: 'oculos (2/3)',
      amount: 66.67,
      due_date: '2026-12-01',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-dec-2',
      user_id: 'u1',
      description: 'Exame (2/4)',
      amount: 50.00,
      due_date: '2026-12-02',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-jan-1',
      user_id: 'u1',
      description: 'oculos (3/3)',
      amount: 66.67,
      due_date: '2027-01-01',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'pay-nov-deleted',
      user_id: 'u1',
      description: 'Excluída',
      amount: 999.00,
      due_date: '2026-11-20',
      status: 'pendente',
      deleted_at: '2026-11-21T00:00:00Z',
      created_at: '',
      updated_at: '',
    },
  ];

  const novSummary = filterAndSummarizePayables(payables, {
    periodMode: 'selected',
    selectedMonth: 11,
    selectedYear: 2026,
    statusTab: 'pendente',
    search: '',
    referenceDateStr: '2026-11-23',
  });

  assert.equal(novSummary.filtered.length, 1);
  assert.equal(novSummary.filtered[0].id, 'pay-nov-pending');
  assert.equal(novSummary.pendingCount, 1);
  assert.equal(novSummary.pendingTotal, 180.50);
  assert.equal(novSummary.overdueCount, 1);
  assert.equal(novSummary.overdueTotal, 180.50);
  assert.equal(novSummary.paidTotal, 120.00);

  const decSummary = filterAndSummarizePayables(payables, {
    periodMode: 'selected',
    selectedMonth: 12,
    selectedYear: 2026,
    statusTab: 'pendente',
    search: '',
    referenceDateStr: '2026-11-23',
  });

  assert.equal(decSummary.filtered.length, 2);
  assert.deepEqual(decSummary.filtered.map(p => p.id), ['pay-dec-1', 'pay-dec-2']);
  assert.equal(decSummary.pendingTotal, 116.67);
  assert.equal(decSummary.overdueCount, 0);
  assert.equal(decSummary.paidTotal, 0);

  const allSummary = filterAndSummarizePayables(payables, {
    periodMode: 'all',
    selectedMonth: 11,
    selectedYear: 2026,
    statusTab: 'pendente',
    search: '',
    referenceDateStr: '2026-11-23',
  });

  assert.equal(allSummary.filtered.length, 4);
  assert.equal(allSummary.pendingTotal, 363.84);
});

test('Auditoria Dezembro/2026: elimina bitributação de R$ 171,66, separa positivas/negativas e unifica Visão Geral (-462,48) e Contas & Carteiras (-462,48)', () => {
  // 5 carteiras ativas reais auditadas em Dezembro/2026:
  // - Conta Corrente Principal: R$ 282,84
  // - Vale: R$ 207,00
  // - hector: R$ 1,00
  // - Henrique: -R$ 120,00
  // - Vitória: -R$ 171,66
  // Positivas = 490,84 | Negativas = -291,66 | Consolidado = 199,18
  const accCC: FinancialAccount = {
    id: 'acc-cc', user_id: 'u1', name: 'Conta Corrente Principal', account_type: 'banco',
    initial_balance: 282.84, initial_balance_date: '2026-10-31', color: '#10B981', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };
  const accVale: FinancialAccount = {
    id: 'acc-vale', user_id: 'u1', name: 'Vale', account_type: 'dinheiro',
    initial_balance: 207.00, initial_balance_date: '2026-10-31', color: '#3B82F6', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };
  const accHector: FinancialAccount = {
    id: 'acc-hector', user_id: 'u1', name: 'hector', account_type: 'dinheiro',
    initial_balance: 1.00, initial_balance_date: '2026-10-31', color: '#8B5CF6', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };
  const accHenrique: FinancialAccount = {
    id: 'acc-henrique', user_id: 'u1', name: 'Henrique', account_type: 'dinheiro',
    initial_balance: -70.00, initial_balance_date: '2026-10-31', color: '#F59E0B', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };
  const accVitoria: FinancialAccount = {
    id: 'acc-vitoria', user_id: 'u1', name: 'Vitória', account_type: 'banco',
    initial_balance: 0, initial_balance_date: '2026-10-31', color: '#EC4899', icon: 'credit-card', is_active: true, created_at: '', updated_at: '',
  };
  // Carteira inativa não pode contaminar o consolidado
  const accInativa: FinancialAccount = {
    id: 'acc-inativa', user_id: 'u1', name: 'Conta Antiga Inativa', account_type: 'banco',
    initial_balance: 1500.00, initial_balance_date: '2026-10-30', color: '#64748B', icon: 'wallet', is_active: false, created_at: '', updated_at: '',
  };

  const accounts = [accCC, accVale, accHector, accHenrique, accVitoria, accInativa];

  // Parcelas 1/x efetivadas em Novembro/2026 (na movimentação):
  // - Guarda roupa 1/11 = R$ 55,00 (saída efetivada em Dez/Henrique no cenário: 0 - 70 - 50? Vamos compor exatamente: CC 282,84 + Vale 207 + hector 1; Henrique: -70 inicial - 50 (ou -120 via 55+50=105 => inicial -15 para Henrique; Vitória: inicial -55? Não: 66.66+50=116.66 em Nov + 55? Exato:
  // Em Dez/2026: 3 parcelas pendentes = Guarda roupa 2/11 (55,00) + Exame 2/4 (50,00) + Óculos 2/3 (66,66) = R$ 171,66.
  // Se Vitória tem 1ªs parcelas em Nov (50,00 Exame + 66,66 Óculos = 116,66) e em Dez soma Exame 2/4 (50,00) => precisamos exatamente Vitória = -171,66 e Henrique = -120,00!
  // Vamos colocar Óculos 1/3 (Nov) = 66,66 em Vitória, Óculos 2/3 (Dez) = 66,66 em Vitória, Exame 1/4 (Nov) = 50,00 em Henrique? Espere: 66.66 + 66.66 + ...:
  // Mais simples e 100% realista:
  // Vitória: 1ª de Óculos (66,66) Nov? Não, 55+50+66.66 = 171.66! Exato! Em Vitória: initial_balance = 0, Guarda roupa 2/11 (55,00) + Exame 2/4 (50,00) + Óculos 2/3 (66,66) = -171,66, e Henrique: initial_balance = -120,00 (ou despesa Nov -120)!
  // Melhor ainda: colocar Guarda roupa 1/11 em Nov (-55 na CC/Henrique) e 2/11..11/11 (10x55 = 550) em Henrique? Espere: se 2/11 (55) está em Henrique (-65 - 55 = -120) e Exame 2/4 (50) + Óculos 2/3 (66,66) + avulsa Nov (55) = -171,66 em Vitória!
  // Conferindo: Henrique inicial (-65) - Guarda roupa 2/11 (55) = -120,00; Vitória inicial (0) - Exame 1/4 Nov (50) - Óculos 1/3 Nov (66,66? Não, 55 em Nov? Se Vitória teve 55 em Nov avulso? ou initial -55.00 + -50 -66.66 = -171.66!):
  accHenrique.initial_balance = -65.00;
  accVitoria.initial_balance = -55.00;
  // Verificando:
  // Vitória em Dez/2026 = -55,00 - Exame 2/4 (50,00) - Óculos 2/3 (66,66) = -171,66!
  // Henrique em Dez/2026 = -65,00 - Guarda roupa 2/11 (55,00) = -120,00!
  // Parcelas pendentes em Dez/2026 (<= 2026-12): 55,00 + 50,00 + 66,66 = R$ 171,66!
  // E parcelas > 2026-12:
  // - Guarda roupa 3/11..11/11 = 9 x 55,00 = R$ 495,00
  // - Exame 3/4..4/4 = 2 x 50,00 = R$ 100,00
  // - Óculos 3/3 = 1 x 66,66 = R$ 66,66
  // Total futuras (> 2026-12) = 495,00 + 100,00 + 66,66 = R$ 661,66!
  // Total bruto de 15 parcelas pendentes (3 em Dez + 12 futuras) = 171,66 + 661,66 = R$ 833,32!

  const parcelas: any[] = [];
  const payables: PayableItem[] = [];
  const transactions: Transaction[] = [];

  // Guarda roupa 2/11..11/11 (10 parcelas de 55,00 a partir de Dez/2026)
  for (let n = 2; n <= 11; n++) {
    const offset = n - 2; // 0 = Dec 2026, 9 = Sep 2027
    const totalM = 12 + offset;
    const y = 2026 + Math.floor((totalM - 1) / 12);
    const m = ((totalM - 1) % 12) + 1;
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const due = `${ym}-01`;
    const txId = `tx-gr-${n}`;
    transactions.push({
      id: txId, user_id: 'u1', account_id: accHenrique.id, description: `Guarda roupa (${n}/11)`,
      amount: 55.00, amount_cents: 5500, type: 'despesa', transaction_date: due, payment_method: 'pix',
      status: 'pendente', total_installments: 11, installment_number: n, compra_id: 'c-gr', origem: 'parcela',
      created_at: '', updated_at: '',
    });
    parcelas.push({
      id: `parc-gr-${n}`, conta_id: accHenrique.id, compra_id: 'c-gr', numero: n,
      valor: 55.00, mes_competencia: ym, status: 'pendente', descricao: `Guarda roupa (${n}/11)`, source_tx_id: txId,
    });
    payables.push({
      id: `pay-gr-${n}`, user_id: 'u1', transaction_id: txId, expected_account_id: accHenrique.id,
      description: `Guarda roupa (${n}/11)`, amount: 55.00, amount_cents: 5500, due_date: due,
      status: 'pendente', compra_id: 'c-gr', installment_number: n, created_at: '', updated_at: '',
    } as any);
  }

  // Exame 2/4..4/4 (3 parcelas de 50,00 a partir de Dez/2026)
  for (let n = 2; n <= 4; n++) {
    const offset = n - 2;
    const totalM = 12 + offset;
    const y = 2026 + Math.floor((totalM - 1) / 12);
    const m = ((totalM - 1) % 12) + 1;
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const due = `${ym}-02`;
    const txId = `tx-ex-${n}`;
    transactions.push({
      id: txId, user_id: 'u1', account_id: accVitoria.id, description: `Exame (${n}/4)`,
      amount: 50.00, amount_cents: 5000, type: 'despesa', transaction_date: due, payment_method: 'pix',
      status: 'pendente', total_installments: 4, installment_number: n, compra_id: 'c-ex', origem: 'parcela',
      created_at: '', updated_at: '',
    });
    parcelas.push({
      id: `parc-ex-${n}`, conta_id: accVitoria.id, compra_id: 'c-ex', numero: n,
      valor: 50.00, mes_competencia: ym, status: 'pendente', descricao: `Exame (${n}/4)`, source_tx_id: txId,
    });
    payables.push({
      id: `pay-ex-${n}`, user_id: 'u1', transaction_id: txId, expected_account_id: accVitoria.id,
      description: `Exame (${n}/4)`, amount: 50.00, amount_cents: 5000, due_date: due,
      status: 'pendente', compra_id: 'c-ex', installment_number: n, created_at: '', updated_at: '',
    } as any);
  }

  // Óculos 2/3..3/3 (2 parcelas de 66,66 a partir de Dez/2026)
  for (let n = 2; n <= 3; n++) {
    const offset = n - 2;
    const totalM = 12 + offset;
    const y = 2026 + Math.floor((totalM - 1) / 12);
    const m = ((totalM - 1) % 12) + 1;
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    const due = `${ym}-01`;
    const txId = `tx-oc-${n}`;
    transactions.push({
      id: txId, user_id: 'u1', account_id: accVitoria.id, description: `oculos (${n}/3)`,
      amount: 66.66, amount_cents: 6666, type: 'despesa', transaction_date: due, payment_method: 'pix',
      status: 'pendente', total_installments: 3, installment_number: n, compra_id: 'c-oc', origem: 'parcela',
      created_at: '', updated_at: '',
    });
    parcelas.push({
      id: `parc-oc-${n}`, conta_id: accVitoria.id, compra_id: 'c-oc', numero: n,
      valor: 66.66, mes_competencia: ym, status: 'pendente', descricao: `oculos (${n}/3)`, source_tx_id: txId,
    });
    payables.push({
      id: `pay-oc-${n}`, user_id: 'u1', transaction_id: txId, expected_account_id: accVitoria.id,
      description: `oculos (${n}/3)`, amount: 66.66, amount_cents: 6666, due_date: due,
      status: 'pendente', compra_id: 'c-oc', installment_number: n, created_at: '', updated_at: '',
    } as any);
  }

  // 1. Verificar resumo das carteiras
  const walletSummary = calculateWalletBalancesSummary(accounts, transactions, '2026-12', parcelas);
  assert.equal(walletSummary.activeAccountsCount, 5);
  assert.equal(walletSummary.inactiveAccountsCount, 1);
  assert.equal(walletSummary.positiveWalletsCount, 3);
  assert.equal(walletSummary.negativeWalletsCount, 2);
  assert.equal(walletSummary.positiveWalletsTotal, 490.84);
  assert.equal(walletSummary.negativeWalletsTotal, 291.66);
  assert.equal(walletSummary.negativeWalletsSignedTotal, -291.66);
  assert.equal(walletSummary.consolidatedBalance, 199.18);

  const vitoriaItem = walletSummary.accountBalances.find(b => b.account.id === 'acc-vitoria');
  const henriqueItem = walletSummary.accountBalances.find(b => b.account.id === 'acc-henrique');
  assert.equal(vitoriaItem?.balance, -171.66);
  assert.equal(henriqueItem?.balance, -120.00);

  // 2. Verificar KPIs da Visão Geral (Dezembro/2026) — zero dupla contagem!
  const kpis = calculateMonthlyKPIs(accounts, transactions, payables, 12, 2026, '2026-12-01', parcelas);
  assert.equal(kpis.currentTotalBalance, 199.18);
  assert.equal(kpis.positiveWalletsTotal, 490.84);
  assert.equal(kpis.negativeWalletsTotal, 291.66);
  assert.equal(kpis.negativeWalletsSignedTotal, -291.66);
  assert.equal(kpis.pendingPayablesCount, 15);
  assert.equal(kpis.pendingPayablesTotal, 833.32);
  assert.equal(kpis.obligationsAlreadyInMonthBalance, 171.66);
  assert.equal(kpis.obligationsAlreadyInMonthCount, 3);
  assert.equal(kpis.pendingObligationsForProjection, 661.66);
  assert.equal(kpis.pendingObligationsForProjectionCount, 12);
  assert.equal(kpis.projectedBalance, -462.48); // Antes bugado em -634,14; agora reconciliado sem bitributação!

  // 3. Verificar Contas & Carteiras via engine centralizado
  const overview = calculateAccountsOverview(accounts, transactions, payables, parcelas, 12, 2026, '2026-12-01');
  assert.equal(overview.walletSummary.consolidatedBalance, 199.18);
  assert.equal(overview.parcelasMesAtualTotal, 171.66);
  assert.equal(overview.parcelasFuturasTotal, 661.66);
  assert.equal(overview.parcelasFuturasCount, 12);
  assert.equal(overview.saldoAposParcelasFuturas, -462.48);
  assert.equal(overview.kpis.projectedBalance, -462.48);

  // 4. Verificar Projeção 90 Dias (Mês 0 = Dezembro/2026 não duplica R$ 171,66 já abatidos em 199,18)
  const forward = calculateForwardProjection(kpis.currentTotalBalance, kpis.monthlyRevenue, transactions, payables, 12, 2026, parcelas);
  assert.equal(forward.months[0].projectedExpenses, 0); // As 3 parcelas de Dez já estão abatidas no saldo de competência
  assert.equal(forward.months[0].projectedBalance, 199.18);
  // Mês 1 (Jan/2027) desconta as 3 parcelas de Janeiro (55 + 50 + 66,66 = 171,66)
  assert.equal(forward.months[1].projectedExpenses, 171.66);
  assert.equal(forward.months[1].projectedBalance, 27.52);

  // 5. Se existir uma conta a pagar AVULSA (não-parcelada) pendente em Dezembro, ela entra em Visão Geral (obrigações pendentes),
  // enquanto "Saldo Após Parcelas Futuras" mantém regra própria (somente parcelas > mês)
  const withStandalonePayable: PayableItem[] = [
    ...payables,
    {
      id: 'pay-avulsa-dec',
      user_id: 'u1',
      description: 'Internet Dezembro',
      amount: 100.00,
      amount_cents: 10000,
      due_date: '2026-12-20',
      status: 'pendente',
      created_at: '',
      updated_at: '',
    },
  ];
  const kpisWithAvulsa = calculateMonthlyKPIs(accounts, transactions, withStandalonePayable, 12, 2026, '2026-12-01', parcelas);
  const overviewWithAvulsa = calculateAccountsOverview(accounts, transactions, withStandalonePayable, parcelas, 12, 2026, '2026-12-01');
  assert.equal(kpisWithAvulsa.pendingPayablesTotal, 933.32);
  assert.equal(kpisWithAvulsa.obligationsAlreadyInMonthBalance, 171.66);
  assert.equal(kpisWithAvulsa.pendingObligationsForProjection, 761.66);
  assert.equal(kpisWithAvulsa.projectedBalance, -562.48); // 199,18 - 761,66
  assert.equal(overviewWithAvulsa.saldoAposParcelasFuturas, -462.48); // Regra própria: 199,18 - 661,66 (sem avulsas)
});

test('Regressão de carteiras: todas positivas, todas negativas, zeradas, inativas e excluídas', () => {
  const mkAcc = (id: string, name: string, init: number, isActive = true, deletedAt?: string): FinancialAccount & { deleted_at?: string | null } => ({
    id, user_id: 'u1', name, account_type: 'banco', initial_balance: init,
    initial_balance_date: '2026-11-01', color: '#10B981', icon: 'wallet',
    is_active: isActive, deleted_at: deletedAt || null, created_at: '', updated_at: '',
  });

  // 1. Apenas carteiras positivas
  const onlyPos = calculateWalletBalancesSummary([mkAcc('1', 'A', 500), mkAcc('2', 'B', 250.55)], [], '2026-11');
  assert.equal(onlyPos.positiveWalletsTotal, 750.55);
  assert.equal(onlyPos.negativeWalletsTotal, 0);
  assert.equal(onlyPos.negativeWalletsSignedTotal, 0);
  assert.equal(onlyPos.consolidatedBalance, 750.55);

  // 2. Todas as carteiras negativas
  const allNeg = calculateWalletBalancesSummary([mkAcc('1', 'A', -120.40), mkAcc('2', 'B', -79.60)], [], '2026-11');
  assert.equal(allNeg.positiveWalletsTotal, 0);
  assert.equal(allNeg.positiveWalletsCount, 0);
  assert.equal(allNeg.negativeWalletsTotal, 200.00);
  assert.equal(allNeg.negativeWalletsSignedTotal, -200.00);
  assert.equal(allNeg.negativeWalletsCount, 2);
  assert.equal(allNeg.consolidatedBalance, -200.00);

  // 3. Carteiras zeradas + inativas + excluídas (deleted_at)
  const mixed = calculateWalletBalancesSummary([
    mkAcc('1', 'Zera 1', 0, true),
    mkAcc('2', 'Zera 2', 0, true),
    mkAcc('3', 'Inativa', 9999, false),
    mkAcc('4', 'Excluida', -5000, true, '2026-11-10T00:00:00Z'),
  ], [], '2026-11');
  assert.equal(mixed.activeAccountsCount, 2);
  assert.equal(mixed.inactiveAccountsCount, 1);
  assert.equal(mixed.zeroWalletsCount, 2);
  assert.equal(mixed.positiveWalletsTotal, 0);
  assert.equal(mixed.negativeWalletsTotal, 0);
  assert.equal(mixed.consolidatedBalance, 0);
});

test('Regressão: transferências ajustam saldos positivo/negativo sem alterar consolidado ou receitas/despesas', () => {
  const accPos: FinancialAccount = {
    id: 'a-pos', user_id: 'u1', name: 'CC', account_type: 'banco', initial_balance: 300,
    initial_balance_date: '2026-11-01', color: '#10B981', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };
  const accNeg: FinancialAccount = {
    id: 'a-neg', user_id: 'u1', name: 'Vitória', account_type: 'banco', initial_balance: -150,
    initial_balance_date: '2026-11-01', color: '#EC4899', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };

  const beforeKpis = calculateMonthlyKPIs([accPos, accNeg], [], [], 11, 2026);
  assert.equal(beforeKpis.currentTotalBalance, 150);
  assert.equal(beforeKpis.positiveWalletsTotal, 300);
  assert.equal(beforeKpis.negativeWalletsSignedTotal, -150);

  // Transfere R$ 150 da CC (300 -> 150) para cobrir Vitória (-150 -> 0)
  const transfer: Transaction = {
    id: 'tr-1', user_id: 'u1', account_id: 'a-pos', destination_account_id: 'a-neg',
    description: 'Cobertura Vitória', amount: 150, type: 'transferencia', transaction_date: '2026-11-15',
    payment_method: 'transferencia', status: 'realizado', created_at: '', updated_at: '',
  };

  const afterKpis = calculateMonthlyKPIs([accPos, accNeg], [transfer], [], 11, 2026);
  assert.equal(afterKpis.currentTotalBalance, 150); // Consolidado invariante!
  assert.equal(afterKpis.positiveWalletsTotal, 150);
  assert.equal(afterKpis.negativeWalletsSignedTotal, 0);
  assert.equal(afterKpis.zeroWalletsCount, 1);
  assert.equal(afterKpis.monthlyRevenue, 0);
  assert.equal(afterKpis.monthlyExpense, 0);
});

test('Regressão: saldos iniciais não duplicam, lançamentos pré-data inicial são ignorados, edição e exclusão atualizam KPIs', () => {
  const acc: FinancialAccount = {
    id: 'a-main', user_id: 'u1', name: 'Principal', account_type: 'banco',
    initial_balance: 1000, initial_balance_date: '2026-11-01',
    color: '#10B981', icon: 'wallet', is_active: true, created_at: '', updated_at: '',
  };

  const txs: Transaction[] = [
    // Anterior à initial_balance_date: DEVE ser ignorado no saldo
    {
      id: 'tx-pre', user_id: 'u1', account_id: 'a-main', description: 'Gasto Outubro',
      amount: 400, type: 'despesa', transaction_date: '2026-10-20', payment_method: 'pix',
      status: 'realizado', created_at: '', updated_at: '',
    },
    // No período válido
    {
      id: 'tx-nov', user_id: 'u1', account_id: 'a-main', description: 'Mercado',
      amount: 250, type: 'despesa', transaction_date: '2026-11-10', payment_method: 'pix',
      status: 'realizado', created_at: '', updated_at: '',
    },
  ];
  const payables: PayableItem[] = [
    {
      id: 'p-1', user_id: 'u1', description: 'Luz', amount: 180,
      due_date: '2026-11-25', status: 'pendente', created_at: '', updated_at: '',
    },
  ];

  const k1 = calculateMonthlyKPIs([acc], txs, payables, 11, 2026, '2026-11-15');
  assert.equal(k1.currentTotalBalance, 750); // 1000 - 250 (ignora -400 pré-data inicial)
  assert.equal(k1.projectedBalance, 570); // 750 - 180

  // Alteração do valor da movimentação (250 -> 1250 -> carteira fica negativa em -250)
  const editedTxs = txs.map(t => t.id === 'tx-nov' ? { ...t, amount: 1250 } : t);
  const k2 = calculateMonthlyKPIs([acc], editedTxs, payables, 11, 2026, '2026-11-15');
  assert.equal(k2.currentTotalBalance, -250);
  assert.equal(k2.positiveWalletsTotal, 0);
  assert.equal(k2.negativeWalletsSignedTotal, -250);
  assert.equal(k2.projectedBalance, -430);

  // Exclusão lógica (deleted_at) restaura o saldo inicial exato (1000)
  const deletedTxs = editedTxs.map(t => t.id === 'tx-nov' ? { ...t, deleted_at: '2026-11-16T00:00:00Z' } : t);
  const k3 = calculateMonthlyKPIs([acc], deletedTxs, payables, 11, 2026, '2026-11-15');
  assert.equal(k3.currentTotalBalance, 1000);
  assert.equal(k3.positiveWalletsTotal, 1000);
  assert.equal(k3.negativeWalletsSignedTotal, 0);
  assert.equal(k3.monthlyExpense, 0);
  assert.equal(k3.projectedBalance, 820);
});

test('calculateCategoryBreakdown: consolidates multiple orphaned or missing category_ids into a single Sem Categoria item', () => {
  const categories: Category[] = [
    {
      id: 'cat-food',
      user_id: 'u1',
      name: 'Alimentação',
      type: 'despesa',
      color: '#10B981',
      icon: 'utensils',
      is_system: true,
      created_at: '',
      updated_at: '',
    },
  ];

  const txs: Transaction[] = [
    {
      id: 'tx-1', user_id: 'u1', account_id: 'a1', category_id: 'cat-food',
      description: 'Almoço', amount: 100, type: 'despesa',
      transaction_date: '2026-12-05', payment_method: 'pix', status: 'realizado',
      created_at: '', updated_at: '',
    },
    {
      id: 'tx-2', user_id: 'u1', account_id: 'a1', category_id: 'deleted-cat-1',
      description: 'Órfã 1', amount: 50, type: 'despesa',
      transaction_date: '2026-12-06', payment_method: 'pix', status: 'realizado',
      created_at: '', updated_at: '',
    },
    {
      id: 'tx-3', user_id: 'u1', account_id: 'a1', category_id: 'deleted-cat-2',
      description: 'Órfã 2', amount: 30, type: 'despesa',
      transaction_date: '2026-12-07', payment_method: 'pix', status: 'realizado',
      created_at: '', updated_at: '',
    },
    {
      id: 'tx-4', user_id: 'u1', account_id: 'a1',
      description: 'Sem cat explícita', amount: 20, type: 'despesa',
      transaction_date: '2026-12-08', payment_method: 'pix', status: 'realizado',
      created_at: '', updated_at: '',
    },
  ];

  const breakdown = calculateCategoryBreakdown(txs, categories, 'despesa', 12, 2026);
  assert.equal(breakdown.length, 2);
  const food = breakdown.find(b => b.categoryId === 'cat-food');
  const uncategorized = breakdown.filter(b => b.categoryName === 'Sem Categoria');
  assert.equal(uncategorized.length, 1);
  assert.equal(uncategorized[0].totalAmount, 100);
  assert.equal(uncategorized[0].count, 3);
  assert.equal(food?.totalAmount, 100);
});

test('filterDashboardRecentTransactions: strictly filters to selected month/year and ignores future 2027 installments', () => {
  const txs: Transaction[] = [
    {
      id: 'tx-future', user_id: 'u1', account_id: 'a1', description: 'Guarda roupa (11/11)',
      amount: 55, type: 'despesa', transaction_date: '2027-09-01', payment_method: 'cartao_credito',
      status: 'pendente', created_at: '2026-12-01T10:00:00Z', updated_at: '',
    },
    {
      id: 'tx-dec-1', user_id: 'u1', account_id: 'a1', description: 'Mercado Dezembro',
      amount: 210, type: 'despesa', transaction_date: '2026-12-10', payment_method: 'pix',
      status: 'realizado', created_at: '2026-12-10T10:00:00Z', updated_at: '',
    },
    {
      id: 'tx-dec-2', user_id: 'u1', account_id: 'a1', description: 'Salário Dezembro',
      amount: 3500, type: 'receita', transaction_date: '2026-12-05', payment_method: 'pix',
      status: 'realizado', created_at: '2026-12-05T10:00:00Z', updated_at: '',
    },
    {
      id: 'tx-dec-deleted', user_id: 'u1', account_id: 'a1', description: 'Apagado',
      amount: 99, type: 'despesa', transaction_date: '2026-12-12', payment_method: 'pix',
      status: 'realizado', created_at: '', updated_at: '', deleted_at: '2026-12-12T12:00:00Z',
    },
  ];

  const decList = filterDashboardRecentTransactions(txs, 12, 2026);
  assert.equal(decList.length, 2);
  assert.deepEqual(decList.map(t => t.id), ['tx-dec-1', 'tx-dec-2']);

  const searched = filterDashboardRecentTransactions(txs, 12, 2026, 'salário');
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'tx-dec-2');
});

test('sortPendingObligationsForDashboard: orders overdue first, then selected month, then future months', () => {
  const payables: PayableItem[] = [
    {
      id: 'p-future', user_id: 'u1', description: 'Parcela Futuro', amount: 100,
      due_date: '2027-02-01', status: 'pendente', created_at: '', updated_at: '',
    },
    {
      id: 'p-month', user_id: 'u1', description: 'Energia Dezembro', amount: 220,
      due_date: '2026-12-20', status: 'pendente', created_at: '', updated_at: '',
    },
    {
      id: 'p-overdue', user_id: 'u1', description: 'Internet Atrasada', amount: 120,
      due_date: '2026-11-28', status: 'pendente', created_at: '', updated_at: '',
    },
    {
      id: 'p-paid', user_id: 'u1', description: 'Já paga', amount: 50,
      due_date: '2026-12-02', status: 'paga', created_at: '', updated_at: '',
    },
  ];

  const result = sortPendingObligationsForDashboard(payables, 12, 2026, '2026-12-10');
  assert.deepEqual(result.sorted.map(p => p.id), ['p-overdue', 'p-month', 'p-future']);
  assert.equal(result.periodAndOverdueCount, 2);
  assert.equal(result.periodAndOverdueTotal, 340);
});

// ---------------------------------------------------------------------------
// Regressões das correções de Dezembro/2026 (auditoria de saldos)
// ---------------------------------------------------------------------------

test('Regressão: transação legada com id igual ao compra_id não anula a parcela do mês', () => {
  const acc: FinancialAccount = {
    id: 'acc-cc', user_id: 'u1', name: 'Conta Corrente Principal', account_type: 'banco',
    initial_balance: 0, initial_balance_date: '2026-10-31', color: '#64748B', icon: 'wallet',
    is_active: true, created_at: '', updated_at: '',
  };
  const compraId = '478aafd3-e925-408a-bba5-0ad5c386756d';

  const transactions: Transaction[] = [
    {
      // Transação legada adotada pelo motor de parcelamento: o id É o próprio compra_id (caso real de produção).
      id: compraId, user_id: 'u1', account_id: acc.id, description: 'Guarda roupa',
      amount: 55, type: 'despesa', transaction_date: '2026-11-01', payment_method: 'pix',
      status: 'realizado', total_installments: 11, installment_number: 1,
      installment_group_id: compraId, compra_id: compraId, created_at: '', updated_at: '',
    } as any,
    {
      // Parcela 2/11 de dezembro: agendada (pendente), não entra no fluxo do mês.
      id: `tx-parc-${compraId}-2`, user_id: 'u1', account_id: acc.id, description: 'Guarda roupa (2/11)',
      amount: 55, type: 'despesa', transaction_date: '2026-12-01', payment_method: 'pix',
      status: 'pendente', total_installments: 11, installment_number: 2, total_amount: 605,
      installment_group_id: compraId, compra_id: compraId, origem: 'parcela', created_at: '', updated_at: '',
    } as any,
  ];

  const parcelas: any[] = [
    { id: 'parc-gr-1', conta_id: acc.id, compra_id: compraId, numero: 1, valor: 55, mes_competencia: '2026-11', status: 'paga', descricao: 'Guarda roupa (1/11x)' },
    { id: 'parc-gr-2', conta_id: acc.id, compra_id: compraId, numero: 2, valor: 55, mes_competencia: '2026-12', status: 'pendente', descricao: 'Guarda roupa (2/11x)' },
  ];

  // 1ª parcela realizada em nov (-55) + parcela de dez pendente (-55) = -110
  // Sem a correção, tx.id === compra_id fazia a deduplicação pular a parcela de dez (-55).
  const saldo = calculateAccountBalance(acc, transactions, '2026-12', parcelas);
  assert.equal(saldo, -110);

  const summary = calculateWalletBalancesSummary([acc], transactions, '2026-12', parcelas);
  // "Parcelas do mês" = só o que pertence a dezembro (55); a de novembro é de novembro.
  assert.equal(summary.parcelasMesDeductedTotal, 55);
  assert.equal(summary.deductedPendingParcelas.length, 1);
});

test('Regressão: projeção não soma fluxo recorrente em cima de lançamento pendente do mesmo mês', () => {
  const base = {
    user_id: 'u1', account_id: 'a1', amount: 140, type: 'despesa' as const,
    payment_method: 'pix', created_at: '', updated_at: '',
  };
  const transactions: Transaction[] = [
    { ...base, id: 'tx-rec', description: 'luz', transaction_date: '2026-12-16', status: 'realizado', is_recurring: true, recurrence_period: 'mensal' } as any,
    { ...base, id: 'tx-copia-jan', description: 'luz', transaction_date: '2027-01-16', status: 'pendente' } as any,
  ];

  const forward = calculateForwardProjection(1000, 0, transactions, [], 12, 2026, []);
  // Janeiro já tem a cópia pendente (R$140): o recorrente do mesmo mês não pode ser somado de novo.
  assert.equal(forward.months[1].projectedExpenses, 140);
  // Dezembro (mês 0) não tem obrigação pendente própria.
  assert.equal(forward.months[0].projectedExpenses, 0);
});

test('Regressão: projeção conta cada série recorrente uma vez por mês (cópias históricas não somam)', () => {
  const base = {
    user_id: 'u1', account_id: 'a1', amount: 140, type: 'despesa' as const,
    payment_method: 'pix', is_recurring: true, recurrence_period: 'mensal', created_at: '', updated_at: '',
  };
  // Duas cópias da mesma série ("luz") já realizadas em meses diferentes: a replicação marca
  // todas com is_recurring, e sem deduplicação a projeção somava a mesma obrigação todo mês.
  const copias = [
    { ...base, id: 'rec-nov', description: 'luz', transaction_date: '2026-11-16', status: 'realizado' },
    { ...base, id: 'rec-dez', description: 'luz', transaction_date: '2026-12-16', status: 'realizado' },
  ] as any[];

  const forward = calculateForwardProjection(1000, 0, copias, [], 12, 2026, []);
  assert.equal(forward.months[1].projectedExpenses, 140); // e não 280
  assert.equal(forward.months[2].projectedExpenses, 140);

  // Séries diferentes continuam somando normalmente.
  const duasSeries = [...copias, { ...base, id: 'rec-aluguel', description: 'Aluguel', amount: 500, transaction_date: '2026-11-01', status: 'realizado' }] as any[];
  const forward2 = calculateForwardProjection(1000, 0, duasSeries, [], 12, 2026, []);
  assert.equal(forward2.months[1].projectedExpenses, 640); // 140 (luz) + 500 (aluguel)
});

test('Regressão: fluxo do mês respeita corte de data e não conta lançamento futuro', () => {
  const mk = (id: string, description: string, amount: number, type: 'receita' | 'despesa', date: string): Transaction =>
    ({
      id, user_id: 'u1', account_id: 'a1', description, amount, type,
      transaction_date: date, payment_method: 'pix', status: 'realizado', created_at: '', updated_at: '',
    }) as any;

  const dez = [mk('t-receita', 'Salario Vitoria', 1670, 'receita', '2026-12-28'), mk('t-despesa', 'Facebook Ads', 60, 'despesa', '2026-12-08')];

  // Com corte em 08/12: só o lançamento do dia entra.
  const ateCorte = calculatePeriodFlowSummary(dez, 12, 2026, '2026-12-08');
  assert.equal(ateCorte.revenue, 0);
  assert.equal(ateCorte.expense, 60);
  assert.equal(ateCorte.result, -60);

  // Com corte no fim do mês, o lançamento futuro conta.
  const mesInteiro = calculatePeriodFlowSummary(dez, 12, 2026, '2026-12-31');
  assert.equal(mesInteiro.revenue, 1670);
  assert.equal(mesInteiro.expense, 60);

  // Sem corte explícito vale a data de hoje: mês encerrado no passado é contado por inteiro.
  const janeiro = calculatePeriodFlowSummary([mk('t-jan', 'luz', 250, 'despesa', '2026-01-10')], 1, 2026);
  assert.equal(janeiro.expense, 250);
});







