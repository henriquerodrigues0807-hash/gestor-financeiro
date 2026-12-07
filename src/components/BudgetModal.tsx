import React, { useState, useEffect } from 'react';
import { X, Target, DollarSign, AlertTriangle, Layers } from 'lucide-react';
import { Category, CategoryBudget } from '../types/financial';

interface BudgetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (budget: {
    id?: string;
    category_id: string;
    month: number;
    year: number;
    budget_amount: number;
    alert_threshold_percentage?: number;
  }) => Promise<void>;
  editingBudget: CategoryBudget | null;
  categories: Category[];
  currentMonth: number;
  currentYear: number;
}

export const BudgetModal: React.FC<BudgetModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingBudget,
  categories,
  currentMonth,
  currentYear,
}) => {
  const [categoryId, setCategoryId] = useState('');
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentYear);
  const [amountStr, setAmountStr] = useState('');
  const [threshold, setThreshold] = useState(80);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expenseCategories = categories.filter((c) => c.type === 'despesa' && !c.deleted_at);

  useEffect(() => {
    if (editingBudget) {
      setCategoryId(editingBudget.category_id);
      setMonth(editingBudget.month);
      setYear(editingBudget.year);
      setAmountStr(editingBudget.budget_amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
      setThreshold(editingBudget.alert_threshold_percentage || 80);
    } else {
      setCategoryId(expenseCategories[0]?.id || '');
      setMonth(currentMonth);
      setYear(currentYear);
      setAmountStr('');
      setThreshold(80);
    }
    setError(null);
  }, [editingBudget, isOpen, currentMonth, currentYear, categories]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!categoryId) {
      setError('Selecione uma categoria de despesa.');
      return;
    }

    const cleanNum = parseFloat(amountStr.replace(/\./g, '').replace(',', '.'));
    if (isNaN(cleanNum) || cleanNum <= 0) {
      setError('Informe um valor de orçamento válido maior que zero.');
      return;
    }

    try {
      setIsSubmitting(true);
      await onSave({
        id: editingBudget?.id,
        category_id: categoryId,
        month,
        year,
        budget_amount: cleanNum,
        alert_threshold_percentage: threshold,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao salvar orçamento.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#101620] border border-[#1E293B] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between bg-[#0B0F17]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#84cc16]/10 border border-[#84cc16]/20 flex items-center justify-center text-[#a3e635]">
              <Target className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">
                {editingBudget ? 'Editar Orçamento' : 'Novo Orçamento de Gastos'}
              </h2>
              <p className="text-xs text-slate-400">
                Defina o teto mensal para controlar despesas por categoria
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-[#1E293B] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Categoria */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Categoria de Despesa *
            </label>
            <div className="relative">
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors appearance-none"
              >
                {expenseCategories.length === 0 ? (
                  <option value="">Nenhuma categoria de despesa encontrada</option>
                ) : (
                  expenseCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
              <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                <Layers className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* Mês e Ano */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Mês de Referência
              </label>
              <select
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              >
                {[
                  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
                ].map((name, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Ano
              </label>
              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              >
                {[2024, 2025, 2026, 2027].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Valor do Orçamento */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Limite Máximo Mensal (R$) *
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm font-semibold">
                R$
              </span>
              <input
                type="text"
                placeholder="0,00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl pl-11 pr-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#84cc16] transition-colors"
                autoFocus
              />
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Ex: 1.200,00 para fixar teto de R$ 1.200,00 no mês.
            </p>
          </div>

          {/* Limiar de Alerta */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-300">
                Alerta Amarelo de Atenção
              </label>
              <span className="text-xs font-bold text-[#a3e635] font-mono">
                {threshold}%
              </span>
            </div>
            <input
              type="range"
              min="50"
              max="95"
              step="5"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full accent-[#84cc16] cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
              <span>50%</span>
              <span>70%</span>
              <span>80% (Padrão)</span>
              <span>95%</span>
            </div>
          </div>

          {/* Ações */}
          <div className="pt-2 flex items-center justify-end gap-3 border-t border-[#1E293B]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white hover:bg-[#1E293B] rounded-xl transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 text-xs font-bold text-[#0B0F15] bg-gradient-to-r from-[#84cc16] to-[#a3e635] hover:opacity-95 rounded-xl shadow-lg shadow-[#84cc16]/20 transition-all flex items-center gap-2"
            >
              {isSubmitting ? (
                <span>Salvando...</span>
              ) : (
                <>
                  <Target className="w-4 h-4" />
                  <span>{editingBudget ? 'Atualizar Orçamento' : 'Criar Orçamento'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
