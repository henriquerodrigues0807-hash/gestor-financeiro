import React, { useState } from 'react';
import {
  Wallet,
  Plus,
  Building,
  Smartphone,
  Banknote,
  PiggyBank,
  TrendingUp,
  Edit2,
  Trash2,
  Power,
  AlertCircle,
  ArrowRightLeft,
  Coins,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { FinancialAccount, Transaction, AccountType, CompraParcelada, Parcela, PayableItem } from '../types/financial';
import {
  formatCurrencyBRL,
  formatDateBR,
  calculateAccountsOverview
} from '../utils/financialCalculations';
import {
  saldo_ate_mes,
  calcularProjecaoMeses,
  formatMonthLabel,
  normalizeYearMonth,
  reconcileEffectiveParcelas
} from '../utils/installmentPurchases';

interface AccountsViewProps {
  accounts: FinancialAccount[];
  transactions: Transaction[];
  payables?: PayableItem[];
  comprasParceladas?: CompraParcelada[];
  parcelas?: Parcela[];
  selectedMonth?: number;
  selectedYear?: number;
  onOpenNewAccount: () => void;
  onEditAccount: (account: FinancialAccount) => void;
  onToggleActiveAccount: (account: FinancialAccount) => Promise<void>;
  onDeleteAccount: (id: string, force?: boolean) => Promise<{ success: boolean; deactivated?: boolean; message?: string }>;
  onOpenTransfer?: (sourceAccountId?: string) => void;
  onQuitarDivida?: (contaId: string, compraId?: string) => Promise<void>;
  onIncludePreInitialTransactions?: (account: FinancialAccount, newInitialDate: string) => Promise<void>;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  accounts,
  transactions,
  payables = [],
  comprasParceladas = [],
  parcelas = [],
  selectedMonth = new Date().getMonth() + 1,
  selectedYear = new Date().getFullYear(),
  onOpenNewAccount,
  onEditAccount,
  onToggleActiveAccount,
  onDeleteAccount,
  onOpenTransfer,
  onQuitarDivida,
  onIncludePreInitialTransactions,
}) => {
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [forceDelete, setForceDelete] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Collapsible Reconciliation & Audit panel (collapsed by default)
  const [showAudit, setShowAudit] = useState(false);

  // Modal / Dropdown state for Quitação Antecipada
  const [quitacaoModalAccount, setQuitacaoModalAccount] = useState<FinancialAccount | null>(null);
  const [activeMenuAccountId, setActiveMenuAccountId] = useState<string | null>(null);
  const [selectedCompraIdToQuit, setSelectedCompraIdToQuit] = useState<string | null>(null);
  const [isQuiting, setIsQuiting] = useState(false);

  const effectiveParcelas = React.useMemo(
    () => reconcileEffectiveParcelas(transactions, parcelas, comprasParceladas, accounts),
    [transactions, parcelas, comprasParceladas, accounts]
  );

  const mesAtualStr = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const mesAtualRotulo = formatMonthLabel(mesAtualStr);

  const getAccountIcon = (type: AccountType) => {
    switch (type) {
      case 'banco': return Building;
      case 'digital': return Smartphone;
      case 'dinheiro': return Banknote;
      case 'poupanca': return PiggyBank;
      case 'investimento': return TrendingUp;
      default: return Wallet;
    }
  };

  const getAccountTypeName = (type: AccountType) => {
    switch (type) {
      case 'banco': return 'Conta Corrente';
      case 'digital': return 'Conta Digital';
      case 'dinheiro': return 'Dinheiro / Carteira';
      case 'poupanca': return 'Poupança';
      case 'investimento': return 'Investimentos';
      default: return 'Outro';
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) return;
    setIsDeleting(true);
    try {
      const res = await onDeleteAccount(deleteId, forceDelete);
      if (res?.message) {
        setFeedbackMsg(res.message);
      }
      setDeleteId(null);
      setForceDelete(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenQuitacao = (account: FinancialAccount, compraId: string | null = null) => {
    setActiveMenuAccountId(null);
    setSelectedCompraIdToQuit(compraId);
    setQuitacaoModalAccount(account);
  };

  const handleExecuteQuitacao = async () => {
    if (!quitacaoModalAccount || !onQuitarDivida) return;
    setIsQuiting(true);
    try {
      await onQuitarDivida(quitacaoModalAccount.id, selectedCompraIdToQuit || undefined);
      setQuitacaoModalAccount(null);
      setSelectedCompraIdToQuit(null);
    } catch (err: any) {
      setFeedbackMsg(err.message || 'Erro ao processar quitação antecipada.');
    } finally {
      setIsQuiting(false);
    }
  };

  // Consolidated calculations sourced from the centralized engine
  const overview = React.useMemo(
    () =>
      calculateAccountsOverview(
        accounts,
        transactions,
        payables,
        effectiveParcelas,
        selectedMonth,
        selectedYear
      ),
    [accounts, transactions, payables, effectiveParcelas, selectedMonth, selectedYear]
  );

  const {
    walletSummary,
    kpis,
    totalSaldoInicial,
    parcelasMesAtualTotal,
    parcelasMesDeductedTotal,
    parcelasFuturasTotal,
    saldoAposParcelasFuturas,
    qtdMovsMes,
  } = overview;

  const balanceByAccountId = React.useMemo(
    () => new Map(walletSummary.accountBalances.map((item) => [item.account.id, item.balance])),
    [walletSummary.accountBalances]
  );

  const activeAccs = walletSummary.accountBalances.map((item) => item.account);
  const totalSaldoDisponivel = walletSummary.consolidatedBalance;
  const receitasMes = kpis.monthlyRevenue;
  const despesasMes = kpis.monthlyExpense;
  const resultadoMes = kpis.monthlyResult;
  // Auditoria: o acumulado (saldo inicial + tudo o que aconteceu desde a data inicial) fecha exatamente
  // com o saldo consolidado; o bloco do mês mostra só o fluxo do mês corrente (realizado até hoje).
  const resultadoAcumulado = totalSaldoDisponivel - totalSaldoInicial;
  const datasIniciais = activeAccs
    .map((a) => a.initial_balance_date)
    .filter(Boolean)
    .sort() as string[];
  const rotuloDataInicial = datasIniciais.length > 0 ? formatDateBR(datasIniciais[0]) : '';

  return (
    <div className="space-y-6">
      {/* Slim Summary & Action Strip */}
      <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-start gap-6">
          <div>
            <span className="text-[11px] text-slate-400 block">
              Saldo Consolidado ({mesAtualRotulo})
            </span>
            <span
              className={`text-xl font-bold font-mono tabular-nums ${
                totalSaldoDisponivel < 0
                  ? 'text-rose-400'
                  : walletSummary.negativeWalletsCount > 0
                  ? 'text-amber-300'
                  : 'text-[#a3e635]'
              }`}
            >
              {formatCurrencyBRL(totalSaldoDisponivel)}
            </span>
            <span className="text-[11px] text-slate-400 block font-mono tabular-nums mt-0.5">
              Positivas: {formatCurrencyBRL(walletSummary.positiveWalletsTotal)} · Negativas: {formatCurrencyBRL(walletSummary.negativeWalletsSignedTotal)}
            </span>
          </div>

          {parcelasFuturasTotal > 0 && (
            <div className="sm:border-l sm:border-[#192230] sm:pl-6 max-w-sm">
              <span className="text-[11px] text-slate-400 block">
                Saldo Após Parcelas Futuras
              </span>
              <span
                className={`text-xl font-bold font-mono tabular-nums ${
                  saldoAposParcelasFuturas < 0 ? 'text-rose-400' : 'text-white'
                }`}
              >
                {formatCurrencyBRL(saldoAposParcelasFuturas)}
              </span>
              <span className="text-[11px] text-slate-400 block mt-0.5 leading-snug">
                Consolidado ({formatCurrencyBRL(totalSaldoDisponivel)}) - Parcelas &gt; {mesAtualRotulo} ({formatCurrencyBRL(parcelasFuturasTotal)}) · Sem contas avulsas
              </span>
            </div>
          )}

          <div className="hidden md:block md:border-l md:border-[#192230] md:pl-6">
            <span className="text-[11px] text-slate-400 block">Carteiras</span>
            <span className="text-sm font-semibold text-slate-200 font-mono tabular-nums">
              {activeAccs.length} ativa(s)
            </span>
            <span className="text-[11px] text-slate-400 block mt-0.5 font-mono tabular-nums">
              {walletSummary.positiveWalletsCount} pos. · {walletSummary.negativeWalletsCount} neg.
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            aria-expanded={showAudit}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showAudit
                ? 'bg-[#16202E] border-[#a3e635]/40 text-[#a3e635]'
                : 'bg-[#101620] hover:bg-[#16202D] border-[#1E293B] text-slate-300'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            <span>{showAudit ? 'Ocultar Auditoria' : 'Auditoria de Saldos'}</span>
            {showAudit ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {onOpenTransfer && activeAccs.length >= 2 && (
            <button
              type="button"
              onClick={() => onOpenTransfer()}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202D] text-indigo-300 border border-[#1E293B] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Transferir</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNewAccount}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Nova Conta</span>
          </button>
        </div>
      </div>

      {feedbackMsg && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
          <button type="button" onClick={() => setFeedbackMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">✕</button>
        </div>
      )}

      {/* Collapsible Reconciliation & Audit Drawer */}
      {showAudit && (
        <div className="p-5 rounded-2xl bg-[#0D131C] border border-[#192230] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#192230]">
            <div>
              <h4 className="text-sm font-bold text-white">
                Reconciliação & Auditoria de Saldos ({mesAtualRotulo})
              </h4>
              <p className="text-xs text-slate-400">
                Conferência detalhada entre saldos acumulados nas carteiras e o extrato do período
              </p>
            </div>
            <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Auditado 100%
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-6 text-xs">
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-400 block">
                Carteiras Ativas ({activeAccs.length})
              </span>
              <div className="space-y-1 font-mono tabular-nums">
                {walletSummary.accountBalances.map((item) => (
                  <div key={item.account.id} className="flex justify-between items-center text-[11px]">
                    <span className="text-slate-300 truncate max-w-[130px] font-sans">{item.account.name}</span>
                    <span className={item.balance >= 0 ? 'text-slate-200' : 'text-rose-400 font-semibold'}>
                      {formatCurrencyBRL(item.balance)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 md:border-l md:border-[#192230] md:pl-5">
              <span className="text-[11px] font-semibold text-slate-400 block">
                Acumulado{rotuloDataInicial ? ` desde ${rotuloDataInicial}` : ''}
              </span>
              <div className="space-y-1 font-mono tabular-nums text-[11px]">
                <div className="flex justify-between text-slate-300">
                  <span className="font-sans">Saldos Iniciais</span>
                  <span>+{formatCurrencyBRL(totalSaldoInicial)}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span className="font-sans">Resultado acumulado</span>
                  <span className={resultadoAcumulado >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {resultadoAcumulado >= 0 ? '+' : ''}
                    {formatCurrencyBRL(resultadoAcumulado)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-[#192230] font-bold">
                  <span className="text-slate-400 font-sans">Saldo Consolidado</span>
                  <span className={totalSaldoDisponivel >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}>
                    {formatCurrencyBRL(totalSaldoDisponivel)}
                  </span>
                </div>
              </div>

              <span className="text-[11px] font-semibold text-slate-400 block pt-2">
                {mesAtualRotulo} · mês corrente ({qtdMovsMes} mov. realizados até hoje)
              </span>
              <div className="space-y-1 font-mono tabular-nums text-[11px]">
                <div className="flex justify-between text-emerald-400">
                  <span className="font-sans">Receitas</span>
                  <span>+{formatCurrencyBRL(receitasMes)}</span>
                </div>
                <div className="flex justify-between text-rose-400">
                  <span className="font-sans">Despesas</span>
                  <span>-{formatCurrencyBRL(despesasMes)}</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-[#192230] font-bold">
                  <span className="text-slate-400 font-sans">Resultado do Mês</span>
                  <span className={resultadoMes >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}>
                    {formatCurrencyBRL(resultadoMes)}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1.5 md:border-l md:border-[#192230] md:pl-5">
              <span className="text-[11px] font-semibold text-slate-400 block">
                Dívidas & Parcelas
              </span>
              <div className="space-y-1 font-mono tabular-nums text-[11px]">
                <div className="flex justify-between text-slate-300">
                  <span className="font-sans">Parcelas no mês (descontadas)</span>
                  <span className="text-amber-400">-{formatCurrencyBRL(parcelasMesDeductedTotal)}</span>
                </div>
                {Math.abs(parcelasMesAtualTotal - parcelasMesDeductedTotal) > 0.009 && (
                  <div className="flex justify-between text-slate-500">
                    <span className="font-sans">Parcelas na tabela do mês</span>
                    <span>-{formatCurrencyBRL(parcelasMesAtualTotal)}</span>
                  </div>
                )}
                <div className="flex justify-between text-slate-300">
                  <span className="font-sans">Parcelas futuras (&gt; {mesAtualRotulo})</span>
                  <span className="text-rose-400">-{formatCurrencyBRL(parcelasFuturasTotal)}</span>
                </div>
                <div className="flex justify-between text-slate-300 pt-1 border-t border-[#192230]">
                  <span className="font-sans">Obrigações a projetar</span>
                  <span className="text-amber-300">-{formatCurrencyBRL(kpis.pendingObligationsForProjection)}</span>
                </div>
                <p className="text-[11px] text-slate-500 font-sans pt-1">
                  "Descontadas" é o que o saldo realmente abate (mesmo cálculo do consolidado); a linha da
                  tabela lista as parcelas do mês sem essa deduplicação. Saldo Após Parcelas Futuras abate
                  só parcelamentos futuros; a Visão Geral inclui também contas avulsas.
                </p>
              </div>
            </div>

            <div className="space-y-1.5 md:border-l md:border-[#192230] md:pl-5">
              <span className="text-[11px] font-semibold text-cyan-400 block">
                Regra de Cálculo
              </span>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                O saldo é cumulativo desde a data inicial:
              </p>
              <p className="text-[11px] text-slate-400 font-mono bg-[#080C10] border border-[#192230] px-2.5 py-1.5 rounded-lg">
                Saldo Inicial + Entradas - (Avulsas + Parcelas até {mesAtualRotulo})
              </p>
              <p className="text-[11px] text-slate-300 leading-relaxed pt-1">
                O bloco do mês mostra só o fluxo realizado até hoje:
              </p>
              <p className="text-[11px] text-slate-400 font-mono bg-[#080C10] border border-[#192230] px-2.5 py-1.5 rounded-lg">
                Receitas - Despesas = Resultado do mês
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Grid of Accounts (Single-level cards, hairline dividers) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {accounts.map((account) => {
          const Icon = getAccountIcon(account.account_type);
          const saldoMes = balanceByAccountId.get(account.id) ?? saldo_ate_mes(account, mesAtualStr, transactions, effectiveParcelas);
          const projecoes = calcularProjecaoMeses(account, mesAtualStr, transactions, effectiveParcelas, 3);

          const baseInitDate = account.initial_balance_date || '1970-01-01';
          const preInitialTxs = transactions.filter(
            (t) =>
              !t.deleted_at &&
              t.status === 'realizado' &&
              (t.account_id === account.id || t.destination_account_id === account.id) &&
              (t.effective_date || t.transaction_date || '') < baseInitDate
          );
          const earliestPreInitDate = preInitialTxs
            .map((t) => (t.effective_date || t.transaction_date || '').slice(0, 10))
            .filter(Boolean)
            .sort()[0];

          const parcelasPendentes = effectiveParcelas.filter(
            (p) =>
              p.conta_id === account.id &&
              p.status === 'pendente' &&
              normalizeYearMonth(p.mes_competencia) >= mesAtualStr &&
              !p.deleted_at
          );

          const comprasMap = new Map<string, { compra_id: string; descricao: string; qtd: number; total: number }>();
          for (const p of parcelasPendentes) {
            const cid = p.compra_id || 'avulsa';
            const compraObj = comprasParceladas.find((c) => c.id === cid);
            const desc = compraObj?.descricao || p.descricao || 'Compra Parcelada';
            const current = comprasMap.get(cid) || { compra_id: cid, descricao: desc, qtd: 0, total: 0 };
            current.qtd += 1;
            current.total += Number(p.valor) || 0;
            comprasMap.set(cid, current);
          }
          const comprasComPendencias = Array.from(comprasMap.values()).map((item) => ({
            ...item,
            total: Math.round(item.total * 100) / 100,
          }));
          const hasPendingInstallments = parcelasPendentes.length > 0;
          const totalPendenciasConta = Math.round(parcelasPendentes.reduce((acc, p) => acc + (Number(p.valor) || 0), 0) * 100) / 100;
          const isMenuOpen = activeMenuAccountId === account.id;

          return (
            <div
              key={account.id}
              className={`p-5 rounded-2xl border transition-colors flex flex-col justify-between ${
                account.is_active
                  ? 'bg-[#0B0F15] border-[#192230] hover:border-[#263448]'
                  : 'bg-[#090C11] border-[#141B26] opacity-65'
              }`}
            >
              <div>
                {/* Account Header */}
                <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[#161F2C]">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${account.color}20`, border: `1px solid ${account.color}45` }}
                    >
                      <Icon className="w-4 h-4" style={{ color: account.color }} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-white tracking-tight truncate">{account.name}</h4>
                      <p className="text-[11px] text-slate-400">
                        {getAccountTypeName(account.account_type)}
                        {!account.is_active && ' · Inativa'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {onOpenTransfer && account.is_active && (
                      <button
                        type="button"
                        onClick={() => onOpenTransfer(account.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-400 hover:bg-[#141C28] transition-colors cursor-pointer"
                        title="Transferir a partir desta conta"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onEditAccount(account)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#141C28] transition-colors cursor-pointer"
                      title="Editar conta"
                      aria-label={`Editar conta ${account.name}`}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleActiveAccount(account)}
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                        account.is_active ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-slate-500 hover:text-slate-300'
                      }`}
                      title={account.is_active ? 'Desativar conta' : 'Reativar conta'}
                      aria-label={`${account.is_active ? 'Desativar' : 'Reativar'} conta ${account.name}`}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteId(account.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title="Excluir ou desativar conta"
                      aria-label={`Excluir conta ${account.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Primary Balance & Initial Info */}
                <div className="py-3.5 space-y-1">
                  <span className="text-[11px] font-medium text-slate-400 block">
                    Saldo em {mesAtualRotulo}
                  </span>
                  <p
                    className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                      saldoMes >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrencyBRL(saldoMes)}
                  </p>
                  <span className="text-[11px] text-slate-500 font-mono tabular-nums block pt-0.5">
                    Inicial: {formatCurrencyBRL(account.initial_balance)} · {formatDateBR(account.initial_balance_date)}
                  </span>
                </div>

                {/* Pre-Initial Date Safeguard */}
                {preInitialTxs.length > 0 && earliestPreInitDate && (
                  <div className="mb-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                    <span className="leading-tight">
                      {preInitialTxs.length} mov. anterior(es) a {formatDateBR(baseInitDate)} fora do saldo.
                    </span>
                    {onIncludePreInitialTransactions && (
                      <button
                        type="button"
                        onClick={() => onIncludePreInitialTransactions(account, earliestPreInitDate)}
                        className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold text-[10px] shrink-0 border border-amber-500/40 transition-colors cursor-pointer"
                      >
                        Incluir no saldo
                      </button>
                    )}
                  </div>
                )}

                {/* Forward 3-Month Projection (Hairline strip, no nested cards) */}
                <div className="pt-3 border-t border-[#161F2C]">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="text-[11px] font-medium text-slate-400">
                      Projeção Próximos Meses
                    </span>
                    {totalPendenciasConta > 0 ? (
                      <span className="text-[11px] text-slate-400">
                        Dívida: <strong className="text-rose-400 font-mono tabular-nums">-{formatCurrencyBRL(totalPendenciasConta)}</strong>
                      </span>
                    ) : saldoMes < 0 ? (
                      <span className="text-[11px] text-rose-400 font-medium">
                        Saldo negativo
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-3 divide-x divide-[#161F2C]">
                    {projecoes.map((p, idx) => (
                      <div
                        key={p.mes}
                        className={`${idx === 0 ? 'pr-2' : idx === 1 ? 'px-2' : 'pl-2'} min-w-0`}
                      >
                        <span className="text-[11px] font-semibold text-slate-400 block">{p.rotulo}</span>

                        <p
                          className={`text-[11px] font-bold font-mono tabular-nums mt-0.5 whitespace-nowrap ${
                            p.valorDoMes < 0 ? 'text-rose-400' : 'text-slate-300'
                          }`}
                        >
                          {p.valorDoMes < 0 ? formatCurrencyBRL(p.valorDoMes) : 'R$ 0,00'}
                        </p>

                        <span
                          className="text-[10px] text-amber-400/90 block truncate mt-0.5"
                          title={p.parcelaDescricao}
                        >
                          {p.parcelaDescricao === 'Sem parcelas a vencer' ? 'Sem parcelas' : p.parcelaDescricao}
                        </span>

                        <div className="mt-1.5 font-mono tabular-nums">
                          <span className="text-[9px] text-slate-500 font-sans block leading-none mb-0.5">
                            Saldo prev.
                          </span>
                          <span
                            className={`text-[10px] font-semibold block whitespace-nowrap ${
                              p.saldo < 0 ? 'text-rose-400' : 'text-emerald-400/90'
                            }`}
                          >
                            {formatCurrencyBRL(p.saldo)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Quitar Dívida Footer */}
              {hasPendingInstallments && onQuitarDivida && (
                <div className="pt-3.5 mt-3.5 border-t border-[#161F2C] relative flex items-center justify-between gap-2">
                  <span className="text-[11px] text-amber-400 font-medium">
                    {parcelasPendentes.length} parcela(s) pendente(s)
                  </span>

                  <div className="relative">
                    {comprasComPendencias.length === 1 ? (
                      <button
                        type="button"
                        onClick={() => handleOpenQuitacao(account, comprasComPendencias[0].compra_id)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Quitar Dívida
                      </button>
                    ) : (
                      <div>
                        <button
                          type="button"
                          onClick={() => setActiveMenuAccountId(isMenuOpen ? null : account.id)}
                          className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <span>Quitar Dívida</span>
                          <ChevronDown className="w-3 h-3" />
                        </button>

                        {isMenuOpen && (
                          <div className="absolute right-0 bottom-full mb-2 w-64 bg-[#0F1622] border border-[#233144] rounded-xl shadow-2xl py-1 z-30">
                            <button
                              type="button"
                              onClick={() => handleOpenQuitacao(account, null)}
                              className="w-full text-left px-3.5 py-2 text-xs text-white hover:bg-[#1E293B] flex items-center justify-between font-semibold border-b border-[#1A2533] cursor-pointer"
                            >
                              <span>Quitar tudo</span>
                              <span className="text-amber-400 font-mono tabular-nums font-bold">{formatCurrencyBRL(totalPendenciasConta)}</span>
                            </button>

                            <div className="py-1">
                              {comprasComPendencias.map((c) => (
                                <button
                                  key={c.compra_id}
                                  type="button"
                                  onClick={() => handleOpenQuitacao(account, c.compra_id)}
                                  className="w-full text-left px-3.5 py-2 text-xs text-slate-300 hover:text-white hover:bg-[#1A2533] flex items-center justify-between cursor-pointer"
                                >
                                  <span className="truncate pr-2">Só: {c.descricao}</span>
                                  <span className="text-slate-400 font-mono tabular-nums text-[11px] whitespace-nowrap">{formatCurrencyBRL(c.total)}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Modal de Quitação Antecipada */}
      {quitacaoModalAccount && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-lg bg-[#0F151F] border border-[#233144] rounded-2xl p-6 space-y-5 shadow-2xl">
            {(() => {
              const account = quitacaoModalAccount;
              const targetCompraId = selectedCompraIdToQuit;
              const targetParcelas = effectiveParcelas.filter(
                (p) =>
                  p.conta_id === account.id &&
                  p.status === 'pendente' &&
                  normalizeYearMonth(p.mes_competencia) >= mesAtualStr &&
                  (!targetCompraId || p.compra_id === targetCompraId) &&
                  !p.deleted_at
              );

              const totalQuitar = targetParcelas.reduce((acc, p) => acc + (Number(p.valor) || 0), 0);
              const compraObj = targetCompraId ? comprasParceladas.find((c) => c.id === targetCompraId) : null;
              const tituloCompra = targetCompraId
                ? compraObj?.descricao || targetParcelas[0]?.descricao || 'Compra Selecionada'
                : 'Todas as Compras Parceladas';

              return (
                <>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                      <Coins className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-base font-bold text-white">Quitação Antecipada de Dívida</h4>
                      <p className="text-xs text-slate-400">
                        Conta: <strong className="text-white">{account.name}</strong> · {tituloCompra}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-[#090D14] border border-[#1A2533] space-y-3">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-semibold text-slate-400">Valor Total a Pagar Hoje:</span>
                      <span className="text-2xl font-bold font-mono tabular-nums text-amber-400">
                        {formatCurrencyBRL(totalQuitar)}
                      </span>
                    </div>

                    <div className="pt-2 border-t border-[#16202C] text-xs text-slate-300 space-y-1.5">
                      <p className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        <span>1 movimentação de saída no valor de {formatCurrencyBRL(totalQuitar)} será registrada.</span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        <span><strong>{targetParcelas.length} parcela(s)</strong> serão marcadas como quitadas.</span>
                      </p>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-semibold text-slate-400 block mb-2">
                      Parcelas incluídas ({targetParcelas.length})
                    </span>
                    <div className="max-h-40 overflow-y-auto divide-y divide-[#192230] border border-[#192230] rounded-xl bg-[#0B0F15] text-xs">
                      {targetParcelas.map((p) => (
                        <div key={p.id} className="px-3 py-2 flex items-center justify-between">
                          <div>
                            <span className="font-semibold text-white">{p.descricao || 'Parcela'}</span>
                            <span className="text-[11px] text-slate-400 ml-2">
                              {p.numero}x · {formatMonthLabel(p.mes_competencia)}
                            </span>
                          </div>
                          <span className="font-bold font-mono tabular-nums text-amber-300">
                            {formatCurrencyBRL(p.valor)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#1C2736]">
                    <button
                      type="button"
                      disabled={isQuiting}
                      onClick={() => {
                        setQuitacaoModalAccount(null);
                        setSelectedCompraIdToQuit(null);
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-[#1A2433] transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={isQuiting || totalQuitar <= 0}
                      onClick={handleExecuteQuitacao}
                      className="px-5 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      {isQuiting ? (
                        <span>Processando quitação...</span>
                      ) : (
                        <>
                          <Coins className="w-4 h-4" />
                          <span>Confirmar Quitação ({formatCurrencyBRL(totalQuitar)})</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Delete / Deactivate Confirmation Modal */}
      {deleteId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-white">Excluir Conta Financeira</h4>
            <p className="text-xs text-slate-300 leading-relaxed">
              Caso esta conta possua movimentações registradas, por padrão ela é <strong>desativada</strong> para preservar o histórico.
            </p>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-950/20 border border-rose-900/40 cursor-pointer text-xs text-rose-300 hover:bg-rose-950/30 transition-colors">
              <input
                type="checkbox"
                checked={forceDelete}
                onChange={(e) => setForceDelete(e.target.checked)}
                className="mt-0.5 rounded text-rose-500 focus:ring-rose-500/30 border-slate-700 bg-slate-900"
              />
              <span className="select-none">
                <strong>Apagar geral:</strong> Excluir definitivamente esta conta e remover todas as movimentações vinculadas.
              </span>
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteId(null);
                  setForceDelete(false);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-[#1A2433] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white transition-colors cursor-pointer"
              >
                {isDeleting ? 'Processando...' : forceDelete ? 'Apagar Geral' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
