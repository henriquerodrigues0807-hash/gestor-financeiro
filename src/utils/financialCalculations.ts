import {
  FinancialAccount,
  Transaction,
  PayableItem,
  MonthlyKPIs,
  CategorySummaryItem,
  Category,
  CategoryBudget,
  TransactionType,
  TransactionStatus,
  WalletBalanceSummaryItem,
  WalletConsolidatedSummary,
  AccountsOverviewSummary,
} from '../types/financial';

/**
 * Safely extracts { year, month } from any ISO date string (YYYY-MM-DD or YYYY-MM-DDTHH...).
 */
export function extractSafeYearMonth(dateStr?: string | null): { year: number; month: number } | null {
  if (!dateStr) return null;
  const clean = String(dateStr).trim().split('T')[0];
  const parts = clean.split('-');
  if (parts.length >= 2) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    if (!isNaN(year) && !isNaN(month) && month >= 1 && month <= 12) {
      return { year, month };
    }
  }
  return null;
}

function getTxAmountCents(tx: { amount?: number; amount_cents?: number }): number {
  return tx.amount_cents !== undefined
    ? Math.round(Number(tx.amount_cents) || 0)
    : Math.round((Number(tx.amount) || 0) * 100);
}

/**
 * Calculates the exact current balance of a financial account per PRD v2.6 Section 5.2 & 5.4.
 * Saldo = (Saldo Inicial + Entradas) - (Saídas Avulsas + Soma das parcelas do mês atual)
 *
 * Rules:
 * - Only realized transactions ('realizado') affect real balance.
 * - Transactions prior to initial_balance_date are ignored (already reflected in initial balance).
 * - Tombstones (deleted_at != null) are ignored.
 * - Transferências: debits origin account, credits destination account.
 * - Compras parceladas: considera apenas o valor individual da parcela referente ao mês
 *   selecionado, em vez do valor total da dívida parcelada.
 */
type BalanceTxInput = Pick<Transaction, 'account_id' | 'destination_account_id' | 'amount' | 'type' | 'status' | 'transaction_date' | 'effective_date'> & {
  id?: string;
  description?: string;
  deleted_at?: string | null;
  amount_cents?: number;
  total_installments?: number;
  installment_number?: number;
  total_amount?: number;
  installment_group_id?: string;
  compra_id?: string;
  origem?: string;
};

export interface BalanceParcelaInput {
  id?: string;
  conta_id?: string;
  compra_id?: string;
  numero?: number;
  valor: number;
  mes_competencia: string;
  status: string;
  deleted_at?: string | null;
  descricao?: string;
  source_tx_id?: string;
}

