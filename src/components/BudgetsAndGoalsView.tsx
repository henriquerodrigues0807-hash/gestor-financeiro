import React, { useState, useMemo } from 'react';
import {
  Target,
  Trophy,
  Plus,
  Edit2,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  PiggyBank,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Wallet,
  ChevronRight,
  History,
  Plane,
  Home,
  Car,
  Laptop,
  Shield,
  Heart,
  Star,
} from 'lucide-react';
import {
  Category,
  CategoryBudget,
  FinancialAccount,
  FinancialGoal,
  GoalContribution,
  Transaction,
} from '../types/financial';
import { calculateCategoryBudgetStatuses, formatCurrencyBRL } from '../utils/financialCalculations';

interface BudgetsAndGoalsViewProps {
  budgets: CategoryBudget[];
  goals: (FinancialGoal & { contributions?: GoalContribution[] })[];
  categories: Category[];
  accounts: FinancialAccount[];
  transactions?: Transaction[];
  selectedMonth: number;
  selectedYear: number;
  onOpenNewBudget: () => void;
  onEditBudget: (budget: CategoryBudget) => void;
  onDeleteBudget: (id: string) => void;
  onOpenNewGoal: () => void;
  onEditGoal: (goal: FinancialGoal) => void;
  onDeleteGoal: (id: string) => void;
  onOpenContribution: (goal: FinancialGoal) => void;
}

const GOAL_ICON_MAP: Record<string, React.FC<{ className?: string }>> = {
  'piggy-bank': PiggyBank,
  shield: Shield,
  plane: Plane,
  car: Car,
  home: Home,
  laptop: Laptop,
  heart: Heart,
  trophy: Trophy,
  star: Star,
};

