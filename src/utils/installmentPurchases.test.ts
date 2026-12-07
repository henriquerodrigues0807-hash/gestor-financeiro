import test from 'node:test';
import assert from 'node:assert/strict';
import {
  saldo_ate_mes,
  gerarParcelasParaCompra,
  calcularProjecaoMeses,
  processarViradaMesParcelas,
  executarQuitacaoAntecipada,
  reconcileEffectiveParcelas
} from './installmentPurchases';
import { FinancialAccount, Transaction, Parcela } from '../types/financial';

test('Exemplo 1: Conta Vitória, saldo inicial 0, compra Óculos R$ 200 em 4x, mês atual Nov/2026', () => {
  const contaVitoria: FinancialAccount = {
    id: 'conta-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-31T00:00:00Z',
    updated_at: '2026-10-31T00:00:00Z',
  };

  // Compra "Óculos" R$ 200 em 4x a partir de 2026-11
  const parcelasOculos = gerarParcelasParaCompra(
    'compra-oculos',
    contaVitoria.id,
    'user-1',
    'Óculos',
    200,
    4,
    '2026-11-15'
  );

  assert.equal(parcelasOculos.length, 4);
  assert.equal(parcelasOculos[0].valor, 50);
  assert.equal(parcelasOculos[0].mes_competencia, '2026-11');
  assert.equal(parcelasOculos[1].mes_competencia, '2026-12');
  assert.equal(parcelasOculos[2].mes_competencia, '2027-01');
  assert.equal(parcelasOculos[3].mes_competencia, '2027-02');

  const transactions: Transaction[] = [];

  // Saldo acumulado: Nov -50, Dez -100, Jan -150, Fev -200
  const saldoNov = saldo_ate_mes(contaVitoria, '2026-11', transactions, parcelasOculos);
  const saldoDez = saldo_ate_mes(contaVitoria, '2026-12', transactions, parcelasOculos);
  const saldoJan = saldo_ate_mes(contaVitoria, '2027-01', transactions, parcelasOculos);
  const saldoFev = saldo_ate_mes(contaVitoria, '2027-02', transactions, parcelasOculos);

  assert.equal(saldoNov, -50, 'Novembro deve ser -50');
  assert.equal(saldoDez, -100, 'Dezembro deve ser -100');
  assert.equal(saldoJan, -150, 'Janeiro deve ser -150');
  assert.equal(saldoFev, -200, 'Fevereiro deve ser -200');

  // Testar projeção futura a partir de Novembro
  const projecoes = calcularProjecaoMeses(contaVitoria, '2026-11', transactions, parcelasOculos, 3);
  assert.equal(projecoes.length, 3);
  assert.equal(projecoes[0].mes, '2026-12');
  assert.equal(projecoes[0].valorDoMes, -50, 'Dezembro deve ter encargo de -50');
  assert.equal(projecoes[0].parcelaDescricao, '2ª parc: -R$ 50,00');
  assert.equal(projecoes[0].saldo, -100);
  assert.equal(projecoes[1].mes, '2027-01');
  assert.equal(projecoes[1].valorDoMes, -50, 'Janeiro deve ter encargo de -50');
  assert.equal(projecoes[1].parcelaDescricao, '3ª parc: -R$ 50,00');
  assert.equal(projecoes[1].saldo, -150);
  assert.equal(projecoes[2].mes, '2027-02');
  assert.equal(projecoes[2].valorDoMes, -50, 'Fevereiro deve ter encargo de -50');
  assert.equal(projecoes[2].parcelaDescricao, '4ª parc: -R$ 50,00');
  assert.equal(projecoes[2].saldo, -200);
});