function normInstallmentDescBase(text?: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:parcela\s*)?\d+\s*\/\s*\d+x?\)/gi, '')
    .replace(/parcela\s+\d+\s*\/\s*\d+x?/gi, '')
    .replace(/\b\d+\s*\/\s*\d+x\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function extractInstallmentNumberFromText(text?: string): number {
  if (!text) return 0;
  const match =
    text.match(/\((\d+)\s*\/\s*\d+x?\)/i) ||
    text.match(/parcela\s+(\d+)\s*\/\s*\d+x?/i) ||
    text.match(/\b(\d+)\s*\/\s*\d+x?\b/i);
  return match ? parseInt(match[1], 10) || 0 : 0;
}

function computeAccountBalanceInternal(
  account: Pick<FinancialAccount, 'id' | 'initial_balance' | 'initial_balance_date'> & { initial_balance_cents?: number },
  transactions: BalanceTxInput[],
  referenceDateStr?: string,
  parcelas?: BalanceParcelaInput[]
): { balanceCents: number; deductedPendingParcelas: BalanceParcelaInput[]; parcelasMesDeductedCents: number } {
  const initialBaseDate = account.initial_balance_date || '1970-01-01';

  // Target month in "YYYY-MM" format
  const targetYearMonth = referenceDateStr
    ? (referenceDateStr.length >= 7 ? referenceDateStr.slice(0, 7) : referenceDateStr)
    : new Date().toISOString().slice(0, 7);

  const [targetYear, targetMonth] = targetYearMonth.split('-').map(Number);

  // 1. Saldo Inicial
  const saldoInicialCents = account.initial_balance_cents !== undefined
    ? Math.round(account.initial_balance_cents)
    : Math.round((Number(account.initial_balance) || 0) * 100);

  // 2. Entradas
  let entradasCents = 0;

  // 3. Saídas Avulsas
  let saidasAvulsasCents = 0;

  // 4. Soma das parcelas do mês atual/selecionado
  let parcelasMesAtualCents = 0;
  // Parcelas que pertencem EXCLUSIVAMENTE ao mês de referência (para a auditoria mostrar
  // "parcelas do mês" e não o acumulado de todas as parcelas até o mês).
  let parcelasMesCorrenteCents = 0;

  const normDescBase = normInstallmentDescBase;
  const deductedPendingParcelas: BalanceParcelaInput[] = [];

  const processedGroupKeys = new Set<string>();
  const accountedInstallmentKeys = new Set<string>();
  const accountedInstallmentMonths = new Set<string>();
  const accountedInstallmentNums = new Set<string>();
  const accountedInstallmentDescMonths = new Set<string>();

  for (const tx of transactions) {
    if (tx.deleted_at) continue;
    if (tx.status !== 'realizado') continue;

    const effDate = tx.effective_date || tx.transaction_date;
    if (!effDate) continue;
    if (effDate < initialBaseDate) continue;

    const txYearMonth = effDate.slice(0, 7);

    // If a full date cutoff is provided, respect it
    if (referenceDateStr && referenceDateStr.length > 7 && effDate > referenceDateStr) {
      continue;
    }

    const txAmountCents = tx.amount_cents !== undefined
      ? Math.round(tx.amount_cents)
      : Math.round((Number(tx.amount) || 0) * 100);

    // ENTRADAS (Receitas e Transferências recebidas)
    if (tx.type === 'receita') {
      if (tx.account_id === account.id) {
        if (txYearMonth <= targetYearMonth) {
          entradasCents += txAmountCents;
        }
      }
    } else if (tx.type === 'transferencia') {
      if (tx.destination_account_id === account.id) {
        if (txYearMonth <= targetYearMonth) {
          entradasCents += txAmountCents;
        }
      } else if (tx.account_id === account.id) {
        if (txYearMonth <= targetYearMonth) {
          saidasAvulsasCents += txAmountCents;
        }
      }
    } else if (tx.type === 'despesa') {
      if (tx.account_id !== account.id) continue;

      const totalInst = Number((tx as any).total_installments) || 1;
      const instNum = Number((tx as any).installment_number) || 0;
      const isInstallment = totalInst > 1 || Boolean((tx as any).installment_group_id) || Boolean((tx as any).compra_id) || (tx as any).origem === 'parcela';

      if (!isInstallment || (tx as any).origem === 'quitacao') {
        // SAÍDA AVULSA (ou quitação antecipada)
        if (txYearMonth <= targetYearMonth) {
          saidasAvulsasCents += txAmountCents;
        }
      } else {
        // COMPRA PARCELADA: considera apenas o valor individual da parcela referente ao mês selecionado
        const groupId = (tx as any).installment_group_id || (tx as any).compra_id;
        const txBase = normDescBase(tx.description);

        // An individual installment transaction is already single-divided if:
        // - instNum > 0 with installment markers in description like (1/4), (1/4x), 1/4x, or Parcela 1/4
        // - or installment_group_id / compra_id is present
        // - or origem is 'parcela'
        // - or total_amount is explicitly specified and greater than amount
        // - or matches an explicit/reconciled parcela row for the same month with the same amount
        const hasInstallmentMarker = Boolean(
          tx.description && (
            /\(\d+\/\d+x?\)/i.test(tx.description) ||
            /parcela\s+\d+\/\d+/i.test(tx.description) ||
            /\b\d+\/\d+x\b/i.test(tx.description)
          )
        );

        const matchesParcelaAmount = Boolean(
          parcelas && parcelas.some(p => {
            if (p.deleted_at || p.conta_id !== account.id) return false;
            const pMonth = p.mes_competencia ? p.mes_competencia.slice(0, 7) : '';
            if (pMonth !== txYearMonth) return false;
            if ((p as any).source_tx_id && tx.id && (p as any).source_tx_id === tx.id) {
              return Math.round((Number(p.valor) || 0) * 100) === txAmountCents;
            }
            const pBase = normDescBase(p.descricao);
            return Boolean(txBase && pBase && txBase === pBase && Math.round((Number(p.valor) || 0) * 100) === txAmountCents);
          })
        );

        const isIndividualInstallmentRecord =
          Boolean(groupId) ||
          (instNum > 0 && hasInstallmentMarker) ||
          (tx as any).origem === 'parcela' ||
          Boolean((tx as any).total_amount !== undefined && Number((tx as any).total_amount) > Number(tx.amount)) ||
          matchesParcelaAmount;

        // Check if multiple sibling installment transactions exist in the list
        const hasSiblingTxs = transactions.some(other => {
          if (other === tx || other.deleted_at) return false;
          if (groupId && ((other as any).installment_group_id === groupId || (other as any).compra_id === groupId)) {
            return true;
          }
          if (instNum > 0 && (other as any).installment_number > 0 && (other as any).total_installments === totalInst) {
            const baseDesc = tx.description ? tx.description.replace(/\s*\(\d+\/\d+x?\)$/i, '').trim() : '';
            const otherBaseDesc = other.description ? other.description.replace(/\s*\(\d+\/\d+x?\)$/i, '').trim() : '';
            if (baseDesc && baseDesc === otherBaseDesc) return true;
          }
          return false;
        });

        if (isIndividualInstallmentRecord || hasSiblingTxs) {
          // Individual installment transaction record:
          // Debits only this specific installment month without blocking future parcelas of the same compra_id
          if (txYearMonth <= targetYearMonth) {
            parcelasMesAtualCents += txAmountCents;
            if (txYearMonth === targetYearMonth) parcelasMesCorrenteCents += txAmountCents;
            if (groupId) {
              accountedInstallmentMonths.add(`${groupId}::${txYearMonth}`);
              if (instNum > 0) accountedInstallmentNums.add(`${groupId}::${instNum}`);
            }
            // Nunca registrar tx.id como "compra inteira já contabilizada" quando ele É o próprio
            // compra_id (transação legada adotada pelo motor de parcelamento): senão TODAS as parcelas
            // da compra seriam ignoradas, inclusive a do mês corrente (financialCalculations #293).
            if (tx.id && tx.id !== groupId) accountedInstallmentKeys.add(tx.id);
            if (txBase) accountedInstallmentDescMonths.add(`${tx.account_id}::${txYearMonth}::${txBase}`);
          }
        } else {
          // Standalone transaction representing the purchase (e.g. single transaction with total_installments)
          const groupKey = groupId || (tx as any).id || `${tx.account_id}-${tx.transaction_date}-${txAmountCents}-${totalInst}`;
          if (processedGroupKeys.has(groupKey)) continue;
          processedGroupKeys.add(groupKey);

          // Calculate if the target month falls within the installment schedule
          const [txY, txM] = txYearMonth.split('-').map(Number);
          const diffMonths = (targetYear - txY) * 12 + (targetMonth - txM);

          if (diffMonths >= 0) {
            const totalPurchaseCents = (tx as any).total_amount !== undefined
              ? Math.round(Number((tx as any).total_amount) * 100)
              : txAmountCents;

            // Determine single installment value
            const isAlreadyDivided = (tx as any).total_amount !== undefined && Number((tx as any).total_amount) > Number(tx.amount);
            const singleInstallmentCents = isAlreadyDivided
              ? txAmountCents
              : Math.round(totalPurchaseCents / totalInst);

            // Number of installments realized up to target month
            const monthsToCount = Math.min(diffMonths + 1, totalInst);
            parcelasMesAtualCents += singleInstallmentCents * monthsToCount;
            if (diffMonths === 0) parcelasMesCorrenteCents += singleInstallmentCents;
            if (groupId) accountedInstallmentKeys.add(groupId);
            if (tx.id && tx.id !== groupId) accountedInstallmentKeys.add(tx.id);
            if (txBase) accountedInstallmentDescMonths.add(`${tx.account_id}::${txYearMonth}::${txBase}`);
          }
        }
      }
    }
  }

  // 5. Incorpore parcelas da tabela dedicada 'parcelas', se fornecida, evitando contagem duplicada
  if (parcelas && parcelas.length > 0) {
    for (const p of parcelas) {
      if (p.deleted_at) continue;
      if (p.conta_id !== account.id) continue;
      if (p.status === 'quitada') continue;

      const pMonth = p.mes_competencia ? p.mes_competencia.slice(0, 7) : '';
      if (!pMonth || pMonth > targetYearMonth) continue;

      // Se já foi contabilizada via transactions (compra inteira, número da parcela ou mesmo mês), ignore para não duplicar
      if (p.compra_id && accountedInstallmentKeys.has(p.compra_id)) continue;
      if (p.compra_id && accountedInstallmentMonths.has(`${p.compra_id}::${pMonth}`)) continue;
      if (p.compra_id && (p as any).numero && accountedInstallmentNums.has(`${p.compra_id}::${(p as any).numero}`)) continue;
      if ((p as any).source_tx_id && accountedInstallmentKeys.has((p as any).source_tx_id)) continue;
      if (p.id && accountedInstallmentKeys.has(p.id)) continue;
      const pBase = normDescBase(p.descricao);
      if (pBase && accountedInstallmentDescMonths.has(`${p.conta_id}::${pMonth}::${pBase}`)) continue;

      const pAmountCents = Math.round((Number(p.valor) || 0) * 100);
      parcelasMesAtualCents += pAmountCents;
      if (pMonth === targetYearMonth) parcelasMesCorrenteCents += pAmountCents;
      if (p.status === 'pendente') {
        deductedPendingParcelas.push(p);
      }
    }
  }

  // Formula per PRD & User Specification:
  // Saldo = (Saldo Inicial + Entradas) - (Saídas Avulsas + Soma das parcelas do mês atual)
  const saldoFinalCents = (saldoInicialCents + entradasCents) - (saidasAvulsasCents + parcelasMesAtualCents);

  return {
    balanceCents: Math.round(saldoFinalCents),
    deductedPendingParcelas,
    parcelasMesDeductedCents: parcelasMesCorrenteCents,
  };
}

export function calculateAccountBalance(
  account: Pick<FinancialAccount, 'id' | 'initial_balance' | 'initial_balance_date'> & { initial_balance_cents?: number },
  transactions: BalanceTxInput[],
  referenceDateStr?: string,
  parcelas?: BalanceParcelaInput[]
): number {
  const { balanceCents } = computeAccountBalanceInternal(account, transactions, referenceDateStr, parcelas);
  return balanceCents / 100;
}

/**
 * Centralized wallet consolidation summary across all accounts.
 * - Strictly excludes inactive (`!is_active`) and soft-deleted (`deleted_at != null`) accounts from consolidated totals.
 * - Separates positive wallets (`> 0`), negative wallets (`< 0`), and zeroed wallets (`=== 0`) in integer cents.
 */
export function calculateWalletBalancesSummary(
  accounts: Array<FinancialAccount & { deleted_at?: string | null; initial_balance_cents?: number }>,
  transactions: BalanceTxInput[],
  referenceDateStr?: string,
  parcelas?: BalanceParcelaInput[]
): WalletConsolidatedSummary & { deductedPendingParcelas: BalanceParcelaInput[] } {
  const activeAccounts = accounts.filter(a => a.is_active && !a.deleted_at);
  const inactiveAccountsCount = accounts.filter(a => !a.is_active && !a.deleted_at).length;

  let positiveWalletsCents = 0;
  let positiveWalletsCount = 0;
  let negativeWalletsAbsCents = 0;
  let negativeWalletsCount = 0;
  let zeroWalletsCount = 0;
  // Parcelas/parcelamentos que o saldo do mês realmente descontou (mesmo critério do cálculo),
  // para a Auditoria de Saldos exibir o mesmo número que o saldo usa.
  let parcelasMesDeductedCents = 0;

  const accountBalances: WalletBalanceSummaryItem[] = [];
  const deductedPendingParcelas: BalanceParcelaInput[] = [];

  for (const acc of activeAccounts) {
    const {
      balanceCents,
      deductedPendingParcelas: accDeducted,
      parcelasMesDeductedCents: accParcelasMesCents,
    } = computeAccountBalanceInternal(
      acc,
      transactions,
      referenceDateStr,
      parcelas
    );
    parcelasMesDeductedCents += accParcelasMesCents;
    const balance = balanceCents / 100;
    let classification: 'positive' | 'negative' | 'zero' = 'zero';

    if (balanceCents > 0) {
      classification = 'positive';
      positiveWalletsCents += balanceCents;
      positiveWalletsCount += 1;
    } else if (balanceCents < 0) {
      classification = 'negative';
      negativeWalletsAbsCents += Math.abs(balanceCents);
      negativeWalletsCount += 1;
    } else {
      zeroWalletsCount += 1;
    }

    accountBalances.push({
      account: acc,
      balance,
      balanceCents,
      classification,
    });

    if (accDeducted.length > 0) {
      deductedPendingParcelas.push(...accDeducted);
    }
  }

  const consolidatedCents = positiveWalletsCents - negativeWalletsAbsCents;

  return {
    activeAccountsCount: activeAccounts.length,
    inactiveAccountsCount,
    positiveWalletsTotal: Math.round(positiveWalletsCents) / 100,
    positiveWalletsCount,
    negativeWalletsTotal: Math.round(negativeWalletsAbsCents) / 100,
    negativeWalletsSignedTotal: negativeWalletsAbsCents > 0 ? -(Math.round(negativeWalletsAbsCents) / 100) : 0,
    negativeWalletsCount,
    zeroWalletsCount,
    consolidatedBalance: Math.round(consolidatedCents) / 100,
    parcelasMesDeductedTotal: Math.round(parcelasMesDeductedCents) / 100,
    accountBalances,
    deductedPendingParcelas,
  };
}

/**
 * Calculates current total balance across all active accounts (ignoring tombstones).
 * Delegates directly to calculateWalletBalancesSummary so every module shares the exact same source of truth.
 */
export function calculateTotalBalance(
  accounts: Array<Pick<FinancialAccount, 'id' | 'initial_balance' | 'initial_balance_date' | 'is_active'> & { deleted_at?: string | null; initial_balance_cents?: number }>,
  transactions: BalanceTxInput[],
  referenceDateStr?: string,
  parcelas?: BalanceParcelaInput[]
): number {
  return calculateWalletBalancesSummary(accounts as FinancialAccount[], transactions, referenceDateStr, parcelas).consolidatedBalance;
}

export interface PeriodFlowSummary {
  revenue: number;
  expense: number;
  result: number;
  savingsRate: number;
  realizedCount: number;
}

/**
 * Single cent-accurate source of truth for period revenue, expenses, result, and savings rate.
 * Transferencias are strictly excluded from revenue and expenses per PRD v2.6 5.4.
 *
 * @param referenceDateStr Corte de data (YYYY-MM-DD). Movimentações realizadas depois do corte não
 *   entram no período. Sem corte explícito, usa a data de hoje — lançamento com data futura não
 *   infla o mês corrente. Um valor sem dia (ex.: '2026-12') é ignorado e vale o corte de hoje.
 */
export function calculatePeriodFlowSummary(
  transactions: Transaction[],
  month?: number,
  year?: number,
  referenceDateStr?: string
): PeriodFlowSummary {
  const todayStr = new Date().toISOString().slice(0, 10);
  const cutoffDateStr =
    referenceDateStr && referenceDateStr.length >= 10 ? referenceDateStr.slice(0, 10) : todayStr;

  let revenueCents = 0;
  let expenseCents = 0;
  let realizedCount = 0;

  for (const tx of transactions) {
    if (tx.deleted_at || tx.status !== 'realizado') continue;
    const ym = extractSafeYearMonth(tx.transaction_date);
    if (year !== undefined && (!ym || ym.year !== year)) continue;
    if (month !== undefined && (!ym || ym.month !== month)) continue;

    // Corte de data: não contabiliza movimentação realizada com data posterior ao corte.
    const txDateStr = String(tx.transaction_date || '').split('T')[0];
    if (txDateStr && txDateStr > cutoffDateStr) continue;

    realizedCount += 1;
    const valCents = getTxAmountCents(tx);
    if (tx.type === 'receita') {
      revenueCents += valCents;
    } else if (tx.type === 'despesa') {
      expenseCents += valCents;
    }
  }

  const netCents = revenueCents - expenseCents;
  const savingsRate = revenueCents > 0 ? Math.max(0, Math.round((netCents / revenueCents) * 100)) : 0;

  return {
    revenue: Math.round(revenueCents) / 100,
    expense: Math.round(expenseCents) / 100,
    result: Math.round(netCents) / 100,
    savingsRate,
    realizedCount,
  };
}

function payableMatchesDeductedParcela(
  payable: PayableItem,
  parc: BalanceParcelaInput,
  txByIdMap: Map<string, Transaction>,
  targetYearMonth: string
): boolean {
  const parcYM = (parc.mes_competencia || '').slice(0, 7);
  if (!parcYM || parcYM > targetYearMonth) return false;

  const pYm = extractSafeYearMonth(payable.due_date);
  const payableYM = pYm ? `${pYm.year}-${String(pYm.month).padStart(2, '0')}` : '';
  if (!payableYM || payableYM > targetYearMonth) return false;

  const linkedTx = payable.transaction_id ? txByIdMap.get(payable.transaction_id) : undefined;
  const payableCompraId =
    (payable as any).compra_id ||
    (linkedTx as any)?.compra_id ||
    linkedTx?.installment_group_id;
  const payableInstNum =
    Number((payable as any).installment_number || linkedTx?.installment_number) ||
    extractInstallmentNumberFromText(payable.description);

  // 1. Direct transaction link
  if (parc.source_tx_id && payable.transaction_id && parc.source_tx_id === payable.transaction_id) {
    return true;
  }

  // 2. Match via compra_id + installment number or competence month
  if (payableCompraId && parc.compra_id && payableCompraId === parc.compra_id) {
    if (payableInstNum > 0 && parc.numero && payableInstNum === parc.numero) {
      return true;
    }
    if (payableYM === parcYM) {
      return true;
    }
  }

  // 3. Fallback normalized description + month + account + cent-tolerance match
  if (payableYM === parcYM) {
    const sameAccount =
      !payable.expected_account_id ||
      !parc.conta_id ||
      payable.expected_account_id === parc.conta_id;
    if (!sameAccount) return false;

    const payableBase = normInstallmentDescBase(payable.description);
    const parcBase = normInstallmentDescBase(parc.descricao);
    const parcInstNum = Number(parc.numero) || extractInstallmentNumberFromText(parc.descricao);
    const sameNum = payableInstNum === 0 || parcInstNum === 0 || payableInstNum === parcInstNum;

    const payableCents = payable.amount_cents !== undefined
      ? Math.round(payable.amount_cents)
      : Math.round((Number(payable.amount) || 0) * 100);
    const parcCents = Math.round((Number(parc.valor) || 0) * 100);

    if (
      payableBase &&
      parcBase &&
      (payableBase === parcBase || payableBase.includes(parcBase) || parcBase.includes(payableBase)) &&
      sameNum &&
      Math.abs(payableCents - parcCents) <= 2
    ) {
      return true;
    }
  }

  return false;
}

export interface PendingObligationsSummary {
  pendingPayablesTotal: number;
  pendingPayablesCount: number;
  obligationsAlreadyInMonthBalance: number;
  obligationsAlreadyInMonthCount: number;
  pendingObligationsForProjection: number;
  pendingObligationsForProjectionCount: number;
  overduePayablesTotal: number;
  overduePayablesCount: number;
}

/**
 * Classifies pending payables without double-counting obligations already deducted
 * in the competence balance of active wallets (`deductedPendingParcelas`).
 */
export function summarizePendingObligationsForCompetence(
  payables: PayableItem[],
  transactions: Transaction[],
  deductedPendingParcelas: BalanceParcelaInput[],
  targetYearMonth: string,
  referenceDateStr?: string
): PendingObligationsSummary {
  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const txByIdMap = new Map<string, Transaction>();
  for (const tx of transactions) {
    if (tx.id) txByIdMap.set(tx.id, tx);
  }

  const remainingDeductedPool = [...deductedPendingParcelas];

  let pendingPayablesCents = 0;
  let pendingPayablesCount = 0;
  let alreadyDeductedCents = 0;
  let alreadyDeductedCount = 0;
  let remainingForProjectionCents = 0;
  let remainingForProjectionCount = 0;
  let overduePayablesCents = 0;
  let overduePayablesCount = 0;

  for (const payable of payables) {
    if (payable.deleted_at || payable.status !== 'pendente') continue;

    const valCents = payable.amount_cents !== undefined
      ? Math.round(payable.amount_cents)
      : Math.round((Number(payable.amount) || 0) * 100);

    pendingPayablesCents += valCents;
    pendingPayablesCount += 1;

    if (payable.due_date < todayStr) {
      overduePayablesCents += valCents;
      overduePayablesCount += 1;
    }

    const matchIdx = remainingDeductedPool.findIndex(parc =>
      payableMatchesDeductedParcela(payable, parc, txByIdMap, targetYearMonth)
    );

    if (matchIdx >= 0) {
      remainingDeductedPool.splice(matchIdx, 1);
      alreadyDeductedCents += valCents;
      alreadyDeductedCount += 1;
    } else {
      remainingForProjectionCents += valCents;
      remainingForProjectionCount += 1;
    }
  }

  return {
    pendingPayablesTotal: Math.round(pendingPayablesCents) / 100,
    pendingPayablesCount,
    obligationsAlreadyInMonthBalance: Math.round(alreadyDeductedCents) / 100,
    obligationsAlreadyInMonthCount: alreadyDeductedCount,
    pendingObligationsForProjection: Math.round(remainingForProjectionCents) / 100,
    pendingObligationsForProjectionCount: remainingForProjectionCount,
    overduePayablesTotal: Math.round(overduePayablesCents) / 100,
    overduePayablesCount,
  };
}

/**
 * Calculates monthly KPIs for a specific month and year (1-indexed month: 1=Jan, 12=Dec).
 * Single source of truth used by Visão Geral, Relatórios, Contas e Carteiras, and backend assistants.
 */
export function calculateMonthlyKPIs(
  accounts: FinancialAccount[],
  transactions: Transaction[],
  payables: PayableItem[],
  month: number,
  year: number,
  referenceDateStr?: string,
  parcelas?: BalanceParcelaInput[]
): MonthlyKPIs {
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;
  const walletSummary = calculateWalletBalancesSummary(
    accounts,
    transactions,
    referenceDateStr || monthStr,
    parcelas
  );

  const flow = calculatePeriodFlowSummary(transactions, month, year, referenceDateStr);
  const obligations = summarizePendingObligationsForCompetence(
    payables,
    transactions,
    walletSummary.deductedPendingParcelas,
    monthStr,
    referenceDateStr
  );

  const projectedCents =
    Math.round(walletSummary.consolidatedBalance * 100) -
    Math.round(obligations.pendingObligationsForProjection * 100);

  return {
    currentTotalBalance: walletSummary.consolidatedBalance,
    positiveWalletsTotal: walletSummary.positiveWalletsTotal,
    positiveWalletsCount: walletSummary.positiveWalletsCount,
    negativeWalletsTotal: walletSummary.negativeWalletsTotal,
    negativeWalletsSignedTotal: walletSummary.negativeWalletsSignedTotal,
    negativeWalletsCount: walletSummary.negativeWalletsCount,
    zeroWalletsCount: walletSummary.zeroWalletsCount,
    activeAccountsCount: walletSummary.activeAccountsCount,
    monthlyRevenue: flow.revenue,
    monthlyExpense: flow.expense,
    monthlyResult: flow.result,
    pendingPayablesTotal: obligations.pendingPayablesTotal,
    pendingPayablesCount: obligations.pendingPayablesCount,
    obligationsAlreadyInMonthBalance: obligations.obligationsAlreadyInMonthBalance,
    obligationsAlreadyInMonthCount: obligations.obligationsAlreadyInMonthCount,
    pendingObligationsForProjection: obligations.pendingObligationsForProjection,
    pendingObligationsForProjectionCount: obligations.pendingObligationsForProjectionCount,
    overduePayablesTotal: obligations.overduePayablesTotal,
    overduePayablesCount: obligations.overduePayablesCount,
    projectedBalance: Math.round(projectedCents) / 100,
  };
}

/**
 * Centralized overview used by Contas & Carteiras and Dashboard views so every screen
 * derives wallet balances, positive/negative totals, future installments, and projections
 * from the exact same calculation engine.
 */
export function calculateAccountsOverview(
  accounts: FinancialAccount[],
  transactions: Transaction[],
  payables: PayableItem[],
  parcelas: BalanceParcelaInput[],
  month: number,
  year: number,
  referenceDateStr?: string
): AccountsOverviewSummary {
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;
  const walletSummary = calculateWalletBalancesSummary(
    accounts,
    transactions,
    referenceDateStr || monthStr,
    parcelas
  );
  const kpis = calculateMonthlyKPIs(accounts, transactions, payables, month, year, referenceDateStr, parcelas);
  const flow = calculatePeriodFlowSummary(transactions, month, year, referenceDateStr);

  const activeAccountIds = new Set(walletSummary.accountBalances.map(b => b.account.id));

  let totalSaldoInicialCents = 0;
  for (const item of walletSummary.accountBalances) {
    totalSaldoInicialCents += item.account.initial_balance_cents !== undefined
      ? Math.round(item.account.initial_balance_cents)
      : Math.round((Number(item.account.initial_balance) || 0) * 100);
  }

  let parcelasMesAtualCents = 0;
  let parcelasFuturasCents = 0;
  let parcelasFuturasCount = 0;

  for (const p of parcelas) {
    if (p.deleted_at) continue;
    if (p.conta_id && !activeAccountIds.has(p.conta_id)) continue;
    const pMonth = (p.mes_competencia || '').slice(0, 7);
    if (!pMonth) continue;
    const pCents = Math.round((Number(p.valor) || 0) * 100);
    if (p.status !== 'quitada' && pMonth === monthStr) {
      parcelasMesAtualCents += pCents;
    }
    if (p.status === 'pendente' && pMonth > monthStr) {
      parcelasFuturasCents += pCents;
      parcelasFuturasCount += 1;
    }
  }

  const saldoAposParcelasFuturasCents =
    Math.round(walletSummary.consolidatedBalance * 100) - parcelasFuturasCents;

  return {
    walletSummary: {
      activeAccountsCount: walletSummary.activeAccountsCount,
      inactiveAccountsCount: walletSummary.inactiveAccountsCount,
      positiveWalletsTotal: walletSummary.positiveWalletsTotal,
      positiveWalletsCount: walletSummary.positiveWalletsCount,
      negativeWalletsTotal: walletSummary.negativeWalletsTotal,
      negativeWalletsSignedTotal: walletSummary.negativeWalletsSignedTotal,
      negativeWalletsCount: walletSummary.negativeWalletsCount,
      zeroWalletsCount: walletSummary.zeroWalletsCount,
      consolidatedBalance: walletSummary.consolidatedBalance,
      parcelasMesDeductedTotal: walletSummary.parcelasMesDeductedTotal,
      accountBalances: walletSummary.accountBalances,
    },
    kpis,
    totalSaldoInicial: Math.round(totalSaldoInicialCents) / 100,
    parcelasMesAtualTotal: Math.round(parcelasMesAtualCents) / 100,
    parcelasMesDeductedTotal: walletSummary.parcelasMesDeductedTotal,
    parcelasFuturasTotal: Math.round(parcelasFuturasCents) / 100,
    parcelasFuturasCount,
    saldoAposParcelasFuturas: Math.round(saldoAposParcelasFuturasCents) / 100,
    qtdMovsMes: flow.realizedCount,
  };
}

/**
 * Breakdown of expenses or revenues by category for charts and reports.
 */
export function calculateCategoryBreakdown(
  transactions: Transaction[],
  categories: Category[],
  type: 'despesa' | 'receita',
  month?: number,
  year?: number
): CategorySummaryItem[] {
  const categoryMap = new Map<string, Category>();
  for (const cat of categories) {
    categoryMap.set(cat.id, cat);
  }

  // Filter transactions (ignoring soft-deleted tombstones)
  const filtered = transactions.filter(tx => {
    if (tx.deleted_at) return false;
    if (tx.type !== type || tx.status !== 'realizado') return false;
    if (month !== undefined && year !== undefined) {
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym || ym.year !== year || ym.month !== month) return false;
    } else if (year !== undefined) {
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym || ym.year !== year) return false;
    }
    return true;
  });

  const totalsByCatId = new Map<string, { cents: number; count: number }>();
  let overallTotalCents = 0;

  for (const tx of filtered) {
    const rawCatId = tx.category_id;
    const resolvedCat = rawCatId ? categoryMap.get(rawCatId) : undefined;
    const bucketId = resolvedCat ? resolvedCat.id : 'sem_categoria';
    const cents = getTxAmountCents(tx);
    overallTotalCents += cents;

    const existing = totalsByCatId.get(bucketId) || { cents: 0, count: 0 };
    totalsByCatId.set(bucketId, {
      cents: existing.cents + cents,
      count: existing.count + 1,
    });
  }

  const items: CategorySummaryItem[] = [];

  for (const [catId, stats] of totalsByCatId.entries()) {
    const cat = categoryMap.get(catId);
    const categoryName = cat ? cat.name : 'Sem Categoria';
    const color = cat ? cat.color : '#94A3B8';
    const icon = cat ? cat.icon : 'tag';
    const percentage = overallTotalCents > 0 ? Math.round((stats.cents / overallTotalCents) * 1000) / 10 : 0;

    items.push({
      categoryId: catId,
      categoryName,
      color,
      icon,
      totalAmount: Math.round(stats.cents) / 100,
      percentage,
      count: stats.count,
    });
  }

  // Sort by highest amount first
  return items.sort((a, b) => b.totalAmount - a.totalAmount);
}

