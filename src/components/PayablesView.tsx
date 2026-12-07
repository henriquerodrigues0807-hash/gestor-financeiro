import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CalendarClock,
  Calendar,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  CreditCard,
  Edit2,
  Trash2,
  Repeat,
} from 'lucide-react';
import {
  PayableItem,
  FinancialAccount,
  Category,
} from '../types/financial';
import {
  formatCurrencyBRL,
  formatDateBR,
  filterAndSummarizePayables,
} from '../utils/financialCalculations';

const MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

interface PayablesViewProps {
  payables: PayableItem[];
  accounts: FinancialAccount[];
  categories: Category[];
  selectedMonth: number;
  selectedYear: number;
  onOpenNewPayable: () => void;
  onEditPayable: (payable: PayableItem) => void;
  onOpenPayModal: (payable: PayableItem) => void;
  onDeletePayable: (id: string) => Promise<void>;
  onCancelPayable: (payable: PayableItem) => Promise<void>;
  onReplicateRecurring?: () => Promise<void>;
}

export const PayablesView: React.FC<PayablesViewProps> = ({
  payables,
  accounts,
  categories,
  selectedMonth,
  selectedYear,
  onOpenNewPayable,
  onEditPayable,
  onOpenPayModal,
  onDeletePayable,
  onReplicateRecurring,
}) => {
  const [statusTab, setStatusTab] = useState<'pendente' | 'paga' | 'cancelada' | 'todas'>('pendente');
  const [periodMode, setPeriodMode] = useState<'selected' | 'all'>('selected');
  const [search, setSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Whenever the user changes the month/year in the top Header while viewing Contas a Pagar,
  // automatically switch back to the selected month filter so the chosen month takes effect immediately.
  const prevPeriodRef = useRef({ month: selectedMonth, year: selectedYear });
  useEffect(() => {
    if (prevPeriodRef.current.month !== selectedMonth || prevPeriodRef.current.year !== selectedYear) {
      prevPeriodRef.current = { month: selectedMonth, year: selectedYear };
      if (periodMode === 'all') {
        setPeriodMode('selected');
      }
    }
  }, [selectedMonth, selectedYear, periodMode]);

  const categoryMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);
  const accountMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);

  const todayStr = new Date().toISOString().split('T')[0];

  const summary = useMemo(() => {
    return filterAndSummarizePayables(payables, {
      periodMode,
      selectedMonth,
      selectedYear,
      statusTab,
      search,
      referenceDateStr: todayStr,
    });
  }, [payables, periodMode, selectedMonth, selectedYear, statusTab, search, todayStr]);

  const filteredPayables = summary.filtered;

  const totalPendingAllMonths = useMemo(
    () => payables.filter(p => !p.deleted_at && p.status === 'pendente').length,
    [payables]
  );

  const confirmDelete = async () => {
    if (!deletingId) return;
    setIsDeleting(true);
    try {
      await onDeletePayable(deletingId);
      setDeletingId(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Slim Summary Strip (hairline divided, zero nested boxes) */}
      <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#192230]">
        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              Total Pendente
            </span>
            <p className="text-xl font-bold font-mono tabular-nums text-white mt-1">
              {formatCurrencyBRL(summary.pendingTotal)}
            </p>
          </div>
          <span className="text-[11px] text-slate-400 font-mono tabular-nums">
            {summary.pendingCount} conta(s)
          </span>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              Vencidas
            </span>
            <p className={`text-xl font-bold font-mono tabular-nums mt-1 ${summary.overdueCount > 0 ? 'text-rose-400' : 'text-slate-300'}`}>
              {formatCurrencyBRL(summary.overdueTotal)}
            </p>
          </div>
          <span className={`text-[11px] font-mono tabular-nums ${summary.overdueCount > 0 ? 'text-rose-400 font-semibold' : 'text-slate-500'}`}>
            {summary.overdueCount} atrasada(s)
          </span>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Já Liquidadas
            </span>
            <p className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
              {formatCurrencyBRL(summary.paidTotal)}
            </p>
          </div>
          <span className="text-[11px] text-slate-500">
            {periodMode === 'selected' ? `${MONTHS_NAMES[selectedMonth - 1]}/${selectedYear}` : 'Todos os meses'}
          </span>
        </div>
      </div>

      {/* Unified Filter & Action Toolbar */}
      <div className="p-3.5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="flex items-center gap-1 bg-[#121822] p-1 rounded-xl border border-[#1E293B]">
            {(['pendente', 'paga', 'cancelada', 'todas'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusTab(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  statusTab === tab
                    ? 'bg-[#a3e635] text-[#090D12] font-bold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab === 'pendente' ? 'Pendentes' : tab === 'paga' ? 'Pagas' : tab === 'cancelada' ? 'Canceladas' : 'Todas'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPeriodMode(periodMode === 'selected' ? 'all' : 'selected')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              periodMode === 'all'
                ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40'
                : 'bg-[#121822] text-slate-200 border-[#1E293B] hover:border-[#a3e635]/40'
            }`}
            title={
              periodMode === 'selected'
                ? 'Exibindo apenas contas do mês selecionado. Clique para ver todos os meses.'
                : `Clique para filtrar apenas ${MONTHS_NAMES[selectedMonth - 1]}/${selectedYear}`
            }
          >
            <Calendar className="w-3.5 h-3.5 text-[#a3e635]" />
            <span>
              {periodMode === 'selected'
                ? `${MONTHS_NAMES[selectedMonth - 1]}/${selectedYear}`
                : `Todos os meses (ver ${MONTHS_NAMES[selectedMonth - 1]})`}
            </span>
          </button>

          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar obrigação..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-[#a3e635]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onReplicateRecurring && (
            <button
              type="button"
              onClick={onReplicateRecurring}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#121822] hover:bg-[#182333] text-amber-300 border border-[#233144] transition-colors cursor-pointer"
              title="Gerar obrigações fixas para o mês selecionado"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>Replicar Fixas</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNewPayable}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/15 transition-transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Nova Conta a Pagar</span>
          </button>
        </div>
      </div>

      {/* Payables List (single-level container with hairline dividers) */}
      <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] overflow-hidden">
        {filteredPayables.length === 0 ? (
          <div className="py-16 text-center text-slate-500 px-4">
            <CalendarClock className="w-9 h-9 stroke-1 mx-auto mb-2 text-slate-600" />
            <p className="text-sm font-semibold text-slate-300">
              {periodMode === 'selected'
                ? `Nenhuma obrigação encontrada em ${MONTHS_NAMES[selectedMonth - 1]} de ${selectedYear}`
                : 'Nenhuma obrigação encontrada nesta visualização'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Contas pendentes não reduzem o saldo atual das carteiras até serem pagas.
            </p>
            {periodMode === 'selected' && totalPendingAllMonths > 0 && (
              <button
                type="button"
                onClick={() => setPeriodMode('all')}
                className="mt-3 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#121822] hover:bg-[#1A2433] text-[#a3e635] border border-[#233144] transition-colors cursor-pointer"
              >
                Ver todas as contas pendentes ({totalPendingAllMonths})
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#161F2B]">
            {filteredPayables.map((item) => {
              const cat = categoryMap.get(item.category_id || '');
              const expectedAcc = accountMap.get(item.expected_account_id || '');
              const isOverdue = item.status === 'pendente' && item.due_date < todayStr;
              const isDueToday = item.status === 'pendente' && item.due_date === todayStr;

              return (
                <div
                  key={item.id}
                  className={`px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isOverdue
                      ? 'bg-rose-500/[0.04] hover:bg-rose-500/[0.07]'
                      : item.status === 'paga'
                      ? 'opacity-75 hover:bg-[#101722]'
                      : 'hover:bg-[#101722]'
                  }`}
                >
                  {/* Left: Icon + Info */}
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        item.status === 'paga'
                          ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                          : isOverdue
                          ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                          : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                      }`}
                    >
                      {item.status === 'paga' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : isOverdue ? (
                        <AlertTriangle className="w-4 h-4" />
                      ) : (
                        <CalendarClock className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <h4 className="text-sm font-semibold text-white truncate">{item.description}</h4>
                        <span
                          className={`text-[11px] font-semibold ${
                            item.status === 'paga'
                              ? 'text-emerald-400'
                              : item.status === 'cancelada'
                              ? 'text-slate-500'
                              : isOverdue
                              ? 'text-rose-400'
                              : isDueToday
                              ? 'text-amber-300'
                              : 'text-amber-400'
                          }`}
                        >
                          · {item.status === 'paga'
                            ? 'Paga'
                            : item.status === 'cancelada'
                            ? 'Cancelada'
                            : isOverdue
                            ? 'Vencida'
                            : isDueToday
                            ? 'Vence hoje'
                            : 'Pendente'}
                        </span>
                        {item.is_recurring && (
                          <span className="text-[11px] font-medium text-amber-300/90">
                            · Fixa ({item.recurrence_period || 'mensal'})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-slate-400">
                        <span className={`font-mono tabular-nums ${isOverdue ? 'text-rose-400 font-semibold' : 'text-slate-300'}`}>
                          Venc. {formatDateBR(item.due_date)}
                        </span>
                        {cat && (
                          <span className="flex items-center gap-1.5 text-slate-400">
                            <span>·</span>
                            <span
                              className="w-1.5 h-1.5 rounded-full inline-block"
                              style={{ backgroundColor: cat.color }}
                            />
                            <span>{cat.name}</span>
                          </span>
                        )}
                        {expectedAcc && (
                          <span className="text-slate-400">· Prevista: {expectedAcc.name}</span>
                        )}
                      </div>

                      {item.notes && (
                        <p className="text-[11px] text-slate-500 mt-1 truncate">{item.notes}</p>
                      )}
                    </div>
                  </div>

                  {/* Right: Amount & Actions */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-0 border-[#192230] shrink-0">
                    <span
                      className={`text-sm font-bold font-mono tabular-nums ${
                        item.status === 'paga'
                          ? 'text-slate-400 line-through'
                          : isOverdue
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {formatCurrencyBRL(item.amount)}
                    </span>

                    <div className="flex items-center gap-1">
                      {item.status === 'pendente' && (
                        <button
                          type="button"
                          onClick={() => onOpenPayModal(item)}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] flex items-center gap-1.5 transition-transform active:scale-95 cursor-pointer"
                          title="Pagar conta agora (gera despesa atômica)"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>Pagar</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onEditPayable(item)}
                        className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2536] transition-colors cursor-pointer"
                        title="Editar obrigação"
                        aria-label={`Editar ${item.description}`}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setDeletingId(item.id)}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        title="Excluir obrigação"
                        aria-label={`Excluir ${item.description}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {deletingId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-white">Excluir Conta a Pagar</h4>
            <p className="text-xs text-slate-300">
              Tem certeza que deseja excluir esta conta a pagar? Esta ação não pode ser desfeita.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingId(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-[#1A2433] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={confirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white transition-colors cursor-pointer"
              >
                {isDeleting ? 'Excluindo...' : 'Sim, Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
