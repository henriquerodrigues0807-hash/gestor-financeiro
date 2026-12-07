import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInstallmentPurchaseInDatabase,
  reconcileInstallmentsInDatabase,
  liquidatePayableInDatabase,
  settleInstallmentsInDatabase,
  deleteTransactionInDatabase,
  deletePayableInDatabase,
} from './installmentEngine';
import {
  calculateAccountBalance,
  calculateForwardProjection,
  calculateMonthlyKPIs,
  generateInstallmentSchedule,
} from '../utils/financialCalculations';

function makeBaseDb() {
  return {
    financial_accounts: [
      {
        id: 'acc-vitoria',
        user_id: 'u1',
        name: 'Vitória',
        account_type: 'banco',
        initial_balance: 1000,
        initial_balance_date: '2026-10-01',
        color: '#EC4899',
        icon: 'wallet',
        is_active: true,
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
      },
      {
        id: 'acc-principal',
        user_id: 'u1',
        name: 'Principal',
        account_type: 'banco',
        initial_balance: 500,
        initial_balance_date: '2026-10-01',
        color: '#10B981',
        icon: 'wallet',
        is_active: true,
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
      },
    ],
    categories: [],
    transactions: [] as any[],
    payable_items: [] as any[],
    compras_parceladas: [] as any[],
    parcelas: [] as any[],
  };
}

test('createInstallmentPurchaseInDatabase: 1a efetivada no mes e 2..N pendentes em Movimentacoes, Contas a Pagar e Parcelas', () => {
  const db = makeBaseDb();

  const pack = createInstallmentPurchaseInDatabase(db, 'u1', {
    contaId: 'acc-vitoria',
    descricao: 'Sofá Novo (1/4x)',
    valorTotal: 400,
    qtdParcelas: 4,
    dataCompra: '2026-11-10',
    initialStatus: 'realizado',
    paymentMethod: 'cartao_credito',
  });

  assert.equal(pack.transactions.length, 4);
  assert.equal(pack.parcelas.length, 4);
  assert.equal(pack.payables.length, 3, 'Parcelas 2..4 devem gerar 3 contas a pagar pendentes');

  // Nenhuma duplicação de sufixo "(1/4x) (1/4)"
  assert.equal(pack.transactions[0].description, 'Sofá Novo (1/4)');
  assert.equal(pack.transactions[0].status, 'realizado');
  assert.equal(pack.transactions[0].transaction_date, '2026-11-10');
  assert.equal(pack.parcelas[0].status, 'paga');

  assert.equal(pack.transactions[1].description, 'Sofá Novo (2/4)');
  assert.equal(pack.transactions[1].status, 'pendente');
  assert.equal(pack.transactions[1].transaction_date, '2026-12-10');
  assert.equal(pack.transactions[1].payable_item_id, pack.payables[0].id);

  assert.equal(pack.payables[0].description, 'Sofá Novo (2/4)');
  assert.equal(pack.payables[0].due_date, '2026-12-10');
  assert.equal(pack.payables[0].status, 'pendente');
  assert.equal(pack.payables[0].transaction_id, pack.transactions[1].id);
  assert.equal(pack.parcelas[1].status, 'pendente');

  assert.equal(pack.transactions[3].transaction_date, '2027-02-10');
  assert.equal(pack.payables[2].due_date, '2027-02-10');

  // Saldo em Nov/2026 só desconta a 1ª parcela realizada (1000 - 100 = 900)
  const saldoNov = calculateAccountBalance(db.financial_accounts[0], db.transactions, '2026-11', db.parcelas);
  assert.equal(saldoNov, 900);

  // Projeção 90 dias: Dez desconta apenas 100 (não dobra entre payable, tx pendente e parcela)
  const proj = calculateForwardProjection(1000, 0, db.transactions, db.payable_items, 11, 2026, db.parcelas);
  assert.equal(proj.months[0].projectedExpenses, 0, 'Nov não tem obrigação pendente');
  assert.equal(proj.months[1].projectedExpenses, 100, 'Dez deve somar exatos R$ 100 sem duplicidade');
  assert.equal(proj.months[2].projectedExpenses, 100, 'Jan deve somar exatos R$ 100 sem duplicidade');
});

