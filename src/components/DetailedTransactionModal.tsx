import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  CreditCard,
  Wallet,
  Calendar,
  AlertCircle,
  Copy,
  Check,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  Tag,
  Building,
  Receipt,
  RotateCw,
  Layers,
  FileText,
  Clock,
  CheckCircle2,
  Trash2,
  Plus
} from 'lucide-react';
import {
  FinancialAccount,
  Category,
  Transaction,
  TransactionType,
  TransactionStatus,
  PaymentMethod,
  Parcela
} from '../types/financial';
import {
  parseCurrencyInput,
  formatCurrencyBRL,
  formatDateBR,
  calculateAccountBalance,
  generateInstallmentSchedule
} from '../utils/financialCalculations';

interface DetailedTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: any, options?: { forceCreate?: boolean }) => Promise<void>;
  onDelete?: (id: string, deleteGroup?: boolean) => Promise<void>;
  accounts: FinancialAccount[];
  categories: Category[];
  allTransactions: Transaction[];
  parcelas?: Parcela[];
  initialData?: Transaction | null;
  selectedMonth?: number;
  selectedYear?: number;
}

export const DetailedTransactionModal: React.FC<DetailedTransactionModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onDelete,
  accounts,
  categories,
  allTransactions,
  parcelas,
  initialData,
  selectedMonth,
  selectedYear,
}) => {
  const [type, setType] = useState<TransactionType>('despesa');
  const [isTransfer, setIsTransfer] = useState(false);
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [accountId, setAccountId] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [effectiveDate, setEffectiveDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [status, setStatus] = useState<TransactionStatus>('realizado');
  const [payee, setPayee] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [notes, setNotes] = useState('');

  // Installments and recurrence
  const [isInstallment, setIsInstallment] = useState(false);
  const [installmentNum, setInstallmentNum] = useState<number>(1);
  const [totalInstallments, setTotalInstallments] = useState<number>(2);
  const [applyToGroup, setApplyToGroup] = useState<boolean>(true);

  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrencePeriod, setRecurrencePeriod] = useState<'mensal' | 'quinzenal' | 'semanal' | 'anual'>('mensal');
  const [recurrenceDay, setRecurrenceDay] = useState<number>(10);

  // Tags
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);

  const isEditing = Boolean(initialData) && !isDuplicating;

  // Initialize or reset form on open / initialData change
  useEffect(() => {
    setIsDuplicating(false);
    if (initialData) {
      const txIsTransfer = initialData.type === 'transferencia' || Boolean(initialData.destination_account_id);
      setType(txIsTransfer ? 'transferencia' : initialData.type);
      setIsTransfer(txIsTransfer);
      setDescription(initialData.description);
      setAmountStr(initialData.amount.toString().replace('.', ','));
      setAccountId(initialData.account_id);
      setDestinationAccountId(initialData.destination_account_id || '');
      setCategoryId(initialData.category_id || '');
      setDate(initialData.transaction_date);
      setEffectiveDate(initialData.effective_date || '');
      setPaymentMethod(initialData.payment_method);
      setStatus(initialData.status);
      setPayee(initialData.payee || '');
      setDocumentNumber(initialData.document_number || '');
      setNotes(initialData.notes || '');

      setIsInstallment(Boolean(initialData.total_installments && initialData.total_installments > 1));
      setInstallmentNum(initialData.installment_number || 1);
      setTotalInstallments(initialData.total_installments || 2);
      setApplyToGroup(true);

      setIsRecurring(Boolean(initialData.is_recurring));
      setRecurrencePeriod((initialData as any).recurrence_period || 'mensal');
      setRecurrenceDay((initialData as any).recurrence_day || 10);

      setTags(initialData.tags || []);
    } else {
      const defaultDay = Math.min(new Date().getDate(), 28);
      const m = selectedMonth ? String(selectedMonth).padStart(2, '0') : String(new Date().getMonth() + 1).padStart(2, '0');
      const y = selectedYear || new Date().getFullYear();
      const initialDateStr = `${y}-${m}-${String(defaultDay).padStart(2, '0')}`;

      setType('despesa');
      setIsTransfer(false);
      setDescription('');
      setAmountStr('');
      const activeAccs = accounts.filter(a => a.is_active && !a.deleted_at);
      setAccountId(activeAccs[0]?.id || accounts[0]?.id || '');
      setDestinationAccountId(activeAccs[1]?.id || accounts[1]?.id || '');
      setCategoryId('');
      setDate(initialDateStr);
      setEffectiveDate('');
      setPaymentMethod('pix');
      setStatus('realizado');
      setPayee('');
      setDocumentNumber('');
      setNotes('');
      setIsInstallment(false);
      setInstallmentNum(1);
      setTotalInstallments(2);
      setIsRecurring(false);
      setRecurrencePeriod('mensal');
      setRecurrenceDay(defaultDay);
      setTags([]);
    }
    setError(null);
    setIsConfirmingDelete(false);
  }, [initialData, isOpen, accounts, selectedMonth, selectedYear]);

  const filteredCategories = categories.filter((c) => c.type === type);
  const selectedAccount = accounts.find((a) => a.id === accountId);
  const selectedDestAccount = accounts.find((a) => a.id === destinationAccountId);

  // Current balance of selected account
  const targetMonthRef = selectedMonth && selectedYear
    ? `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`
    : undefined;
  const currentAccBalance = selectedAccount
    ? calculateAccountBalance(selectedAccount, allTransactions, targetMonthRef, parcelas)
    : 0;

  // Numeric amount (Total purchase price entered by user)
  const numericAmount = parseCurrencyInput(amountStr);

  // Installment schedule preview
  const installmentSchedule = useMemo(() => {
    if (!isInstallment || totalInstallments <= 1 || numericAmount <= 0) return [];
    return generateInstallmentSchedule(
      numericAmount,
      totalInstallments,
      date || new Date().toISOString().split('T')[0],
      description.trim() || 'Despesa',
      status
    );
  }, [isInstallment, totalInstallments, numericAmount, date, description, status]);

  // The actual debit affecting the account in this entry (only the installment amount, not the full purchase!)
  const currentDebitAmount = useMemo(() => {
    if (isInstallment && totalInstallments > 1 && !isEditing) {
      return installmentSchedule[0]?.amount || (Math.round((numericAmount / totalInstallments) * 100) / 100);
    }
    return numericAmount;
  }, [isInstallment, totalInstallments, numericAmount, installmentSchedule, isEditing]);

  // Projected new balance after this transaction
  const projectedBalance = useMemo(() => {
    if (status !== 'realizado') return currentAccBalance;
    // If editing existing transaction, remove its old effect first
    let base = currentAccBalance;
    if (isEditing && initialData && initialData.status === 'realizado') {
      if (initialData.account_id === accountId) {
        base = initialData.type === 'receita'
          ? base - initialData.amount
          : base + initialData.amount;
      } else if (initialData.destination_account_id === accountId) {
        base = base - initialData.amount;
      }
    }
    return type === 'receita' && !isTransfer ? base + currentDebitAmount : base - currentDebitAmount;
  }, [currentAccBalance, currentDebitAmount, type, isTransfer, status, isEditing, initialData, accountId]);

  if (!isOpen) return null;

  // Quick amount helper
  const addQuickAmount = (val: number) => {
    const current = parseCurrencyInput(amountStr);
    const updated = Math.round((current + val) * 100) / 100;
    setAmountStr(updated.toFixed(2).replace('.', ','));
  };

  // Tag management
  const handleAddTag = () => {
    const cleaned = tagInput.trim().replace(/^#/, '');
    if (cleaned && !tags.includes(cleaned)) {
      setTags([...tags, cleaned]);
      setTagInput('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((t) => t !== tagToRemove));
  };

  // Quick date presets
  const setQuickDate = (offsetDays: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    setDate(d.toISOString().split('T')[0]);
  };

  // Duplicate current transaction into a clean new creation draft
  const handleDuplicate = () => {
    setIsDuplicating(true);
    setIsConfirmingDelete(false);
    setError(null);
    setDescription((prev) => {
      const clean = prev.trim();
      return clean.endsWith('(Cópia)') ? clean : `${clean} (Cópia)`;
    });
    const defaultDay = Math.min(new Date().getDate(), 28);
    const m = selectedMonth ? String(selectedMonth).padStart(2, '0') : String(new Date().getMonth() + 1).padStart(2, '0');
    const y = selectedYear || new Date().getFullYear();
    setDate(`${y}-${m}-${String(defaultDay).padStart(2, '0')}`);
    // Clear installment group metadata so duplicated record is saved as an independent transaction
    setIsInstallment(false);
    setInstallmentNum(1);
    setTotalInstallments(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!description.trim()) {
      setError('Por favor, informe uma descrição detalhada para a movimentação.');
      return;
    }

    if (numericAmount <= 0) {
      setError('O valor da movimentação deve ser maior que zero (ex: 150,00).');
      return;
    }

    if (!accountId) {
      setError('Selecione uma conta financeira de origem.');
      return;
    }

    if (isTransfer && !destinationAccountId) {
      setError('Selecione a conta de destino para a transferência.');
      return;
    }

    if (isTransfer && destinationAccountId === accountId) {
      setError('A conta de destino não pode ser a mesma conta de origem na transferência.');
      return;
    }

    setIsSubmitting(true);
    try {
      const resolvedType: TransactionType = isTransfer ? 'transferencia' : type;
      const isNewInstallment = isInstallment && totalInstallments > 1 && !isEditing;
      const isEditingInstallment = isInstallment && totalInstallments > 1 && isEditing;
      const finalAmount = isNewInstallment ? currentDebitAmount : numericAmount;
      const finalDesc = isNewInstallment && !description.includes('(')
        ? `${description.trim()} (1/${totalInstallments}x)`
        : description.trim();

      const resolvedTotalAmount = isNewInstallment
        ? numericAmount
        : isEditingInstallment
          ? ((initialData as any)?.total_amount || Math.round(numericAmount * totalInstallments * 100) / 100)
          : undefined;

      await onSave({
        type: resolvedType,
        description: finalDesc,
        amount: finalAmount,
        total_amount: resolvedTotalAmount,
        origem: isEditingInstallment ? ((initialData as any)?.origem || 'parcela') : undefined,
        account_id: accountId,
        category_id: isTransfer ? undefined : categoryId || undefined,
        transaction_date: date,
        effective_date: effectiveDate || undefined,
        payment_method: paymentMethod,
        status,
        notes: notes.trim() || undefined,
        payee: payee.trim() || undefined,
        tags: tags.length > 0 ? tags : undefined,
        document_number: documentNumber.trim() || undefined,
        is_recurring: isRecurring,
        recurrence_period: isRecurring ? recurrencePeriod : undefined,
        recurrence_day: isRecurring ? recurrenceDay : undefined,
        installment_number: isInstallment ? (isEditing ? (initialData?.installment_number || 1) : 1) : undefined,
        total_installments: isInstallment ? totalInstallments : undefined,
        generate_installments: isNewInstallment,
        update_group: isEditingInstallment && applyToGroup,
        destination_account_id: isTransfer ? destinationAccountId : undefined,
      } as any, { forceCreate: isDuplicating });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao processar movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (deleteGroup = false) => {
    if (!initialData || !onDelete) return;
    setIsSubmitting(true);
    try {
      await onDelete(initialData.id, deleteGroup);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao excluir movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-[#0D131C] border border-[#233144] rounded-3xl p-5 sm:p-7 shadow-2xl relative my-6 space-y-6 max-h-[92vh] overflow-y-auto">
        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#1A2536] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#192434] text-[#a3e635]">
                {type === 'receita' ? (
                  <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ArrowUpRight className="w-4 h-4 text-rose-400" />
                )}
              </span>
              <h3 className="text-lg font-bold text-white tracking-tight">
                {isEditing
                  ? 'Editor Detalhado de Movimentação'
                  : isDuplicating
                  ? 'Duplicar Movimentação (Nova Cópia)'
                  : 'Nova Movimentação Detalhada'}
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {isEditing && initialData
                ? `Editando registro criado em ${new Date(initialData.created_at).toLocaleDateString('pt-BR')}`
                : isDuplicating
                ? 'Ajuste os dados da cópia. O lançamento original será mantido intacto.'
                : 'Preencha os detalhes completos com simulação de impacto financeiro em tempo real'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isEditing && (
              <button
                type="button"
                onClick={handleDuplicate}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-[#16202E] hover:bg-[#1E2B3E] text-slate-300 flex items-center gap-1.5 border border-[#233246] transition-colors"
                title="Duplicar esta movimentação"
              >
                <Copy className="w-3.5 h-3.5 text-[#a3e635]" />
                <span className="hidden sm:inline">Duplicar</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#16202E] transition-colors"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Live Simulation Banner: Visual Impact on Account Balance */}
        {selectedAccount && (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-[#111824] to-[#141E2C] border border-[#223042] grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Conta Selecionada
              </span>
              <p className="text-xs font-bold text-white truncate flex items-center gap-1.5 mt-0.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: selectedAccount.color || '#10B981' }}
                />
                {selectedAccount.name}
              </p>
              <span className="text-[11px] text-slate-400">
                Saldo atual: <strong>{formatCurrencyBRL(currentAccBalance)}</strong>
              </span>
            </div>

            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Impacto da Operação
              </span>
              <p
                className={`text-sm font-extrabold mt-0.5 font-mono tabular-nums ${
                  isTransfer ? 'text-indigo-400' : type === 'receita' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {type === 'receita' && !isTransfer ? '+' : '-'} {formatCurrencyBRL(currentDebitAmount)}
                {isInstallment && totalInstallments > 1 && !isEditing && (
                  <span className="text-xs font-semibold text-slate-300 ml-1">
                    (1ª de {totalInstallments}x)
                  </span>
                )}
              </p>
              <span className="text-[10px] text-slate-400 block">
                {isInstallment && totalInstallments > 1 && !isEditing ? (
                  <>Total: {formatCurrencyBRL(numericAmount)} · Restante agendado</>
                ) : (
                  status === 'realizado' ? 'Efetivação imediata' : 'Agendada (não altera saldo agora)'
                )}
              </span>
            </div>

            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Saldo Projetado
              </span>
              <p
                className={`text-sm font-extrabold mt-0.5 ${
                  projectedBalance >= 0 ? 'text-[#a3e635]' : 'text-rose-400'
                }`}
              >
                {formatCurrencyBRL(projectedBalance)}
              </p>
              <span className="text-[10px] text-slate-400">
                {projectedBalance >= currentAccBalance ? 'Saldo positivo' : 'Redução do saldo'}
              </span>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* 1. Transaction Type Toggle */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
              Tipo da Operação
            </label>
            <div className="grid grid-cols-3 gap-2 p-1 bg-[#090D13] rounded-2xl border border-[#192332]">
              <button
                type="button"
                onClick={() => {
                  setType('despesa');
                  setIsTransfer(false);
                }}
                className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  type === 'despesa' && !isTransfer
                    ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>Despesa (Saída)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setType('receita');
                  setIsTransfer(false);
                }}
                className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  type === 'receita' && !isTransfer
                    ? 'bg-emerald-500 text-white shadow-md shadow-emerald-500/20'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>Receita (Entrada)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setType('transferencia');
                  setIsTransfer(true);
                }}
                className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  isTransfer
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>Transferência</span>
              </button>
            </div>
          </div>

          {/* 2. Amount & Description */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1 space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                Valor Total (R$) *
              </label>
              <input
                type="text"
                placeholder="0,00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2.5 text-base font-extrabold text-[#a3e635] focus:outline-none focus:border-[#a3e635]"
                required
              />
              {/* Quick amount shortcut pills */}
              <div className="flex flex-wrap gap-1 pt-1">
                {[10, 50, 100, 500].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => addQuickAmount(val)}
                    className="px-2 py-0.5 rounded-md bg-[#182333] hover:bg-[#202E42] text-[10px] font-semibold text-slate-300 transition-colors"
                  >
                    +{val}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAmountStr('')}
                  className="px-2 py-0.5 rounded-md bg-[#182333] hover:bg-rose-500/20 text-[10px] font-semibold text-rose-400 transition-colors"
                >
                  Limpar
                </button>
              </div>
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                Descrição da Movimentação *
              </label>
              <input
                type="text"
                placeholder="Ex: Compra de supermercado, Salário mensal, Pagamento de freela"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>
          </div>

          {/* 3. Account(s) & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                {isTransfer ? 'Conta de Origem (Debitar) *' : 'Conta Bancária / Carteira *'}
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              >
                <option value="">Selecione a conta</option>
                {accounts.filter(a => a.is_active || a.id === accountId).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCurrencyBRL(calculateAccountBalance(a, allTransactions, targetMonthRef, parcelas))})
                  </option>
                ))}
              </select>
            </div>

            {isTransfer ? (
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                  Conta de Destino (Creditar) *
                </label>
                <select
                  value={destinationAccountId}
                  onChange={(e) => setDestinationAccountId(e.target.value)}
                  className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                  required
                >
                  <option value="">Selecione a conta de destino</option>
                  {accounts
                    .filter((a) => a.id !== accountId && (a.is_active || a.id === destinationAccountId))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatCurrencyBRL(calculateAccountBalance(a, allTransactions, targetMonthRef, parcelas))})
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                  Categoria
                </label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                >
                  <option value="">Selecione a categoria (opcional)</option>
                  {filteredCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* 4. Dates & Payment Method & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                  Data Competência *
                </label>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setQuickDate(0)}
                    className="text-[10px] text-[#a3e635] hover:underline"
                  >
                    Hoje
                  </button>
                  <span className="text-[10px] text-slate-600">•</span>
                  <button
                    type="button"
                    onClick={() => setQuickDate(-1)}
                    className="text-[10px] text-slate-400 hover:text-white"
                  >
                    Ontem
                  </button>
                </div>
              </div>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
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
                <option value="dinheiro">Dinheiro Físico</option>
                <option value="transferencia">Transferência (TED / DOC)</option>
                <option value="boleto">Boleto Bancário</option>
                <option value="outro">Outro / Débito Automático</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                Status da Movimentação
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              >
                <option value="realizado">Efetivado / Realizado</option>
                <option value="pendente">Pendente / Agendado</option>
              </select>
            </div>
          </div>

          {/* 5. Beneficiary / Payee & Document Number */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
                <Building className="w-3.5 h-3.5 text-slate-500" />
                Beneficiário / Estabelecimento
              </label>
              <input
                type="text"
                placeholder="Ex: Pão de Açúcar, Posto Shell, Netflix"
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
                <Receipt className="w-3.5 h-3.5 text-slate-500" />
                Nº Documento / Comprovante / NF
              </label>
              <input
                type="text"
                placeholder="Ex: NF-129384, Autenticação Pix"
                value={documentNumber}
                onChange={(e) => setDocumentNumber(e.target.value)}
                className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              />
            </div>
          </div>

          {/* 6. Advanced Controls: Installments & Recurrence */}
          <div className="p-4 rounded-2xl bg-[#090D14] border border-[#1A2536] space-y-3">
            <p className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#a3e635]" />
              Condições Avançadas (Parcelamento & Recorrência)
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              {/* Installment Toggle */}
              <div className="space-y-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 font-medium">
                  <input
                    type="checkbox"
                    checked={isInstallment}
                    onChange={(e) => setIsInstallment(e.target.checked)}
                    className="rounded border-[#1E293B] text-[#a3e635] focus:ring-0 bg-[#121822]"
                  />
                  <span>Compra Parcelada</span>
                </label>

                {isInstallment && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400">Total de parcelas:</span>
                      <div className="w-24">
                        <input
                          type="number"
                          min="2"
                          max="96"
                          value={totalInstallments}
                          onChange={(e) => setTotalInstallments(Math.max(2, Number(e.target.value) || 2))}
                          className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1 text-xs text-white text-center font-bold"
                          title="Total de parcelas"
                        />
                      </div>
                      <span className="text-xs font-bold text-[#a3e635]">
                        ({formatCurrencyBRL(currentDebitAmount)} /mês)
                      </span>
                    </div>

                    {/* Quick installment count chips */}
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {[2, 3, 4, 6, 10, 12, 18, 24].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setTotalInstallments(n)}
                          className={`px-2 py-0.5 text-[10px] font-bold rounded-md border transition-all ${
                            totalInstallments === n
                              ? 'bg-[#a3e635]/20 text-[#a3e635] border-[#a3e635]/40'
                              : 'bg-[#121822] text-slate-400 border-[#1E293B] hover:text-white'
                          }`}
                        >
                          {n}x
                        </button>
                      ))}
                    </div>

                    {/* Edit Installment Group Sync Toggle */}
                    {isEditing && (
                      <label className="flex items-start gap-2 cursor-pointer p-2.5 rounded-xl bg-[#121822] border border-[#1E293B] text-[11px] text-slate-300 mt-2">
                        <input
                          type="checkbox"
                          checked={applyToGroup}
                          onChange={(e) => setApplyToGroup(e.target.checked)}
                          className="mt-0.5 rounded border-[#1E293B] text-[#a3e635] focus:ring-0 bg-[#0D131C]"
                        />
                        <span>
                          Sincronizar conta e categoria com todas as parcelas ({installmentNum}/{totalInstallments}x) e projeções futuras da carteira.
                        </span>
                      </label>
                    )}

                    {/* Installment Schedule Breakdown Preview */}
                    {installmentSchedule.length > 0 && !isEditing && (
                      <div className="p-2.5 rounded-xl bg-[#121822] border border-[#1E293B] text-[11px] space-y-1.5 mt-2">
                        <div className="flex items-center justify-between text-slate-300">
                          <span className="font-semibold text-white flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />
                            1ª parcela (Debita agora da conta):
                          </span>
                          <strong className="text-emerald-400 font-mono">
                            {formatCurrencyBRL(installmentSchedule[0].amount)}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between text-slate-400">
                          <span>
                            Demais {totalInstallments - 1}x parcelas (Pendentes mês a mês):
                          </span>
                          <span className="font-mono text-slate-300">
                            {formatCurrencyBRL(installmentSchedule[1]?.amount || installmentSchedule[0].amount)} /mês
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 pt-1 border-t border-[#1E293B]/60 leading-tight">
                          💡 O valor total de {formatCurrencyBRL(numericAmount)} será distribuído em {totalInstallments} parcelas mensais. Sua conta bancária sofrerá a dedução de apenas {formatCurrencyBRL(currentDebitAmount)} hoje.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Recurrence Toggle */}
              <div className="space-y-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 font-medium">
                  <input
                    type="checkbox"
                    checked={isRecurring}
                    onChange={(e) => setIsRecurring(e.target.checked)}
                    className="rounded border-[#1E293B] text-[#a3e635] focus:ring-0 bg-[#121822]"
                  />
                  <span>Despesa/Receita Recorrente Fixa</span>
                </label>

                {isRecurring && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <select
                      value={recurrencePeriod}
                      onChange={(e) => setRecurrencePeriod(e.target.value as any)}
                      className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#a3e635]"
                    >
                      <option value="mensal">Todo mês</option>
                      <option value="quinzenal">A cada 15 dias</option>
                      <option value="semanal">Toda semana</option>
                      <option value="anual">Todo ano</option>
                    </select>

                    <div className="flex items-center gap-1.5 bg-[#121822] border border-[#1E293B] rounded-lg px-2 py-0.5">
                      <span className="text-[11px] text-slate-400">Dia:</span>
                      <input
                        type="number"
                        min="1"
                        max="31"
                        value={recurrenceDay}
                        onChange={(e) => setRecurrenceDay(Number(e.target.value))}
                        className="w-full bg-transparent text-xs text-white text-center focus:outline-none"
                        title="Dia fixo de repetição no mês"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 7. Tags */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
              <Tag className="w-3.5 h-3.5 text-slate-500" />
              Tags de Classificação
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Adicionar tag (ex: viagem, trabalho, reforma)"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag();
                  }
                }}
                className="flex-1 bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#a3e635]"
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#182433] hover:bg-[#202F42] text-slate-200 transition-colors"
              >
                + Adicionar
              </button>
            </div>

            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="px-2 py-0.5 rounded-lg bg-[#182333] border border-[#233348] text-xs text-[#a3e635] flex items-center gap-1.5"
                  >
                    <span>#{t}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(t)}
                      className="text-slate-400 hover:text-rose-400 font-bold"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 8. Notes */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block flex items-center gap-1">
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              Observações & Justificativas
            </label>
            <textarea
              rows={2}
              placeholder="Anotações adicionais, detalhes de rateio ou notas da transação..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a3e635] resize-none"
            />
          </div>

          {/* Delete confirmation if clicked */}
          {isConfirmingDelete && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-rose-300 font-medium flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  {initialData?.total_installments && initialData.total_installments > 1
                    ? `Esta movimentação faz parte de um parcelamento (${initialData.installment_number || 1}/${initialData.total_installments}x). Como deseja excluir?`
                    : 'Tem certeza que deseja excluir esta movimentação?'}
                </span>
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(false)}
                  className="px-2.5 py-1 rounded-lg text-xs text-slate-300 hover:bg-[#1A2433]"
                >
                  Cancelar
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-rose-500/20">
                {initialData?.total_installments && initialData.total_installments > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDelete(true)}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white shadow"
                  >
                    Excluir Todo o Parcelamento ({initialData.total_installments}x)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white shadow"
                >
                  {initialData?.total_installments && initialData.total_installments > 1
                    ? 'Excluir Apenas Esta Parcela'
                    : 'Excluir Agora'}
                </button>
              </div>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between pt-4 border-t border-[#192230]">
            {isEditing && onDelete ? (
              <button
                type="button"
                onClick={() => setIsConfirmingDelete(true)}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Excluir</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-3">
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
                className="px-6 py-2.5 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] shadow-md shadow-[#a3e635]/20 disabled:opacity-50 transition-all flex items-center gap-1.5 hover:scale-[1.02] active:scale-[0.98]"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>
                  {isSubmitting
                    ? 'Processando...'
                    : isEditing
                    ? 'Salvar Alterações Detalhadas'
                    : isDuplicating
                    ? 'Salvar Cópia como Nova'
                    : 'Cadastrar Movimentação'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
