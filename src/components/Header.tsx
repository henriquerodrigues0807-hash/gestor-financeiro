import React from 'react';
import {
  Menu,
  Plus,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  Sparkles,
} from 'lucide-react';
import { NavTab } from './Sidebar';

interface HeaderProps {
  activeTab: NavTab;
  selectedMonth: number;
  selectedYear: number;
  setSelectedMonth: (month: number) => void;
  setSelectedYear: (year: number) => void;
  onOpenNewTransaction: () => void;
  onOpenNewPayable: () => void;
  onOpenGeminiChat?: () => void;
  setMobileOpen: (open: boolean) => void;
}

const MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  selectedMonth,
  selectedYear,
  setSelectedMonth,
  setSelectedYear,
  onOpenNewTransaction,
  onOpenNewPayable,
  onOpenGeminiChat,
  setMobileOpen,
}) => {
  const getTabTitle = (tab: NavTab) => {
    switch (tab) {
      case 'dashboard': return 'Visão Geral';
      case 'transactions': return 'Movimentações';
      case 'accounts': return 'Contas & Carteiras';
      case 'payables': return 'Contas a Pagar';
      case 'categories': return 'Categorias';
      case 'budgets': return 'Orçamentos & Metas';
      case 'reports': return 'Relatórios & PDF';
      case 'mcp': return 'Servidor MCP';
      default: return 'Painel';
    }
  };

  const now = new Date();
  const isCurrentMonth = selectedMonth === now.getMonth() + 1 && selectedYear === now.getFullYear();

  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear(selectedYear - 1);
    } else {
      setSelectedMonth(selectedMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear(selectedYear + 1);
    } else {
      setSelectedMonth(selectedMonth + 1);
    }
  };

  const handleCurrentMonth = () => {
    const today = new Date();
    setSelectedMonth(today.getMonth() + 1);
    setSelectedYear(today.getFullYear());
  };

  return (
    <header className="sticky top-0 z-30 bg-[#080C10]/90 backdrop-blur-md border-b border-[#192230] px-4 lg:px-8 py-3 flex items-center justify-between gap-4 no-print">
      {/* Zone 1: Page Context */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="lg:hidden p-2 rounded-lg bg-[#101620] border border-[#1E293B] text-slate-300 hover:text-white shrink-0"
          aria-label="Abrir menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="min-w-0">
          <nav className="hidden sm:flex items-center text-[11px] text-slate-400 gap-1.5 whitespace-nowrap">
            <span>Gestor Financeiro</span>
            <span aria-hidden="true">/</span>
            <span className="text-slate-200 font-medium">{getTabTitle(activeTab)}</span>
          </nav>
          <h2 className="text-base lg:text-lg font-bold text-white tracking-tight truncate whitespace-nowrap">
            {getTabTitle(activeTab)}
          </h2>
        </div>
      </div>

      {/* Zone 2: Global Period Navigator */}
      <div className="flex items-center bg-[#0D131C] border border-[#1E293B] rounded-xl p-1 shrink-0">
        <button
          type="button"
          onClick={handlePrevMonth}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#182230] transition-colors cursor-pointer"
          title="Mês anterior"
          aria-label="Mês anterior"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="px-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200 whitespace-nowrap tabular-nums">
          <Calendar className="w-3.5 h-3.5 text-[#a3e635] shrink-0" />
          <span>{MONTHS_NAMES[selectedMonth - 1]} {selectedYear}</span>
        </div>

        <button
          type="button"
          onClick={handleNextMonth}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#182230] transition-colors cursor-pointer"
          title="Próximo mês"
          aria-label="Próximo mês"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        {!isCurrentMonth && (
          <button
            type="button"
            onClick={handleCurrentMonth}
            className="ml-1 text-[11px] font-medium px-2 py-1 rounded-md bg-[#16202E] text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Hoje
          </button>
        )}
      </div>

      {/* Zone 3: Focused Quick Actions */}
      <div className="flex items-center gap-2 shrink-0">
        {onOpenGeminiChat && (
          <button
            type="button"
            onClick={onOpenGeminiChat}
            className="hidden md:flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202E] text-slate-200 hover:text-[#a3e635] border border-[#1E293B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Consultor Gemini IA (Tecla B)"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#a3e635]" />
            <span>Gemini IA</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenNewPayable}
          className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#101620] hover:bg-[#16202E] text-slate-200 border border-[#1E293B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Nova Conta a Pagar (Tecla P)"
        >
          <CalendarClock className="w-3.5 h-3.5 text-amber-400" />
          <span>Conta a Pagar</span>
        </button>

        <button
          type="button"
          onClick={onOpenNewTransaction}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Nova Movimentação (Tecla N)"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span className="hidden sm:inline">Nova Movimentação</span>
          <span className="sm:hidden">Novo</span>
        </button>
      </div>
    </header>
  );
};