test('reconcileInstallmentsInDatabase: sincroniza compras existentes incompletas (Exame 1/4x e Guarda roupa 11x) de forma idempotente', () => {
  const db = makeBaseDb();

  // Simula estado real: Exame 1/4x só tem a tx #1 e as 4 parcelas na tabela parcelas (sem tx 2..4 e sem payables 2..4)
  db.compras_parceladas.push({
    id: 'compra-exame-vitoria',
    user_id: 'u1',
    conta_id: 'acc-vitoria',
    descricao: 'Exame',
    valor_total: 200,
    qtd_parcelas: 4,
    data_compra: '2026-11-02',
    created_at: '2026-11-02T00:00:00Z',
    updated_at: '2026-11-02T00:00:00Z',
  });
  db.parcelas.push(
    { id: 'parc-exame-1', user_id: 'u1', compra_id: 'compra-exame-vitoria', conta_id: 'acc-vitoria', numero: 1, valor: 50, mes_competencia: '2026-11', status: 'paga', descricao: 'Exame (1/4x)' },
    { id: 'parc-exame-2', user_id: 'u1', compra_id: 'compra-exame-vitoria', conta_id: 'acc-vitoria', numero: 2, valor: 50, mes_competencia: '2026-12', status: 'pendente', descricao: 'Exame (2/4x)' },
    { id: 'parc-exame-3', user_id: 'u1', compra_id: 'compra-exame-vitoria', conta_id: 'acc-vitoria', numero: 3, valor: 50, mes_competencia: '2027-01', status: 'pendente', descricao: 'Exame (3/4x)' },
    { id: 'parc-exame-4', user_id: 'u1', compra_id: 'compra-exame-vitoria', conta_id: 'acc-vitoria', numero: 4, valor: 50, mes_competencia: '2027-02', status: 'pendente', descricao: 'Exame (4/4x)' },
  );
  db.transactions.push({
    id: 'tx-exame-1',
    user_id: 'u1',
    account_id: 'acc-vitoria',
    description: 'exame 1/4x',
    amount: 50,
    amount_cents: 5000,
    type: 'despesa',
    transaction_date: '2026-11-02',
    payment_method: 'pix',
    status: 'realizado',
    installment_number: 1,
    total_installments: 4,
    installment_group_id: 'compra-exame-vitoria',
    compra_id: 'compra-exame-vitoria',
    created_at: '2026-11-02T00:00:00Z',
    updated_at: '2026-11-02T00:00:00Z',
  });

  // Compra criada apenas em compras_parceladas (sem transações ainda)
  db.compras_parceladas.push({
    id: 'compra-guarda-roupa',
    user_id: 'u1',
    conta_id: 'acc-principal',
    descricao: 'Guarda roupa',
    valor_total: 165,
    qtd_parcelas: 3,
    data_compra: '2026-11-01',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  });

  const changedFirst = reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(changedFirst, true);

  // Exame deve agora ter 4 txs (1 realizada + 3 pendentes em Dez, Jan, Fev) e 3 payables (2, 3, 4)
  const exameTxs = db.transactions.filter(t => t.compra_id === 'compra-exame-vitoria').sort((a, b) => a.installment_number - b.installment_number);
  const examePays = db.payable_items.filter(p => p.compra_id === 'compra-exame-vitoria').sort((a, b) => a.installment_number - b.installment_number);
  assert.equal(exameTxs.length, 4);
  assert.equal(exameTxs[0].status, 'realizado');
  assert.equal(exameTxs[1].status, 'pendente');
  assert.equal(exameTxs[1].transaction_date, '2026-12-02');
  assert.equal(exameTxs[2].transaction_date, '2027-01-02');
  assert.equal(exameTxs[3].transaction_date, '2027-02-02');
  assert.equal(examePays.length, 3);
  assert.equal(examePays[0].due_date, '2026-12-02');
  assert.equal(examePays[0].transaction_id, exameTxs[1].id);

  // Guarda roupa deve ter 3 txs (1 realizada, 2..3 pendentes) e 2 payables
  const grTxs = db.transactions.filter(t => t.compra_id === 'compra-guarda-roupa');
  const grPays = db.payable_items.filter(p => p.compra_id === 'compra-guarda-roupa');
  assert.equal(grTxs.length, 3);
  assert.equal(grPays.length, 2);

  // Segunda execução deve ser 100% idempotente
  const changedSecond = reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(changedSecond, false, 'Segunda reconciliação não deve criar duplicatas');
  assert.equal(db.transactions.length, 7);
  assert.equal(db.payable_items.length, 5);
});

