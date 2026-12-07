import React, { useState, useEffect } from 'react';
import {
  X,
  Trophy,
  Calendar,
  AlertTriangle,
  Wallet,
  CheckCircle2,
  Sparkles,
  Plane,
  Home,
  Car,
  Laptop,
  Shield,
  Heart,
  Star,
  PiggyBank
} from 'lucide-react';
import { FinancialAccount, FinancialGoal } from '../types/financial';

interface GoalModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (goal: {
    id?: string;
    title: string;
    description?: string;
    target_amount: number;
    current_amount?: number;
    deadline?: string;
    account_id?: string;
    color?: string;
    icon?: string;
    status?: 'em_andamento' | 'concluida' | 'pausada';
  }) => Promise<void>;
  editingGoal: FinancialGoal | null;
  accounts: FinancialAccount[];
}

const GOAL_ICONS = [
  { id: 'piggy-bank', label: 'Cofrinho', Icon: PiggyBank },
  { id: 'shield', label: 'Reserva', Icon: Shield },
  { id: 'plane', label: 'Viagem', Icon: Plane },
  { id: 'car', label: 'Carro', Icon: Car },
  { id: 'home', label: 'Imóvel', Icon: Home },
  { id: 'laptop', label: 'Tecnologia', Icon: Laptop },
  { id: 'heart', label: 'Saúde', Icon: Heart },
  { id: 'trophy', label: 'Conquista', Icon: Trophy },
  { id: 'star', label: 'Sonho', Icon: Star },
];

const GOAL_COLORS = [
  { id: '#84cc16', label: 'Lima' },
  { id: '#10b981', label: 'Esmeralda' },
  { id: '#0ea5e9', label: 'Céu' },
  { id: '#6366f1', label: 'Índigo' },
  { id: '#8b5cf6', label: 'Violeta' },
  { id: '#f59e0b', label: 'Âmbar' },
  { id: '#f43f5e', label: 'Rosa' },
  { id: '#06b6d4', label: 'Ciano' },
];

