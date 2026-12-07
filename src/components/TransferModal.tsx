import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ArrowRightLeft,
  ArrowRight,
  Wallet,
  Calendar,
  AlertCircle,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { FinancialAccount, Transaction, Parcela } from '../types/financial';
import {
  parseCurrencyInput,
  formatCurrencyBRL,
  calculateAccountBalance
} from '../utils/financialCalculations';

interface TransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  accounts: FinancialAccount[];
  allTransactions: Transaction[];
  parcelas?: Parcela[];
  initialSourceAccountId?: string;
}

export const TransferModal: React.FC<TransferModalProps> = ({
  isOpen,
  onClose,
  onSave,
  accounts,
  allTransactions,
  parcelas,
  initialSourceAccountId,
}) => {
  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.is_active && !a.deleted_at),
    [accounts]
  );

  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('Transferência entre contas');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const source = initialSourceAccountId && activeAccounts.some((a) => a.id === initialSourceAccountId)
        ? initialSourceAccountId
        : activeAccounts[0]?.id || '';
      const dest = activeAccounts.find((a) => a.id !== source)?.id || '';

      setFromAccountId(source);
      setToAccountId(dest);
      setAmountStr('');
      setDate(new Date().toISOString().split('T')[0]);
      setDescription('Transferência entre contas');
      setNotes('');
      setError(null);
    }
  }, [isOpen, initialSourceAccountId, activeAccounts]);

  if (!isOpen) return null;

  const numericAmount = parseCurrencyInput(amountStr);
  const sourceAccount = activeAccounts.find((a) => a.id === fromAccountId);
  const destAccount = activeAccounts.find((a) => a.id === toAccountId);

  const sourceBalance = sourceAccount
    ? calculateAccountBalance(sourceAccount, allTransactions, undefined, parcelas)
    : 0;
  const destBalance = destAccount
    ? calculateAccountBalance(destAccount, allTransactions, undefined, parcelas)
    : 0;

  const projectedSourceBalance = sourceBalance - numericAmount;
  const projectedDestBalance = destBalance + numericAmount;

  const addQuickAmount = (val: number) => {
    const current = parseCurrencyInput(amountStr);
    const updated = Math.round((current + val) * 100) / 100;
    setAmountStr(updated.toFixed(2).replace('.', ','));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fromAccountId || !toAccountId) {
      setError('Selecione as contas de origem e destino da transferência.');
      return;
    }

    if (fromAccountId === toAccountId) {
      setError('A conta de destino não pode ser igual à conta de origem.');
      return;
    }

    if (numericAmount <= 0) {
      setError('Informe um valor de transferência válido maior que zero.');
      return;
    }

    try {
      setIsSubmitting(true);
      const descFinal = description.trim()
        ? description.trim()
        : `Transferência: ${sourceAccount?.name || 'Origem'} → ${destAccount?.name || 'Destino'}`;

      await onSave({
        type: 'transferencia',
        account_id: fromAccountId,
        destination_account_id: toAccountId,
        amount: numericAmount,
        transaction_date: date,
        effective_date: date,
        payment_method: 'transferencia',
        status: 'realizado',
        description: descFinal,
        notes: notes.trim() || undefined,
      });

      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao realizar transferência.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#0D131C] border border-[#233144] rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E293B] flex items-center justify-between bg-[#0B0F17]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">
                Transferência entre Contas / Carteiras
              </h2>
              <p className="text-xs text-slate-400">
                Transfira saldo entre suas contas com atualização em tempo real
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
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Account Selectors Flow (Origem -> Destino) */}
          <div className="p-4 rounded-2xl bg-[#121822] border border-[#1E293B] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 relative">
              {/* Conta Origem */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  De (Origem / Débito) *
                </label>
                <select
                  value={fromAccountId}
                  onChange={(e) => {
                    const newSource = e.target.value;
                    setFromAccountId(newSource);
                    if (toAccountId === newSource) {
                      const nextDest = activeAccounts.find((a) => a.id !== newSource)?.id || '';
                      setToAccountId(nextDest);
                    }
                  }}
                  className="w-full bg-[#182333] border border-[#26354A] rounded-xl px-3 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-indigo-400 transition-colors"
                >
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatCurrencyBRL(calculateAccountBalance(a, allTransactions, undefined, parcelas))})
                    </option>
                  ))}
                </select>
                {sourceAccount && (
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    Saldo disponível:{' '}
                    <strong className="text-slate-200 font-mono">
                      {formatCurrencyBRL(sourceBalance)}
                    </strong>
                  </span>
                )}
              </div>

              {/* Conta Destino */}
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Para (Destino / Crédito) *
                </label>
                <select
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className="w-full bg-[#182333] border border-[#26354A] rounded-xl px-3 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-indigo-400 transition-colors"
                >
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id} disabled={a.id === fromAccountId}>
                      {a.name} ({formatCurrencyBRL(calculateAccountBalance(a, allTransactions, undefined, parcelas))})
                    </option>
                  ))}
                </select>
                {destAccount && (
                  <span className="text-[10px] text-slate-400 mt-1 block">
                    Saldo atual:{' '}
                    <strong className="text-slate-200 font-mono">
                      {formatCurrencyBRL(destBalance)}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            {/* Live Impact Preview */}
            {numericAmount > 0 && sourceAccount && destAccount && (
              <div className="pt-2 border-t border-[#1E293B]/80 grid grid-cols-2 gap-3 text-xs">
                <div className="bg-[#0B0F15] p-2.5 rounded-xl border border-[#192230]">
                  <span className="text-[10px] text-slate-400 block font-semibold">Novo Saldo {sourceAccount.name}</span>
                  <span className={`font-mono font-bold ${projectedSourceBalance < 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                    {formatCurrencyBRL(projectedSourceBalance)}
                  </span>
                  <span className="text-[10px] text-rose-400 block">
                    - {formatCurrencyBRL(numericAmount)}
                  </span>
                </div>

                <div className="bg-[#0B0F15] p-2.5 rounded-xl border border-[#192230]">
                  <span className="text-[10px] text-slate-400 block font-semibold">Novo Saldo {destAccount.name}</span>
                  <span className="font-mono font-bold text-[#a3e635]">
                    {formatCurrencyBRL(projectedDestBalance)}
                  </span>
                  <span className="text-[10px] text-emerald-400 block">
                    + {formatCurrencyBRL(numericAmount)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Amount */}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Valor a Transferir (R$) *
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
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl pl-11 pr-3.5 py-2.5 text-base font-extrabold text-[#a3e635] font-mono focus:outline-none focus:border-indigo-400 transition-colors"
                autoFocus
              />
            </div>
            {/* Quick amount shortcuts */}
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[50, 100, 200, 500, 1000].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => addQuickAmount(val)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#182333] hover:bg-[#202E42] text-slate-300 border border-[#26354A] transition-colors"
                >
                  +{val}
                </button>
              ))}
              {sourceBalance > 0 && (
                <button
                  type="button"
                  onClick={() => setAmountStr(sourceBalance.toFixed(2).replace('.', ','))}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 transition-colors"
                >
                  Saldo Total ({formatCurrencyBRL(sourceBalance)})
                </button>
              )}
            </div>
          </div>

          {/* Data da Transferência */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Data da Transferência
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-400 transition-colors"
            />
          </div>

          {/* Descrição / Motivo */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Descrição
            </label>
            <input
              type="text"
              placeholder="Ex: Transferência para reserva, Pix entre contas..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-400 transition-colors"
            />
          </div>

          {/* Observações opcionais */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observações (Opcional)
            </label>
            <input
              type="text"
              placeholder="Ex: Pagamento da fatura com saldo da poupança..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-400 transition-colors"
            />
          </div>

          {/* Action buttons */}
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
              className="px-5 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 rounded-xl shadow-lg shadow-indigo-600/30 transition-all flex items-center gap-2"
            >
              {isSubmitting ? (
                <span>Transferindo...</span>
              ) : (
                <>
                  <ArrowRightLeft className="w-4 h-4" />
                  <span>Confirmar Transferência</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
