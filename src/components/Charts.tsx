import React, { useState } from 'react';
import { CategorySummaryItem } from '../types/financial';
import { formatCurrencyBRL } from '../utils/financialCalculations';

interface DonutCategoryChartProps {
  items: CategorySummaryItem[];
  totalAmount: number;
}

export const DonutCategoryChart: React.FC<DonutCategoryChartProps> = ({ items, totalAmount }) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (items.length === 0 || totalAmount === 0) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-center p-6 text-slate-500">
        <p className="text-xs font-medium text-slate-400">Nenhuma despesa realizada neste mês.</p>
        <p className="text-[11px] text-slate-500 mt-1">Registre movimentações para visualizar a distribuição.</p>
      </div>
    );
  }

  const size = 180;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let accumulatedPercent = 0;

  const activeItem = hoveredIndex !== null ? items[hoveredIndex] : null;

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
      {/* SVG Donut Ring */}
      <div className="relative w-44 h-44 flex-shrink-0 flex items-center justify-center">
        <svg width={size} height={size} className="transform -rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke="#192230"
            strokeWidth={strokeWidth}
          />

          {items.map((item, index) => {
            const strokeDasharray = `${(item.percentage / 100) * circumference} ${circumference}`;
            const strokeDashoffset = -((accumulatedPercent / 100) * circumference);
            accumulatedPercent += item.percentage;

            const isHovered = hoveredIndex === index;

            return (
              <circle
                key={item.categoryId || index}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="transparent"
                stroke={item.color || '#3B82F6'}
                strokeWidth={isHovered ? strokeWidth + 4 : strokeWidth}
                strokeDasharray={strokeDasharray}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                className="transition-all duration-200 cursor-pointer"
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
              />
            );
          })}
        </svg>

        {/* Center label */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-4">
          <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[110px]">
            {activeItem ? activeItem.categoryName : 'Total Despesas'}
          </span>
          <span className="text-sm font-bold text-white font-mono tabular-nums tracking-tight mt-0.5">
            {activeItem ? formatCurrencyBRL(activeItem.totalAmount) : formatCurrencyBRL(totalAmount)}
          </span>
          <span className="text-[11px] text-[#a3e635] font-mono tabular-nums font-semibold">
            {activeItem ? `${activeItem.percentage}%` : `${items.length} cat.`}
          </span>
        </div>
      </div>

      {/* Legend Column */}
      <div className="flex-1 w-full divide-y divide-[#161F2C] overflow-y-auto max-h-48 pr-1">
        {items.slice(0, 6).map((item, index) => {
          const isHovered = hoveredIndex === index;
          return (
            <div
              key={item.categoryId || index}
              onMouseEnter={() => setHoveredIndex(index)}
              onMouseLeave={() => setHoveredIndex(null)}
              className={`px-2 py-2 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                isHovered ? 'bg-[#141C28]' : 'hover:bg-[#101620]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: item.color || '#3B82F6' }}
                />
                <span className="text-slate-200 font-medium truncate">{item.categoryName}</span>
              </div>
              <div className="text-right flex-shrink-0 ml-3 font-mono tabular-nums">
                <span className="font-semibold text-white">{formatCurrencyBRL(item.totalAmount)}</span>
                <span className="text-[11px] text-slate-400 ml-2">{item.percentage}%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface CashflowSparklineProps {
  monthlyRevenue: number;
  monthlyExpense: number;
  monthlyResult: number;
}

export const CashflowSparkline: React.FC<CashflowSparklineProps> = ({
  monthlyRevenue,
  monthlyExpense,
  monthlyResult,
}) => {
  const maxVal = Math.max(monthlyRevenue, monthlyExpense, 1);
  const revPercent = Math.min(Math.round((monthlyRevenue / maxVal) * 100), 100);
  const expPercent = Math.min(Math.round((monthlyExpense / maxVal) * 100), 100);

  return (
    <div className="space-y-4">
      <div className="space-y-3.5">
        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-slate-300 font-medium">Receitas Realizadas</span>
            <span className="font-bold text-emerald-400 font-mono tabular-nums">
              {formatCurrencyBRL(monthlyRevenue)}
            </span>
          </div>
          <div className="w-full h-2 bg-[#141C27] rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-300"
              style={{ width: `${revPercent}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-slate-300 font-medium">Despesas Realizadas</span>
            <span className="font-bold text-rose-400 font-mono tabular-nums">
              {formatCurrencyBRL(monthlyExpense)}
            </span>
          </div>
          <div className="w-full h-2 bg-[#141C27] rounded-full overflow-hidden">
            <div
              className="h-full bg-rose-500 rounded-full transition-all duration-300"
              style={{ width: `${expPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Net Result Row (hairline separated, no nested box or pill) */}
      <div className="pt-3 border-t border-[#192230] flex items-center justify-between">
        <div>
          <p className="text-[11px] text-slate-400">Resultado Líquido</p>
          <p
            className={`text-base font-bold font-mono tabular-nums ${
              monthlyResult >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(monthlyResult)}
          </p>
        </div>
        <span
          className={`text-xs font-semibold ${
            monthlyResult >= 0 ? 'text-emerald-400' : 'text-rose-400'
          }`}
        >
          {monthlyResult >= 0 ? 'Superávit' : 'Déficit'}
        </span>
      </div>
    </div>
  );
};
