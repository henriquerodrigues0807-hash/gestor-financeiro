import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPendingAction,
  formatConfirmationRequest,
  executeConfirmedActions,
  dynamicActionArgsParaTool,
} from './geminiAutonomousTools';

function makeBaseDb() {
  return {
    financial_accounts: [
      {
        id: 'acc-1',
        user_id: 'u1',
        name: 'Conta Corrente',
        account_type: 'banco',
        initial_balance: 1000,
        initial_balance_date: '2026-12-01',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ],
    categories: [] as any[],
    transactions: [] as any[],
    payable_items: [] as any[],
    compras_parceladas: [] as any[],
    parcelas: [] as any[],
  };
}

test('buildPendingAction: recusa ferramenta fora da lista e parâmetros inválidos', () => {
  assert.throws(() => buildPendingAction('apagar_tudo', { algo: 1 }), /Ação desconhecida/);
  assert.throws(() => buildPendingAction('executar_sem_confirmacao', {}), /Ação desconhecida/);
  assert.throws(() => buildPendingAction(undefined, {}), /Ação desconhecida/);
  assert.throws(() => buildPendingAction('criar_transacao', null), /Parâmetros/);
  assert.throws(() => buildPendingAction('criar_transacao', ['não', 'é', 'objeto']), /Parâmetros/);
});

test('buildPendingAction: descreve o que seria gravado sem tocar em dado nenhum', () => {
  const db = makeBaseDb();
  const antes = JSON.stringify(db);

  const proposta = buildPendingAction('criar_transacao', {
    descricao: 'Almoço',
    valor: 50,
    tipo: 'despesa',
    conta: 'Conta Corrente',
    data: '2026-12-09',
    status: 'realizado',
  });

  assert.equal(proposta.title, 'Lançar movimentação');
  assert.match(proposta.description, /R\$\s*50,00/);
  assert.match(proposta.description, /Almoço/);
  assert.equal(proposta.name, 'criar_transacao');
  assert.equal(JSON.stringify(db), antes, 'montar a proposta não pode alterar dado nenhum');
});

test('formatConfirmationRequest: deixa claro que nada foi gravado até a confirmação', () => {
  const proposta = buildPendingAction('liquidar_conta_pagar', {
    conta: 'Conta Corrente',
    conta_pagar: 'Energia',
  });
  const texto = formatConfirmationRequest([proposta]);

  assert.match(texto, /nada foi gravado/);
  assert.match(texto, /Confirmar/);
  assert.match(texto, /Cancelar/);
  assert.match(texto, /Pagar conta a pagar/);
});

test('buildPendingAction: com contexto, troca ids por nomes legíveis na proposta', () => {
  const proposta = buildPendingAction(
    'liquidar_conta_pagar',
    { id_ou_descricao: 'pay-1', conta_pagamento: 'acc-1' },
    {
      accounts: [{ id: 'acc-1', name: 'Conta Corrente' }],
      categories: [],
      payables: [{ id: 'pay-1', description: 'Energia' }],
    }
  );
  assert.match(proposta.description, /Conta de pagamento: Conta Corrente/);
  assert.match(proposta.description, /Movimentação: Energia/);
  assert.doesNotMatch(proposta.description, /acc-1|pay-1/);
});

test('dynamicActionArgsParaTool: traduz os params do motor dinâmico para o formato do executor', () => {
  const args = dynamicActionArgsParaTool('create_transaction', {
    description: 'Almoço',
    amount: 10,
    type: 'despesa',
    account_id: 'acc-1',
    category_id: 'cat-1',
    status: 'realizado',
    payment_method: 'pix',
    transaction_date: '2026-12-09',
  });
  assert.equal(args.descricao, 'Almoço');
  assert.equal(args.valor, 10);
  assert.equal(args.tipo, 'despesa');
  assert.equal(args.conta, 'acc-1');
  assert.equal(args.data, '2026-12-09');
  assert.equal(args.metodo_pagamento, 'pix');

  const pagar = dynamicActionArgsParaTool('pay_payable', {
    payable_id: 'pay-1',
    account_id: 'acc-1',
  });
  assert.equal(pagar.id_ou_descricao, 'pay-1');
  assert.equal(pagar.conta_pagamento, 'acc-1');
});

test('executeConfirmedActions: grava só na confirmação, e falha de uma ação não derruba as demais', () => {
  const db = makeBaseDb();
  const saved: any[] = [];
  const saveDatabase = (d: any) => saved.push(d);

  const valida = buildPendingAction('criar_transacao', {
    descricao: 'Almoço',
    valor: 50,
    tipo: 'despesa',
    conta: 'Conta Corrente',
    data: '2026-12-09',
    status: 'realizado',
  });
  const valorZero = buildPendingAction('criar_transacao', {
    descricao: 'Sem valor',
    valor: 0,
    tipo: 'despesa',
    conta: 'Conta Corrente',
  });
  const injetada = { id: 'x', name: 'apagar_tudo', args: {}, title: 'Ação injetada', description: '' };

  assert.equal(db.transactions.length, 0, 'antes de confirmar nada foi gravado');
  assert.equal(saved.length, 0, 'antes de confirmar o banco não é salvo');

  const { executed, errors } = executeConfirmedActions(
    [valida, valorZero, injetada as any],
    db,
    'u1',
    { month: 12, year: 2026 },
    saveDatabase
  );

  assert.equal(executed.length, 1, 'só a ação válida é gravada');
  assert.equal(executed[0].name, 'criar_transacao');
  assert.equal(db.transactions.length, 1);
  assert.equal(db.transactions[0].description, 'Almoço');
  assert.equal(db.transactions[0].amount, 50);
  assert.equal(db.transactions[0].transaction_date, '2026-12-09');
  assert.equal(errors.length, 2, 'valor zero e ferramenta desconhecida voltam como erro');
  assert.ok(saved.length >= 1, 'saveDatabase só é chamado na execução confirmada');
});
