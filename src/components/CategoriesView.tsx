import React, { useState } from 'react';
import {
  Plus,
  Trash2,
  Edit2,
  TrendingDown,
  TrendingUp,
  Tag,
} from 'lucide-react';
import { Category, TransactionType } from '../types/financial';

interface CategoriesViewProps {
  categories: Category[];
  onOpenNewCategory: (type?: TransactionType) => void;
  onEditCategory: (category: Category) => void;
  onDeleteCategory: (id: string) => Promise<void>;
}

export const CategoriesView: React.FC<CategoriesViewProps> = ({
  categories,
  onOpenNewCategory,
  onEditCategory,
  onDeleteCategory,
}) => {
  const [activeTab, setActiveTab] = useState<TransactionType>('despesa');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const expenseCategories = categories.filter(c => !c.deleted_at && c.type === 'despesa');
  const incomeCategories = categories.filter(c => !c.deleted_at && c.type === 'receita');

  const currentList = activeTab === 'despesa' ? expenseCategories : incomeCategories;

  const confirmDelete = async () => {
    if (!deletingId) return;
    setIsDeleting(true);
    try {
      await onDeleteCategory(deletingId);
      setDeletingId(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Unified 1-Row Toolbar */}
      <div className="p-3.5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-[#121822] p-1 rounded-xl border border-[#1E293B]">
          <button
            type="button"
            onClick={() => setActiveTab('despesa')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'despesa'
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingDown className="w-3.5 h-3.5" />
            <span>Despesas</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">({expenseCategories.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('receita')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'receita'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Receitas</span>
            <span className="font-mono tabular-nums text-[11px] opacity-80">({incomeCategories.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onOpenNewCategory(activeTab)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/15 transition-transform active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>Nova Categoria</span>
        </button>
      </div>

      {/* Categories Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
        {currentList.map((cat) => (
          <div
            key={cat.id}
            className="p-4 rounded-xl bg-[#0B0F15] border border-[#192230] hover:border-[#28384D] transition-colors flex items-center justify-between gap-3 group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{
                  backgroundColor: `${cat.color}20`,
                  border: `1px solid ${cat.color}45`,
                }}
              >
                <Tag className="w-4 h-4" style={{ color: cat.color }} />
              </span>

              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">{cat.name}</p>
                <p className="text-[11px] text-slate-500">
                  {cat.is_system ? 'Padrão do sistema' : 'Personalizada'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={() => onEditCategory(cat)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#16202E] transition-colors cursor-pointer"
                title="Editar categoria"
                aria-label={`Editar ${cat.name}`}
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setDeletingId(cat.id)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                title="Excluir categoria"
                aria-label={`Excluir ${cat.name}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Confirmation Modal */}
      {deletingId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-white">Excluir Categoria</h4>
            <p className="text-xs text-slate-300">
              Tem certeza que deseja excluir esta categoria? As movimentações existentes vinculadas a ela não serão apagadas, apenas desvinculadas da categoria.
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