/**
 * Formats a number to Brazilian currency standard (R$ 1.234,56).
 */
export function formatCurrencyBRL(value: number): string {
  const isNegative = value < 0;
  const absValue = Math.abs(value);
  const formatted = absValue.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return isNegative ? `- R$ ${formatted}` : `R$ ${formatted}`;
}

/**
 * Formats YYYY-MM-DD date string to DD/MM/YYYY.
 */
export function formatDateBR(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Universal monetary parser supporting Brazilian (R$ 1.250,50 or 1499,00 or 1.499)
 * and international/raw float formats (1250.50 or 1499.00 or 503.69) with full decimal fidelity.
 * Never multiplies or divides by 100 arbitrarily.
 */
export function parseAnyCurrency(input: any): number {
  if (input === null || input === undefined || input === '') return 0;
  if (typeof input === 'number') {
    return isNaN(input) ? 0 : Math.round(input * 100) / 100;
  }

  let str = String(input).trim();
  if (!str) return 0;

  // Preserve explicit negative sign
  const isNegative = str.startsWith('-') || str.endsWith('-') || str.includes('(');
  str = str.replace(/[R$\s()]/g, '');

  // Both dot and comma exist: determine decimal separator by the last appearance
  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Brazilian format: 1.499,00 -> 1499.00
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,499.00 -> 1499.00
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    // Only comma present
    const parts = str.split(',');
    if (parts.length === 2) {
      if (parts[1].length <= 2) {
        // Standard decimal cents: '1499,00' -> '1499.00', '503,69' -> '503.69', '0,5' -> '0.5'
        str = parts[0] + '.' + parts[1];
      } else if (parts[1].length === 3) {
        // Thousand separator without decimals: '1,499' -> '1499'
        str = parts[0] + parts[1];
      } else {
        str = str.replace(/,/g, '');
      }
    } else {
      // Multiple commas (e.g. 1,000,000)
      str = str.replace(/,/g, '');
    }
  } else if (str.includes('.')) {
    // Only dot present
    const parts = str.split('.');
    if (parts.length === 2) {
      if (parts[1] === '000') {
        // Trailing decimal zeros from float/export (e.g. '40.000' -> 40, '400.000' -> 400)
        str = parts[0];
      } else if (parts[1].length === 3 && parts[0].length <= 3 && /^[1-9]/.test(parts[1])) {
        // Brazilian thousands separator without cents: '1.499' -> '1499'
        str = parts[0] + parts[1];
      } else {
        // Standard decimal float: '1499.00' or '503.69' or '0.50'
        // Keep as is
      }
    } else {
      // Multiple dots: '1.234.567' -> '1234567'
      str = str.replace(/\./g, '');
    }
  }

  const parsed = parseFloat(str);
  if (isNaN(parsed)) return 0;
  const result = Math.round(parsed * 100) / 100;
  return isNegative ? -Math.abs(result) : Math.abs(result);
}

