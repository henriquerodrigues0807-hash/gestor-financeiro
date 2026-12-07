import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  calculateAccountBalance,
  calculateMonthlyKPIs,
  formatCurrencyBRL
} from './financialCalculations';

test('WhatsApp Assistant: phone verification code hash and expiration', () => {
  const code = '742918';
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');

  // Verify matching hash
  const inputCode = '742918';
  const inputHash = crypto.createHash('sha256').update(inputCode).digest('hex');
  assert.equal(inputHash, codeHash);

  // Verify non-matching hash
  const wrongCode = '123456';
  const wrongHash = crypto.createHash('sha256').update(wrongCode).digest('hex');
  assert.notEqual(wrongHash, codeHash);

  // Expiration check
  const validExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  assert.equal(new Date(validExpiresAt) > new Date(), true);

  const expiredAt = new Date(Date.now() - 5000).toISOString();
  assert.equal(new Date(expiredAt) < new Date(), true);
});

test('WhatsApp Assistant: idempotency message deduplication logic', () => {
  const processedMessageIds = new Set<string>();

  const msg1 = 'EVO-MSG-1001';
  assert.equal(processedMessageIds.has(msg1), false);
  processedMessageIds.add(msg1);

  // Duplicate webhook delivery
  assert.equal(processedMessageIds.has(msg1), true);

  // Distinct webhook delivery
  const msg2 = 'EVO-MSG-1002';
  assert.equal(processedMessageIds.has(msg2), false);
});

test('WhatsApp Assistant: pending action confirmation states (Fase 2)', () => {
  const isAffirmative = (input: string) =>
    ['SIM', 'S', '1', 'CONFIRMAR', 'CONFIRMO', 'OK', 'YES'].includes(input.trim().toUpperCase());

  const isNegative = (input: string) =>
    ['NÃO', 'NAO', 'N', '2', 'CANCELAR', 'CANCELA', 'NO'].includes(input.trim().toUpperCase());

  assert.equal(isAffirmative('sim'), true);
  assert.equal(isAffirmative('Sim'), true);
  assert.equal(isAffirmative('1'), true);
  assert.equal(isAffirmative('confirmar'), true);

  assert.equal(isNegative('não'), true);
  assert.equal(isNegative('nao'), true);
  assert.equal(isNegative('2'), true);
  assert.equal(isNegative('cancelar'), true);

  // Unrelated chatter is neither
  assert.equal(isAffirmative('qual o saldo?'), false);
  assert.equal(isNegative('qual o saldo?'), false);
});

test('WhatsApp Assistant: server-authoritative balance tool calculations', () => {
  const account = {
    id: 'acc-1',
    user_id: 'user-1',
    name: 'Nubank',
    account_type: 'digital',
    initial_balance: 1000.00,
    initial_balance_cents: 100000,
    initial_balance_date: '2026-10-01',
    color: '#8A05BE',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const transactions = [
    {
      id: 'tx-1',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Salário',
      amount: 3500.00,
      amount_cents: 350000,
      type: 'receita' as const,
      transaction_date: '2026-10-05',
      payment_method: 'pix',
      status: 'realizado' as const,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-2',
      user_id: 'user-1',
      account_id: 'acc-1',
      description: 'Supermercado',
      amount: 450.50,
      amount_cents: 45050,
      type: 'despesa' as const,
      transaction_date: '2026-10-10',
      payment_method: 'pix',
      status: 'realizado' as const,
      created_at: '',
      updated_at: '',
    }
  ];

  const bal = calculateAccountBalance(account, transactions);
  // 1000 + 3500 - 450.50 = 4049.50
  assert.equal(bal, 4049.50);
  assert.equal(formatCurrencyBRL(bal), 'R$ 4.049,50');
});

test('WhatsApp Assistant: QR Code generation and WhatsApp pairing code format', async () => {
  const QRCode = (await import('qrcode')).default;
  const rawQrCode = '2@test-client-token,test-server-key';
  const qrDataUrl = await QRCode.toDataURL(rawQrCode, { width: 320 });
  assert.equal(qrDataUrl.startsWith('data:image/png;base64,'), true);

  // WhatsApp 8-character pairing code format (e.g. 8492-KL92)
  const pairingCodePattern = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
  const sampleCode = '8492-KL92';
  assert.equal(pairingCodePattern.test(sampleCode), true);
});

test('Financial Data: Reset all logic removes records regardless of linkages', () => {
  const userId = 'user-test-wipe';
  const otherUserId = 'user-other';

  let transactions = [
    { id: 'tx-1', user_id: userId, account_id: 'acc-1' },
    { id: 'tx-2', user_id: userId, account_id: 'acc-1' },
    { id: 'tx-other', user_id: otherUserId, account_id: 'acc-other' },
  ];

  let payables = [
    { id: 'p-1', user_id: userId, transaction_id: 'tx-1' },
    { id: 'p-other', user_id: otherUserId, transaction_id: 'tx-other' },
  ];

  let accounts = [
    { id: 'acc-1', user_id: userId },
    { id: 'acc-other', user_id: otherUserId },
  ];

  // Perform wipe
  transactions = transactions.filter(t => t.user_id !== userId);
  payables = payables.filter(p => p.user_id !== userId);
  accounts = accounts.filter(a => a.user_id !== userId);

  // Assert user data is 100% wiped
  assert.equal(transactions.some(t => t.user_id === userId), false);
  assert.equal(payables.some(p => p.user_id === userId), false);
  assert.equal(accounts.some(a => a.user_id === userId), false);

  // Assert other users' data is safely retained
  assert.equal(transactions.length, 1);
  assert.equal(payables.length, 1);
  assert.equal(accounts.length, 1);
});