test('Exemplo 2: Mesma conta, com uma entrada de R$ 200 em Novembro', () => {
  const contaVitoria: FinancialAccount = {
    id: 'conta-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-31T00:00:00Z',
    updated_at: '2026-10-31T00:00:00Z',
  };

  const parcelasOculos = gerarParcelasParaCompra(
    'compra-oculos',
    contaVitoria.id,
    'user-1',
    'Óculos',
    200,
    4,
    '2026-11-15'
  );

  // Entrada de R$ 200 em Novembro
  const entrada200: Transaction = {
    id: 'tx-entrada-200',
    user_id: 'user-1',
    account_id: contaVitoria.id,
    description: 'Entrada Pix',
    amount: 200,
    type: 'receita',
    transaction_date: '2026-11-10',
    payment_method: 'pix',
    status: 'realizado',
    created_at: '2026-11-10T10:00:00Z',
    updated_at: '2026-11-10T10:00:00Z',
  };

  const transactions = [entrada200];

  // Regra 5: Uma entrada NUNCA quita a dívida inteira. Ela soma ao saldo, e cada mês desconta apenas a parcela:
  // Nov +150, Dez +100, Jan +50, Fev 0.
  const saldoNov = saldo_ate_mes(contaVitoria, '2026-11', transactions, parcelasOculos);
  const saldoDez = saldo_ate_mes(contaVitoria, '2026-12', transactions, parcelasOculos);
  const saldoJan = saldo_ate_mes(contaVitoria, '2027-01', transactions, parcelasOculos);
  const saldoFev = saldo_ate_mes(contaVitoria, '2027-02', transactions, parcelasOculos);

  assert.equal(saldoNov, 150, 'Novembro com entrada 200 deve ser +150');
  assert.equal(saldoDez, 100, 'Dezembro com entrada 200 deve ser +100');
  assert.equal(saldoJan, 50, 'Janeiro com entrada 200 deve ser +50');
  assert.equal(saldoFev, 0, 'Fevereiro com entrada 200 deve ser 0');
});

test('Exemplo 3: Vitória com Óculos (4x de 50) e outra dívida de R$ 80 em 1x no mesmo mês, sem entrada', () => {
  const contaVitoria: FinancialAccount = {
    id: 'conta-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-31T00:00:00Z',
    updated_at: '2026-10-31T00:00:00Z',
  };

  const parcelasOculos = gerarParcelasParaCompra(
    'compra-oculos',
    contaVitoria.id,
    'user-1',
    'Óculos',
    200,
    4,
    '2026-11-15'
  );

  const parcelasOutraDivida = gerarParcelasParaCompra(
    'compra-outra',
    contaVitoria.id,
    'user-1',
    'Outra Dívida',
    80,
    1,
    '2026-11-20'
  );

  const todasParcelas = [...parcelasOculos, ...parcelasOutraDivida];
  const transactions: Transaction[] = [];

  // Nov deve ser -130 (0 - 50 da parcela 1 do Óculos - 80 da parcela única da outra dívida)
  const saldoNov = saldo_ate_mes(contaVitoria, '2026-11', transactions, todasParcelas);
  assert.equal(saldoNov, -130, 'Novembro deve ser -130');

  // E em Dezembro a dívida de 80 já acabou, restando apenas a 2ª parcela do Óculos (-180 no total)
  const saldoDez = saldo_ate_mes(contaVitoria, '2026-12', transactions, todasParcelas);
  assert.equal(saldoDez, -180, 'Dezembro deve ser -180');
});

test('Regra de Quitação Antecipada: parcelas quitadas não sofrem desconto duplo', () => {
  const contaVitoria: FinancialAccount = {
    id: 'conta-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-31T00:00:00Z',
    updated_at: '2026-10-31T00:00:00Z',
  };

  const parcelasOculos = gerarParcelasParaCompra(
    'compra-oculos',
    contaVitoria.id,
    'user-1',
    'Óculos',
    200,
    4,
    '2026-11-15'
  );

  // Mês atual é Novembro. A parcela 1 vence em Nov. Em Novembro o usuário quita todo o óculos antecipadamente.
  const resultado = executarQuitacaoAntecipada(
    contaVitoria.id,
    parcelasOculos,
    '2026-11',
    '2026-11-20',
    'compra-oculos',
    'Óculos'
  );

  // Valor total quitado: 4 parcelas pendentes x 50 = 200
  assert.equal(resultado.valorTotalQuitado, 200);
  assert.equal(resultado.parcelasQuitadasIds.length, 4);

  // Cria a movimentação de saída com origem: "quitacao"
  const txQuitacao: Transaction = {
    id: 'tx-quitacao-1',
    user_id: 'user-1',
    account_id: contaVitoria.id,
    description: resultado.movimentacaoSaida.description,
    amount: resultado.movimentacaoSaida.amount,
    type: 'despesa',
    transaction_date: '2026-11-20',
    payment_method: 'pix',
    status: 'realizado',
    origem: 'quitacao',
    compra_id: 'compra-oculos',
    created_at: '2026-11-20T12:00:00Z',
    updated_at: '2026-11-20T12:00:00Z',
  };

  const transactions = [txQuitacao];

  // Como a saída de R$ 200 foi descontada em Nov/2026, e as 4 parcelas foram marcadas como "quitada":
  // Em Nov o saldo é -200 (da saída de quitação).
  // Nos meses futuros (Dez, Jan, Fev), o saldo continua -200 e NÃO é debitado novamente!
  const saldoNov = saldo_ate_mes(contaVitoria, '2026-11', transactions, resultado.parcelasAtualizadas);
  const saldoDez = saldo_ate_mes(contaVitoria, '2026-12', transactions, resultado.parcelasAtualizadas);
  const saldoJan = saldo_ate_mes(contaVitoria, '2027-01', transactions, resultado.parcelasAtualizadas);

  assert.equal(saldoNov, -200, 'Novembro após quitação totaliza -200');
  assert.equal(saldoDez, -200, 'Dezembro não sofre novo desconto porque parcelas estão quitadas');
  assert.equal(saldoJan, -200, 'Janeiro não sofre novo desconto');
});

