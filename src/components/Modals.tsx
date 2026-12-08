import React, { useState, useEffect } from 'react';
import {
  X,
  CreditCard,
  Wallet,
  Calendar,
  AlertCircle,
  Copy,
  Check,
  Database,
  Lock,
  Sparkles,
  ArrowDownLeft,
  ArrowUpRight
} from 'lucide-react';
import {
  FinancialAccount,
  Category,
  Transaction,
  PayableItem,
  TransactionType,
  TransactionStatus,
  PaymentMethod,
  AccountType
} from '../types/financial';
import { parseCurrencyInput, formatCurrencyBRL } from '../utils/financialCalculations';
import {
  isSupabaseConfigured,
  getSupabaseUrl,
  getSupabaseOrigin,
  testSupabaseConnection,
} from '../services/supabaseClient';

// ============================================================================
// 1. TRANSACTION MODAL (Add / Edit)
// ============================================================================
interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  accounts: FinancialAccount[];
  categories: Category[];
  initialData?: Transaction | null;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  onSave,
  accounts,
  categories,
  initialData,
}) => {
  const [type, setType] = useState<TransactionType>('despesa');
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [status, setStatus] = useState<TransactionStatus>('realizado');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Regra aprovada (data futura): movimentação agendada nasce "pendente" e vira realizada no dia.
  const hojeStr = new Date().toISOString().split('T')[0];
  const dataFutura = date > hojeStr;

  useEffect(() => {
    if (dataFutura && status === 'realizado') setStatus('pendente');
  }, [dataFutura, status]);

  useEffect(() => {
    if (initialData) {
      setType(initialData.type);
      setDescription(initialData.description);
      setAmountStr(initialData.amount.toString().replace('.', ','));
      setAccountId(initialData.account_id);
      setCategoryId(initialData.category_id || '');
      setDate(initialData.transaction_date);
      setPaymentMethod(initialData.payment_method);
      setStatus(initialData.status);
      setNotes(initialData.notes || '');
    } else {
      setType('despesa');
      setDescription('');
      setAmountStr('');
      const firstActive = accounts.find(a => a.is_active && !a.deleted_at);
      setAccountId(firstActive?.id || accounts[0]?.id || '');
      setCategoryId('');
      setDate(new Date().toISOString().split('T')[0]);
      setPaymentMethod('pix');
      setStatus('realizado');
      setNotes('');
    }
    setError(null);
  }, [initialData, isOpen, accounts]);

  if (!isOpen) return null;

  const filteredCategories = categories.filter((c) => c.type === type);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!description.trim()) {
      setError('A descrição da movimentação é obrigatória.');
      return;
    }

    const numAmount = parseCurrencyInput(amountStr);
    if (numAmount <= 0) {
      setError('Informe um valor válido e maior que zero (ex: 45,90).');
      return;
    }

    if (!accountId) {
      setError('Selecione uma conta financeira.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave({
        type,
        description: description.trim(),
        amount: numAmount,
        account_id: accountId,
        category_id: categoryId || undefined,
        transaction_date: date,
        payment_method: paymentMethod,
        status: dataFutura ? 'pendente' : status,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Falha ao salvar movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative my-8">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="text-base font-bold text-white mb-4">
          {initialData ? 'Editar Movimentação' : 'Nova Movimentação'}
        </h3>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-[#090D13] rounded-xl border border-[#192332]">
            <button
              type="button"
              onClick={() => {
                setType('despesa');
                setCategoryId('');
              }}
              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                type === 'despesa'
                  ? 'bg-rose-500 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Despesa</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setType('receita');
                setCategoryId('');
              }}
              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                type === 'receita'
                  ? 'bg-emerald-500 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>Receita</span>
            </button>
          </div>

          {/* Description & Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Descrição *
              </label>
              <input
                type="text"
                placeholder="Ex: Supermercado, Salário, Internet"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Valor (R$) *
              </label>
              <input
                type="text"
                placeholder="0,00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs font-bold text-[#a3e635] focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>
          </div>

          {/* Account & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Conta Financeira *
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              >
                <option value="">Selecione a conta</option>
                {accounts.filter(a => a.is_active || a.id === accountId).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Categoria
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="">Selecione a categoria (opcional)</option>
                {filteredCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Date, Payment Method & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Data *
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Forma de Pagamento
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as any)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="pix">Pix</option>
                <option value="cartao_credito">Cartão de Crédito</option>
                <option value="cartao_debito">Cartão de Débito</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="transferencia">Transferência (TED/DOC)</option>
                <option value="boleto">Boleto Bancário</option>
                <option value="outro">Outro</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Status *
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="realizado">Realizado (Efetivado)</option>
                <option value="pendente">Pendente (Agendado)</option>
              </select>
              {dataFutura && (
                <p className="text-[10px] text-amber-300 leading-tight">
                  Data futura: salva como Pendente e efetivada no dia da data.
                </p>
              )}
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Observações (opcional)
            </label>
            <input
              type="text"
              placeholder="Ex: Nota fiscal, parcelamento, etc."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
            />
          </div>

          {/* Submit */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#192230]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? 'Salvando...' : initialData ? 'Salvar Alterações' : 'Cadastrar Movimentação'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 2. ACCOUNT MODAL (Add / Edit)
// ============================================================================
interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  initialData?: FinancialAccount | null;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
}) => {
  const defaultMonthStart = `${new Date().toISOString().slice(0, 7)}-01`;
  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<AccountType>('banco');
  const [initialBalanceStr, setInitialBalanceStr] = useState('0,00');
  const [initialDate, setInitialDate] = useState(defaultMonthStart);
  const [color, setColor] = useState('#10B981');
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialData) {
      setName(initialData.name);
      setAccountType(initialData.account_type);
      setInitialBalanceStr(initialData.initial_balance.toString().replace('.', ','));
      setInitialDate(initialData.initial_balance_date);
      setColor(initialData.color);
      setIsActive(initialData.is_active);
    } else {
      setName('');
      setAccountType('banco');
      setInitialBalanceStr('0,00');
      setInitialDate(`${new Date().toISOString().slice(0, 7)}-01`);
      setColor('#10B981');
      setIsActive(true);
    }
    setError(null);
  }, [initialData, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('O nome da conta é obrigatório.');
      return;
    }

    const initBal = parseCurrencyInput(initialBalanceStr);

    setIsSubmitting(true);
    try {
      await onSave({
        name: name.trim(),
        account_type: accountType,
        initial_balance: initBal,
        initial_balance_date: initialDate,
        color,
        is_active: isActive,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Falha ao salvar conta.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const colorPresets = ['#10B981', '#3B82F6', '#8B5CF6', '#F59E0B', '#EF4444', '#06B6D4', '#EC4899', '#64748B'];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="text-base font-bold text-white mb-4">
          {initialData ? 'Editar Conta Financeira' : 'Nova Conta Financeira'}
        </h3>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Nome da Conta *
            </label>
            <input
              type="text"
              placeholder="Ex: Nubank, Itaú, Carteira Dinheiro"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              required
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Tipo de Conta *
            </label>
            <select
              value={accountType}
              onChange={(e) => setAccountType(e.target.value as any)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
            >
              <option value="banco">Conta Corrente / Bancária</option>
              <option value="digital">Conta Digital (Nubank, Inter, etc.)</option>
              <option value="dinheiro">Carteira em Dinheiro Físico</option>
              <option value="poupanca">Poupança</option>
              <option value="investimento">Investimentos</option>
              <option value="outro">Outro</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Saldo Inicial (R$) *
              </label>
              <input
                type="text"
                placeholder="0,00"
                value={initialBalanceStr}
                onChange={(e) => setInitialBalanceStr(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs font-bold text-[#a3e635] focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Data do Saldo Inicial
              </label>
              <input
                type="date"
                value={initialDate}
                onChange={(e) => setInitialDate(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>
          </div>

          {/* Color Picker */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Cor de Destaque
            </label>
            <div className="flex items-center gap-2">
              {colorPresets.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-6 h-6 rounded-full transition-transform ${
                    color === c ? 'scale-125 ring-2 ring-white' : 'opacity-70 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#192230]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? 'Salvando...' : initialData ? 'Salvar Alterações' : 'Criar Conta'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 3. PAYABLE MODAL (Add / Edit Conta a Pagar)
// ============================================================================
interface PayableModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  categories: Category[];
  accounts: FinancialAccount[];
  initialData?: PayableItem | null;
  selectedMonth?: number;
  selectedYear?: number;
}

export const PayableModal: React.FC<PayableModalProps> = ({
  isOpen,
  onClose,
  onSave,
  categories,
  accounts,
  initialData,
  selectedMonth,
  selectedYear,
}) => {
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [dueDate, setDueDate] = useState(new Date().toISOString().split('T')[0]);
  const [categoryId, setCategoryId] = useState('');
  const [expectedAccountId, setExpectedAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrencePeriod, setRecurrencePeriod] = useState<'mensal' | 'quinzenal' | 'semanal' | 'anual'>('mensal');
  const [recurrenceDay, setRecurrenceDay] = useState<number>(10);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialData) {
      setDescription(initialData.description);
      setAmountStr(initialData.amount.toString().replace('.', ','));
      setDueDate(initialData.due_date);
      setCategoryId(initialData.category_id || '');
      setExpectedAccountId(initialData.expected_account_id || '');
      setNotes(initialData.notes || '');
      setIsRecurring(Boolean(initialData.is_recurring));
      setRecurrencePeriod(initialData.recurrence_period || 'mensal');
      setRecurrenceDay(initialData.recurrence_day || 10);
    } else {
      const defaultDay = Math.min(new Date().getDate(), 28);
      const m = selectedMonth ? String(selectedMonth).padStart(2, '0') : String(new Date().getMonth() + 1).padStart(2, '0');
      const y = selectedYear || new Date().getFullYear();
      const initialDateStr = `${y}-${m}-${String(defaultDay).padStart(2, '0')}`;

      setDescription('');
      setAmountStr('');
      setDueDate(initialDateStr);
      setCategoryId('');
      const firstActive = accounts.find(a => a.is_active && !a.deleted_at);
      setExpectedAccountId(firstActive?.id || accounts[0]?.id || '');
      setNotes('');
      setIsRecurring(false);
      setRecurrencePeriod('mensal');
      setRecurrenceDay(defaultDay);
    }
    setError(null);
  }, [initialData, isOpen, accounts, selectedMonth, selectedYear]);

  if (!isOpen) return null;

  const expenseCategories = categories.filter((c) => !c.deleted_at && c.type === 'despesa');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!description.trim()) {
      setError('A descrição da conta a pagar é obrigatória.');
      return;
    }

    const numAmount = parseCurrencyInput(amountStr);
    if (numAmount <= 0) {
      setError('Informe um valor válido e positivo.');
      return;
    }

    if (!dueDate) {
      setError('A data de vencimento é obrigatória.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave({
        description: description.trim(),
        amount: numAmount,
        due_date: dueDate,
        category_id: categoryId || undefined,
        expected_account_id: expectedAccountId || undefined,
        notes: notes.trim() || undefined,
        is_recurring: isRecurring,
        recurrence_period: isRecurring ? recurrencePeriod : undefined,
        recurrence_day: isRecurring ? recurrenceDay : undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Falha ao salvar obrigação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="text-base font-bold text-white mb-4">
          {initialData ? 'Editar Conta a Pagar' : 'Nova Conta a Pagar'}
        </h3>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Descrição da Obrigação *
            </label>
            <input
              type="text"
              placeholder="Ex: Aluguel, Cartão de Crédito, Financiamento"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Valor (R$) *
              </label>
              <input
                type="text"
                placeholder="0,00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs font-bold text-amber-400 focus:outline-none focus:border-amber-400"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Vencimento *
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Categoria
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="">Selecione categoria</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Conta Prevista
              </label>
              <select
                value={expectedAccountId}
                onChange={(e) => setExpectedAccountId(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="">Selecione a conta</option>
                {accounts.filter(a => a.is_active).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Observações (opcional)
            </label>
            <input
              type="text"
              placeholder="Ex: Código de barras, link do boleto"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
            />
          </div>

          {/* Recurring Options */}
          <div className="p-3.5 rounded-xl bg-[#0B0F15] border border-[#1A2536] space-y-2.5">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-200 font-medium">
              <input
                type="checkbox"
                checked={isRecurring}
                onChange={(e) => setIsRecurring(e.target.checked)}
                className="rounded border-[#1E293B] text-[#a3e635] focus:ring-0 bg-[#121822]"
              />
              <span>Conta Fixa / Recorrente (Repete todo mês)</span>
            </label>

            {isRecurring && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Frequência
                  </label>
                  <select
                    value={recurrencePeriod}
                    onChange={(e) => setRecurrencePeriod(e.target.value as any)}
                    className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                  >
                    <option value="mensal">Todo mês</option>
                    <option value="quinzenal">A cada 15 dias</option>
                    <option value="semanal">Toda semana</option>
                    <option value="anual">Todo ano</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Dia Vencimento Fixo
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={recurrenceDay}
                    onChange={(e) => setRecurrenceDay(Number(e.target.value))}
                    className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white text-center focus:outline-none focus:border-[#a3e635]"
                    placeholder="Ex: 10"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#192230]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? 'Salvando...' : initialData ? 'Salvar Alterações' : 'Cadastrar Conta a Pagar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 4. PAY PAYABLE MODAL (Atomic Liquidate with Anti-Duplicate Guard)
// ============================================================================
interface PayPayableModalProps {
  payable: PayableItem | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirmPay: (payableId: string, accountId: string, date: string, method: string) => Promise<void>;
  accounts: FinancialAccount[];
}

export const PayPayableModal: React.FC<PayPayableModalProps> = ({
  payable,
  isOpen,
  onClose,
  onConfirmPay,
  accounts,
}) => {
  const [accountId, setAccountId] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (payable) {
      const firstActive = accounts.find(a => a.is_active && !a.deleted_at);
      const expectedIsActive = payable.expected_account_id
        ? accounts.some(a => a.id === payable.expected_account_id && a.is_active && !a.deleted_at)
        : false;
      setAccountId((expectedIsActive ? payable.expected_account_id : firstActive?.id) || '');
      setPaymentDate(new Date().toISOString().split('T')[0]);
      setPaymentMethod('pix');
    }
    setError(null);
  }, [payable, accounts, isOpen]);

  if (!isOpen || !payable) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return; // Prevent double click

    if (!accountId) {
      setError('Selecione a conta para debitar o valor.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onConfirmPay(payable.id, accountId, paymentDate, paymentMethod);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao liquidar conta a pagar.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="text-base font-bold text-white mb-2">
          Confirmar Pagamento de Obrigação
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          Esta operação registrará uma despesa efetiva no seu extrato e atualizará o saldo da conta selecionada.
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Summary card */}
        <div className="p-3 rounded-xl bg-[#121822] border border-[#1E293B] mb-4 space-y-1">
          <p className="text-xs font-semibold text-white truncate">{payable.description}</p>
          <div className="flex items-center justify-between text-xs pt-1">
            <span className="text-slate-400">Valor a pagar:</span>
            <span className="text-sm font-extrabold text-[#a3e635]">
              {formatCurrencyBRL(payable.amount)}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Debitar da Conta *
            </label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              required
            >
              <option value="">Selecione a conta</option>
              {accounts.filter(a => a.is_active && !a.deleted_at).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Data do Pagamento *
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Forma de Pagamento
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as any)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="pix">Pix</option>
                <option value="cartao_debito">Cartão de Débito</option>
                <option value="cartao_credito">Cartão de Crédito</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="transferencia">Transferência</option>
                <option value="boleto">Boleto Pago</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#192230]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? 'Liquidando...' : 'Confirmar Pagamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 5. CATEGORY MODAL (Add / Edit Categoria)
// ============================================================================
interface CategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any) => Promise<void>;
  defaultType?: TransactionType;
  initialData?: Category | null;
}

export const CategoryModal: React.FC<CategoryModalProps> = ({
  isOpen,
  onClose,
  onSave,
  defaultType = 'despesa',
  initialData,
}) => {
  const [name, setName] = useState('');
  const [type, setType] = useState<TransactionType>(defaultType);
  const [color, setColor] = useState('#10B981');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialData) {
      setName(initialData.name);
      setType(initialData.type);
      setColor(initialData.color);
    } else {
      setName('');
      setType(defaultType);
      setColor('#10B981');
    }
    setError(null);
  }, [initialData, defaultType, isOpen]);

  if (!isOpen) return null;

  const colorPresets = ['#EF4444', '#F97316', '#F59E0B', '#10B981', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899', '#64748B'];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('O nome da categoria é obrigatório.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave({
        name: name.trim(),
        type,
        color,
        icon: 'tag',
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Falha ao salvar categoria.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="text-base font-bold text-white mb-4">
          {initialData ? 'Editar Categoria' : 'Nova Categoria'}
        </h3>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Nome da Categoria *
            </label>
            <input
              type="text"
              placeholder="Ex: Assinaturas, Mercado Livre, Bônus"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              required
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Tipo
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setType('despesa')}
                className={`py-2 rounded-lg text-xs font-bold transition-colors ${
                  type === 'despesa'
                    ? 'bg-rose-500 text-white'
                    : 'bg-[#121822] text-slate-400 border border-[#1E293B]'
                }`}
              >
                Despesa
              </button>
              <button
                type="button"
                onClick={() => setType('receita')}
                className={`py-2 rounded-lg text-xs font-bold transition-colors ${
                  type === 'receita'
                    ? 'bg-emerald-500 text-white'
                    : 'bg-[#121822] text-slate-400 border border-[#1E293B]'
                }`}
              >
                Receita
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Cor
            </label>
            <div className="flex flex-wrap gap-2">
              {colorPresets.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-6 h-6 rounded-full transition-transform ${
                    color === c ? 'scale-125 ring-2 ring-white' : 'opacity-70 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#192230]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? 'Salvando...' : initialData ? 'Salvar' : 'Criar Categoria'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 6. SUPABASE & DATABASE MANAGER MODAL
// ============================================================================
interface SupabaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshStatus: () => void;
}
export const SupabaseModal: React.FC<SupabaseModalProps> = ({
  isOpen,
  onClose,
  onRefreshStatus,
}) => {
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pushResult, setPushResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<'test' | 'push' | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('fin_token') : null;
      const r = await fetch('/api/financial/supabase/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      setStatus(await r.json());
    } catch (e: any) {
      setStatus({ configured: false, error: e?.message || 'sem resposta do servidor' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setTestResult(null);
      setPushResult(null);
      loadStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleTest = async () => {
    setBusy('test');
    setTestResult(await testSupabaseConnection());
    setBusy(null);
  };

  const handlePush = async () => {
    setBusy('push');
    setPushResult(null);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('fin_token') : null;
      const r = await fetch('/api/financial/supabase/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      const parts = Object.entries<any>(data.results || {}).map(
        ([k, v]) => `${k}: ${v.pushed} enviados${v.skipped ? ` (${v.skipped} pulados)` : ''}`
      );
      setPushResult({ ok: true, message: `Envio concluído — ${parts.join(', ')}.` });
      loadStatus();
      onRefreshStatus();
    } catch (e: any) {
      setPushResult({ ok: false, message: `Erro no envio: ${e?.message || e}` });
    } finally {
      setBusy(null);
    }
  };

  const clientConfigured = isSupabaseConfigured();
  const serverConfigured = Boolean(status && status.configured);
  const counts = (status && status.counts) || {};
  const tableLabels: Array<[string, string]> = [
    ['profiles', 'Perfis'],
    ['financial_accounts', 'Contas'],
    ['categories', 'Categorias'],
    ['transactions', 'Movimentações'],
    ['payable_items', 'Contas a pagar'],
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-xl bg-[#0F151F] border border-[#233144] rounded-2xl p-6 shadow-2xl relative my-8 space-y-4">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2433] transition-colors"
          aria-label="Fechar"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-[#a3e635]/15 border border-[#a3e635]/30 text-[#a3e635]">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Supabase — Banco na Nuvem</h3>
            <p className="text-xs text-slate-400">
              {status?.url
                ? `Projeto ${new URL(status.url).host}`
                : 'Vinculação via .env (SUPABASE_URL / SUPABASE_SECRET_KEY)'}
            </p>
          </div>
        </div>

        {/* Current Status banner */}
        <div className="p-4 rounded-xl bg-[#121822] border border-[#1E293B] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Servidor (.env):</span>
            <span
              className={`font-bold flex items-center gap-1.5 ${
                serverConfigured ? 'text-[#a3e635]' : 'text-rose-400'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
              {loading
                ? 'Verificando…'
                : serverConfigured
                ? 'Conectado'
                : status?.error || status?.message || 'Não configurado'}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Cliente (navegador):</span>
            <span className={`font-bold ${clientConfigured ? 'text-[#a3e635]' : 'text-amber-400'}`}>
              {clientConfigured
                ? `Configurado (${getSupabaseOrigin() === 'override' ? 'override manual' : '.env'})`
                : 'Sem credenciais'}
            </span>
          </div>
          {serverConfigured && status?.error && (
            <p className="text-[11px] text-rose-300">{status.error}</p>
          )}
        </div>

        {/* Row counts grid */}
        <div className="grid grid-cols-2 gap-3">
          {tableLabels.map(([key, label]) => (
            <div
              key={key}
              className="p-3 rounded-xl bg-[#121822] border border-[#1E293B] flex items-center justify-between"
            >
              <span className="text-[11px] text-slate-400">{label}</span>
              <span className="text-xs font-bold text-white">
                {serverConfigured && counts[key] !== null && counts[key] !== undefined
                  ? counts[key]
                  : '—'}
              </span>
            </div>
          ))}
          <div className="p-3 rounded-xl bg-[#121822] border border-[#1E293B] flex items-center justify-between">
            <span className="text-[11px] text-slate-400">Schema</span>
            <span
              className={`text-[11px] font-bold ${
                status?.schemaReady ? 'text-[#a3e635]' : 'text-amber-400'
              }`}
            >
              {loading ? '…' : status?.schemaReady ? 'Tabelas criadas' : 'Migration pendente'}
            </span>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-xl text-[11px] leading-relaxed border ${
              testResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {testResult.message}
          </div>
        )}
        {pushResult && (
          <div
            className={`p-3 rounded-xl text-[11px] leading-relaxed border ${
              pushResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {pushResult.message}
          </div>
        )}

        <p className="text-[11px] text-slate-400 leading-relaxed">
          Os dados continuam salvos localmente em{' '}
          <code className="text-[#a3e635] bg-[#090D13] px-1.5 py-0.5 rounded font-mono">
            /data/financial_db.json
          </code>
          . "Enviar dados" replica perfis, contas, categorias, movimentações e contas a pagar para
          as tabelas do Supabase.
        </p>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#1E293B]">
          <button
            type="button"
            onClick={() => loadStatus()}
            disabled={loading}
            className="px-3 py-2 rounded-xl text-[11px] font-bold bg-[#121924] text-slate-300 hover:bg-[#182333] border border-[#1E2C3F] transition-colors disabled:opacity-50"
          >
            {loading ? 'Atualizando…' : 'Atualizar'}
          </button>
          <button
            type="button"
            onClick={handleTest}
            disabled={busy !== null}
            className="px-3 py-2 rounded-xl text-[11px] font-bold bg-[#121924] text-slate-300 hover:bg-[#182333] border border-[#1E2C3F] transition-colors disabled:opacity-50 flex items-center gap-1.5"
          >
            <Lock className="w-3.5 h-3.5 text-[#a3e635]" />
            {busy === 'test' ? 'Testando…' : 'Testar conexão'}
          </button>
          <button
            type="button"
            onClick={handlePush}
            disabled={busy !== null || !serverConfigured}
            className="px-3 py-2 rounded-xl text-[11px] font-bold bg-[#a3e635] text-[#090D12] hover:bg-[#90cf2c] transition-colors disabled:opacity-50 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {busy === 'push' ? 'Enviando…' : 'Enviar dados para o Supabase'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-bold bg-[#1A2433] text-white hover:bg-[#233144] transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
