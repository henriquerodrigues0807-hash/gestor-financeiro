import React, { useState } from 'react';
import {
  Wallet,
  Scale,
  CalendarClock,
  ArrowUpRight,
  ArrowDownLeft,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ArrowLeftRight,
  Target,
  ShieldAlert,
  Clock,
  CalendarDays,
} from 'lucide-react';
import {
  FinancialAccount,
  Transaction,
  PayableItem,
  Category,
  MonthlyKPIs,
  CategoryBudget,
  Parcela,
} from '../types/financial';
import {
  formatCurrencyBRL,
  formatDateBR,
  calculateCategoryBreakdown,
  calculateWalletBalancesSummary,
  calculateCategoryBudgetStatuses,
  calculateForwardProjection,
  filterDashboardRecentTransactions,
  sortPendingObligationsForDashboard,
} from '../utils/financialCalculations';
import { DonutCategoryChart, CashflowSparkline } from './Charts';
import { NavTab } from './Sidebar';

interface DashboardViewProps {
  accounts: FinancialAccount[];
  transactions: Transaction[];
  payables: PayableItem[];
  categories: Category[];
  budgets?: CategoryBudget[];
  parcelas?: Parcela[];
  kpis: MonthlyKPIs;
  selectedMonth: number;
  selectedYear: number;
  setSelectedMonth?: (month: number) => void;
  setSelectedYear?: (year: number) => void;
  setActiveTab: (tab: NavTab) => void;
  onOpenNewTransaction: () => void;
  onQuickPayPayable: (payable: PayableItem) => void;
  onEditTransaction: (tx: Transaction) => void;
  searchQuery: string;
}

type DashboardSubTab = 'resumo' | 'orcamentos' | 'projecao';

const MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  accounts,
  transactions,
  payables,
  categories,
  budgets,
  parcelas,
  kpis,
  selectedMonth,
  selectedYear,
  setSelectedMonth,
  setSelectedYear,
  setActiveTab,
  onOpenNewTransaction,
  onQuickPayPayable,
  onEditTransaction,
  searchQuery,
}) => {
  const [subTab, setSubTab] = useState<DashboardSubTab>('resumo');

  const budgetSummary = React.useMemo(() => {
    return calculateCategoryBudgetStatuses(
      categories,
      transactions,
      budgets || [],
      selectedMonth,
      selectedYear
    );
  }, [categories, transactions, budgets, selectedMonth, selectedYear]);

  const categoryBreakdown = calculateCategoryBreakdown(
    transactions,
    categories,
    'despesa',
    selectedMonth,
    selectedYear
  );

  const walletSummary = React.useMemo(() => {
    const targetMonthStr = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
    return calculateWalletBalancesSummary(accounts, transactions, targetMonthStr, parcelas);
  }, [accounts, transactions, selectedMonth, selectedYear, parcelas]);

  const forwardProjection = React.useMemo(() => {
    return calculateForwardProjection(
      kpis.currentTotalBalance,
      kpis.monthlyRevenue,
      transactions,
      payables,
      selectedMonth,
      selectedYear,
      parcelas
    );
  }, [kpis.currentTotalBalance, kpis.monthlyRevenue, payables, transactions, selectedMonth, selectedYear, parcelas]);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  const todayStr = new Date().toISOString().split('T')[0];

  const obligationsDashboard = React.useMemo(() => {
    return sortPendingObligationsForDashboard(payables, selectedMonth, selectedYear, todayStr);
  }, [payables, selectedMonth, selectedYear, todayStr]);

  const pendingPayables = obligationsDashboard.sorted;

  const currentMonthTxCount = transactions.filter((tx) => {
    if (tx.deleted_at) return false;
    const clean = String(tx.transaction_date).split('T')[0];
    const parts = clean.split('-');
    return (
      parts.length >= 2 &&
      parseInt(parts[0], 10) === selectedYear &&
      parseInt(parts[1], 10) === selectedMonth
    );
  }).length;

  const otherPeriodsWithData = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.deleted_at) continue;
      const clean = String(tx.transaction_date).split('T')[0];
      const parts = clean.split('-');
      if (parts.length >= 2) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        if (y !== selectedYear || m !== selectedMonth) {
          const k = `${y}-${m}`;
          map.set(k, (map.get(k) || 0) + 1);
        }
      }
    }
    return Array.from(map.entries()).map(([k, count]) => {
      const [yStr, mStr] = k.split('-');
      return { year: parseInt(yStr, 10), month: parseInt(mStr, 10), count };
    });
  }, [transactions, selectedMonth, selectedYear]);

  const recentTransactions = React.useMemo(() => {
    return filterDashboardRecentTransactions(transactions, selectedMonth, selectedYear, searchQuery);
  }, [transactions, selectedMonth, selectedYear, searchQuery]);

  // Console reconciliation log preserved cleanly
  React.useEffect(() => {
    try {
      const monthLabel = `${MONTHS_NAMES[selectedMonth - 1]} / ${selectedYear}`;
      const periodTxs = transactions.filter((tx) => {
        if (tx.deleted_at) return false;
        const clean = String(tx.transaction_date).trim().split('T')[0];
        const parts = clean.split('-');
        if (parts.length >= 2) {
          return parseInt(parts[0], 10) === selectedYear && parseInt(parts[1], 10) === selectedMonth;
        }
        return false;
      });

      const receitasPorCategoria: Record<string, { nome: string; total: number; quantidade: number }> = {};
      let totalReceitasMes = 0;
      const despesasPorCategoria: Record<string, { nome: string; total: number; quantidade: number }> = {};
      let totalDespesasMes = 0;
      const transferenciasList: Array<{ data: string; de: string; para: string; valor: number; status: string; descricao: string }> = [];
      let totalTransferencias = 0;

      for (const tx of periodTxs) {
        if (tx.deleted_at) continue;
        const isTransfer = tx.type === 'transferencia' || Boolean(tx.destination_account_id);
        const cat = categoryMap.get(tx.category_id || '');
        const catNome = cat ? cat.name : 'Sem Categoria';

        if (isTransfer) {
          transferenciasList.push({
            data: String(tx.transaction_date).split('T')[0],
            de: accountMap.get(tx.account_id)?.name || 'Conta desconhecida',
            para: accountMap.get(tx.destination_account_id || '')?.name || 'Destino não especificado',
            valor: tx.amount,
            status: tx.status,
            descricao: tx.description,
          });
          if (tx.status === 'realizado') totalTransferencias += tx.amount;
        } else if (tx.type === 'receita' && tx.status === 'realizado') {
          totalReceitasMes += tx.amount;
          if (!receitasPorCategoria[catNome]) receitasPorCategoria[catNome] = { nome: catNome, total: 0, quantidade: 0 };
          receitasPorCategoria[catNome].total += tx.amount;
          receitasPorCategoria[catNome].quantidade += 1;
        } else if (tx.type === 'despesa' && tx.status === 'realizado') {
          totalDespesasMes += tx.amount;
          if (!despesasPorCategoria[catNome]) despesasPorCategoria[catNome] = { nome: catNome, total: 0, quantidade: 0 };
          despesasPorCategoria[catNome].total += tx.amount;
          despesasPorCategoria[catNome].quantidade += 1;
        }
      }

      const somaSaldosContas = walletSummary.consolidatedBalance;
      const saldosContasTable = walletSummary.accountBalances.map((item) => ({
        Conta: item.account.name,
        Tipo: item.account.account_type,
        'Saldo Inicial': formatCurrencyBRL(item.account.initial_balance),
        'Saldo Calculado': formatCurrencyBRL(item.balance),
        Status: item.classification === 'negative' ? 'Negativa' : 'Positiva/Zerada',
      }));

      const receitasTable = Object.values(receitasPorCategoria).map((item) => ({
        Categoria: item.nome,
        Subtotal: formatCurrencyBRL(item.total),
        'Qtd Lançamentos': item.quantidade,
        '% do Total': totalReceitasMes > 0 ? `${((item.total / totalReceitasMes) * 100).toFixed(1)}%` : '0%',
      }));
      const despesasTable = Object.values(despesasPorCategoria).map((item) => ({
        Categoria: item.nome,
        Subtotal: formatCurrencyBRL(item.total),
        'Qtd Lançamentos': item.quantidade,
        '% do Total': totalDespesasMes > 0 ? `${((item.total / totalDespesasMes) * 100).toFixed(1)}%` : '0%',
      }));
      const transferenciasTable = transferenciasList.map((t) => ({
        Data: t.data,
        Origem: t.de,
        Destino: t.para,
        Valor: formatCurrencyBRL(t.valor),
        Status: t.status,
        Descrição: t.descricao,
      }));

      const diffSaldoTotal = Math.abs(somaSaldosContas - kpis.currentTotalBalance);
      const diffResultado = Math.abs((kpis.monthlyRevenue - kpis.monthlyExpense) - kpis.monthlyResult);

      console.groupCollapsed(
        `%c[Dashboard] 📊 Auditoria e Sub-totais de Saldo — ${monthLabel}`,
        'color: #a3e635; font-weight: bold; background: #0B0F15; padding: 3px 6px; border-radius: 4px;'
      );
      console.log(`%cPeríodo Ativo: ${monthLabel} | Movimentações no mês: ${periodTxs.length}`, 'font-weight: bold; color: #94a3b8;');
      console.log(
        `%c=== RESUMO CONSOLIDADO (KPIs) ===\n` +
        `• Saldo Consolidado (Ativas):   ${formatCurrencyBRL(kpis.currentTotalBalance)}\n` +
        `• Carteiras Positivas (${kpis.positiveWalletsCount}):     ${formatCurrencyBRL(kpis.positiveWalletsTotal)}\n` +
        `• Carteiras Negativas (${kpis.negativeWalletsCount}):     ${formatCurrencyBRL(kpis.negativeWalletsSignedTotal)}\n` +
        `• Receitas Realizadas do Mês:   ${formatCurrencyBRL(kpis.monthlyRevenue)} (${receitasTable.length} categoria(s))\n` +
        `• Despesas Realizadas do Mês:   ${formatCurrencyBRL(kpis.monthlyExpense)} (${despesasTable.length} categoria(s))\n` +
        `• Resultado Líquido do Mês:    ${formatCurrencyBRL(kpis.monthlyResult)}\n` +
        `• Obrigações Brutas (Contas):   ${formatCurrencyBRL(kpis.pendingPayablesTotal)} (${kpis.pendingPayablesCount} contas)\n` +
        `• Já Abatidas na Competência:   ${formatCurrencyBRL(kpis.obligationsAlreadyInMonthBalance)} (${kpis.obligationsAlreadyInMonthCount} parcela(s))\n` +
        `• Obrigações a Projetar:        ${formatCurrencyBRL(kpis.pendingObligationsForProjection)}\n` +
        `• Saldo Projetado Pós-Obrig.:   ${formatCurrencyBRL(kpis.projectedBalance)}`,
        'color: #38bdf8;'
      );
      if (receitasTable.length > 0) {
        console.log(`%c📥 Sub-totais por Categoria — RECEITAS (Total: ${formatCurrencyBRL(totalReceitasMes)}):`, 'color: #34d399; font-weight: bold;');
        console.table(receitasTable);
      } else {
        console.log('%c📥 Nenhuma receita registrada neste mês.', 'color: #94a3b8;');
      }
      if (despesasTable.length > 0) {
        console.log(`%c📤 Sub-totais por Categoria — DESPESAS (Total: ${formatCurrencyBRL(totalDespesasMes)}):`, 'color: #f87171; font-weight: bold;');
        console.table(despesasTable);
      } else {
        console.log('%c📤 Nenhuma despesa registrada neste mês.', 'color: #94a3b8;');
      }
      if (transferenciasTable.length > 0) {
        console.log(`%c⇄ Transferências entre Contas (Total: ${formatCurrencyBRL(totalTransferencias)}):`, 'color: #818cf8; font-weight: bold;');
        console.table(transferenciasTable);
      } else {
        console.log('%c⇄ Nenhuma transferência registrada neste mês.', 'color: #94a3b8;');
      }
      console.log(`%c🏦 Saldos Individuais por Conta / Carteira (Soma Ativas: ${formatCurrencyBRL(somaSaldosContas)}):`, 'color: #a3e635; font-weight: bold;');
      console.table(saldosContasTable);

      if (diffSaldoTotal > 0.05) {
        console.warn(`%c⚠️ Discrepância no Saldo Total: ${formatCurrencyBRL(diffSaldoTotal)}`, 'color: #f59e0b; font-weight: bold;');
      } else if (diffResultado > 0.05) {
        console.warn(`%c⚠️ Discrepância no Resultado Mensal: ${formatCurrencyBRL(diffResultado)}`, 'color: #f59e0b; font-weight: bold;');
      } else {
        console.log('%c✔ Todos os saldos e sub-totais estão matematicamente reconciliados (Discrepância = 0,00).', 'color: #10B981; font-weight: bold;');
      }
      console.groupEnd();
    } catch (err) {
      console.error('[Dashboard] Erro ao gerar logs de depuração de saldos:', err);
    }
  }, [transactions, accounts, payables, categories, selectedMonth, selectedYear, kpis, parcelas]);

  const activeAccountsCount = accounts.filter((a) => a.is_active && !a.deleted_at).length;
  const activeBudgets = budgetSummary.items.filter((i) => i.hasBudget);

  // Single highest-priority contextual notice (never stack 3 banners)
  const renderContextualNotice = () => {
    if (currentMonthTxCount === 0 && otherPeriodsWithData.length > 0) {
      return (
        <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <CalendarClock className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-slate-200">
              Sem lançamentos em <strong className="text-white">{MONTHS_NAMES[selectedMonth - 1]}/{selectedYear}</strong>. Dados salvos em outros períodos:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {otherPeriodsWithData.slice(0, 3).map((p) => (
              <button
                key={`${p.year}-${p.month}`}
                type="button"
                onClick={() => {
                  if (setSelectedMonth) setSelectedMonth(p.month);
                  if (setSelectedYear) setSelectedYear(p.year);
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors cursor-pointer whitespace-nowrap"
              >
                {MONTHS_NAMES[p.month - 1]} {p.year} ({p.count})
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (budgetSummary.hasExceeded) {
      return (
        <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong>{budgetSummary.exceededCount} categoria(s)</strong> ultrapassaram 100% do teto planejado em {MONTHS_NAMES[selectedMonth - 1]}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('orcamentos')}
            className="text-xs font-semibold text-rose-300 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>Ver Orçamentos</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    if (budgetSummary.hasWarnings) {
      return (
        <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>{budgetSummary.warningCount} categoria(s)</strong> atingiram 80% ou mais do orçamento em {MONTHS_NAMES[selectedMonth - 1]}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('orcamentos')}
            className="text-xs font-semibold text-amber-300 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>Ver Tetos</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-6">
      {renderContextualNotice()}

      {/* 1. Primary 5-Card Financial Health Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* 1. Saldo Consolidado das Carteiras */}
        <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230]">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium">Saldo Consolidado</span>
            <Wallet className={`w-4 h-4 ${kpis.negativeWalletsCount > 0 || kpis.projectedBalance < 0 ? 'text-amber-400' : 'text-slate-300'}`} />
          </div>
          <p
            className={`text-xl font-bold font-mono tabular-nums tracking-tight ${
              kpis.currentTotalBalance < 0
                ? 'text-rose-400'
                : kpis.negativeWalletsCount > 0 || kpis.projectedBalance < 0
                ? 'text-amber-300'
                : 'text-white'
            }`}
          >
            {formatCurrencyBRL(kpis.currentTotalBalance)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">
            {kpis.negativeWalletsCount > 0 || kpis.pendingPayablesCount > 0
              ? `${activeAccountsCount} carteiras · Não é saldo livre`
              : `${activeAccountsCount} ${activeAccountsCount === 1 ? 'carteira ativa' : 'carteiras ativas'}`}
          </p>
        </div>

        {/* 2. Total das Carteiras Positivas */}
        <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230]">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium">Carteiras Positivas</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-bold text-emerald-400 font-mono tabular-nums tracking-tight">
            {formatCurrencyBRL(kpis.positiveWalletsTotal)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5">
            {kpis.positiveWalletsCount} {kpis.positiveWalletsCount === 1 ? 'carteira positiva' : 'carteiras positivas'}
          </p>
        </div>

        {/* 3. Total das Carteiras Negativas */}
        <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230]">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium">Carteiras Negativas</span>
            <ArrowUpRight className={`w-4 h-4 ${kpis.negativeWalletsCount > 0 ? 'text-rose-400' : 'text-slate-500'}`} />
          </div>
          <p
            className={`text-xl font-bold font-mono tabular-nums tracking-tight ${
              kpis.negativeWalletsCount > 0 ? 'text-rose-400' : 'text-slate-300'
            }`}
          >
            {formatCurrencyBRL(kpis.negativeWalletsSignedTotal)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5">
            {kpis.negativeWalletsCount > 0
              ? `Saldo negativo · ${kpis.negativeWalletsCount} ${kpis.negativeWalletsCount === 1 ? 'carteira' : 'carteiras'}`
              : 'Nenhuma conta negativa'}
          </p>
        </div>

        {/* 4. Obrigações Pendentes */}
        <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230]">
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium">Obrigações Pendentes</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl font-bold text-amber-400 font-mono tabular-nums tracking-tight">
            {kpis.pendingObligationsForProjection > 0
              ? `-${formatCurrencyBRL(kpis.pendingObligationsForProjection)}`
              : formatCurrencyBRL(0)}
          </p>
          <p className="text-[11px] text-slate-400 mt-1.5 leading-snug font-mono tabular-nums">
            {kpis.obligationsAlreadyInMonthBalance > 0
              ? `Total: ${formatCurrencyBRL(kpis.pendingPayablesTotal)} · ${formatCurrencyBRL(kpis.obligationsAlreadyInMonthBalance)} no mês`
              : `${kpis.pendingPayablesCount} ${kpis.pendingPayablesCount === 1 ? 'conta em aberto' : 'contas em aberto'}`}
          </p>
        </div>

        {/* 5. Saldo Projetado após Obrigações */}
        <div
          className={`p-4 rounded-2xl border ${
            kpis.projectedBalance < 0
              ? 'bg-rose-950/20 border-rose-500/40'
              : 'bg-[#0B0F15] border-[#192230]'
          }`}
        >
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-xs font-medium">Saldo Projetado</span>
            {kpis.projectedBalance < 0 ? (
              <AlertTriangle className="w-4 h-4 text-rose-400" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            )}
          </div>
          <p
            className={`text-xl font-bold font-mono tabular-nums tracking-tight ${
              kpis.projectedBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(kpis.projectedBalance)}
          </p>
          <p
            className={`text-[11px] mt-1.5 font-medium ${
              kpis.projectedBalance < 0 ? 'text-rose-300' : 'text-slate-400'
            }`}
          >
            {kpis.projectedBalance < 0 ? 'Déficit após obrigações' : 'Saldo livre após obrigações'}
          </p>
        </div>
      </div>

      {/* 1b. Secondary Monthly Realized Flow Strip */}
      <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#192230]">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Receitas do Mês</span>
            <span className="text-[11px] text-slate-500">Efetivadas no período</span>
          </div>
          <span className="text-base font-bold text-emerald-400 font-mono tabular-nums">
            +{formatCurrencyBRL(kpis.monthlyRevenue)}
          </span>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block">Despesas do Mês</span>
            <span className="text-[11px] text-slate-500">Efetivadas no período</span>
          </div>
          <span className="text-base font-bold text-rose-400 font-mono tabular-nums">
            -{formatCurrencyBRL(kpis.monthlyExpense)}
          </span>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Scale className={`w-3.5 h-3.5 ${kpis.monthlyResult >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}`} />
            <div>
              <span className="text-[11px] font-medium text-slate-400 block">Resultado do Mês</span>
              <span className={`text-[11px] font-medium ${kpis.monthlyResult >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {kpis.monthlyResult >= 0 ? 'Superávit no período' : 'Déficit no período'}
              </span>
            </div>
          </div>
          <span
            className={`text-base font-bold font-mono tabular-nums ${
              kpis.monthlyResult >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(kpis.monthlyResult)}
          </span>
        </div>
      </div>

      {/* 2. Internal Dashboard Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#192230] pb-3">
        <div className="w-full sm:w-auto flex sm:inline-flex items-center gap-1 p-1 bg-[#0D131C] border border-[#192230] rounded-xl">
          <button
            type="button"
            onClick={() => setSubTab('resumo')}
            className={`flex-1 sm:flex-none px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap text-center cursor-pointer ${
              subTab === 'resumo'
                ? 'bg-[#a3e635] text-[#090D12]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className="sm:hidden">Resumo</span>
            <span className="hidden sm:inline">Resumo Executivo</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('orcamentos')}
            className={`flex-1 sm:flex-none px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap justify-center cursor-pointer flex items-center gap-1 ${
              subTab === 'orcamentos'
                ? 'bg-[#a3e635] text-[#090D12]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className="sm:hidden">Orçamentos</span>
            <span className="hidden sm:inline">Orçamentos & Tetos</span>
            {activeBudgets.length > 0 && (
              <span className={`font-mono tabular-nums text-[11px] ${subTab === 'orcamentos' ? 'text-[#090D12]/80' : 'text-slate-500'}`}>
                · {activeBudgets.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('projecao')}
            className={`flex-1 sm:flex-none px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap justify-center cursor-pointer flex items-center gap-1 ${
              subTab === 'projecao'
                ? 'bg-[#a3e635] text-[#090D12]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className="sm:hidden">Projeção 90d</span>
            <span className="hidden sm:inline">Projeção 90 Dias</span>
            {forwardProjection.hasFutureDeficit && (
              <span className={`text-[11px] font-semibold ${subTab === 'projecao' ? 'text-rose-900' : 'text-rose-400'}`}>
                · Déficit
              </span>
            )}
          </button>
        </div>

        <span className="text-xs text-slate-400 hidden sm:inline">
          Referência: <strong className="text-slate-200">{MONTHS_NAMES[selectedMonth - 1]} {selectedYear}</strong>
        </span>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: RESUMO EXECUTIVO                                              */}
      {/* ==================================================================== */}
      {subTab === 'resumo' && (
        <div className="space-y-6">
          {/* Analytics Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#0B0F15] border border-[#192230]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Despesas por Categoria</h3>
                  <p className="text-xs text-slate-400">Distribuição do mês selecionado</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('categories')}
                  className="text-xs font-semibold text-[#a3e635] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <span>Gerenciar</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <DonutCategoryChart
                items={categoryBreakdown}
                totalAmount={kpis.monthlyExpense}
              />
            </div>

            <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-col justify-between">
              <div>
                <div className="mb-4">
                  <h3 className="text-sm font-bold text-white">Fluxo do Mês</h3>
                  <p className="text-xs text-slate-400">Receitas vs. Despesas realizadas</p>
                </div>

                <CashflowSparkline
                  monthlyRevenue={kpis.monthlyRevenue}
                  monthlyExpense={kpis.monthlyExpense}
                  monthlyResult={kpis.monthlyResult}
                />
              </div>

              <div className="mt-4 pt-3 border-t border-[#192230] space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Contas a Pagar ({kpis.pendingPayablesCount})</span>
                  <span className="font-mono tabular-nums font-semibold text-amber-400">
                    -{formatCurrencyBRL(kpis.pendingPayablesTotal)}
                  </span>
                </div>
                {kpis.obligationsAlreadyInMonthBalance > 0 && (
                  <div className="flex items-center justify-between text-slate-500 text-[11px]">
                    <span>Já abatidas no mês ({kpis.obligationsAlreadyInMonthCount})</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrencyBRL(kpis.obligationsAlreadyInMonthBalance)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-300">
                  <span>Saldo Projetado Pós-Obrigações</span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      kpis.projectedBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrencyBRL(kpis.projectedBalance)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Activity + Pending & Wallets Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Recent Transactions */}
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-white">Últimas Movimentações</h3>
                  <p className="text-xs text-slate-400">
                    {recentTransactions.length} movimentação(ões) em {MONTHS_NAMES[selectedMonth - 1]}/{selectedYear}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('transactions')}
                  className="text-xs font-semibold text-[#a3e635] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <span>Ver extrato</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {recentTransactions.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
                  <ArrowLeftRight className="w-7 h-7 stroke-1 text-slate-600 mb-2" />
                  <p className="text-xs font-medium text-slate-400">
                    Nenhuma movimentação em {MONTHS_NAMES[selectedMonth - 1]} de {selectedYear}.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenNewTransaction}
                    className="mt-3 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#a3e635] text-[#090D12] cursor-pointer"
                  >
                    + Nova Movimentação
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[#161F2C]">
                  {recentTransactions.slice(0, 7).map((tx) => {
                    const category = categoryMap.get(tx.category_id || '');
                    const account = accountMap.get(tx.account_id);
                    const isIncome = tx.type === 'receita';

                    return (
                      <div
                        key={tx.id}
                        onClick={() => onEditTransaction(tx)}
                        className="py-3 px-2 -mx-2 rounded-lg hover:bg-[#101620] flex items-center justify-between gap-3 transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                              isIncome
                                ? 'bg-emerald-500/10 text-emerald-400'
                                : 'bg-rose-500/10 text-rose-400'
                            }`}
                          >
                            {isIncome ? (
                              <ArrowDownLeft className="w-4 h-4" />
                            ) : (
                              <ArrowUpRight className="w-4 h-4" />
                            )}
                          </div>

                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate group-hover:text-[#a3e635] transition-colors">
                              {tx.description}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400 truncate">
                              <span className="font-mono tabular-nums">{formatDateBR(tx.transaction_date)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{account?.name || 'Conta'}</span>
                              {category && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate" style={{ color: category.color }}>
                                    {category.name}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="text-right flex-shrink-0">
                          <p
                            className={`text-xs font-bold font-mono tabular-nums ${
                              isIncome ? 'text-emerald-400' : 'text-slate-200'
                            }`}
                          >
                            {isIncome ? '+' : '-'} {formatCurrencyBRL(tx.amount)}
                          </p>
                          <span
                            className={`text-[10px] font-medium ${
                              tx.status === 'realizado' ? 'text-slate-500' : 'text-amber-400'
                            }`}
                          >
                            {tx.status === 'realizado' ? 'Efetivado' : 'Pendente'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column: Upcoming Payables + Wallets */}
            <div className="space-y-6">
              <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230]">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Obrigações a Vencer</h3>
                    <p className="text-xs text-slate-400 font-mono tabular-nums">
                      {obligationsDashboard.periodAndOverdueCount > 0
                        ? `${obligationsDashboard.periodAndOverdueCount} do período · ${pendingPayables.length} total (${formatCurrencyBRL(kpis.pendingPayablesTotal)})`
                        : `${pendingPayables.length} pendente(s) · ${formatCurrencyBRL(kpis.pendingPayablesTotal)}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('payables')}
                    className="text-xs font-semibold text-[#a3e635] hover:underline cursor-pointer"
                  >
                    Ver todas
                  </button>
                </div>

                {pendingPayables.length === 0 ? (
                  <div className="py-6 text-center text-slate-500">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto mb-1.5" />
                    <p className="text-xs text-slate-300 font-semibold">Tudo em dia</p>
                    <p className="text-[11px] text-slate-500">Nenhuma conta pendente.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#161F2C]">
                    {pendingPayables.slice(0, 4).map((payable) => {
                      const isOverdue = payable.due_date < todayStr;
                      const isDueToday = payable.due_date === todayStr;

                      return (
                        <div
                          key={payable.id}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {payable.description}
                            </p>
                            <p
                              className={`text-[11px] mt-0.5 font-mono tabular-nums ${
                                isOverdue
                                  ? 'text-rose-400 font-semibold'
                                  : isDueToday
                                  ? 'text-amber-400 font-semibold'
                                  : 'text-slate-400'
                              }`}
                            >
                              {formatDateBR(payable.due_date)}
                              {isOverdue ? ' · Vencida' : isDueToday ? ' · Hoje' : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold font-mono tabular-nums text-amber-400">
                              {formatCurrencyBRL(payable.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onQuickPayPayable(payable)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors cursor-pointer"
                            >
                              Pagar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230]">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Contas & Saldos</h3>
                    <p className="text-xs text-slate-400">Saldo acumulado até o mês</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('accounts')}
                    className="text-xs font-semibold text-[#a3e635] hover:underline cursor-pointer"
                  >
                    Gerenciar
                  </button>
                </div>

                <div className="divide-y divide-[#161F2C]">
                  {walletSummary.accountBalances.map((item) => (
                    <div
                      key={item.account.id}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-slate-200 truncate block">
                          {item.account.name}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-bold font-mono tabular-nums shrink-0 ${
                          item.balance >= 0 ? 'text-white' : 'text-rose-400'
                        }`}
                      >
                        {formatCurrencyBRL(item.balance)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: ORÇAMENTOS & TETOS                                            */}
      {/* ==================================================================== */}
      {subTab === 'orcamentos' && (
        <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Target className="w-5 h-5 text-[#a3e635]" />
              <div>
                <h3 className="text-sm font-bold text-white">
                  Orçamentos por Categoria — {MONTHS_NAMES[selectedMonth - 1]} {selectedYear}
                </h3>
                <p className="text-xs text-slate-400">
                  Limites definidos com alertas preventivos aos 80% e 100%
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {budgetSummary.totalBudgeted > 0 && (
                <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums">
                  <span className="text-slate-400">
                    Orçado: <strong className="text-white">{formatCurrencyBRL(budgetSummary.totalBudgeted)}</strong>
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="text-slate-400">
                    Gasto: <strong className="text-rose-400">{formatCurrencyBRL(budgetSummary.totalSpentInBudgeted)}</strong>
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('budgets')}
                className="text-xs font-semibold text-[#a3e635] hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>{budgetSummary.totalBudgeted > 0 ? 'Gerenciar Orçamentos' : '+ Definir Tetos'}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {activeBudgets.length === 0 ? (
            <div className="py-10 text-center flex flex-col items-center justify-center border-t border-[#192230]">
              <Target className="w-6 h-6 text-[#a3e635] mb-2" />
              <p className="text-xs font-bold text-white">Nenhum orçamento configurado para este mês</p>
              <p className="text-xs text-slate-400 max-w-md mt-1 mb-4">
                Defina tetos mensais por categoria para acompanhar limites e receber alertas automáticos.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('budgets')}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors cursor-pointer"
              >
                Configurar Orçamentos de {MONTHS_NAMES[selectedMonth - 1]}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-[#192230]">
              {activeBudgets.map((item) => {
                const isExceeded = item.status === 'exceeded';
                const isWarning = item.status === 'warning';

                return (
                  <div
                    key={item.categoryId}
                    className={`p-4 rounded-xl border ${
                      isExceeded
                        ? 'bg-rose-500/5 border-rose-500/30'
                        : isWarning
                        ? 'bg-amber-500/5 border-amber-500/30'
                        : 'bg-[#0D131C] border-[#192230]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-xs font-bold text-white truncate">
                          {item.categoryName}
                        </span>
                      </div>

                      <span
                        className={`text-xs font-mono tabular-nums font-bold ${
                          isExceeded ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-emerald-400'
                        }`}
                      >
                        {item.percentage}%
                      </span>
                    </div>

                    <div className="w-full bg-[#182333] h-2 rounded-full overflow-hidden mb-2.5">
                      <div
                        className={`h-full transition-all duration-300 ${
                          isExceeded ? 'bg-rose-500' : isWarning ? 'bg-amber-400' : 'bg-[#a3e635]'
                        }`}
                        style={{ width: `${Math.min(100, item.percentage)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
                      <span>
                        Gasto: <strong className="text-white">{formatCurrencyBRL(item.spentAmount)}</strong>
                      </span>
                      <span>
                        Teto: <strong className="text-slate-300">{formatCurrencyBRL(item.budgetAmount)}</strong>
                      </span>
                    </div>

                    <div className="mt-2 pt-2 border-t border-[#192230] flex items-center justify-between text-[11px]">
                      <span className={item.remainingAmount >= 0 ? 'text-[#a3e635]' : 'text-rose-400 font-semibold'}>
                        {item.remainingAmount >= 0
                          ? `Resta ${formatCurrencyBRL(item.remainingAmount)}`
                          : `Excedido em ${formatCurrencyBRL(Math.abs(item.remainingAmount))}`}
                      </span>
                      {(isExceeded || isWarning) && (
                        <span className={`font-semibold flex items-center gap-1 ${isExceeded ? 'text-rose-400' : 'text-amber-400'}`}>
                          <AlertTriangle className="w-3 h-3" />
                          {isExceeded ? 'Estourado' : 'Atenção'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: PROJEÇÃO 90 DIAS                                              */}
      {/* ==================================================================== */}
      {subTab === 'projecao' && (
        <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-indigo-400" />
              <div>
                <h3 className="text-sm font-bold text-white">
                  Projeção de Fluxo de Caixa (Próximos 90 Dias)
                </h3>
                <p className="text-xs text-slate-400">
                  Simulação acumulada com saldo atual, recorrências, parcelas futuras e contas a pagar
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">Base Atual:</span>
              <strong className="text-white font-mono tabular-nums">
                {formatCurrencyBRL(kpis.currentTotalBalance)}
              </strong>
            </div>
          </div>

          {forwardProjection.hasFutureDeficit ? (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <p className="font-bold text-rose-300">Alerta Preventivo de Déficit Futuro</p>
                <p className="text-slate-300 leading-relaxed">
                  Saldo negativo projetado de{' '}
                  <strong className="text-rose-400 font-mono tabular-nums">
                    -{formatCurrencyBRL(forwardProjection.worstDeficitAmount)}
                  </strong>{' '}
                  em <strong className="text-white">{forwardProjection.worstDeficitMonth}</strong> caso os compromissos previstos sejam mantidos sem novas entradas.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#0D131C] border border-[#192230] flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-medium text-slate-200">
                  Margem de liquidez positiva: caixa projetado permanece positivo nos próximos 90 dias.
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {forwardProjection.months.map((m) => {
              const isNegative = m.projectedBalance < 0;
              return (
                <div
                  key={`${m.year}-${m.monthNumber}`}
                  className={`p-4 rounded-xl border ${
                    isNegative
                      ? 'bg-rose-500/5 border-rose-500/30'
                      : 'bg-[#0D131C] border-[#192230]'
                  }`}
                >
                  <div className="flex items-center justify-between pb-3 border-b border-[#192230]">
                    <div className="flex items-center gap-1.5">
                      <CalendarDays className="w-3.5 h-3.5 text-[#a3e635]" />
                      <span className="text-xs font-bold text-white">
                        {m.monthName} / {m.year}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-400">
                      {m.offset === 0 ? 'Mês Vigente' : m.offset === 1 ? 'Em 30 dias' : 'Em 60 dias'}
                    </span>
                  </div>

                  <div className="py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Entradas Previstas</span>
                      <span className="text-emerald-400 font-mono tabular-nums font-semibold">
                        +{formatCurrencyBRL(m.projectedIncome)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Compromissos / Saídas</span>
                      <span className="text-rose-400 font-mono tabular-nums font-semibold">
                        -{formatCurrencyBRL(m.projectedExpenses)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-300 pt-2 border-t border-[#192230]">
                      <span>Fluxo do Mês</span>
                      <span className={`font-mono tabular-nums font-semibold ${m.netFlow >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}`}>
                        {m.netFlow >= 0 ? '+' : ''}{formatCurrencyBRL(m.netFlow)}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#192230] flex items-center justify-between">
                    <span className="text-xs text-slate-400">Saldo Previsto</span>
                    <span
                      className={`text-sm font-bold font-mono tabular-nums ${
                        isNegative ? 'text-rose-400' : 'text-white'
                      }`}
                    >
                      {formatCurrencyBRL(m.projectedBalance)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