/**
 * Converts any currency input directly to integer cents (PRD v2.6 Section 5.1).
 * Example: '1499,00' -> 149900
 * Example: '30,00' -> 3000
 * Example: '-45,50' -> -4550
 */
export function parseCurrencyToCents(input: any): number {
  const val = parseAnyCurrency(input);
  return Math.round(val * 100);
}

/**
 * Formats integer cents to Brazilian currency format (R$ 1.499,00).
 */
export function formatCentsBRL(cents: number): string {
  return formatCurrencyBRL(cents / 100);
}

/**
 * Parses user currency input string to float (delegates to parseAnyCurrency)
 */
export function parseCurrencyInput(input: string | number): number {
  return parseAnyCurrency(input);
}

/**
 * Exports transactions to CSV format with Brazilian delimiters (; and comma for decimals)
 */
export function generateTransactionsCSV(
  transactions: Transaction[],
  accounts: FinancialAccount[],
  categories: Category[]
): string {
  const accMap = new Map(accounts.map(a => [a.id, a.name]));
  const catMap = new Map(categories.map(c => [c.id, c.name]));

  const headers = ['Data', 'Tipo', 'Descrição', 'Categoria', 'Conta', 'Valor', 'Status', 'Forma de Pagamento', 'Observações'];
  const rows: string[] = [];

  rows.push(headers.join(';'));

  for (const tx of transactions) {
    const date = formatDateBR(tx.transaction_date);
    const type = tx.type === 'receita' ? 'Receita' : 'Despesa';
    const desc = `"${(tx.description || '').replace(/"/g, '""')}"`;
    const cat = `"${(catMap.get(tx.category_id || '') || 'Sem categoria').replace(/"/g, '""')}"`;
    const acc = `"${(accMap.get(tx.account_id) || 'Conta desconhecida').replace(/"/g, '""')}"`;
    const value = tx.amount.toFixed(2).replace('.', ',');
    const status = tx.status === 'realizado' ? 'Realizado' : 'Pendente';
    const method = tx.payment_method;
    const notes = `"${(tx.notes || '').replace(/"/g, '""')}"`;

    rows.push([date, type, desc, cat, acc, value, status, method, notes].join(';'));
  }

  return '\uFEFF' + rows.join('\r\n'); // Add BOM for Excel UTF-8 compatibility
}

