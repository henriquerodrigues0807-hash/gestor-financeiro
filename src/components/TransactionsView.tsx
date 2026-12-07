import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ArrowLeftRight,
  Plus,
  Search,
  Download,
  Upload,
  Trash2,
  Edit2,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
  Sparkles,
  Repeat,
  Eye,
  ArrowRightLeft,
  List,
  CalendarDays,
  SlidersHorizontal,
  MoreHorizontal,
  X,
} from 'lucide-react';
import {
  Transaction,
  FinancialAccount,
  Category,
  TransactionType,
  TransactionStatus,
} from '../types/financial';
import {
  formatCurrencyBRL,
  formatDateBR,
  generateTransactionsCSV,
  filterAndSummarizeTransactions
} from '../utils/financialCalculations';

interface TransactionsViewProps {
  transactions: Transaction[];
  accounts: FinancialAccount[];
  categories: Category[];
  selectedMonth: number;
  selectedYear: number;
  setSelectedMonth?: (month: number) => void;
  setSelectedYear?: (year: number) => void;
  onOpenNewTransaction: () => void;
  onOpenTransfer?: () => void;
  onEditTransaction: (tx: Transaction) => void;
  onDeleteTransaction: (id: string, deleteGroup?: boolean) => Promise<void>;
  onOpenImportModal?: () => void;
  onReplicateRecurring?: () => Promise<void>;
  onGenerateDemoData?: () => Promise<void>;
  initialSearchQuery?: string;
}

const MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  accounts,
  categories,
  selectedMonth,
  selectedYear,
  setSelectedMonth,
  setSelectedYear,
  onOpenNewTransaction,
  onOpenTransfer,
  onEditTransaction,
  onDeleteTransaction,
  onOpenImportModal,
  onReplicateRecurring,
  onGenerateDemoData,
  initialSearchQuery = '',
}) => {
  const [search, setSearch] = useState(initialSearchQuery);
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TransactionStatus>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [onlyRecurring, setOnlyRecurring] = useState<boolean>(false);

  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(false);
  const [showMoreActions, setShowMoreActions] = useState<boolean>(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const [periodMode, setPeriodModeState] = useState<'selected' | 'all'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fin_period_mode');
      if (saved === 'all' || saved === 'selected') return saved;
    }
    return 'selected';
  });

  const setPeriodMode = (mode: 'selected' | 'all') => {
    setPeriodModeState(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('fin_period_mode', mode);
    }
  };

  // Whenever the user changes the month/year in the top Header while viewing Movimentações,
  // automatically switch out of "Todo o Histórico" so the selected month filter takes effect immediately.
  const prevPeriodRef = useRef({ month: selectedMonth, year: selectedYear });
  useEffect(() => {
    if (prevPeriodRef.current.month !== selectedMonth || prevPeriodRef.current.year !== selectedYear) {
      prevPeriodRef.current = { month: selectedMonth, year: selectedYear };
      if (periodMode === 'all') {
        setPeriodMode('selected');
      }
    }
  }, [selectedMonth, selectedYear, periodMode]);

  const [viewMode, setViewModeState] = useState<'list' | 'grouped'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fin_tx_view_mode');
      if (saved === 'list' || saved === 'grouped') return saved;
    }
    return 'list';
  });

  const setViewMode = (mode: 'list' | 'grouped') => {
    setViewModeState(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('fin_tx_view_mode', mode);
    }
  };

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);

  useEffect(() => {
    if (!showMoreActions) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreActions(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMoreActions(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showMoreActions]);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const getTxYearMonth = (dateStr: string) => {
    if (!dateStr) return { year: 0, month: 0 };
    const clean = String(dateStr).trim().split('T')[0];
    const parts = clean.split('-');
    if (parts.length >= 2) {
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      if (!isNaN(y) && !isNaN(m)) return { year: y, month: m };
    }
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return { year: d.getFullYear(), month: d.getMonth() + 1 };
    }
    return { year: 0, month: 0 };
  };

  const activeAdvancedCount = useMemo(() => {
    let count = 0;
    if (accountFilter !== 'all') count++;
    if (categoryFilter !== 'all') count++;
    if (statusFilter !== 'all') count++;
    if (onlyRecurring) count++;
    if (periodMode === 'all') count++;
    return count;
  }, [accountFilter, categoryFilter, statusFilter, onlyRecurring, periodMode]);

  const clearAllFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setStatusFilter('all');
    setAccountFilter('all');
    setCategoryFilter('all');
    setOnlyRecurring(false);
    setPeriodMode('selected');
  };

  const filterResult = useMemo(() => {
    return filterAndSummarizeTransactions(transactions, {
      periodMode,
      selectedMonth,
      selectedYear,
      onlyRecurring,
      typeFilter,
      statusFilter,
      accountFilter,
      categoryFilter,
      search,
    });
  }, [transactions, periodMode, onlyRecurring, selectedMonth, selectedYear, typeFilter, statusFilter, accountFilter, categoryFilter, search]);

  const filteredTransactions = filterResult.filtered;

  const filterStats = useMemo(() => ({
    revenue: filterResult.revenue,
    expense: filterResult.expense,
    transfersIn: filterResult.transfersIn,
    transfersOut: filterResult.transfersOut,
    net: filterResult.net,
    count: filterResult.count,
  }), [filterResult]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const tx of filteredTransactions) {
      const d = (tx.transaction_date || '').split('T')[0] || '1970-01-01';
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(tx);
    }

    const sortedDates = Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
    const WEEKDAYS = [
      'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira',
      'Quinta-feira', 'Sexta-feira', 'Sábado'
    ];

    return sortedDates.map((dateStr) => {
      const txs = map.get(dateStr)!;
      let revCents = 0;
      let expCents = 0;
      let trInCents = 0;
      let trOutCents = 0;
      for (const tx of txs) {
        if (tx.status === 'realizado') {
          const cents = tx.amount_cents !== undefined ? Math.round(tx.amount_cents) : Math.round((Number(tx.amount) || 0) * 100);
          if (tx.type === 'receita') revCents += cents;
          if (tx.type === 'despesa') expCents += cents;
          if (tx.type === 'transferencia' && accountFilter !== 'all') {
            if (tx.destination_account_id === accountFilter) trInCents += cents;
            else if (tx.account_id === accountFilter) trOutCents += cents;
          }
        }
      }
      const revenue = Math.round(revCents) / 100;
      const expense = Math.round(expCents) / 100;
      const net = accountFilter !== 'all'
        ? Math.round(revCents + trInCents - expCents - trOutCents) / 100
        : Math.round(revCents - expCents) / 100;

      let weekday = '';
      let formattedDate = formatDateBR(dateStr);
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        const d = parseInt(parts[2], 10);
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
          const dt = new Date(y, m - 1, d);
          weekday = WEEKDAYS[dt.getDay()] || '';
          formattedDate = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
        }
      }

      return { dateStr, formattedDate, weekday, transactions: txs, revenue, expense, net, count: txs.length };
    });
  }, [filteredTransactions, accountFilter]);

  const handleExportCSV = () => {
    const csvContent = generateTransactionsCSV(filteredTransactions, accounts, categories);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `extrato_movimentacoes_${selectedYear}_${selectedMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const confirmDelete = async (deleteGroup = false) => {
    if (!deletingId) return;
    setIsDeleting(true);
    try {
      await onDeleteTransaction(deletingId, deleteGroup);
      setDeletingId(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleQuickReplicate = async () => {
    if (!onReplicateRecurring) return;
    setIsActionLoading(true);
    try {
      await onReplicateRecurring();
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleQuickDemoData = async () => {
    if (!onGenerateDemoData) return;
    setIsActionLoading(true);
    try {
      await onGenerateDemoData();
    } finally {
      setIsActionLoading(false);
    }
  };

  const renderTxMetadataLine = (tx: Transaction) => {
    const parts: React.ReactNode[] = [];
    if (tx.total_installments && tx.total_installments > 1) {
      parts.push(
        <span key="inst" className="text-indigo-300 font-semibold font-mono tabular-nums">
          {tx.installment_number || 1}/{tx.total_installments}x
        </span>
      );
    }
    if (tx.is_recurring) {
      parts.push(
        <span key="rec" className="text-amber-300 font-medium">
          Recorrente ({tx.recurrence_period || 'mensal'})
        </span>
      );
    }
    if (tx.document_number) {
      parts.push(<span key="doc" className="text-slate-500">Doc: {tx.document_number}</span>);
    }
    if (tx.tags && tx.tags.length > 0) {
      parts.push(<span key="tags" className="text-slate-400">{tx.tags.map((t) => `#${t}`).join(' ')}</span>);
    }

    if (parts.length === 0 && !tx.notes) return null;

    return (
      <div className="mt-0.5 ml-6 space-y-0.5">
        {parts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {parts.map((p, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 && <span className="text-slate-600" aria-hidden="true">·</span>}
                {p}
              </React.Fragment>
            ))}
          </div>
        )}
        {tx.notes && (
          <p className="text-[11px] text-slate-500 truncate max-w-xs">{tx.notes}</p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Unified Primary Toolbar */}
      <div className="p-4 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Search + Type Segmented Filter */}
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar descrição, pessoa ou notas..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-[#101620] border border-[#1E293B] rounded-xl pl-9 pr-8 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-[#a3e635]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Limpar busca"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center p-1 bg-[#101620] border border-[#1E293B] rounded-xl">
              {([
                { id: 'all', label: 'Todos' },
                { id: 'receita', label: 'Receitas' },
                { id: 'despesa', label: 'Despesas' },
                { id: 'transferencia', label: 'Transf.' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTypeFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    typeFilter === opt.id
                      ? 'bg-[#a3e635] text-[#090D12]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Action Group */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((v) => !v)}
              aria-expanded={showAdvancedFilters}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showAdvancedFilters || activeAdvancedCount > 0
                  ? 'bg-[#16202E] border-[#a3e635]/40 text-[#a3e635]'
                  : 'bg-[#101620] hover:bg-[#16202D] border-[#1E293B] text-slate-300'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filtros Avançados</span>
              {activeAdvancedCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-bold">
                  ({activeAdvancedCount})
                </span>
              )}
            </button>

            {onOpenTransfer && accounts.filter((a) => a.is_active).length >= 2 && (
              <button
                type="button"
                onClick={onOpenTransfer}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202D] text-indigo-300 border border-[#1E293B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Transferir</span>
              </button>
            )}

            {/* Compact More Actions Dropdown */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setShowMoreActions((v) => !v)}
                aria-expanded={showMoreActions}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202D] text-slate-300 border border-[#1E293B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Importar, Exportar e Ferramentas"
              >
                <MoreHorizontal className="w-4 h-4" />
                <span className="hidden sm:inline">Ações</span>
              </button>

              {showMoreActions && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl bg-[#0F1622] border border-[#233144] shadow-2xl py-1.5 z-30">
                  {onOpenImportModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        onOpenImportModal();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-[#182232] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#a3e635]" />
                      <span>Importar Planilha</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={filteredTransactions.length === 0}
                    onClick={() => {
                      setShowMoreActions(false);
                      handleExportCSV();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-[#182232] disabled:opacity-40 flex items-center gap-2.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-400" />
                    <span>Exportar CSV</span>
                  </button>

                  {onReplicateRecurring && (
                    <button
                      type="button"
                      disabled={isActionLoading}
                      onClick={() => {
                        setShowMoreActions(false);
                        handleQuickReplicate();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-amber-300 hover:bg-[#182232] disabled:opacity-40 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      <span>Replicar Recorrentes</span>
                    </button>
                  )}

                  {onGenerateDemoData && (
                    <button
                      type="button"
                      disabled={isActionLoading}
                      onClick={() => {
                        setShowMoreActions(false);
                        handleQuickDemoData();
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-[#a3e635] hover:bg-[#182232] disabled:opacity-40 flex items-center gap-2.5 cursor-pointer border-t border-[#1C2636] mt-1 pt-2"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Gerar Dados de Teste</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenNewTransaction}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Nova Movimentação</span>
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Filters Panel (collapsed by default) */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-[#192230] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                aria-label="Filtrar por conta"
                className="w-full bg-[#101620] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              >
                <option value="all">Todas as contas</option>
                {accounts.filter((a) => !a.deleted_at).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filtrar por categoria"
                className="w-full bg-[#101620] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              >
                <option value="all">Todas as categorias</option>
                {categories.filter((c) => !c.deleted_at).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.type})</option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                aria-label="Filtrar por status"
                className="w-full bg-[#101620] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              >
                <option value="all">Todos os status</option>
                <option value="realizado">Apenas Efetivadas</option>
                <option value="pendente">Apenas Pendentes</option>
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPeriodMode(periodMode === 'all' ? 'selected' : 'all')}
                  className={`flex-1 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    periodMode === 'all'
                      ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40'
                      : 'bg-[#101620] text-slate-300 border-[#1E293B] hover:text-white'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{periodMode === 'all' ? 'Todo o Histórico' : 'Mês do Topo'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyRecurring}
                  onChange={(e) => setOnlyRecurring(e.target.checked)}
                  className="rounded border-slate-700 bg-[#101620] text-[#a3e635] focus:ring-[#a3e635]/30"
                />
                <span>Apenas contas fixas / recorrentes</span>
              </label>

              {activeAdvancedCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Slim Stats & View Switcher Bar */}
      <div className="px-4 py-2.5 rounded-xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-400 font-mono tabular-nums">
          <span className="font-sans text-slate-300 flex flex-wrap items-center gap-2">
            <span>
              <strong className="text-white font-mono">{filterStats.count}</strong>{' '}
              {filterStats.count === 1 ? 'lançamento' : 'lançamentos'}
            </span>
            <button
              type="button"
              onClick={() => setPeriodMode(periodMode === 'all' ? 'selected' : 'all')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                periodMode === 'all'
                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/25'
                  : 'bg-[#101620] text-slate-300 border-[#1E293B] hover:border-[#a3e635]/40 hover:text-white'
              }`}
              title={periodMode === 'all' ? `Clique para filtrar apenas ${MONTHS_NAMES[selectedMonth - 1]}/${selectedYear}` : 'Clique para exibir Todo o Histórico'}
            >
              {periodMode === 'all'
                ? `Todo o Histórico (ver ${MONTHS_NAMES[selectedMonth - 1]})`
                : `${MONTHS_NAMES[selectedMonth - 1]}/${selectedYear}`}
            </button>
          </span>
          <span className="text-slate-600" aria-hidden="true">|</span>
          <span className="text-emerald-400">
            +{formatCurrencyBRL(filterStats.revenue)}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-rose-400">
            -{formatCurrencyBRL(filterStats.expense)}
          </span>
          <span className="text-slate-600" aria-hidden="true">=</span>
          <span className={`font-bold ${filterStats.net >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}`}>
            {formatCurrencyBRL(filterStats.net)}
          </span>
        </div>

        <div className="inline-flex items-center bg-[#101620] p-0.5 rounded-lg border border-[#1E293B]">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'list' ? 'bg-[#a3e635] text-[#090D12]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Lista</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('grouped')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'grouped' ? 'bg-[#a3e635] text-[#090D12]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Por Dia</span>
          </button>
        </div>
      </div>

      {/* Transactions List */}
      <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] overflow-hidden">
        {filteredTransactions.length === 0 ? (
          <div className="py-12 text-center max-w-lg mx-auto space-y-4">
            <ArrowLeftRight className="w-8 h-8 stroke-1 text-slate-500 mx-auto" />

            <div className="space-y-1">
              <h4 className="text-sm font-bold text-white">
                Nenhuma movimentação em{' '}
                <span className="text-[#a3e635]">
                  {periodMode === 'all'
                    ? 'os filtros atuais'
                    : `${MONTHS_NAMES[selectedMonth - 1]} de ${selectedYear}`}
                </span>
              </h4>
              <p className="text-xs text-slate-400">
                {transactions.length > 0
                  ? `Existem ${transactions.length} movimentação(ões) em outros períodos ou filtros.`
                  : 'Você ainda não registrou nenhuma movimentação financeira.'}
              </p>
            </div>

            {transactions.length > 0 && periodMode === 'selected' && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                {(() => {
                  const periodsMap = new Map<string, { month: number; year: number; count: number }>();
                  for (const tx of transactions) {
                    const { year, month } = getTxYearMonth(tx.transaction_date);
                    if (year > 0 && month > 0) {
                      const key = `${year}-${month}`;
                      const cur = periodsMap.get(key) || { month, year, count: 0 };
                      cur.count += 1;
                      periodsMap.set(key, cur);
                    }
                  }
                  return Array.from(periodsMap.values())
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 4)
                    .map((item) => (
                      <button
                        key={`${item.year}-${item.month}`}
                        type="button"
                        onClick={() => {
                          if (setSelectedMonth) setSelectedMonth(item.month);
                          if (setSelectedYear) setSelectedYear(item.year);
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#121822] hover:bg-[#a3e635] hover:text-[#090D12] text-[#a3e635] border border-[#a3e635]/30 transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{MONTHS_NAMES[item.month - 1]} {item.year} ({item.count})</span>
                      </button>
                    ));
                })()}
                <button
                  type="button"
                  onClick={() => setPeriodMode('all')}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#121822] text-indigo-300 border border-[#1E293B] hover:border-indigo-400/50 transition-colors cursor-pointer"
                >
                  Ver Todo o Histórico
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {onReplicateRecurring && (
                <button
                  type="button"
                  onClick={handleQuickReplicate}
                  disabled={isActionLoading}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202D] text-amber-300 border border-[#1E293B] transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Repeat className="w-3.5 h-3.5" />
                  <span>Replicar Recorrentes</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenNewTransaction}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nova Movimentação</span>
              </button>
            </div>
          </div>
        ) : viewMode === 'grouped' ? (
          <div className="space-y-4">
            {groupedByDay.map((group) => (
              <div key={group.dateStr} className="border border-[#192230] rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-[#0F151E] border-b border-[#192230] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white font-mono tabular-nums">{group.formattedDate}</span>
                    {group.weekday && (
                      <span className="text-slate-400">· {group.weekday}</span>
                    )}
                    <span className="text-slate-500">· {group.count} mov.</span>
                  </div>

                  <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                    {group.revenue > 0 && (
                      <span className="text-emerald-400">+{formatCurrencyBRL(group.revenue)}</span>
                    )}
                    {group.expense > 0 && (
                      <span className="text-rose-400">-{formatCurrencyBRL(group.expense)}</span>
                    )}
                    <span className={`font-bold ${group.net >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}`}>
                      Saldo: {formatCurrencyBRL(group.net)}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#161F2C] text-[11px] font-semibold text-slate-400">
                        <th className="py-2 pl-4 pr-2">Descrição</th>
                        <th className="py-2 px-2">Categoria</th>
                        <th className="py-2 px-2">Conta</th>
                        <th className="py-2 px-2">Pagamento</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 px-2 text-right">Valor</th>
                        <th className="py-2 text-right pl-1.5 pr-4">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#141C28] text-xs">
                      {group.transactions.map((tx) => {
                        const cat = categoryMap.get(tx.category_id || '');
                        const acc = accountMap.get(tx.account_id);
                        const destAcc = tx.destination_account_id ? accountMap.get(tx.destination_account_id) : null;
                        const isIncome = tx.type === 'receita';
                        const isTransfer = tx.type === 'transferencia' || Boolean(tx.destination_account_id);

                        return (
                          <tr key={tx.id} className="hover:bg-[#101620] transition-colors group">
                            <td className="py-2.5 pl-4 pr-2 font-semibold text-white max-w-[240px]">
                              <div
                                onClick={() => onEditTransaction(tx)}
                                className="flex items-center gap-2 cursor-pointer hover:text-[#a3e635] transition-colors min-w-0"
                              >
                                <span
                                  className={`shrink-0 ${
                                    isTransfer ? 'text-indigo-400' : isIncome ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {isTransfer ? (
                                    <ArrowRightLeft className="w-3.5 h-3.5" />
                                  ) : isIncome ? (
                                    <ArrowDownLeft className="w-3.5 h-3.5" />
                                  ) : (
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <span className="truncate">{tx.description}</span>
                                {tx.payee && (
                                  <span className="text-[11px] text-slate-400 font-normal truncate">
                                    · {tx.payee}
                                  </span>
                                )}
                              </div>
                              {renderTxMetadataLine(tx)}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap max-w-[140px]">
                              {isTransfer ? (
                                <span className="text-indigo-300 font-medium">Transferência</span>
                              ) : cat ? (
                                <span className="flex items-center gap-1.5 text-slate-300 truncate">
                                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                                  <span className="truncate">{cat.name}</span>
                                </span>
                              ) : (
                                <span className="text-slate-500">Sem categoria</span>
                              )}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap text-slate-300 max-w-[140px] truncate">
                              {isTransfer ? `${acc?.name || 'Origem'} → ${destAcc?.name || 'Destino'}` : acc?.name || 'Conta excluída'}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap text-slate-400 capitalize max-w-[100px] truncate">
                              {tx.payment_method.replace('_', ' ')}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <span className={tx.status === 'realizado' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                                {tx.status === 'realizado' ? 'Efetivado' : 'Pendente'}
                              </span>
                            </td>

                            <td className="py-2.5 px-2 text-right font-bold font-mono tabular-nums whitespace-nowrap">
                              <span className={isTransfer ? 'text-indigo-400' : isIncome ? 'text-emerald-400' : 'text-slate-200'}>
                                {isTransfer ? '⇄ ' : isIncome ? '+ ' : '- '}
                                {formatCurrencyBRL(tx.amount)}
                              </span>
                            </td>

                            <td className="py-2.5 pl-1.5 pr-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={() => onEditTransaction(tx)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors cursor-pointer"
                                  title="Editar"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingId(tx.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                  title="Excluir"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#192230] text-[11px] font-semibold text-slate-400">
                  <th className="pb-3 pl-2 pr-2">Data</th>
                  <th className="pb-3 px-2">Descrição</th>
                  <th className="pb-3 px-2">Categoria</th>
                  <th className="pb-3 px-2">Conta</th>
                  <th className="pb-3 px-2">Pagamento</th>
                  <th className="pb-3 px-2">Status</th>
                  <th className="pb-3 px-2 text-right">Valor</th>
                  <th className="pb-3 text-right pl-1.5 pr-2">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#161F2B] text-xs">
                {filteredTransactions.map((tx) => {
                  const cat = categoryMap.get(tx.category_id || '');
                  const acc = accountMap.get(tx.account_id);
                  const destAcc = tx.destination_account_id ? accountMap.get(tx.destination_account_id) : null;
                  const isIncome = tx.type === 'receita';
                  const isTransfer = tx.type === 'transferencia' || Boolean(tx.destination_account_id);

                  return (
                    <tr key={tx.id} className="hover:bg-[#101620] transition-colors group">
                      <td className="py-3 pl-2 pr-2 text-slate-400 font-mono tabular-nums whitespace-nowrap">
                        {formatDateBR(tx.transaction_date)}
                      </td>
                      <td className="py-3 px-2 font-semibold text-white max-w-[250px]">
                        <div
                          onClick={() => onEditTransaction(tx)}
                          className="flex items-center gap-2 cursor-pointer hover:text-[#a3e635] transition-colors min-w-0"
                        >
                          <span
                            className={`shrink-0 ${
                              isTransfer ? 'text-indigo-400' : isIncome ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {isTransfer ? (
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                            ) : isIncome ? (
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <span className="truncate">{tx.description}</span>
                          {tx.payee && (
                            <span className="text-[11px] text-slate-400 font-normal truncate">
                              · {tx.payee}
                            </span>
                          )}
                        </div>
                        {renderTxMetadataLine(tx)}
                      </td>

                      <td className="py-3 px-2 whitespace-nowrap max-w-[140px]">
                        {isTransfer ? (
                          <span className="text-indigo-300 font-medium">Transferência</span>
                        ) : cat ? (
                          <span className="flex items-center gap-1.5 text-slate-300 truncate" title={cat.name}>
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                            <span className="truncate">{cat.name}</span>
                          </span>
                        ) : (
                          <span className="text-slate-500">Sem categoria</span>
                        )}
                      </td>

                      <td className="py-3 px-2 whitespace-nowrap text-slate-300 max-w-[145px] truncate">
                        {isTransfer ? (
                          <span>{acc?.name || 'Origem'} → {destAcc?.name || 'Destino'}</span>
                        ) : acc ? (
                          <span className="flex items-center gap-1.5 truncate" title={acc.name}>
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: acc.color }} />
                            <span className="truncate">{acc.name}</span>
                          </span>
                        ) : (
                          <span className="text-slate-500">Conta excluída</span>
                        )}
                      </td>

                      <td className="py-3 px-2 whitespace-nowrap text-slate-400 capitalize max-w-[100px] truncate">
                        {tx.payment_method.replace('_', ' ')}
                      </td>

                      <td className="py-3 px-2 whitespace-nowrap">
                        <span className={tx.status === 'realizado' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                          {tx.status === 'realizado' ? 'Efetivado' : 'Pendente'}
                        </span>
                      </td>

                      <td className="py-3 px-2 text-right font-bold font-mono tabular-nums whitespace-nowrap">
                        <span className={isTransfer ? 'text-indigo-400' : isIncome ? 'text-emerald-400' : 'text-slate-200'}>
                          {isTransfer ? '⇄ ' : isIncome ? '+ ' : '- '}
                          {formatCurrencyBRL(tx.amount)}
                        </span>
                      </td>

                      <td className="py-3 pl-1.5 pr-2 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors cursor-pointer"
                            title="Editar"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingId(tx.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            title="Excluir"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      {deletingId && (() => {
        const deletingTx = transactions.find((t) => t.id === deletingId);
        const isInstallmentTx = Boolean(deletingTx?.total_installments && deletingTx.total_installments > 1);

        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl space-y-4">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-400" />
                Excluir Movimentação
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                {isInstallmentTx ? (
                  <>
                    Esta movimentação faz parte de um parcelamento em{' '}
                    <strong className="text-white">{deletingTx?.total_installments}x</strong> (Parcela{' '}
                    <strong className="text-white">{deletingTx?.installment_number || 1}</strong>).
                    Como você deseja prosseguir com a exclusão?
                  </>
                ) : (
                  'Tem certeza que deseja excluir esta movimentação financeira? O saldo da conta será recalculado automaticamente.'
                )}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setDeletingId(null)}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#182333] cursor-pointer"
                >
                  Cancelar
                </button>
                {isInstallmentTx && (
                  <button
                    type="button"
                    onClick={() => confirmDelete(true)}
                    disabled={isDeleting}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isDeleting ? 'Excluindo...' : `Excluir Todo o Parcelamento (${deletingTx?.total_installments}x)`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => confirmDelete(false)}
                  disabled={isDeleting}
                  className="px-4 py-1.5 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isDeleting
                    ? 'Excluindo...'
                    : isInstallmentTx
                    ? 'Excluir Apenas Esta Parcela'
                    : 'Confirmar Exclusão'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