test('liquidatePayableInDatabase: pagar parcela em Contas a Pagar promove a propria movimentacao pendente para Efetivado sem duplicar', () => {
  const db = makeBaseDb();
  const pack = createInstallmentPurchaseInDatabase(db, 'u1', {
    contaId: 'acc-vitoria',
    descricao: 'Exame Clínico',
    valorTotal: 200,
    qtdParcelas: 4,
    dataCompra: '2026-11-02',
    initialStatus: 'realizado',
    paymentMethod: 'pix',
  });

  const txCountBefore = db.transactions.length;
  assert.equal(txCountBefore, 4);
  const payable2 = pack.payables[0]; // Parcela 2/4 (Dezembro)
  const tx2Id = payable2.transaction_id;

  const result = liquidatePayableInDatabase(db, 'u1', {
    payableId: payable2.id,
    accountId: 'acc-vitoria',
    paymentDate: '2026-11-23', // pagamento antecipado em Novembro
    paymentMethod: 'pix',
  });

  assert.equal(result.updatedExistingTransaction, true);
  assert.equal(db.transactions.length, txCountBefore, 'Não deve criar transação duplicada de Pagamento');
  assert.equal(result.transaction.id, tx2Id);
  assert.equal(result.transaction.status, 'realizado');
  assert.equal(result.transaction.transaction_date, '2026-11-23');
  assert.equal(result.payable.status, 'paga');
  assert.equal(result.parcela?.status, 'paga');
  assert.equal(result.parcela?.data_pagamento, '2026-11-23');

  // Saldo deve refletir exatamente 1ª (50) + 2ª (50) = 100 debitados (1000 - 100 = 900), sem dupla contagem
  const saldo = calculateAccountBalance(db.financial_accounts[0], db.transactions, '2026-11', db.parcelas);
  assert.equal(saldo, 900);

  // Tentar pagar novamente deve bloquear (409 anti-duplicidade)
  assert.throws(() => {
    liquidatePayableInDatabase(db, 'u1', {
      payableId: payable2.id,
      accountId: 'acc-vitoria',
      paymentDate: '2026-11-23',
    });
  }, /já foi liquidada/);
});

test('settleInstallmentsInDatabase: quitacao antecipada remove espelhos pendentes futuros e cancela contas a pagar correspondentes', () => {
  const db = makeBaseDb();
  const pack = createInstallmentPurchaseInDatabase(db, 'u1', {
    contaId: 'acc-vitoria',
    descricao: 'Óculos Grau',
    valorTotal: 200,
    qtdParcelas: 4,
    dataCompra: '2026-11-02',
    initialStatus: 'realizado',
  });

  // Quitar parcelas 2, 3 e 4 (3 x 50 = 150) em Nov/2026
  const res = settleInstallmentsInDatabase(db, 'u1', {
    contaId: 'acc-vitoria',
    compraId: pack.compra.id,
    dataPagamento: '2026-11-23',
  });

  assert.equal(res.parcelasQuitadasCount, 3);
  assert.equal(res.valorTotalQuitado, 150);
  assert.equal(res.removedPendingTxIds.length, 3);
  assert.equal(res.cancelledPayableIds.length, 3);

  // Restam: 1ª parcela realizada (50) + quitação antecipada (150) = 200 total
  assert.equal(db.transactions.length, 2);
  const pendingTxsLeft = db.transactions.filter(t => t.status === 'pendente');
  const pendingPayablesLeft = db.payable_items.filter(p => p.status === 'pendente');
  assert.equal(pendingTxsLeft.length, 0, 'Não devem restar movimentações pendentes nos meses futuros');
  assert.equal(pendingPayablesLeft.length, 0, 'Não devem restar contas a pagar pendentes');

  const saldoNov = calculateAccountBalance(db.financial_accounts[0], db.transactions, '2026-11', db.parcelas);
  const saldoDez = calculateAccountBalance(db.financial_accounts[0], db.transactions, '2026-12', db.parcelas);
  assert.equal(saldoNov, 800, '1000 - 50 (1ª) - 150 (quitação) = 800');
  assert.equal(saldoDez, 800, 'Dezembro não desconta novamente');

  // Reconciliação após quitação NÃO deve ressuscitar parcelas quitadas
  const resurrected = reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(resurrected, false);
  assert.equal(db.transactions.length, 2);
});