export interface InstallmentScheduleItem {
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  amountCents: number;
  date: string; // YYYY-MM-DD
  description: string;
  status: 'realizado' | 'pendente';
}

/**
 * Calculates a month offset for a YYYY-MM-DD date safely preserving target day.
 * Example: 2026-01-31 + 1 month -> 2026-02-28 (leap safe).
 */
export function addMonthsToDate(dateStr: string, monthsToAdd: number): string {
  const clean = dateStr.split('T')[0];
  const parts = clean.split('-');
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1; // 0-indexed
  const d = parseInt(parts[2], 10);

  const targetDate = new Date(y, m + monthsToAdd, 1);
  const targetYear = targetDate.getFullYear();
  const targetMonth = targetDate.getMonth();
  const maxDaysInTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const targetDay = Math.min(d, maxDaysInTargetMonth);

  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(targetDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

/**
 * Generates exact installment schedule for a purchase.
 * - Total amount is split into integer cents without rounding losses.
 * - Any residual cents (e.g. 100 in 3x = 33.34 + 33.33 + 33.33) are allocated to the 1st installment.
 * - 1st installment inherits initialStatus (e.g. 'realizado').
 * - Subsequent installments (2..N) default to 'pendente' for future months.
 */
export function generateInstallmentSchedule(
  totalAmount: number,
  totalInstallments: number,
  startDateStr: string,
  baseDescription: string,
  initialStatus: 'realizado' | 'pendente' = 'realizado'
): InstallmentScheduleItem[] {
  if (totalInstallments <= 1) {
    const num = Math.round(totalAmount * 100) / 100;
    return [{
      installmentNumber: 1,
      totalInstallments: 1,
      amount: num,
      amountCents: Math.round(num * 100),
      date: startDateStr.split('T')[0],
      description: baseDescription,
      status: initialStatus,
    }];
  }

  const cleanDesc = baseDescription
    .replace(/\s*\((?:parcela\s*)?\d+\s*\/\s*\d+x?\)\s*$/i, '')
    .replace(/\s*\bparcela\s+\d+\s*\/\s*\d+x?\s*$/i, '')
    .replace(/\s+\d+\s*\/\s*\d+x\s*$/i, '')
    .trim();
  const totalCents = Math.round(totalAmount * 100);
  const baseInstallmentCents = Math.floor(totalCents / totalInstallments);
  const remainderCents = totalCents - (baseInstallmentCents * totalInstallments);

  const schedule: InstallmentScheduleItem[] = [];

  for (let i = 1; i <= totalInstallments; i++) {
    const cents = i === 1 ? baseInstallmentCents + remainderCents : baseInstallmentCents;
    const amount = cents / 100;
    const date = addMonthsToDate(startDateStr, i - 1);
    const status: 'realizado' | 'pendente' = i === 1 ? initialStatus : 'pendente';
    const description = `${cleanDesc} (${i}/${totalInstallments})`;

    schedule.push({
      installmentNumber: i,
      totalInstallments,
      amount,
      amountCents: cents,
      date,
      description,
      status,
    });
  }

  return schedule;
}

export interface CategoryBudgetStatus {
  budgetId?: string;
  categoryId: string;
  categoryName: string;
  color: string;
  icon: string;
  budgetAmount: number;
  spentAmount: number;
  remainingAmount: number;
  percentage: number;
  status: 'ok' | 'warning' | 'exceeded';
  hasBudget: boolean;
}

export interface BudgetSummaryResult {
  items: CategoryBudgetStatus[];
  totalBudgeted: number;
  totalSpentInBudgeted: number;
  totalRemaining: number;
  hasWarnings: boolean;
  hasExceeded: boolean;
  warningCount: number;
  exceededCount: number;
}

/**
 * Calculates budget usage and status (ok, warning at 80%, exceeded at 100%) for all expense categories in a month.
 */
export function calculateCategoryBudgetStatuses(
  categories: Category[],
  transactions: Transaction[],
  budgets: CategoryBudget[],
  month: number,
  year: number
): BudgetSummaryResult {
  const expenseCategories = categories.filter(c => c.type === 'despesa' && !c.deleted_at);
  const budgetsMap = new Map<string, CategoryBudget>();
  for (const b of budgets) {
    if (b.month === month && b.year === year) {
      budgetsMap.set(b.category_id, b);
    }
  }

  // Calculate spent amount by category in the given month and year (in integer cents)
  const spentByCatCentsMap = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.deleted_at) continue;
    if (tx.type !== 'despesa') continue;
    if (tx.status !== 'realizado') continue;

    const ym = extractSafeYearMonth(tx.transaction_date);
    if (!ym || ym.year !== year || ym.month !== month) continue;

    const catId = tx.category_id || 'sem_categoria';
    const cents = getTxAmountCents(tx);
    spentByCatCentsMap.set(catId, (spentByCatCentsMap.get(catId) || 0) + cents);
  }

  let totalBudgetCents = 0;
  let totalSpentInBudgetedCents = 0;
  let warningCount = 0;
  let exceededCount = 0;

  const items: CategoryBudgetStatus[] = [];

  for (const cat of expenseCategories) {
    const budget = budgetsMap.get(cat.id);
    const spentCents = spentByCatCentsMap.get(cat.id) || 0;
    const spent = Math.round(spentCents) / 100;
    const hasBudget = Boolean(budget && budget.budget_amount > 0);
    const budgetCents = hasBudget ? Math.round((Number(budget!.budget_amount) || 0) * 100) : 0;
    const budgetAmount = Math.round(budgetCents) / 100;
    const remaining = hasBudget ? Math.round(budgetCents - spentCents) / 100 : 0;
    const percentage = hasBudget && budgetCents > 0 ? Math.round((spentCents / budgetCents) * 100) : 0;

    let status: 'ok' | 'warning' | 'exceeded' = 'ok';
    if (hasBudget) {
      totalBudgetCents += budgetCents;
      totalSpentInBudgetedCents += spentCents;
      if (percentage >= 100) {
        status = 'exceeded';
        exceededCount++;
      } else if (percentage >= (budget!.alert_threshold_percentage || 80)) {
        status = 'warning';
        warningCount++;
      }
    }

    items.push({
      budgetId: budget?.id,
      categoryId: cat.id,
      categoryName: cat.name,
      color: cat.color,
      icon: cat.icon,
      budgetAmount,
      spentAmount: spent,
      remainingAmount: remaining,
      percentage,
      status,
      hasBudget,
    });
  }

  // Sort: with budget first (highest percentage first), then without budget
  items.sort((a, b) => {
    if (a.hasBudget && !b.hasBudget) return -1;
    if (!a.hasBudget && b.hasBudget) return 1;
    return b.percentage - a.percentage;
  });

  const totalRemaining = Math.round(totalBudgetCents - totalSpentInBudgetedCents) / 100;

  return {
    items,
    totalBudgeted: Math.round(totalBudgetCents) / 100,
    totalSpentInBudgeted: Math.round(totalSpentInBudgetedCents) / 100,
    totalRemaining,
    hasWarnings: warningCount > 0,
    hasExceeded: exceededCount > 0,
    warningCount,
    exceededCount,
  };
}

