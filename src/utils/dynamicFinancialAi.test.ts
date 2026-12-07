import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMonetaryValue, resolveDynamicFinancialQuery, DynamicAiContext } from './dynamicFinancialAi';
import { FinancialAccount, Transaction, PayableItem, Category, CategoryBudget, FinancialGoal, CompraParcelada, Parcela } from '../types/financial';

const mockAccounts: FinancialAccount[] = [
  {
    id: 'acc-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'outro',
    initial_balance: 0,
    current_balance: -116.66,
    initial_balance_date: '2026-01-01',
    color: '#8b5cf6',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  },
  {
    id: 'acc-cc',
    user_id: 'user-1',
    name: 'Conta Corrente',
    account_type: 'banco',
    initial_balance: 5000,
    current_balance: 5000,
    initial_balance_date: '2026-01-01',
    color: '#3b82f6',
    icon: 'building-2',
    is_active: true,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  },
];

const mockCategories: Category[] = [
  {
    id: 'cat-saude',
    user_id: 'user-1',
    name: 'Saúde',
    type: 'despesa',
    icon: 'Heart',
    color: '#ef4444',
    is_system: true,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  },
  {
    id: 'cat-alimentacao',
    user_id: 'user-1',
    name: 'Alimentação',
    type: 'despesa',
    icon: 'Utensils',
    color: '#f59e0b',
    is_system: true,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  },
  {
    id: 'cat-salario',
    user_id: 'user-1',
    name: 'Salário',
    type: 'receita',
    icon: 'Briefcase',
    color: '#10b981',
    is_system: true,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
  },
];

const mockTransactions: Transaction[] = [
  {
    id: 'tx-1',
    user_id: 'user-1',
    account_id: 'acc-vitoria',
    category_id: 'cat-saude',
    description: 'Óculos Vitória 1/3',
    amount: 66.66,
    type: 'despesa',
    status: 'realizado',
    transaction_date: '2026-11-05',
    effective_date: '2026-11-05',
    payment_method: 'outro',
    created_at: '2026-11-05',
    updated_at: '2026-11-05',
  },
  {
    id: 'tx-2',
    user_id: 'user-1',
    account_id: 'acc-vitoria',
    category_id: 'cat-saude',
    description: 'Exame de Sangue Vitória',
    amount: 50.00,
    type: 'despesa',
    status: 'realizado',
    transaction_date: '2026-11-08',
    effective_date: '2026-11-08',
    payment_method: 'outro',
    created_at: '2026-11-08',
    updated_at: '2026-11-08',
  },
];

const mockPayables: PayableItem[] = [
  {
    id: 'pay-1',
    user_id: 'user-1',
    description: 'Boleto Internet',
    amount: 120.00,
    due_date: '2026-11-15',
    status: 'pendente',
    category_id: 'cat-alimentacao',
    created_at: '2026-11-01',
    updated_at: '2026-11-01',
  },
];

const mockContext: DynamicAiContext = {
  userId: 'user-1',
  userName: 'Henrique',
  month: 11,
  year: 2026,
  accounts: mockAccounts,
  transactions: mockTransactions,
  payables: mockPayables,
  categories: mockCategories,
  budgets: [],
  goals: [],
  comprasParceladas: [],
  parcelas: [],
};

test('extractMonetaryValue correctly parses different currency formats', () => {
  assert.equal(extractMonetaryValue('R$ 150,00'), 150.00);
  assert.equal(extractMonetaryValue('gastei 45,90 no almoço'), 45.90);
  assert.equal(extractMonetaryValue('recebi 2500 reais'), 2500);
  assert.equal(extractMonetaryValue('R$ 1.250,50'), 1250.50);
  assert.equal(extractMonetaryValue('sem nenhum valor numerico aqui'), null);
});

test('resolveDynamicFinancialQuery returns exact balance for specific account Vitória', () => {
  const result = resolveDynamicFinancialQuery('qual o saldo da vitória?', mockContext);
  assert.ok(result.reply.includes('Vitória'));
  assert.ok(result.reply.includes('-116,66') || result.reply.includes('- 116,66') || result.reply.includes('116,66'));
  assert.equal(result.modelUsed, 'motor-dinamico-contas');
});

test('resolveDynamicFinancialQuery returns category breakdown for Saúde', () => {
  const result = resolveDynamicFinancialQuery('quanto gastei com saúde?', mockContext);
  assert.ok(result.reply.includes('Saúde'));
  assert.ok(result.reply.includes('116,66'));
  assert.equal(result.modelUsed, 'motor-dinamico-categoria');
});

test('resolveDynamicFinancialQuery asks clarification when registering expense without amount', () => {
  const result = resolveDynamicFinancialQuery('gastei no mercado', mockContext);
  assert.equal(result.requiresClarification, true);
  assert.ok(result.reply.includes('valor'));
  assert.equal(result.modelUsed, 'motor-dinamico-esclarecimento');
});

test('resolveDynamicFinancialQuery prepares action when amount and intent are provided', () => {
  const result = resolveDynamicFinancialQuery('gastei 55,00 na alimentação', mockContext);
  assert.ok(result.actionToExecute);
  assert.equal(result.actionToExecute?.type, 'create_transaction');
  assert.equal(result.actionToExecute?.params.amount, 55.00);
  assert.equal(result.actionToExecute?.params.type, 'despesa');
  assert.equal(result.actionToExecute?.params.category_id, 'cat-alimentacao');
});

test('resolveDynamicFinancialQuery returns pending payables', () => {
  const result = resolveDynamicFinancialQuery('quais contas a pagar?', mockContext);
  assert.ok(result.reply.includes('Boleto Internet'));
  assert.ok(result.reply.includes('120,00'));
  assert.equal(result.modelUsed, 'motor-dinamico-contas-pagar');
});