test('Regra de Virada de Mês: parcelas de meses anteriores viram pagas automaticamente', () => {
  const parcelas: Parcela[] = [
    {
      id: 'p1',
      compra_id: 'c1',
      conta_id: 'conta-1',
      user_id: 'user-1',
      numero: 1,
      valor: 50,
      mes_competencia: '2026-10',
      status: 'pendente',
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 'p2',
      compra_id: 'c1',
      conta_id: 'conta-1',
      user_id: 'user-1',
      numero: 2,
      valor: 50,
      mes_competencia: '2026-11',
      status: 'pendente',
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
  ];

  // Ao abrir o app em Novembro/2026: a parcela de 2026-10 deve virar "paga"
  const { atualizadas, totalAlteradas } = processarViradaMesParcelas(parcelas, '2026-11');
  assert.equal(totalAlteradas, 1);
  assert.equal(atualizadas[0].status, 'paga');
  assert.equal(atualizadas[1].status, 'pendente');
});

test('Caso do Usuário: Conta Vitória com duas compras de R$ 200 (em 3x e 4x) deve debitar -116.66/116.67 e NUNCA -400', () => {
  const contaVitoria: FinancialAccount = {
    id: 'conta-vitoria',
    user_id: 'user-1',
    name: 'Vitória',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '2026-10-31T00:00:00Z',
    updated_at: '2026-10-31T00:00:00Z',
  };

  // Compra 1: R$ 200 em 3x (parcelas: 66.66, 66.67, 66.67)
  const parcelas3x = gerarParcelasParaCompra(
    'compra-3x',
    contaVitoria.id,
    'user-1',
    'Compra 3x',
    200,
    3,
    '2026-11-05'
  );

  // Compra 2: R$ 200 em 4x (parcelas: 50, 50, 50, 50)
  const parcelas4x = gerarParcelasParaCompra(
    'compra-4x',
    contaVitoria.id,
    'user-1',
    'Compra 4x (Óculos)',
    200,
    4,
    '2026-11-28'
  );

  const todasParcelas = [...parcelas3x, ...parcelas4x];

  // Cenário real: O banco de transações possui movimentações registradas para as compras
  // Mesmo se tx.amount contiver o registro das compras ou das parcelas
  const tx1: Transaction = {
    id: 'tx-1',
    user_id: 'user-1',
    account_id: contaVitoria.id,
    description: 'Compra 3x (1/3x)',
    amount: 66.66,
    type: 'despesa',
    transaction_date: '2026-11-05',
    payment_method: 'pix',
    status: 'realizado',
    compra_id: 'compra-3x',
    installment_number: 1,
    total_installments: 3,
    created_at: '2026-11-05T00:00:00Z',
    updated_at: '2026-11-05T00:00:00Z',
  };

  const tx2: Transaction = {
    id: 'tx-2',
    user_id: 'user-1',
    account_id: contaVitoria.id,
    description: 'Compra 4x (1/4x)',
    amount: 50.00,
    type: 'despesa',
    transaction_date: '2026-11-28',
    payment_method: 'pix',
    status: 'realizado',
    compra_id: 'compra-4x',
    installment_number: 1,
    total_installments: 4,
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
  };

  const transactions = [tx1, tx2];

  const saldoNov = saldo_ate_mes(contaVitoria, '2026-11', transactions, todasParcelas);

  // O saldo deve ser exatamente o valor das parcelas deste mês (-116.66 ou -116.67), e NUNCA -400!
  assert.ok(
    saldoNov <= -116 && saldoNov >= -117,
    `Saldo em Nov deve ser próximo a -116.66 e NUNCA -400. Valor obtido: ${saldoNov}`
  );
  assert.notEqual(saldoNov, -400, 'Saldo NUNCA deve ser -400');

  // Testar também com transações legadas sem compra_id mas com total_installments
  const legacyTxs: Transaction[] = [
    {
      id: 'legacy-1',
      user_id: 'user-1',
      account_id: contaVitoria.id,
      description: 'Compra 3x antiga',
      amount: 200, // não dividida
      type: 'despesa',
      transaction_date: '2026-11-05',
      payment_method: 'pix',
      status: 'realizado',
      total_installments: 3,
      created_at: '2026-11-05T00:00:00Z',
      updated_at: '2026-11-05T00:00:00Z',
    },
    {
      id: 'legacy-2',
      user_id: 'user-1',
      account_id: contaVitoria.id,
      description: 'Compra 4x antiga',
      amount: 200, // não dividida
      type: 'despesa',
      transaction_date: '2026-11-28',
      payment_method: 'pix',
      status: 'realizado',
      total_installments: 4,
      created_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
    }
  ];

  // Sem parcelas registradas, deve debitar apenas a fração da parcela (200/3 + 200/4 = 66.67 + 50 = 116.67)
  const saldoLegacy = saldo_ate_mes(contaVitoria, '2026-11', legacyTxs, []);
  assert.ok(
    saldoLegacy <= -116 && saldoLegacy >= -117,
    `Saldo com legadas deve ser próximo a -116.67 e NUNCA -400. Valor obtido: ${saldoLegacy}`
  );
  assert.notEqual(saldoLegacy, -400);
});

test('Reconciliação de transações avulsas 1/3x (oculos -66,66) e 1/4x (exame -50,00) na carteira Vitoria sem tabela parcelas', () => {
  const contaVitoria: FinancialAccount = {
    id: 'acc-vitoria',
    user_id: 'user-1',
    name: 'Vitoria',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const txs: Transaction[] = [
    {
      id: 'tx-oculos',
      user_id: 'user-1',
      account_id: 'acc-vitoria',
      description: 'oculos 1/3x',
      amount: 66.66,
      amount_cents: 6666,
      total_installments: 3,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-exame',
      user_id: 'user-1',
      account_id: 'acc-vitoria',
      description: 'exame 1/4x',
      amount: 50,
      amount_cents: 5000,
      total_installments: 4,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-02',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
  ];

  const effective = reconcileEffectiveParcelas(txs, [], [], [contaVitoria]);
  assert.equal(effective.length, 7, 'Deve derivar 3 parcelas do oculos + 4 parcelas do exame');

  const pendentes = effective.filter(p => p.conta_id === 'acc-vitoria' && p.status === 'pendente');
  assert.equal(pendentes.length, 5, 'Deve haver 5 parcelas pendentes futuras (2/3, 3/3 e 2/4, 3/4, 4/4)');

  const novSaldo = saldo_ate_mes(contaVitoria, '2026-11', txs, effective);
  assert.equal(novSaldo, -116.66, 'Saldo em Novembro deve ser exatos -116.66 sem contagem dupla ou dupla divisão');

  const proj = calcularProjecaoMeses(contaVitoria, '2026-11', txs, effective, 3);
  assert.equal(proj[0].mes, '2026-12');
  assert.equal(proj[0].valorDoMes, -116.66);
  assert.equal(proj[0].saldo, -233.32);
  assert.equal(proj[1].mes, '2027-01');
  assert.equal(proj[1].valorDoMes, -116.66);
  assert.equal(proj[1].saldo, -349.98);
  assert.equal(proj[2].mes, '2027-02');
  assert.equal(proj[2].valorDoMes, -50);
  assert.equal(proj[2].saldo, -399.98);
});

test('Reconciliação após troca de conta: realinha parcelas pendentes órfãs de conta antiga/movida para nova conta', () => {
  const vitoriaAntiga: FinancialAccount = {
    id: 'acc-vitoria-conta',
    user_id: 'user-1',
    name: 'Vitoria conta',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#64748B',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };
  const vitoriaAtual: FinancialAccount = {
    id: 'acc-vitoria',
    user_id: 'user-1',
    name: 'Vitoria',
    account_type: 'banco',
    initial_balance: 0,
    initial_balance_date: '2026-10-31',
    color: '#EC4899',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  // Transação movida para acc-vitoria, enquanto parcelas 2/3 e 3/3 ficaram presas na conta antiga
  const txs: Transaction[] = [
    {
      id: 'tx-oculos-1',
      user_id: 'user-1',
      account_id: 'acc-vitoria',
      description: 'oculos',
      amount: 66.66,
      compra_id: 'compra-oculos',
      installment_group_id: 'compra-oculos',
      installment_number: 1,
      total_installments: 3,
      type: 'despesa',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
  ];

  const staleParcelas: Parcela[] = [
    { id: 'p1', user_id: 'user-1', compra_id: 'compra-oculos', conta_id: 'acc-vitoria', numero: 1, valor: 66.66, mes_competencia: '2026-11', status: 'paga', descricao: 'oculos (1/3x)', created_at: '', updated_at: '' },
    { id: 'p2', user_id: 'user-1', compra_id: 'compra-oculos', conta_id: 'acc-vitoria-conta', numero: 2, valor: 66.67, mes_competencia: '2026-12', status: 'pendente', descricao: 'oculos (2/3x)', created_at: '', updated_at: '' },
    { id: 'p3', user_id: 'user-1', compra_id: 'compra-oculos', conta_id: 'acc-vitoria-conta', numero: 3, valor: 66.67, mes_competencia: '2027-01', status: 'pendente', descricao: 'oculos (3/3x)', created_at: '', updated_at: '' },
  ];

  const effective = reconcileEffectiveParcelas(txs, staleParcelas, [], [vitoriaAntiga, vitoriaAtual]);
  const vitPendentes = effective.filter(p => p.conta_id === 'acc-vitoria' && p.status === 'pendente');
  const oldPendentes = effective.filter(p => p.conta_id === 'acc-vitoria-conta' && p.status === 'pendente');

  assert.equal(vitPendentes.length, 2, 'Todas as parcelas pendentes devem acompanhar a conta atual');
  assert.equal(oldPendentes.length, 0, 'Conta anterior não deve reter parcelas pendentes órfãs');
});

test('Reconciliação respeita quitação antecipada (origem=quitacao) e preserva divisão legada (Notebook 12x)', () => {
  const conta: FinancialAccount = {
    id: 'acc-1',
    user_id: 'u1',
    name: 'Principal',
    account_type: 'banco',
    initial_balance: 1000,
    initial_balance_date: '2026-10-31',
    color: '#10B981',
    icon: 'wallet',
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  const settledTxs: Transaction[] = [
    {
      id: 'tx-p1',
      user_id: 'u1',
      account_id: 'acc-1',
      description: 'Compra',
      amount: 50,
      compra_id: 'compra-quitada',
      total_installments: 4,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-01',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
    {
      id: 'tx-quit',
      user_id: 'u1',
      account_id: 'acc-1',
      description: 'Quitação antecipada',
      amount: 150,
      origem: 'quitacao',
      compra_id: 'compra-quitada',
      type: 'despesa',
      transaction_date: '2026-11-10',
      payment_method: 'pix',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
  ];
  const reconciledSettled = reconcileEffectiveParcelas(settledTxs, [], [], [conta]);
  assert.equal(reconciledSettled.length, 0, 'Compra quitada não deve ressurgir com parcelas sintéticas');

  const notebookTx: Transaction[] = [
    {
      id: 'tx-nb',
      user_id: 'u1',
      account_id: 'acc-1',
      description: 'Notebook 12x',
      amount: 2400,
      amount_cents: 240000,
      total_installments: 12,
      installment_number: 1,
      type: 'despesa',
      transaction_date: '2026-11-15',
      payment_method: 'cartao_credito',
      status: 'realizado',
      created_at: '',
      updated_at: '',
    },
  ];
  const reconciledNb = reconcileEffectiveParcelas(notebookTx, [], [], [conta]);
  assert.equal(reconciledNb.length, 12);
  assert.equal(reconciledNb[0].valor, 200);
  assert.equal(saldo_ate_mes(conta, '2026-11', notebookTx, reconciledNb), 800);
  assert.equal(saldo_ate_mes(conta, '2026-12', notebookTx, reconciledNb), 600);
});