export interface ForwardProjectionMonth {
  monthNumber: number;
  year: number;
  monthName: string;
  offset: number;
  projectedIncome: number;
  projectedExpenses: number;
  netFlow: number;
  projectedBalance: number;
}

export interface ForwardProjectionResult {
  months: ForwardProjectionMonth[];
  hasFutureDeficit: boolean;
  worstDeficitMonth: string;
  worstDeficitAmount: number;
}

const PROJECTION_MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

/**
 * 90-day (3-month) cashflow projection without double-counting future payables or tombstones.
 * - Month 0 deducts only current-month & overdue pending payables (due <= selectedYearMonth), plus current-month pending installments not yet in payables.
 * - Months 1..2 add recurring flows (respecting recurrence_period) and deduct only that specific month's pending payables and pending installments (deduplicated).
 */
export function calculateForwardProjection(
  currentTotalBalance: number,
  currentMonthRevenue: number,
  transactions: Transaction[],
  payables: PayableItem[],
  selectedMonth: number,
  selectedYear: number,
  parcelas?: Array<{
    id?: string;
    compra_id?: string;
    valor: number;
    mes_competencia: string;
    status: string;
    deleted_at?: string | null;
    descricao?: string;
  }>
): ForwardProjectionResult {
  const selectedYM = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const currentBalanceCents = Math.round((Number(currentTotalBalance) || 0) * 100);
  const currentMonthRevCents = Math.round((Number(currentMonthRevenue) || 0) * 100);

  const recurringTxs = transactions.filter(
    tx => !tx.deleted_at && tx.is_recurring && tx.type !== 'transferencia'
  );

  // Normalização de texto usada pela deduplicação (antes das funções que dependem dela)
  const normalizeText = (text?: string): string =>
    String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  // Uma série recorrente vale uma vez por mês na projeção: as cópias criadas pela replicação
  // também ficam com is_recurring e, somadas, inflam a projeção a cada mês de histórico.
  const recurringPorSerie = new Map<string, Transaction>();
  for (const tx of recurringTxs) {
    const chaveSerie = `${normalizeText(tx.description)}|${tx.type}|${getTxAmountCents(tx)}|${tx.account_id || ''}`;
    if (!recurringPorSerie.has(chaveSerie)) recurringPorSerie.set(chaveSerie, tx);
  }
  const recurringTxsUnicos = Array.from(recurringPorSerie.values());

  /**
   * Soma o valor esperado de fluxo recorrente no mês informado.
   * `concreteDescriptors` contém as descrições já representadas no mês por um lançamento concreto
   * (conta a pagar, movimentação pendente ou parcela): o recorrente correspondente é pulado para não
   * contar duas vezes a mesma obrigação/receita na projeção.
   */
  const getRecurringCentsForMonth = (
    targetMonth: number,
    targetType: 'receita' | 'despesa',
    concreteDescriptors?: Set<string>
  ): number => {
    let total = 0;
    for (const tx of recurringTxsUnicos) {
      if (tx.type !== targetType) continue;
      const desc = normalizeText(tx.description);
      if (concreteDescriptors && desc && concreteDescriptors.has(desc)) continue;
      const baseCents = getTxAmountCents(tx);
      const period = (tx as any).recurrence_period || 'mensal';
      if (period === 'semanal') {
        total += baseCents * 4;
      } else if (period === 'quinzenal') {
        total += baseCents * 2;
      } else if (period === 'anual') {
        const ym = extractSafeYearMonth(tx.transaction_date);
        if (ym && ym.month === targetMonth) {
          total += baseCents;
        }
      } else {
        total += baseCents;
      }
    }
    return total;
  };

  const activePayables = payables.filter(p => !p.deleted_at && p.status === 'pendente');
  const payableLinkedTxIds = new Set<string>(
    activePayables.map(p => p.transaction_id).filter((id): id is string => Boolean(id))
  );
  const txByIdMap = new Map<string, Transaction>();
  for (const tx of transactions) {
    if (tx.id) txByIdMap.set(tx.id, tx);
  }

  // Pre-compute pending parcelas <= selectedYM that were already deducted in currentTotalBalance (competence rule)
  const month0DeductedPool: BalanceParcelaInput[] = (parcelas || []).filter(p => {
    if (p.deleted_at || p.status !== 'pendente') return false;
    const pYM = (p.mes_competencia || '').slice(0, 7);
    return Boolean(pYM && pYM <= selectedYM);
  });

  const months: ForwardProjectionMonth[] = [];
  let rollingBalanceCents = currentBalanceCents;
  let hasFutureDeficit = false;
  let worstDeficitMonth = '';
  let worstDeficitCents = 0;

  for (let i = 0; i < 3; i++) {
    let m = selectedMonth + i;
    let y = selectedYear;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    const targetYM = `${y}-${String(m).padStart(2, '0')}`;

    // 1. Pending payables belonging to this bucket (i === 0 skips items already deducted in competence balance)
    let monthObligationsCents = 0;
    const monthPayableDescriptors: string[] = [];
    // Descrições já cobertas no mês por um lançamento concreto (pagável, pendente ou parcela):
    // evita somar de novo o fluxo recorrente com a mesma descrição (projeção sem bitributação).
    const monthConcreteDescriptors = new Set<string>();
    const accountedCompraMonthKeys = new Set<string>();
    const accountedCompraNumKeys = new Set<string>();

    for (const p of activePayables) {
      const ym = extractSafeYearMonth(p.due_date);
      if (!ym) continue;
      const pYM = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
      const belongsHere = i === 0 ? pYM <= selectedYM : pYM === targetYM;
      const linkedTx = p.transaction_id ? txByIdMap.get(p.transaction_id) : undefined;
      const compraId = (p as any).compra_id || (linkedTx as any)?.compra_id || linkedTx?.installment_group_id;
      const instNum = Number((p as any).installment_number || linkedTx?.installment_number) || 0;

      if (belongsHere) {
        if (i === 0 && month0DeductedPool.length > 0) {
          const dedIdx = month0DeductedPool.findIndex(parc =>
            payableMatchesDeductedParcela(p, parc, txByIdMap, selectedYM)
          );
          if (dedIdx >= 0) {
            month0DeductedPool.splice(dedIdx, 1);
            if (compraId) {
              accountedCompraMonthKeys.add(`${compraId}::${pYM}`);
              accountedCompraMonthKeys.add(`${compraId}::${targetYM}`);
              if (instNum > 0) accountedCompraNumKeys.add(`${compraId}::${instNum}`);
            }
            monthPayableDescriptors.push(normalizeText(p.description));
            monthConcreteDescriptors.add(normalizeText(p.description));
            continue;
          }
        }

        const pCents = p.amount_cents !== undefined
          ? Math.round(p.amount_cents)
          : Math.round((Number(p.amount) || 0) * 100);
        monthObligationsCents += pCents;
        monthPayableDescriptors.push(normalizeText(p.description));
        monthConcreteDescriptors.add(normalizeText(p.description));
        if (compraId) {
          accountedCompraMonthKeys.add(`${compraId}::${pYM}`);
          accountedCompraMonthKeys.add(`${compraId}::${targetYM}`);
          if (instNum > 0) accountedCompraNumKeys.add(`${compraId}::${instNum}`);
        }
      }
    }

    // 2. Pending transactions (e.g., future scheduled expenses not backed by a payable)
    const accountedCompraIds = new Set<string>();
    for (const tx of transactions) {
      if (tx.deleted_at || tx.status !== 'pendente' || tx.type !== 'despesa') continue;
      if (tx.id && payableLinkedTxIds.has(tx.id)) continue;
      if (tx.payable_item_id) continue;

      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym) continue;
      const txYM = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
      if (txYM === targetYM) {
        monthObligationsCents += getTxAmountCents(tx);
        monthConcreteDescriptors.add(normalizeText(tx.description));
        const cid = (tx as any).compra_id || (tx as any).installment_group_id;
        if (cid) {
          accountedCompraIds.add(cid);
          accountedCompraMonthKeys.add(`${cid}::${targetYM}`);
          if (tx.installment_number) accountedCompraNumKeys.add(`${cid}::${tx.installment_number}`);
        }
      }
    }

    // 3. Pending parcelas from 'parcelas' table not already backed by a payable or pending transaction
    if (parcelas && parcelas.length > 0 && i > 0) {
      for (const parc of parcelas) {
        if (parc.deleted_at || parc.status !== 'pendente') continue;
        const pYM = (parc.mes_competencia || '').slice(0, 7);
        if (pYM !== targetYM) continue;

        if (parc.compra_id && accountedCompraIds.has(parc.compra_id)) continue;
        if (parc.compra_id && accountedCompraMonthKeys.has(`${parc.compra_id}::${pYM}`)) continue;
        if (parc.compra_id && (parc as any).numero && accountedCompraNumKeys.has(`${parc.compra_id}::${(parc as any).numero}`)) continue;

        const normDesc = normalizeText((parc.descricao || '').replace(/\s*\(.*?\)\s*/g, ''));
        const matchesPayable = normDesc.length >= 3 && monthPayableDescriptors.some(d => d.includes(normDesc));
        if (matchesPayable) continue;

        monthObligationsCents += Math.round((Number(parc.valor) || 0) * 100);
        if (normDesc) monthConcreteDescriptors.add(normDesc);
      }
    }

    // Pending receita transactions scheduled in this month (not yet realized)
    let pendingRevCents = 0;
    for (const tx of transactions) {
      if (tx.deleted_at || tx.status !== 'pendente' || tx.type !== 'receita') continue;
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (ym && ym.year === y && ym.month === m) {
        pendingRevCents += getTxAmountCents(tx);
        monthConcreteDescriptors.add(normalizeText(tx.description));
      }
    }

    const recurringRevCents = getRecurringCentsForMonth(m, 'receita', monthConcreteDescriptors);
    const recurringExpCents = getRecurringCentsForMonth(m, 'despesa', monthConcreteDescriptors);

    // For Month 0 (Mês Vigente), currentTotalBalance already includes realized revenue/expenses.
    // Only remaining expected inflows (pending receitas or unrealized recurring) + pending outflows alter Base Atual.
    const projectedIncomeCents = i === 0
      ? pendingRevCents + Math.max(0, recurringRevCents - currentMonthRevCents)
      : recurringRevCents + pendingRevCents;

    const projectedExpensesCents = i === 0
      ? monthObligationsCents
      : recurringExpCents + monthObligationsCents;

    if (i === 0) {
      rollingBalanceCents = currentBalanceCents + projectedIncomeCents - projectedExpensesCents;
    } else {
      rollingBalanceCents = rollingBalanceCents + projectedIncomeCents - projectedExpensesCents;
    }

    if (rollingBalanceCents < 0) {
      hasFutureDeficit = true;
      if (rollingBalanceCents < worstDeficitCents) {
        worstDeficitCents = rollingBalanceCents;
        worstDeficitMonth = `${PROJECTION_MONTHS_NAMES[m - 1]} / ${y}`;
      }
    }

    months.push({
      monthNumber: m,
      year: y,
      monthName: PROJECTION_MONTHS_NAMES[m - 1],
      offset: i,
      projectedIncome: Math.round(projectedIncomeCents) / 100,
      projectedExpenses: Math.round(projectedExpensesCents) / 100,
      netFlow: Math.round(projectedIncomeCents - projectedExpensesCents) / 100,
      projectedBalance: Math.round(rollingBalanceCents) / 100,
    });
  }

  return {
    months,
    hasFutureDeficit,
    worstDeficitMonth,
    worstDeficitAmount: Math.round(Math.abs(worstDeficitCents)) / 100,
  };
}

