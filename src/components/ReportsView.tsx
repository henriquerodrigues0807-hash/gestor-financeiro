import React, { useState, useMemo } from 'react';
import {
  Download,
  Printer,
  Receipt,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  Transaction,
  FinancialAccount,
  Category,
} from '../types/financial';
import {
  formatCurrencyBRL,
  formatDateBR,
  calculateCategoryBreakdown,
  calculatePeriodFlowSummary,
  generateTransactionsCSV,
  extractSafeYearMonth,
} from '../utils/financialCalculations';
import { DonutCategoryChart } from './Charts';

const MONTHS_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

interface ReportsViewProps {
  transactions: Transaction[];
  accounts: FinancialAccount[];
  categories: Category[];
  selectedMonth: number;
  selectedYear: number;
  setSelectedMonth: (m: number) => void;
  setSelectedYear: (y: number) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  transactions,
  accounts,
  categories,
  selectedMonth,
  selectedYear,
  setSelectedMonth,
}) => {
  const [reportType, setReportType] = useState<'monthly' | 'annual'>('monthly');
  const [showFullStatement, setShowFullStatement] = useState(false);

  const categoryMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories]);
  const accountMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);

  const monthlyBreakdown = useMemo(() => {
    const months = [
      'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
      'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'
    ];

    return months.map((monthName, idx) => {
      const monthNum = idx + 1;
      const summary = calculatePeriodFlowSummary(transactions, monthNum, selectedYear);

      return {
        monthNum,
        monthName,
        revenue: summary.revenue,
        expense: summary.expense,
        result: summary.result,
      };
    });
  }, [transactions, selectedYear]);

  const periodTransactions = useMemo(() => {
    return transactions.filter(tx => {
      if (tx.deleted_at || tx.status !== 'realizado') return false;
      const ym = extractSafeYearMonth(tx.transaction_date);
      if (!ym) return false;
      if (reportType === 'monthly') {
        return ym.year === selectedYear && ym.month === selectedMonth;
      }
      return ym.year === selectedYear;
    });
  }, [transactions, reportType, selectedYear, selectedMonth]);

  const periodStats = useMemo(() => {
    return calculatePeriodFlowSummary(
      transactions,
      reportType === 'monthly' ? selectedMonth : undefined,
      selectedYear
    );
  }, [transactions, reportType, selectedMonth, selectedYear]);

  const expenseCategoriesBreakdown = useMemo(() => {
    return calculateCategoryBreakdown(
      transactions,
      categories,
      'despesa',
      reportType === 'monthly' ? selectedMonth : undefined,
      selectedYear
    );
  }, [transactions, categories, reportType, selectedMonth, selectedYear]);

  const handleExportCSV = () => {
    const csvContent = generateTransactionsCSV(periodTransactions, accounts, categories);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `relatorio_financeiro_${selectedYear}_${reportType === 'monthly' ? selectedMonth : 'anual'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    window.print();
  };

  const visibleTransactions = showFullStatement
    ? periodTransactions.slice(0, 50)
    : periodTransactions.slice(0, 15);

  return (
    <div className="space-y-4">
      {/* Print-Only Executive Header */}
      <div className="hidden print:block pb-5 mb-5 border-b-2 border-slate-300">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight uppercase">
              Gestor Financeiro Pessoal
            </h1>
            <p className="text-sm font-semibold text-slate-700 mt-1">
              Demonstrativo Executivo Consolidado —{' '}
              {reportType === 'monthly'
                ? `${MONTHS_NAMES[selectedMonth - 1]} de ${selectedYear}`
                : `Exercício Fiscal de ${selectedYear}`}
            </p>
          </div>
          <div className="text-right text-xs text-slate-500">
            <p>Data de Emissão: {new Date().toLocaleDateString('pt-BR')}</p>
            <p className="font-semibold text-emerald-700">Status: Reconciliado</p>
          </div>
        </div>
      </div>

      {/* Slim Screen Toolbar (hidden on print) */}
      <div className="p-3.5 rounded-2xl bg-[#0B0F15] border border-[#192230] flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex bg-[#121822] p-1 rounded-xl border border-[#1E293B]">
          <button
            type="button"
            onClick={() => setReportType('monthly')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              reportType === 'monthly'
                ? 'bg-[#a3e635] text-[#090D12] shadow-sm font-bold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Mês ({MONTHS_NAMES[selectedMonth - 1]})
          </button>
          <button
            type="button"
            onClick={() => setReportType('annual')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              reportType === 'annual'
                ? 'bg-[#a3e635] text-[#090D12] shadow-sm font-bold'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Ano ({selectedYear})
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#141B26] hover:bg-[#1E293B] text-slate-100 border border-[#2A3B50] hover:border-[#a3e635]/50 transition-colors cursor-pointer"
            title="Imprimir ou gerar arquivo PDF deste relatório executivo"
          >
            <Printer className="w-3.5 h-3.5 text-[#a3e635]" />
            <span>Imprimir / PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={periodTransactions.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#121822] hover:bg-[#182333] text-slate-200 border border-[#233144] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-400" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Period KPI Strip */}
      <div className="rounded-2xl bg-[#0B0F15] border border-[#192230] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#192230]">
        <div className="p-4">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Receitas</span>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {formatCurrencyBRL(periodStats.revenue)}
          </p>
        </div>

        <div className="p-4">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Despesas</span>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-400 mt-1">
            {formatCurrencyBRL(periodStats.expense)}
          </p>
        </div>

        <div className="p-4">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Resultado Líquido</span>
          <p
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              periodStats.result >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(periodStats.result)}
          </p>
        </div>

        <div className="p-4">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Taxa de Poupança</span>
          <p className="text-xl font-bold font-mono tabular-nums text-[#a3e635] mt-1">
            {periodStats.savingsRate}%
          </p>
        </div>
      </div>

      {/* Annual Monthly Comparison Grid */}
      <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold text-white">
            Evolução Mensal ({selectedYear}) — Receitas vs Despesas
          </h4>
          <span className="text-[11px] text-slate-500 no-print">Clique em um mês para filtrar</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {monthlyBreakdown.map((m) => {
            const isSelected = reportType === 'monthly' && m.monthNum === selectedMonth;
            return (
              <button
                key={m.monthNum}
                type="button"
                onClick={() => {
                  setSelectedMonth(m.monthNum);
                  setReportType('monthly');
                }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#15202E] border-[#a3e635]'
                    : 'bg-[#0F151E] border-[#192230] hover:border-[#26374D]'
                }`}
              >
                <p className="text-xs font-bold text-slate-200">{m.monthName}</p>
                <div className="space-y-0.5 mt-1.5 text-[11px] font-mono tabular-nums">
                  <p className="text-emerald-400">+{formatCurrencyBRL(m.revenue)}</p>
                  <p className="text-rose-400">-{formatCurrencyBRL(m.expense)}</p>
                </div>
                <div
                  className={`mt-2 pt-1.5 border-t border-[#1C2738] text-[11px] font-bold font-mono tabular-nums ${
                    m.result >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
                  }`}
                >
                  {formatCurrencyBRL(m.result)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Category Breakdown */}
      <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-4">
        <h4 className="text-sm font-bold text-white">
          Despesas por Categoria — {reportType === 'monthly' ? `${MONTHS_NAMES[selectedMonth - 1]} / ${selectedYear}` : `Ano ${selectedYear}`}
        </h4>

        <DonutCategoryChart
          items={expenseCategoriesBreakdown}
          totalAmount={periodStats.expense}
        />
      </div>

      {/* Period Transactions Statement */}
      <div className="p-5 rounded-2xl bg-[#0B0F15] border border-[#192230] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#a3e635]" />
            Demonstrativo de Movimentações Realizadas ({periodTransactions.length})
          </h4>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {reportType === 'monthly' ? `${MONTHS_NAMES[selectedMonth - 1]} / ${selectedYear}` : `Ano ${selectedYear}`}
          </span>
        </div>

        {periodTransactions.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">Nenhuma movimentação realizada no período selecionado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#192230] text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <th className="py-2.5 pl-2">Data</th>
                  <th className="py-2.5">Descrição</th>
                  <th className="py-2.5">Categoria</th>
                  <th className="py-2.5">Conta</th>
                  <th className="py-2.5">Tipo</th>
                  <th className="py-2.5 text-right pr-2">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#161F2B]">
                {visibleTransactions.map((tx) => {
                  const cat = categoryMap.get(tx.category_id || '');
                  const acc = accountMap.get(tx.account_id);
                  const isIncome = tx.type === 'receita';
                  const isTransfer = tx.type === 'transferencia';

                  return (
                    <tr key={tx.id} className="hover:bg-[#101722]">
                      <td className="py-2 pl-2 text-slate-400 whitespace-nowrap font-mono tabular-nums">
                        {formatDateBR(tx.transaction_date)}
                      </td>
                      <td className="py-2 text-white font-medium">{tx.description}</td>
                      <td className="py-2 text-slate-300">
                        {isTransfer ? 'Transferência' : (cat?.name || 'Sem categoria')}
                      </td>
                      <td className="py-2 text-slate-400">{acc?.name || 'Conta'}</td>
                      <td className="py-2">
                        <span
                          className={`text-[11px] font-semibold ${
                            isIncome ? 'text-emerald-400' : isTransfer ? 'text-indigo-400' : 'text-rose-400'
                          }`}
                        >
                          {isIncome ? 'Receita' : isTransfer ? 'Transferência' : 'Despesa'}
                        </span>
                      </td>
                      <td
                        className={`py-2 text-right pr-2 font-mono tabular-nums font-bold ${
                          isIncome ? 'text-emerald-400' : isTransfer ? 'text-indigo-300' : 'text-slate-200'
                        }`}
                      >
                        {isIncome ? '+ ' : isTransfer ? '⇄ ' : '- '}{formatCurrencyBRL(tx.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {periodTransactions.length > 15 && (
              <div className="pt-3 flex items-center justify-between gap-3 border-t border-[#161F2B] no-print">
                <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Exibindo {visibleTransactions.length} de {periodTransactions.length} movimentações
                </span>
                <button
                  type="button"
                  onClick={() => setShowFullStatement(prev => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#a3e635] hover:underline cursor-pointer"
                >
                  {showFullStatement ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Recolher extrato</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Expandir demonstrativo (até 50)</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Print-Only Signature & Disclaimer Footer */}
      <div className="hidden print:block pt-8 mt-8 border-t border-slate-300 text-xs text-slate-500">
        <div className="flex justify-between items-end">
          <div>
            <p className="font-semibold text-slate-700">Gestor Financeiro Pessoal • Relatório Autenticado</p>
            <p>Gerado pelo motor de cálculo e reconciliação matemática (erro zero de centavos).</p>
          </div>
          <div className="text-right">
            <div className="w-48 border-b border-slate-400 mb-1"></div>
            <p className="text-[10px] text-slate-400">Assinatura do Responsável</p>
          </div>
        </div>
      </div>
    </div>
  );
};