test('generateInstallmentSchedule & calculateForwardProjection: normaliza sufixos (1/4x) e acentuacao sem dupla contagem', () => {
  const schedule = generateInstallmentSchedule(200, 4, '2026-11-02', 'Exame (1/4x)', 'realizado');
  assert.equal(schedule[0].description, 'Exame (1/4)');
  assert.equal(schedule[1].description, 'Exame (2/4)');

  // Mesmo com nome sem acento em payable_items ("oculos") vs acento em parcelas ("Óculos"), projeção não duplica
  const proj = calculateForwardProjection(
    1000,
    0,
    [
      {
        id: 'tx-o2',
        user_id: 'u1',
        account_id: 'acc-1',
        description: 'oculos (Parcela 2/3)',
        amount: 66.67,
        amount_cents: 6667,
        type: 'despesa',
        transaction_date: '2026-12-28',
        payment_method: 'pix',
        status: 'pendente',
        installment_number: 2,
        total_installments: 3,
        compra_id: 'compra-oculos',
        payable_item_id: 'pay-o2',
        created_at: '',
        updated_at: '',
      },
    ],
    [
      {
        id: 'pay-o2',
        user_id: 'u1',
        description: 'oculos (Parcela 2/3)',
        amount: 66.67,
        amount_cents: 6667,
        due_date: '2026-12-28',
        expected_account_id: 'acc-1',
        status: 'pendente',
        transaction_id: 'tx-o2',
        created_at: '',
        updated_at: '',
      },
    ],
    11,
    2026,
    [
      {
        id: 'parc-o2',
        compra_id: 'compra-oculos',
        valor: 66.67,
        mes_competencia: '2026-12',
        status: 'pendente',
        descricao: 'Óculos (2/3x)',
      },
    ]
  );

  assert.equal(proj.months[1].projectedExpenses, 66.67, 'Dezembro deve contar Óculos apenas uma vez');
  const kpis = calculateMonthlyKPIs([], [], [], 11, 2026);
  assert.equal(kpis.pendingPayablesTotal, 0);
});

test('deleteTransactionInDatabase e deletePayableInDatabase: exclusões não ressuscitam após reconciliação', () => {
  const db = makeBaseDb();
  const pack = createInstallmentPurchaseInDatabase(db, 'u1', {
    contaId: 'acc-vitoria',
    descricao: 'Notebook',
    valorTotal: 300,
    qtdParcelas: 3,
    dataCompra: '2026-11-10',
    initialStatus: 'realizado',
  });

  // 1. Excluir apenas a parcela 2 via Contas a Pagar (simulando payable sem transaction_id preenchido)
  const pay2 = pack.payables[0];
  pay2.transaction_id = undefined;
  deletePayableInDatabase(db, 'u1', pay2.id);

  assert.equal(db.transactions.filter(t => t.compra_id === pack.compra.id).length, 2, 'Tx 2/3 deve sumir junto com payable 2/3');
  assert.equal(db.payable_items.filter(p => p.compra_id === pack.compra.id).length, 1, 'Apenas payable 3/3 deve restar');

  // Rodar reconciliação NÃO pode ressuscitar a parcela 2
  reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(db.transactions.filter(t => t.compra_id === pack.compra.id).length, 2);
  assert.equal(db.payable_items.filter(p => p.compra_id === pack.compra.id).length, 1);

  // 2. Excluir individualmente as parcelas restantes (1 e 3) deve limpar compras_parceladas e parcelas por completo
  const remTxs = db.transactions.filter(t => t.compra_id === pack.compra.id);
  for (const t of remTxs) {
    deleteTransactionInDatabase(db, 'u1', t.id, false);
  }
  assert.equal(db.transactions.length, 0);
  assert.equal(db.payable_items.length, 0);
  assert.equal(db.compras_parceladas.length, 0);
  assert.equal(db.parcelas.length, 0);

  // Reconciliação posterior mantém tudo zerado
  const resurrected = reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(resurrected, false);
  assert.equal(db.transactions.length, 0);
  assert.equal(db.payable_items.length, 0);
});

test('reconcileInstallmentsInDatabase: não ressuscita compras órfãs quando contas foram removidas (reset/exclusão)', () => {
  const db = makeBaseDb();
  db.financial_accounts = [];
  db.compras_parceladas.push({
    id: 'compra-orfa',
    user_id: 'u1',
    conta_id: 'acc-apagada',
    descricao: 'Óculos',
    valor_total: 200,
    qtd_parcelas: 3,
    data_compra: '2026-11-01',
  });

  const changed = reconcileInstallmentsInDatabase(db, 'u1');
  assert.equal(changed, false);
  assert.equal(db.transactions.length, 0);
  assert.equal(db.payable_items.length, 0);
});