export interface TransactionFilterOptions {
  periodMode: 'selected' | 'all';
  selectedMonth: number;
  selectedYear: number;
  onlyRecurring?: boolean;
  typeFilter: 'all' | TransactionType;
  statusFilter: 'all' | TransactionStatus;
  accountFilter: string;
  categoryFilter: string;
  search: string;
}

export interface FilteredTransactionSummary {
  filtered: Transaction[];
  revenue: number;
  expense: number;
  transfersIn: number;
  transfersOut: number;
  net: number;
  count: number;
}

/**
 * Pure filter and cent-accurate summary for TransactionsView.
 * - Always excludes deleted tombstones (`deleted_at`).
 * - When `accountFilter !== 'all'`, includes both outgoing (`account_id`) and incoming (`destination_account_id`) transfers and reflects them in `net`.
 */
export function filterAndSummarizeTransactions(
  transactions: Transaction[],
  options: TransactionFilterOptions
): FilteredTransactionSummary {
  const {
    periodMode,
    selectedMonth,
    selectedYear,
    onlyRecurring,
    typeFilter,
    statusFilter,
    accountFilter,
    categoryFilter,
    search,
  } = options;

  const q = search.trim().toLowerCase();

  const filtered = transactions.filter(tx => {
    if (tx.deleted_at) return false;

    if (periodMode === 'selected') {
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym || ym.year !== selectedYear || ym.month !== selectedMonth) return false;
    }

    if (onlyRecurring && !tx.is_recurring) return false;
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (statusFilter !== 'all' && tx.status !== statusFilter) return false;

    if (accountFilter !== 'all') {
      const matchesOrigin = tx.account_id === accountFilter;
      const matchesDest = tx.destination_account_id === accountFilter;
      if (!matchesOrigin && !matchesDest) return false;
    }

    if (categoryFilter !== 'all' && tx.category_id !== categoryFilter) return false;

    if (q) {
      const matchesDesc = (tx.description || '').toLowerCase().includes(q);
      const matchesNotes = tx.notes ? tx.notes.toLowerCase().includes(q) : false;
      const matchesPayee = tx.payee ? tx.payee.toLowerCase().includes(q) : false;
      if (!matchesDesc && !matchesNotes && !matchesPayee) return false;
    }

    return true;
  });

  let revenueCents = 0;
  let expenseCents = 0;
  let transfersInCents = 0;
  let transfersOutCents = 0;

  for (const tx of filtered) {
    if (tx.status !== 'realizado') continue;
    const cents = getTxAmountCents(tx);
    if (tx.type === 'receita') {
      revenueCents += cents;
    } else if (tx.type === 'despesa') {
      expenseCents += cents;
    } else if (tx.type === 'transferencia' && accountFilter !== 'all') {
      if (tx.destination_account_id === accountFilter) {
        transfersInCents += cents;
      } else if (tx.account_id === accountFilter) {
        transfersOutCents += cents;
      }
    }
  }

  const netCents = accountFilter !== 'all'
    ? revenueCents + transfersInCents - expenseCents - transfersOutCents
    : revenueCents - expenseCents;

  return {
    filtered,
    revenue: Math.round(revenueCents) / 100,
    expense: Math.round(expenseCents) / 100,
    transfersIn: Math.round(transfersInCents) / 100,
    transfersOut: Math.round(transfersOutCents) / 100,
    net: Math.round(netCents) / 100,
    count: filtered.length,
  };
}