export const BudgetsAndGoalsView: React.FC<BudgetsAndGoalsViewProps> = ({
  budgets,
  goals,
  categories,
  accounts,
  transactions,
  selectedMonth,
  selectedYear,
  onOpenNewBudget,
  onEditBudget,
  onDeleteBudget,
  onOpenNewGoal,
  onEditGoal,
  onDeleteGoal,
  onOpenContribution,
}) => {
  const [activeTab, setActiveTab] = useState<'budgets' | 'goals'>('budgets');
  const [expandedGoalHistory, setExpandedGoalHistory] = useState<string | null>(null);

  const monthName = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ][selectedMonth - 1] || '';

  const currentBudgets = useMemo(() => {
    return budgets.filter((b) => b.month === selectedMonth && b.year === selectedYear);
  }, [budgets, selectedMonth, selectedYear]);

  const centralizedBudgetSummary = useMemo(() => {
    return calculateCategoryBudgetStatuses(
      categories,
      transactions || [],
      budgets,
      selectedMonth,
      selectedYear
    );
  }, [categories, transactions, budgets, selectedMonth, selectedYear]);

  const budgetItemByCatId = useMemo(() => {
    return new Map(centralizedBudgetSummary.items.map((item) => [item.categoryId, item]));
  }, [centralizedBudgetSummary]);

  const getCategorySpent = (categoryId: string, fallbackSpent: number) => {
    if (transactions && budgetItemByCatId.has(categoryId)) {
      return budgetItemByCatId.get(categoryId)!.spentAmount;
    }
    return Math.round((Number(fallbackSpent) || 0) * 100) / 100;
  };

  const budgetStats = useMemo(() => {
    if (transactions) {
      const totalBudget = centralizedBudgetSummary.totalBudgeted;
      const totalSpent = centralizedBudgetSummary.totalSpentInBudgeted;
      const remaining = centralizedBudgetSummary.totalRemaining;
      const overallPct = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;
      return {
        totalBudget,
        totalSpent,
        remaining,
        overallPct,
        overBudgetCount: centralizedBudgetSummary.exceededCount,
        warningCount: centralizedBudgetSummary.warningCount,
        count: currentBudgets.length,
      };
    }

    let totalBudgetCents = 0;
    let totalSpentCents = 0;
    let overBudgetCount = 0;
    let warningCount = 0;

    for (const b of currentBudgets) {
      const budgetCents = Math.round((Number(b.budget_amount) || 0) * 100);
      const spentVal = Math.round((Number(b.spent_amount) || 0) * 100) / 100;
      const spentCents = Math.round(spentVal * 100);
      totalBudgetCents += budgetCents;
      totalSpentCents += spentCents;

      const pct = budgetCents > 0 ? Math.round((spentCents / budgetCents) * 100) : 0;
      if (pct >= 100) overBudgetCount++;
      else if (pct >= (b.alert_threshold_percentage || 80)) warningCount++;
    }

    const totalBudget = Math.round(totalBudgetCents) / 100;
    const totalSpent = Math.round(totalSpentCents) / 100;
    const remaining = Math.round(totalBudgetCents - totalSpentCents) / 100;
    const overallPct = totalBudgetCents > 0 ? Math.round((totalSpentCents / totalBudgetCents) * 100) : 0;

    return {
      totalBudget,
      totalSpent,
      remaining,
      overallPct,
      overBudgetCount,
      warningCount,
      count: currentBudgets.length,
    };
  }, [centralizedBudgetSummary, currentBudgets, transactions]);

  const goalStats = useMemo(() => {
    let totalTarget = 0;
    let totalCurrent = 0;
    let completedCount = 0;

    for (const g of goals) {
      const target = g.target_amount || 0;
      const cur = g.current_amount || 0;
      totalTarget += target;
      totalCurrent += cur;
      if (g.status === 'concluida' || cur >= target) {
        completedCount++;
      }
    }

    const overallPct = totalTarget > 0 ? Math.round((totalCurrent / totalTarget) * 100) : 0;

    return {
      totalTarget,
      totalCurrent,
      overallPct,
      completedCount,
      totalCount: goals.length,
    };
  }, [goals]);

  return (
    <div className="space-y-4">
      {/* Unified 1-Row Toolbar */}
      <div className="p-3.5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-[#121822] border border-[#1E293B] rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('budgets')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'budgets'
                ? 'bg-[#a3e635] text-[#090D12] font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Target className="w-3.5 h-3.5" />
            <span>Orçamentos por Categoria</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">({currentBudgets.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('goals')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'goals'
                ? 'bg-[#a3e635] text-[#090D12] font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Metas & Cofrinhos</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">({goals.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={activeTab === 'budgets' ? onOpenNewBudget : onOpenNewGoal}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#090D12] bg-[#a3e635] hover:bg-[#90cf2c] rounded-xl shadow-md shadow-[#a3e635]/15 transition-transform active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>{activeTab === 'budgets' ? `Novo Orçamento (${monthName})` : 'Nova Meta / Cofrinho'}</span>
        </button>
      </div>

      {/* TAB 1: ORÇAMENTOS POR CATEGORIA */}
      {activeTab === 'budgets' && (
        <div className="space-y-4">
          {/* Single Priority Alert Strip */}
          {(budgetStats.overBudgetCount > 0 || budgetStats.warningCount > 0) && (
            <div
              className={`px-4 py-3 rounded-xl border flex items-center gap-3 text-xs ${
                budgetStats.overBudgetCount > 0
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  budgetStats.overBudgetCount > 0 ? 'text-rose-400' : 'text-amber-400'
                }`}
              />
              <p className="font-medium">
                {budgetStats.overBudgetCount > 0
                  ? `${budgetStats.overBudgetCount} categoria(s) ultrapassaram o teto em ${monthName}`
                  : `${budgetStats.warningCount} categoria(s) acima do limite de alerta em ${monthName}`}
                {budgetStats.overBudgetCount > 0 && budgetStats.warningCount > 0
                  ? ` · ${budgetStats.warningCount} em atenção`
                  : ''}
              </p>
            </div>
          )}

          {/* Slim 4-Column Summary Strip */}
          <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#192230]">
            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Orçado ({monthName})
              </span>
              <p className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                {formatCurrencyBRL(budgetStats.totalBudget)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {budgetStats.count} categoria(s) com teto
              </p>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-slate-400">Realizado</span>
                <span className="font-mono tabular-nums font-bold text-slate-300">
                  {budgetStats.overallPct}%
                </span>
              </div>
              <p className="text-xl font-bold font-mono tabular-nums text-rose-400 mt-1">
                {formatCurrencyBRL(budgetStats.totalSpent)}
              </p>
              <div className="mt-2 w-full bg-[#192230] h-1.5 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    budgetStats.overallPct >= 100
                      ? 'bg-rose-500'
                      : budgetStats.overallPct >= 80
                      ? 'bg-amber-400'
                      : 'bg-[#a3e635]'
                  }`}
                  style={{ width: `${Math.min(100, budgetStats.overallPct)}%` }}
                />
              </div>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Margem Restante
              </span>
              <p
                className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                  budgetStats.remaining >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
                }`}
              >
                {formatCurrencyBRL(budgetStats.remaining)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {budgetStats.remaining >= 0 ? 'Disponível até o teto' : 'Teto excedido no mês'}
              </p>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Conformidade
              </span>
              <div className="mt-2 flex items-center gap-2 text-xs font-semibold">
                {budgetStats.overBudgetCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 text-rose-400">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {budgetStats.overBudgetCount} estourado(s)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[#a3e635]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Dentro do planejado
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {budgetStats.warningCount > 0
                  ? `${budgetStats.warningCount} em zona de atenção`
                  : 'Limites sob controle'}
              </p>
            </div>
          </div>

          {/* Budgets Grid */}
          {currentBudgets.length === 0 ? (
            <div className="bg-[#0B0F15] border border-[#192230] rounded-2xl p-12 text-center">
              <Target className="w-10 h-10 stroke-1 text-[#a3e635] mx-auto mb-3" />
              <h3 className="text-base font-bold text-white">
                Nenhum orçamento definido para {monthName} de {selectedYear}
              </h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 mb-5">
                Defina tetos de gastos por categoria para acompanhar o ritmo das despesas do mês.
              </p>
              <button
                type="button"
                onClick={onOpenNewBudget}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-[#090D12] bg-[#a3e635] hover:bg-[#90cf2c] rounded-xl transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Definir Primeiro Orçamento</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {currentBudgets.map((b) => {
                const cat = categories.find((c) => c.id === b.category_id);
                const catName = cat?.name || 'Categoria Removida';
                const catColor = cat?.color || '#a3e635';
                const spent = getCategorySpent(b.category_id, b.spent_amount || 0);
                const budgetVal = b.budget_amount || 1;
                const pct = Math.round((spent / budgetVal) * 100);
                const remaining = Math.round((budgetVal - spent) * 100) / 100;
                const isOver = pct >= 100;
                const isWarning = pct >= (b.alert_threshold_percentage || 80) && !isOver;

                return (
                  <div
                    key={b.id}
                    className="bg-[#0B0F15] border border-[#192230] hover:border-[#26354A] rounded-2xl p-5 transition-colors group"
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-3 mb-3.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0"
                          style={{
                            backgroundColor: `${catColor}20`,
                            color: catColor,
                            border: `1px solid ${catColor}40`,
                          }}
                        >
                          {catName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-white truncate">{catName}</h4>
                          <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                            Limite: {formatCurrencyBRL(budgetVal)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={() => onEditBudget(b)}
                          title="Editar Orçamento"
                          className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-[#1A2434] transition-colors cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteBudget(b.id);
                          }}
                          title="Excluir Orçamento"
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Progress */}
                    <div className="space-y-1.5 mb-3.5">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span className="font-semibold text-white">{formatCurrencyBRL(spent)}</span>
                        <span
                          className={`font-bold ${
                            isOver ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-[#a3e635]'
                          }`}
                        >
                          {pct}%
                        </span>
                      </div>
                      <div className="w-full bg-[#192230] h-2 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            isOver ? 'bg-rose-500' : isWarning ? 'bg-amber-400' : 'bg-[#a3e635]'
                          }`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>

                    {/* Footer */}
                    <div className="flex items-center justify-between text-[11px] pt-3 border-t border-[#192230]">
                      <span className="text-slate-400 font-mono tabular-nums">
                        {isOver ? (
                          <span className="text-rose-400 font-semibold">
                            Excedeu em {formatCurrencyBRL(Math.abs(remaining))}
                          </span>
                        ) : (
                          <span>
                            Resta <strong className="text-slate-200">{formatCurrencyBRL(remaining)}</strong>
                          </span>
                        )}
                      </span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        Alerta {b.alert_threshold_percentage || 80}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: METAS & COFRINHOS */}
      {activeTab === 'goals' && (
        <div className="space-y-4">
          {/* Slim 4-Column Summary Strip */}
          <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#192230]">
            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Poupado em Metas
              </span>
              <p className="text-xl font-bold font-mono tabular-nums text-[#a3e635] mt-1">
                {formatCurrencyBRL(goalStats.totalCurrent)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {goalStats.totalCount} meta(s) cadastrada(s)
              </p>
            </div>

            <div className="p-4">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-slate-400">Meta Global</span>
                <span className="font-mono tabular-nums font-bold text-[#a3e635]">
                  {goalStats.overallPct}%
                </span>
              </div>
              <p className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                {formatCurrencyBRL(goalStats.totalTarget)}
              </p>
              <div className="mt-2 w-full bg-[#192230] h-1.5 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#a3e635] transition-all duration-300"
                  style={{ width: `${Math.min(100, goalStats.overallPct)}%` }}
                />
              </div>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Alcançadas
              </span>
              <p className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                {goalStats.completedCount} / {goalStats.totalCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Objetivos 100% concluídos</p>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Falta Economizar
              </span>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-200 mt-1">
                {formatCurrencyBRL(Math.max(0, goalStats.totalTarget - goalStats.totalCurrent))}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Saldo restante global</p>
            </div>
          </div>

          {/* Goals List */}
          {goals.length === 0 ? (
            <div className="bg-[#0B0F15] border border-[#192230] rounded-2xl p-12 text-center">
              <PiggyBank className="w-10 h-10 stroke-1 text-[#a3e635] mx-auto mb-3" />
              <h3 className="text-base font-bold text-white">
                Nenhuma meta de economia cadastrada
              </h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 mb-5">
                Crie cofrinhos para objetivos como reserva de emergência, viagem ou compras planejadas.
              </p>
              <button
                type="button"
                onClick={onOpenNewGoal}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-[#090D12] bg-[#a3e635] hover:bg-[#90cf2c] rounded-xl transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Criar Primeiro Cofrinho</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {goals.map((g) => {
                const current = g.current_amount || 0;
                const target = g.target_amount || 1;
                const pct = Math.min(100, Math.round((current / target) * 100));
                const remaining = Math.max(0, target - current);
                const isCompleted = g.status === 'concluida' || pct >= 100;
                const isPaused = g.status === 'pausada';

                const IconComponent = GOAL_ICON_MAP[g.icon] || PiggyBank;
                const goalColor = g.color || '#a3e635';
                const linkedAccount = accounts.find((a) => a.id === g.account_id);

                let daysRemaining: number | null = null;
                let suggestedMonthly: number | null = null;
                if (g.deadline) {
                  const targetDate = new Date(g.deadline);
                  const now = new Date();
                  const diffTime = targetDate.getTime() - now.getTime();
                  daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                  const monthsRemaining = Math.max(1, Math.ceil(daysRemaining / 30));
                  if (remaining > 0) {
                    suggestedMonthly = Math.round(remaining / monthsRemaining);
                  }
                }

                const isHistoryOpen = expandedGoalHistory === g.id;

                return (
                  <div
                    key={g.id}
                    className="bg-[#0B0F15] border border-[#192230] hover:border-[#26354A] rounded-2xl p-5 transition-colors flex flex-col justify-between group"
                  >
                    <div>
                      {/* Header */}
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: `${goalColor}20`,
                              color: goalColor,
                              border: `1px solid ${goalColor}40`,
                            }}
                          >
                            <IconComponent className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-sm font-bold text-white truncate">{g.title}</h4>
                              {isCompleted && (
                                <span className="text-[11px] font-semibold text-[#a3e635]">
                                  · Concluída
                                </span>
                              )}
                              {isPaused && (
                                <span className="text-[11px] font-semibold text-amber-400">
                                  · Pausada
                                </span>
                              )}
                            </div>
                            {linkedAccount && (
                              <span className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                                <Wallet className="w-3 h-3 shrink-0" />
                                {linkedAccount.name}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={() => onEditGoal(g)}
                            title="Editar Meta"
                            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-[#1A2434] transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteGoal(g.id);
                            }}
                            title="Excluir Meta"
                            className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {g.description && (
                        <p className="text-xs text-slate-400 mb-3 line-clamp-2">{g.description}</p>
                      )}

                      {/* Progress directly on card (no nested box) */}
                      <div className="py-3 border-t border-[#192230] space-y-2">
                        <div className="flex items-baseline justify-between font-mono tabular-nums text-xs">
                          <div>
                            <span className="text-slate-500 text-[10px] uppercase tracking-wider block">
                              Acumulado
                            </span>
                            <span className="text-base font-bold text-white">
                              {formatCurrencyBRL(current)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-slate-500 text-[10px] uppercase tracking-wider block">
                              Meta
                            </span>
                            <span className="font-semibold text-slate-300">
                              {formatCurrencyBRL(target)}
                            </span>
                          </div>
                        </div>

                        <div className="w-full bg-[#192230] h-2 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              backgroundColor: goalColor,
                              width: `${pct}%`,
                            }}
                          />
                        </div>

                        <div className="flex justify-between items-center text-[11px] text-slate-400 font-mono tabular-nums">
                          <span>{pct}% concluído</span>
                          {remaining > 0 ? (
                            <span>Faltam {formatCurrencyBRL(remaining)}</span>
                          ) : (
                            <span className="text-[#a3e635] font-bold">100% Conquistado</span>
                          )}
                        </div>
                      </div>

                      {/* Deadline & Suggested Contribution */}
                      {(g.deadline || (suggestedMonthly !== null && remaining > 0)) && (
                        <div className="py-2.5 border-t border-[#192230] space-y-1 text-[11px]">
                          {g.deadline && (
                            <div className="flex items-center justify-between text-slate-400">
                              <span className="flex items-center gap-1.5 font-mono tabular-nums">
                                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                                Prazo: {g.deadline.split('-').reverse().join('/')}
                              </span>
                              {daysRemaining !== null && (
                                <span
                                  className={`font-semibold font-mono tabular-nums ${
                                    daysRemaining < 0
                                      ? 'text-rose-400'
                                      : daysRemaining < 30
                                      ? 'text-amber-400'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {daysRemaining < 0 ? 'Venceu' : `${daysRemaining} dias`}
                                </span>
                              )}
                            </div>
                          )}

                          {suggestedMonthly !== null && remaining > 0 && (
                            <div className="flex items-center justify-between text-[#a3e635]">
                              <span>Sugestão mensal:</span>
                              <span className="font-mono tabular-nums font-bold">
                                ~{formatCurrencyBRL(suggestedMonthly)}/mês
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Contributions History Toggle */}
                      {g.contributions && g.contributions.length > 0 && (
                        <div className="py-2 border-t border-[#192230]">
                          <button
                            type="button"
                            onClick={() => setExpandedGoalHistory(isHistoryOpen ? null : g.id)}
                            className="w-full flex items-center justify-between py-1 text-[11px] text-slate-400 hover:text-white transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5">
                              <History className="w-3 h-3 text-slate-400" />
                              Histórico de aportes ({g.contributions.length})
                            </span>
                            <ChevronRight
                              className={`w-3.5 h-3.5 transition-transform ${
                                isHistoryOpen ? 'rotate-90' : ''
                              }`}
                            />
                          </button>

                          {isHistoryOpen && (
                            <div className="mt-1.5 max-h-36 overflow-y-auto divide-y divide-[#192230] text-[11px]">
                              {g.contributions.map((c) => (
                                <div key={c.id} className="flex items-center justify-between py-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {c.type === 'aporte' ? (
                                      <ArrowDownRight className="w-3 h-3 text-[#a3e635] shrink-0" />
                                    ) : (
                                      <ArrowUpRight className="w-3 h-3 text-rose-400 shrink-0" />
                                    )}
                                    <span className="text-slate-300 truncate">
                                      {c.notes || (c.type === 'aporte' ? 'Aporte' : 'Resgate')}
                                    </span>
                                  </div>
                                  <span
                                    className={`font-mono tabular-nums font-bold shrink-0 ${
                                      c.type === 'aporte' ? 'text-[#a3e635]' : 'text-rose-400'
                                    }`}
                                  >
                                    {c.type === 'aporte' ? '+' : '-'} {formatCurrencyBRL(c.amount)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[#192230]">
                      <button
                        type="button"
                        onClick={() => onOpenContribution(g)}
                        className="py-2 px-3 text-xs font-bold text-[#090D12] bg-[#a3e635] hover:bg-[#90cf2c] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ArrowDownRight className="w-3.5 h-3.5" />
                        <span>+ Aporte</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenContribution(g)}
                        className="py-2 px-3 text-xs font-semibold text-slate-300 hover:text-white bg-[#121822] hover:bg-[#192230] border border-[#233144] rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        <span>- Resgate</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
