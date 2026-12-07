import React, { useState, useEffect } from 'react';
import { X, ArrowDownRight, ArrowUpRight, AlertTriangle, CheckCircle2, Wallet, Calendar } from 'lucide-react';
import { FinancialAccount, FinancialGoal } from '../types/financial';

interface GoalContributionModalProps {
  isOpen: boolean;
  onClose: () => void;
  goal: FinancialGoal | null;
  accounts: FinancialAccount[];
  onContribute: (
    goalId: string,
    data: {
      type: 'aporte' | 'resgate';
      amount: number;
      date?: string;
      notes?: string;
      account_id?: string;
    }
  ) => Promise<void>;
}

export const GoalContributionModal: React.FC<GoalContributionModalProps> = ({
  isOpen,
  onClose,
  goal,
  accounts,
  onContribute,
}) => {
  const [type, setType] = useState<'aporte' | 'resgate'>('aporte');
  const [amountStr, setAmountStr] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [notes, setNotes] = useState('');
  const [accountId, setAccountId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (goal) {
      setType('aporte');
      setAmountStr('');
      setDate(new Date().toISOString().split('T')[0]);
      setNotes('');
      const firstActive = accounts.find(a => a.is_active && !a.deleted_at);
      setAccountId(goal.account_id || firstActive?.id || accounts[0]?.id || '');
    }
    setError(null);
  }, [goal, isOpen, accounts]);

  if (!isOpen || !goal) return null;

  const current = goal.current_amount || 0;
  const target = goal.target_amount || 1;
  const numAmount = parseFloat(amountStr.replace(/\./g, '').replace(',', '.')) || 0;

  const simulatedBalance = type === 'aporte' ? current + numAmount : Math.max(0, current - numAmount);
  const simulatedPct = Math.min(100, Math.round((simulatedBalance / target) * 100));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (numAmount <= 0) {
      setError('Informe um valor válido maior que zero.');
      return;
    }

    if (type === 'resgate' && numAmount > current) {
      setError(`O valor de resgate não pode exceder o saldo atual acumulado (${current.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`);
      return;
    }

    try {
      setIsSubmitting(true);
      await onContribute(goal.id, {
        type,
        amount: numAmount,
        date: date || new Date().toISOString().split('T')[0],
        notes: notes.trim() || undefined,
        account_id: accountId || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao registrar movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#101620] border border-[#1E293B] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between bg-[#0B0F17]">
          <div>
            <span className="text-[11px] font-semibold text-[#84cc16] uppercase tracking-wider">
              {goal.title}
            </span>
            <h2 className="text-base font-bold text-white tracking-tight">
              Aporte ou Resgate
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-[#1E293B] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Current status pill */}
        <div className="px-6 py-3 bg-[#131B26] border-b border-[#1E293B] flex items-center justify-between text-xs">
          <span className="text-slate-400">Saldo atual da meta:</span>
          <span className="font-mono font-bold text-white">
            {current.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}{' '}
            <span className="text-slate-400 font-normal">
              de {target.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
            </span>
          </span>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Operation Selector */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-[#16202E] rounded-xl border border-[#26354A]">
            <button
              type="button"
              onClick={() => setType('aporte')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-bold transition-all ${
                type === 'aporte'
                  ? 'bg-[#84cc16] text-[#0B0F15] shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ArrowDownRight className="w-4 h-4" />
              <span>Aporte (+ Guardar)</span>
            </button>
            <button
              type="button"
              onClick={() => setType('resgate')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-bold transition-all ${
                type === 'resgate'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Resgate (- Retirar)</span>
            </button>
          </div>

          {/* Valor */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Valor do {type === 'aporte' ? 'Aporte' : 'Resgate'} (R$) *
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
          </div>

          {/* Projection Preview */}
          {numAmount > 0 && (
            <div className="p-3 bg-[#16202E]/60 border border-[#26354A] rounded-xl space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-400">
                <span>Novo saldo após confirmação:</span>
                <span className="font-mono font-bold text-white">
                  {simulatedBalance.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Progresso para a meta:</span>
                <span className="font-mono font-bold text-[#a3e635]">
                  {simulatedPct}%
                </span>
              </div>
              <div className="w-full bg-[#0B0F15] h-2 rounded-full overflow-hidden mt-1">
                <div
                  className="h-full bg-gradient-to-r from-[#84cc16] to-[#a3e635] transition-all duration-300"
                  style={{ width: `${simulatedPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Data e Conta */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Data
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Conta de Origem/Destino
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              >
                <option value="">Nenhuma / Manual</option>
                {accounts.filter((a) => !a.deleted_at && a.is_active).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Descrição / Motivo */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observação / Descrição (Opcional)
            </label>
            <input
              type="text"
              placeholder={type === 'aporte' ? 'Ex: Sobra do salário, comissão...' : 'Ex: Pagamento parcial da viagem...'}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#84cc16] transition-colors"
            />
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
              className={`px-5 py-2.5 text-xs font-bold rounded-xl shadow-lg transition-all flex items-center gap-2 ${
                type === 'aporte'
                  ? 'text-[#0B0F15] bg-gradient-to-r from-[#84cc16] to-[#a3e635] shadow-[#84cc16]/20'
                  : 'text-white bg-rose-600 hover:bg-rose-500 shadow-rose-900/30'
              }`}
            >
              {isSubmitting ? (
                <span>Salvando...</span>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirmar {type === 'aporte' ? 'Aporte' : 'Resgate'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