export interface PayableFilterOptions {
  periodMode: 'selected' | 'all';
  selectedMonth: number;
  selectedYear: number;
  statusTab: 'pendente' | 'paga' | 'cancelada' | 'todas';
  search: string;
  referenceDateStr?: string;
}

export interface FilteredPayableSummary {
  filtered: PayableItem[];
  periodCount: number;
  pendingTotal: number;
  pendingCount: number;
  overdueTotal: number;
  overdueCount: number;
  paidTotal: number;
  paidCount: number;
}

/**
 * Pure filter and cent-accurate summary for PayablesView (Contas a Pagar).
 * Filters by the selected month/year (`due_date`) when `periodMode === 'selected'`,
 * computes period KPI totals, and filters by status tab and search query.
 */
export function filterAndSummarizePayables(
  payables: PayableItem[],
  options: PayableFilterOptions
): FilteredPayableSummary {
  const {
    periodMode,
    selectedMonth,
    selectedYear,
    statusTab,
    search,
    referenceDateStr,
  } = options;

  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const q = search.trim().toLowerCase();

  const periodPayables = payables.filter(item => {
    if (item.deleted_at) return false;
    if (periodMode === 'selected') {
      const ym = extractSafeYearMonth(item.due_date);
      if (!ym || ym.year !== selectedYear || ym.month !== selectedMonth) return false;
    }
    return true;
  });

  let pendingCents = 0;
  let pendingCount = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  let paidCents = 0;
  let paidCount = 0;

  for (const p of periodPayables) {
    const cents = p.amount_cents !== undefined
      ? Math.round(p.amount_cents)
      : Math.round((Number(p.amount) || 0) * 100);
    if (p.status === 'pendente') {
      pendingCents += cents;
      pendingCount += 1;
      if (p.due_date < todayStr) {
        overdueCents += cents;
        overdueCount += 1;
      }
    } else if (p.status === 'paga') {
      paidCents += cents;
      paidCount += 1;
    }
  }

  const filtered = periodPayables
    .filter(item => {
      if (statusTab !== 'todas' && item.status !== statusTab) return false;

      if (q) {
        const matchDesc = (item.description || '').toLowerCase().includes(q);
        const matchNotes = item.notes ? item.notes.toLowerCase().includes(q) : false;
        if (!matchDesc && !matchNotes) return false;
      }

      return true;
    })
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || '') || (a.description || '').localeCompare(b.description || ''));

  return {
    filtered,
    periodCount: periodPayables.length,
    pendingTotal: Math.round(pendingCents) / 100,
    pendingCount,
    overdueTotal: Math.round(overdueCents) / 100,
    overdueCount,
    paidTotal: Math.round(paidCents) / 100,
    paidCount,
  };
}

/**
 * Filters dashboard recent transactions strictly to the selected competence month/year
 * (plus optional search query), preventing future installments from cluttering the active month view.
 */
export function filterDashboardRecentTransactions(
  transactions: Transaction[],
  month: number,
  year: number,
  searchQuery = ''
): Transaction[] {
  const q = searchQuery.trim().toLowerCase();

  return transactions
    .filter((tx) => {
      if (tx.deleted_at) return false;
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym || ym.year !== year || ym.month !== month) return false;

      if (!q) return true;
      return (
        (tx.description || '').toLowerCase().includes(q) ||
        (tx.notes ? tx.notes.toLowerCase().includes(q) : false) ||
        (tx.payee ? tx.payee.toLowerCase().includes(q) : false)
      );
    })
    .sort((a, b) => {
      const dateCmp = String(b.transaction_date || '').localeCompare(String(a.transaction_date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
}

export interface DashboardPendingObligationsResult {
  sorted: PayableItem[];
  periodAndOverdueCount: number;
  periodAndOverdueTotal: number;
}

/**
 * Sorts pending payables for DashboardView prioritizing:
 * 1) Overdue obligations (< referenceDateStr)
 * 2) Obligations due in the selected month/year
 * 3) Future obligations
 */
export function sortPendingObligationsForDashboard(
  payables: PayableItem[],
  month: number,
  year: number,
  referenceDateStr?: string
): DashboardPendingObligationsResult {
  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];

  const getPriority = (p: PayableItem): number => {
    if (p.due_date < todayStr) return 0;
    const ym = extractSafeYearMonth(p.due_date);
    if (ym && ym.year === year && ym.month === month) return 1;
    return 2;
  };

  let periodAndOverdueCount = 0;
  let periodAndOverdueCents = 0;

  const activePending = payables.filter((p) => {
    if (p.deleted_at || p.status !== 'pendente') return false;
    const tier = getPriority(p);
    if (tier <= 1) {
      periodAndOverdueCount += 1;
      periodAndOverdueCents +=
        p.amount_cents !== undefined
          ? Math.round(p.amount_cents)
          : Math.round((Number(p.amount) || 0) * 100);
    }
    return true;
  });

  const sorted = activePending.sort((a, b) => {
    const tierDiff = getPriority(a) - getPriority(b);
    if (tierDiff !== 0) return tierDiff;
    const dateCmp = String(a.due_date || '').localeCompare(String(b.due_date || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(a.description || '').localeCompare(String(b.description || ''));
  });

  return {
    sorted,
    periodAndOverdueCount,
    periodAndOverdueTotal: Math.round(periodAndOverdueCents) / 100,
  };
}