export const GoalModal: React.FC<GoalModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingGoal,
  accounts,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetAmountStr, setTargetAmountStr] = useState('');
  const [currentAmountStr, setCurrentAmountStr] = useState('');
  const [deadline, setDeadline] = useState('');
  const [accountId, setAccountId] = useState('');
  const [selectedColor, setSelectedColor] = useState('#84cc16');
  const [selectedIcon, setSelectedIcon] = useState('piggy-bank');
  const [status, setStatus] = useState<'em_andamento' | 'concluida' | 'pausada'>('em_andamento');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editingGoal) {
      setTitle(editingGoal.title);
      setDescription(editingGoal.description || '');
      setTargetAmountStr(editingGoal.target_amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
      setCurrentAmountStr(editingGoal.current_amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
      setDeadline(editingGoal.deadline || '');
      setAccountId(editingGoal.account_id || '');
      setSelectedColor(editingGoal.color || '#84cc16');
      setSelectedIcon(editingGoal.icon || 'piggy-bank');
      setStatus(editingGoal.status || 'em_andamento');
    } else {
      setTitle('');
      setDescription('');
      setTargetAmountStr('');
      setCurrentAmountStr('0,00');
      setDeadline('');
      const firstActive = accounts.find(a => a.is_active && !a.deleted_at);
      setAccountId(firstActive?.id || accounts[0]?.id || '');
      setSelectedColor('#84cc16');
      setSelectedIcon('piggy-bank');
      setStatus('em_andamento');
    }
    setError(null);
  }, [editingGoal, isOpen, accounts]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Informe um título para a meta.');
      return;
    }

    const cleanTarget = parseFloat(targetAmountStr.replace(/\./g, '').replace(',', '.'));
    if (isNaN(cleanTarget) || cleanTarget <= 0) {
      setError('Informe um valor alvo válido maior que zero.');
      return;
    }

    const cleanCurrent = currentAmountStr ? parseFloat(currentAmountStr.replace(/\./g, '').replace(',', '.')) : 0;

    try {
      setIsSubmitting(true);
      await onSave({
        id: editingGoal?.id,
        title: title.trim(),
        description: description.trim() || undefined,
        target_amount: cleanTarget,
        current_amount: cleanCurrent >= 0 ? cleanCurrent : 0,
        deadline: deadline || undefined,
        account_id: accountId || undefined,
        color: selectedColor,
        icon: selectedIcon,
        status,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erro ao salvar meta.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[#101620] border border-[#1E293B] rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 px-6 py-4 border-b border-[#1E293B] flex items-center justify-between bg-[#0B0F17]">
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{ backgroundColor: `${selectedColor}20`, color: selectedColor, border: `1px solid ${selectedColor}40` }}
            >
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">
                {editingGoal ? 'Editar Meta Financeira' : 'Criar Nova Meta / Cofrinho'}
              </h2>
              <p className="text-xs text-slate-400">
                Acompanhe o acúmulo financeiro para realizar seus planos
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

          {/* Título da Meta */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Nome da Meta *
            </label>
            <input
              type="text"
              placeholder="Ex: Reserva de Emergência 6 Meses, Férias em Família..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              autoFocus
            />
          </div>

          {/* Valores: Alvo e Inicial */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Valor Alvo (R$) *
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-semibold">
                  R$
                </span>
                <input
                  type="text"
                  placeholder="10.000,00"
                  value={targetAmountStr}
                  onChange={(e) => setTargetAmountStr(e.target.value)}
                  className="w-full bg-[#16202E] border border-[#26354A] rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#84cc16] transition-colors"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {editingGoal ? 'Saldo Atual Acumulado (R$)' : 'Aporte Inicial (R$)'}
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-semibold">
                  R$
                </span>
                <input
                  type="text"
                  placeholder="0,00"
                  value={currentAmountStr}
                  onChange={(e) => setCurrentAmountStr(e.target.value)}
                  className="w-full bg-[#16202E] border border-[#26354A] rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[#84cc16] transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Prazo e Conta Vinculada */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Data Limite Desejada
              </label>
              <input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              >
              </input>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Conta / Onde Guardar
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors"
              >
                <option value="">Nenhuma específica</option>
                {accounts.filter((a) => !a.deleted_at && a.is_active).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status (se editando) */}
          {editingGoal && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Status da Meta
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'em_andamento', label: 'Em Andamento' },
                  { id: 'concluida', label: 'Concluída' },
                  { id: 'pausada', label: 'Pausada' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStatus(s.id as any)}
                    className={`py-2 text-xs font-medium rounded-xl border transition-colors ${
                      status === s.id
                        ? 'bg-[#84cc16]/10 border-[#84cc16] text-[#a3e635]'
                        : 'bg-[#16202E] border-[#26354A] text-slate-400 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Ícone */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Ícone Representativo
            </label>
            <div className="grid grid-cols-9 gap-1.5 bg-[#16202E] border border-[#26354A] rounded-xl p-2">
              {GOAL_ICONS.map(({ id, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedIcon(id)}
                  className={`p-2 rounded-lg flex items-center justify-center transition-all ${
                    selectedIcon === id
                      ? 'bg-[#84cc16] text-[#0B0F15] shadow-md scale-105'
                      : 'text-slate-400 hover:text-white hover:bg-[#1E293B]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              ))}
            </div>
          </div>

          {/* Cor de Identificação */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Cor de Destaque
            </label>
            <div className="flex items-center gap-2 bg-[#16202E] border border-[#26354A] rounded-xl p-2.5">
              {GOAL_COLORS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => setSelectedColor(id)}
                  style={{ backgroundColor: id }}
                  className={`w-7 h-7 rounded-lg transition-transform ${
                    selectedColor === id ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Descrição / Motivação */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Observações / Por que esta meta é importante?
            </label>
            <textarea
              rows={2}
              placeholder="Ex: Criar tranquilidade para imprevistos; guardar 10% de todo rendimento mensal..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-[#16202E] border border-[#26354A] rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#84cc16] transition-colors resize-none"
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
              className="px-5 py-2.5 text-xs font-bold text-[#0B0F15] bg-gradient-to-r from-[#84cc16] to-[#a3e635] hover:opacity-95 rounded-xl shadow-lg shadow-[#84cc16]/20 transition-all flex items-center gap-2"
            >
              {isSubmitting ? (
                <span>Salvando...</span>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{editingGoal ? 'Salvar Alterações' : 'Criar Meta'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
