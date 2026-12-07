import { FinancialAccount, Transaction, CompraParcelada, Parcela } from '../types/financial';
import { formatCurrencyBRL, calculateAccountBalance } from './financialCalculations';

/**
 * Normalizes any year-month representation to "AAAA-MM".
 */
export function normalizeYearMonth(dateOrMonth: string): string {
  if (!dateOrMonth) return '';
  const clean = dateOrMonth.trim();
  if (clean.length === 7 && /^\d{4}-\d{2}$/.test(clean)) {
    return clean;
  }
  // If YYYY-MM-DD
  if (clean.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(clean)) {
    return clean.slice(0, 7);
  }
  return clean.slice(0, 7);
}

/**
 * Adds N months to a "AAAA-MM" string, handling year wraps correctly.
 */
export function addMonthsToYearMonth(yearMonth: string, monthsToAdd: number): string {
  const [yearStr, monthStr] = yearMonth.split('-');
  let year = parseInt(yearStr, 10);
  let month = parseInt(monthStr, 10);

  month += monthsToAdd;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  while (month < 1) {
    month += 12;
    year -= 1;
  }

  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Formats "AAAA-MM" to Brazilian short label: e.g. "2026-11" -> "Nov/26" or "Nov".
 */
export function formatMonthLabel(yearMonth: string, includeYear = true): string {
  const [yearStr, monthStr] = yearMonth.split('-');
  const month = parseInt(monthStr, 10);
  const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const name = monthNames[month - 1] || monthStr;
  if (!includeYear) return name;
  return `${name}/${yearStr.slice(2)}`;
}

/**
 * Core business rule:
 * Saldo = (Saldo Inicial + Entradas) - (Saídas Avulsas + Soma das parcelas do mês atual)
 *
 * Utiliza o motor canônico calculateAccountBalance garantindo consistência absoluta entre
 * a tela de Contas & Carteiras, Painel Dashboard, Extrato e Agente IA.
 */
export function saldo_ate_mes(
  conta: Pick<FinancialAccount, 'id' | 'initial_balance'> & { initial_balance_date?: string },
  mes: string, // "AAAA-MM"
  transactions: Transaction[],
  parcelas: Parcela[] = []
): number {
  return calculateAccountBalance(
    {
      ...conta,
      initial_balance_date: conta.initial_balance_date || '1970-01-01',
    },
    transactions,
    mes,
    parcelas
  );
}

export interface ProjecaoMesItem {
  mes: string; // "AAAA-MM"
  rotulo: string; // "Dez/26"
  saldo: number; // Saldo acumulado (retrocompatibilidade)
  saldoAcumulado: number;
  valorDoMes: number; // Valor das obrigações que vencem naquele mês específico (ex: -50)
  parcelaDescricao: string; // ex: "2ª parc: -R$ 50,00"
  parcelasDoMes: Parcela[];
  totalParcelasMes: number;
}

function normalizeInstallmentBase(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseInstallmentFromDescription(desc?: string): { number?: number; total?: number; base: string } {
  const raw = String(desc || '').trim();
  const parenMatch = raw.match(/\((?:parcela\s*)?(\d+)\s*\/\s*(\d+)x?\)/i);
  if (parenMatch) {
    return {
      number: parseInt(parenMatch[1], 10),
      total: parseInt(parenMatch[2], 10),
      base: normalizeInstallmentBase(raw.replace(parenMatch[0], '')),
    };
  }
  const inlineMatch = raw.match(/parcela\s+(\d+)\s*\/\s*(\d+)x?/i);
  if (inlineMatch) {
    return {
      number: parseInt(inlineMatch[1], 10),
      total: parseInt(inlineMatch[2], 10),
      base: normalizeInstallmentBase(raw.replace(inlineMatch[0], '')),
    };
  }
  const bareMatch = raw.match(/\b(\d+)\s*\/\s*(\d+)x\b/i);
  if (bareMatch) {
    return {
      number: parseInt(bareMatch[1], 10),
      total: parseInt(bareMatch[2], 10),
      base: normalizeInstallmentBase(raw.replace(bareMatch[0], '')),
    };
  }
  return {
    base: normalizeInstallmentBase(raw.replace(/\s*\(\d+\/\d+x?\)\s*/gi, '')),
  };
}

/**
 * Reconciles explicit `parcelas` records with installment `transactions` and `comprasParceladas`:
 * 1. Keeps `parcelas.conta_id` aligned if the linked transaction(s) moved to another active account
 *    (or if `parcela.conta_id` points to a missing/deleted account).
 * 2. Synthesizes missing future/current `Parcela` entries whenever an expense transaction indicates
 *    installments (`total_installments > 1` or `1/3x` in description) without corresponding rows in
 *    `parcelas` (e.g. standalone `1/3x` / `1/4x` entries, offline cache fallback, or batch imports),
 *    unless that purchase has already been settled (`origem === 'quitacao'`).
 */
export function reconcileEffectiveParcelas(
  transactions: Transaction[],
  parcelas: Parcela[] = [],
  comprasParceladas: CompraParcelada[] = [],
  accounts: Pick<FinancialAccount, 'id' | 'is_active'>[] = []
): Parcela[] {
  const activeAccountIds = new Set(accounts.filter(a => !(a as any).deleted_at).map(a => a.id));
  const compraMap = new Map<string, CompraParcelada>();
  for (const c of comprasParceladas || []) {
    if (c && !c.deleted_at) compraMap.set(c.id, c);
  }

  // Track purchases already early-settled via 'quitacao'
  const settledCompraIds = new Set<string>();
  for (const tx of transactions) {
    if (tx.deleted_at) continue;
    if ((tx as any).origem === 'quitacao' && (tx as any).compra_id) {
      settledCompraIds.add((tx as any).compra_id);
    }
  }

  // Determine authoritative account_id per compra_id / installment_group_id from non-deleted transactions
  const groupAccountCounts = new Map<string, Map<string, number>>();
  const groupTxs = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    if (tx.deleted_at || tx.type !== 'despesa' || (tx as any).origem === 'quitacao') continue;
    const gid = (tx as any).compra_id || tx.installment_group_id;
    if (!gid) continue;
    if (!groupTxs.has(gid)) groupTxs.set(gid, []);
    groupTxs.get(gid)!.push(tx);

    if (tx.account_id) {
      if (!groupAccountCounts.has(gid)) groupAccountCounts.set(gid, new Map());
      const counts = groupAccountCounts.get(gid)!;
      counts.set(tx.account_id, (counts.get(tx.account_id) || 0) + 1);
    }
  }

  const authoritativeAccountForGroup = new Map<string, string>();
  for (const [gid, counts] of groupAccountCounts.entries()) {
    let bestAcc = '';
    let bestCount = -1;
    // If any tx in the group is #1, prefer its account_id if all or edited single tx moved
    const txs = groupTxs.get(gid) || [];
    const distinctActiveAccs = Array.from(counts.keys()).filter(
      id => activeAccountIds.size === 0 || activeAccountIds.has(id)
    );
    if (distinctActiveAccs.length === 1) {
      authoritativeAccountForGroup.set(gid, distinctActiveAccs[0]);
      continue;
    }
    for (const [accId, cnt] of counts.entries()) {
      if ((activeAccountIds.size === 0 || activeAccountIds.has(accId)) && cnt > bestCount) {
        bestCount = cnt;
        bestAcc = accId;
      }
    }
    if (!bestAcc && txs[0]?.account_id) bestAcc = txs[0].account_id;
    if (bestAcc) authoritativeAccountForGroup.set(gid, bestAcc);
  }

  // 1. Copy & realign explicit non-deleted parcelas
  const result: Parcela[] = [];
  const coveredGroupNumero = new Set<string>();
  const coveredDescNumero = new Set<string>();

  for (const p of parcelas || []) {
    if (!p || p.deleted_at) continue;
    let resolvedContaId = p.conta_id;

    if (p.compra_id && authoritativeAccountForGroup.has(p.compra_id)) {
      const groupAcc = authoritativeAccountForGroup.get(p.compra_id)!;
      const compraAccInvalid = activeAccountIds.size > 0 && !activeAccountIds.has(p.conta_id);
      const txs = groupTxs.get(p.compra_id) || [];
      const matchingTx = txs.find(t => (Number(t.installment_number) || 0) === Number(p.numero));
      if (matchingTx && matchingTx.account_id && matchingTx.account_id !== p.conta_id) {
        resolvedContaId = matchingTx.account_id;
      } else if (compraAccInvalid || (groupAcc && txs.every(t => t.account_id === groupAcc) && groupAcc !== p.conta_id)) {
        resolvedContaId = groupAcc;
      }
    }

    const aligned: Parcela = resolvedContaId !== p.conta_id ? { ...p, conta_id: resolvedContaId } : p;
    result.push(aligned);

    if (aligned.compra_id) {
      coveredGroupNumero.add(`${aligned.compra_id}::${aligned.numero}`);
    }
    const parsed = parseInstallmentFromDescription(aligned.descricao);
    const compraDesc = aligned.compra_id ? parseInstallmentFromDescription(compraMap.get(aligned.compra_id)?.descricao).base : '';
    const normBase = compraDesc || parsed.base;
    if (normBase) {
      coveredDescNumero.add(`${aligned.conta_id}::${normBase}::${aligned.numero}`);
    }
  }

  // 2. Group installment transactions (including standalone 1/3x, 1/4x without compra_id)
  const grouped = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (tx.deleted_at || tx.type !== 'despesa' || (tx as any).origem === 'quitacao') continue;
    const parsedDesc = parseInstallmentFromDescription(tx.description);
    const totalInst = Number(tx.total_installments) || parsedDesc.total || 1;
    if (totalInst <= 1) continue;

    const gid = (tx as any).compra_id || tx.installment_group_id;
    const baseDesc = parsedDesc.base || (tx.description || '').trim().toLowerCase();
    const key = gid ? `id::${gid}` : `desc::${tx.account_id}::${baseDesc}::${totalInst}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(tx);
  }

  for (const [, txs] of grouped.entries()) {
    const primaryTx = txs.slice().sort((a, b) => (Number(a.installment_number) || 999) - (Number(b.installment_number) || 999))[0];
    const parsedPrimary = parseInstallmentFromDescription(primaryTx.description);
    const totalInst = Number(primaryTx.total_installments) || parsedPrimary.total || 1;
    if (totalInst <= 1) continue;

    const gid = (primaryTx as any).compra_id || primaryTx.installment_group_id || `synth-${primaryTx.id}`;
    if (settledCompraIds.has(gid)) continue;

    const compraObj = compraMap.get(gid);
    const baseDesc = (compraObj?.descricao ? parseInstallmentFromDescription(compraObj.descricao).base : '') || parsedPrimary.base || normalizeInstallmentBase(primaryTx.description || 'Compra Parcelada');
    const displayBaseDesc = compraObj?.descricao || (primaryTx.description || 'Compra Parcelada').replace(/\s*\(\d+\/\d+x?\)\s*/gi, '').trim();

    const primaryInstNum = Number(primaryTx.installment_number) || parsedPrimary.number || 1;
    const primaryMonth = normalizeYearMonth(primaryTx.effective_date || primaryTx.transaction_date);
    if (!primaryMonth) continue;

    // Determine single installment amount (in cents)
    const txByNum = new Map<number, Transaction>();
    for (const t of txs) {
      const p = parseInstallmentFromDescription(t.description);
      const n = Number(t.installment_number) || p.number || 1;
      txByNum.set(n, t);
    }

    const hasExplicitMarker = /\(\d+\/\d+x?\)|parcela\s+\d+\/\d+|\b\d+\/\d+x\b/i.test(primaryTx.description || '');
    const isAlreadySingleAmount =
      txs.length > 1 ||
      Boolean((primaryTx as any).compra_id) ||
      Boolean(primaryTx.installment_group_id) ||
      (primaryTx as any).origem === 'parcela' ||
      Boolean((primaryTx as any).total_amount && Number((primaryTx as any).total_amount) > Number(primaryTx.amount)) ||
      hasExplicitMarker ||
      Number(primaryTx.installment_number) > 1;

    const primaryAmountCents = primaryTx.amount_cents !== undefined
      ? Math.round(Number(primaryTx.amount_cents) || 0)
      : Math.round((Number(primaryTx.amount) || 0) * 100);

    const defaultInstallmentCents = compraObj && compraObj.qtd_parcelas > 0 && compraObj.valor_total > 0
      ? Math.round((Number(compraObj.valor_total) / Number(compraObj.qtd_parcelas)) * 100)
      : isAlreadySingleAmount
        ? primaryAmountCents
        : Math.round(primaryAmountCents / totalInst);

    const targetAccountId = authoritativeAccountForGroup.get(gid) || primaryTx.account_id;
    const nowIso = primaryTx.updated_at || primaryTx.created_at || new Date().toISOString();

    for (let n = 1; n <= totalInst; n++) {
      if (coveredGroupNumero.has(`${gid}::${n}`)) continue;
      if (baseDesc && coveredDescNumero.has(`${targetAccountId}::${baseDesc}::${n}`)) continue;

      const existingTx = txByNum.get(n);
      const mesCompetencia = existingTx
        ? normalizeYearMonth(existingTx.effective_date || existingTx.transaction_date)
        : addMonthsToYearMonth(primaryMonth, n - primaryInstNum);
      if (!mesCompetencia) continue;

      const valorCents = existingTx && isAlreadySingleAmount
        ? (existingTx.amount_cents !== undefined ? Math.round(Number(existingTx.amount_cents) || 0) : Math.round((Number(existingTx.amount) || 0) * 100))
        : defaultInstallmentCents;

      const status: 'paga' | 'pendente' = existingTx
        ? (existingTx.status === 'realizado' ? 'paga' : 'pendente')
        : (n < primaryInstNum ? 'paga' : n === primaryInstNum && primaryTx.status === 'realizado' ? 'paga' : 'pendente');

      result.push({
        id: `synth-parc-${gid}-${n}`,
        compra_id: gid,
        conta_id: existingTx?.account_id || targetAccountId,
        user_id: primaryTx.user_id,
        numero: n,
        valor: Math.round(valorCents) / 100,
        mes_competencia: mesCompetencia,
        status,
        data_pagamento: status === 'paga' ? (existingTx?.transaction_date || primaryTx.transaction_date) : undefined,
        descricao: `${displayBaseDesc} (${n}/${totalInst}x)`,
        created_at: nowIso,
        updated_at: nowIso,
        ...((existingTx?.id || (!isAlreadySingleAmount && primaryTx.id))
          ? { source_tx_id: existingTx?.id || primaryTx.id }
          : {}),
      } as Parcela);

      coveredGroupNumero.add(`${gid}::${n}`);
      if (baseDesc) coveredDescNumero.add(`${existingTx?.account_id || targetAccountId}::${baseDesc}::${n}`);
    }
  }

  return result;
}

/**
 * Computes projected balances and specific installment burdens for the next N months.
 */
export function calcularProjecaoMeses(
  conta: Pick<FinancialAccount, 'id' | 'initial_balance'> & { initial_balance_date?: string },
  mesAtual: string, // "AAAA-MM"
  transactions: Transaction[],
  parcelas: Parcela[],
  qtdMeses = 3
): ProjecaoMesItem[] {
  const normCurrent = normalizeYearMonth(mesAtual);
  const projecoes: ProjecaoMesItem[] = [];

  for (let i = 1; i <= qtdMeses; i++) {
    const nextMonth = addMonthsToYearMonth(normCurrent, i);
    const saldo = saldo_ate_mes(conta, nextMonth, transactions, parcelas);

    const parcelasDoMes = parcelas.filter(
      p => !p.deleted_at && p.conta_id === conta.id && normalizeYearMonth(p.mes_competencia) === nextMonth && p.status !== 'quitada'
    );

    const totalParcelasMes = parcelasDoMes.reduce((sum, p) => sum + (Number(p.valor) || 0), 0);
    const roundedTotal = Math.round(totalParcelasMes * 100) / 100;
    const valorDoMes = roundedTotal > 0 ? -roundedTotal : 0;

    let parcelaDescricao = '';
    if (parcelasDoMes.length === 1) {
      const p = parcelasDoMes[0];
      parcelaDescricao = `${p.numero}ª parc: -${formatCurrencyBRL(p.valor)}`;
    } else if (parcelasDoMes.length > 1) {
      parcelaDescricao = `${parcelasDoMes.length} parc: -${formatCurrencyBRL(roundedTotal)}`;
    } else {
      parcelaDescricao = 'Sem parcelas a vencer';
    }

    projecoes.push({
      mes: nextMonth,
      rotulo: formatMonthLabel(nextMonth, true),
      saldo,
      saldoAcumulado: saldo,
      valorDoMes,
      parcelaDescricao,
      parcelasDoMes,
      totalParcelasMes: roundedTotal,
    });
  }

  return projecoes;
}

/**
 * Rule 1 & 2:
 * Generates child parcelas for a purchase. Simple division: valor_total / qtd_parcelas.
 */
export function gerarParcelasParaCompra(
  compraId: string,
  contaId: string,
  userId: string,
  descricao: string,
  valorTotal: number,
  qtdParcelas: number,
  dataCompra: string // YYYY-MM-DD
): Parcela[] {
  const baseMonth = normalizeYearMonth(dataCompra);
  const valorParcela = Math.round((valorTotal / qtdParcelas) * 100) / 100;
  const nowIso = new Date().toISOString();

  const parcelas: Parcela[] = [];
  for (let i = 0; i < qtdParcelas; i++) {
    const mesCompetencia = addMonthsToYearMonth(baseMonth, i);
    parcelas.push({
      id: crypto.randomUUID ? crypto.randomUUID() : `parc-${compraId}-${i + 1}`,
      user_id: userId,
      compra_id: compraId,
      conta_id: contaId,
      numero: i + 1,
      valor: valorParcela,
      mes_competencia: mesCompetencia,
      status: 'pendente',
      descricao: `${descricao} (${i + 1}/${qtdParcelas}x)`,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  return parcelas;
}

/**
 * Rule 3: Na virada do mês, as parcelas do mês que passou mudam de "pendente" para "paga" automaticamente.
 */
export function processarViradaMesParcelas(parcelas: Parcela[], mesAtual: string): { atualizadas: Parcela[]; totalAlteradas: number } {
  const normCurrent = normalizeYearMonth(mesAtual);
  let totalAlteradas = 0;

  const atualizadas = parcelas.map(p => {
    if (p.status === 'pendente' && normalizeYearMonth(p.mes_competencia) < normCurrent) {
      totalAlteradas++;
      return {
        ...p,
        status: 'paga' as const,
        updated_at: new Date().toISOString(),
      };
    }
    return p;
  });

  return { atualizadas, totalAlteradas };
}

export interface ResultadoQuitacao {
  valorTotalQuitado: number;
  parcelasQuitadasIds: string[];
  parcelasAtualizadas: Parcela[];
  movimentacaoSaida: {
    description: string;
    amount: number;
    account_id: string;
    type: 'despesa';
    transaction_date: string;
    origem: 'quitacao';
    compra_id?: string;
  };
}

/**
 * Quitação antecipada:
 * 1. Soma parcelas com status "pendente" da conta (todas ou de compra específica) para meses atuais e futuros.
 * 2. Cria UMA movimentação de saída com esse valor, data de hoje, origem "quitacao".
 * 3. Marca essas parcelas como "quitada" e preenche data_pagamento.
 */
export function executarQuitacaoAntecipada(
  contaId: string,
  parcelas: Parcela[],
  mesAtual: string,
  dataHoje: string,
  compraIdOpcional?: string,
  descricaoCompraOpcional?: string
): ResultadoQuitacao {
  const normCurrent = normalizeYearMonth(mesAtual);

  // Considerar parcelas pendentes da conta (atuais e futuras)
  const parcelasAlvo = parcelas.filter(p => {
    if (p.deleted_at) return false;
    if (p.conta_id !== contaId) return false;
    if (p.status !== 'pendente') return false;
    if (compraIdOpcional && p.compra_id !== compraIdOpcional) return false;
    // Meses atuais e futuros
    return normalizeYearMonth(p.mes_competencia) >= normCurrent;
  });

  const valorTotalQuitado = Math.round(
    parcelasAlvo.reduce((sum, p) => sum + (Number(p.valor) || 0), 0) * 100
  ) / 100;

  const parcelasQuitadasIds = parcelasAlvo.map(p => p.id);
  const nowIso = new Date().toISOString();

  const parcelasAtualizadas = parcelas.map(p => {
    if (parcelasQuitadasIds.includes(p.id)) {
      return {
        ...p,
        status: 'quitada' as const,
        data_pagamento: dataHoje,
        updated_at: nowIso,
      };
    }
    return p;
  });

  const desc = compraIdOpcional && descricaoCompraOpcional
    ? `Quitação antecipada: ${descricaoCompraOpcional}`
    : 'Quitação antecipada de dívidas da conta';

  return {
    valorTotalQuitado,
    parcelasQuitadasIds,
    parcelasAtualizadas,
    movimentacaoSaida: {
      description: desc,
      amount: valorTotalQuitado,
      account_id: contaId,
      type: 'despesa',
      transaction_date: dataHoje,
      origem: 'quitacao',
      compra_id: compraIdOpcional,
    },
  };
}
