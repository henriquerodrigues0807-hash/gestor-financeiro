import React, { useState } from 'react';
import {
  X,
  AlertTriangle,
  Trash2,
  RefreshCw,
  CheckCircle2,
  ShieldAlert,
  Flame,
  ArrowRight
} from 'lucide-react';
import { financialService } from '../services/financialService';
import { clearLocalData } from '../services/localPersistence';

interface ResetAllModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (counts?: any) => void;
}

export const ResetAllModal: React.FC<ResetAllModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const [confirmationInput, setConfirmationInput] = useState('');
  const [confirmedCheck, setConfirmedCheck] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleReset = async () => {
    if (!confirmedCheck && confirmationInput.trim().toUpperCase() !== 'APAGAR') {
      setError('Por favor, confirme marcando a caixa de seleção ou digitando APAGAR.');
      return;
    }

    setIsDeleting(true);
    setError(null);

    try {
      // 1. Backend reset call (deletes all transactions, accounts, payables, custom categories, WA messages)
      const res = await financialService.resetAllData();

      // 2. Clear all browser local storage and IndexedDB caches
      clearLocalData();

      // 3. Reset internal modal state
      setConfirmationInput('');
      setConfirmedCheck(false);

      // 4. Notify parent to refresh app state cleanly
      onSuccess(res.counts);
      onClose();
    } catch (err: any) {
      console.error('Falha ao resetar dados:', err);
      setError(err.message || 'Erro ao apagar todos os dados.');
    } finally {
      setIsDeleting(false);
    }
  };

  const isConfirmEnabled = confirmedCheck || confirmationInput.trim().toUpperCase() === 'APAGAR';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-[#0F141C] border border-rose-500/30 rounded-2xl shadow-2xl text-slate-100 overflow-hidden shadow-rose-950/40">

        {/* Top Warning Banner */}
        <div className="p-5 border-b border-rose-500/20 bg-rose-950/30 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0 shadow-lg">
              <Flame className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">Zona de Perigo: Apagar Tudo</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                  RESET GERAL
                </span>
              </div>
              <p className="text-xs text-rose-300/80 mt-0.5">
                Exclusão total e irreversível de todas as movimentações e contas
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={isDeleting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6 space-y-4">

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#141B26] border border-[#222E40] space-y-2.5 text-xs">
            <p className="font-semibold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              O que acontecerá ao confirmar o Reset Geral:
            </p>
            <ul className="space-y-1.5 text-slate-300 text-[11px] pl-1">
              <li className="flex items-center gap-2 text-rose-300">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                <span><strong>Todas as movimentações e extratos</strong> serão excluídos definitivamente.</span>
              </li>
              <li className="flex items-center gap-2 text-rose-300">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                <span><strong>Todas as contas bancárias e carteiras</strong> serão apagadas (mesmo que tenham vínculos).</span>
              </li>
              <li className="flex items-center gap-2 text-rose-300">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                <span><strong>Todas as contas a pagar</strong> e agendamentos serão removidos.</span>
              </li>
              <li className="flex items-center gap-2 text-rose-300">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                <span><strong>Histórico do assistente WhatsApp</strong> será limpo.</span>
              </li>
              <li className="flex items-center gap-2 text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>As <strong>categorias padrão</strong> serão restauradas limpas para recomeçar.</span>
              </li>
            </ul>
          </div>

          {/* Confirmation Checkbox & Input */}
          <div className="space-y-3 pt-2">
            <label className="flex items-start gap-3 p-3 rounded-xl bg-[#090D14] border border-[#1C2636] cursor-pointer hover:border-rose-500/40 transition-colors">
              <input
                type="checkbox"
                checked={confirmedCheck}
                onChange={(e) => setConfirmedCheck(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-rose-500 focus:ring-rose-500/30 border-slate-700 bg-slate-900"
              />
              <span className="text-xs text-slate-300 select-none">
                Confirmo que desejo <strong>apagar tudo agora</strong> e tenho ciência de que esta ação não pode ser desfeita.
              </span>
            </label>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Ou digite a palavra <strong className="text-rose-400 font-mono">APAGAR</strong> para confirmar:
              </label>
              <input
                type="text"
                value={confirmationInput}
                onChange={(e) => setConfirmationInput(e.target.value)}
                placeholder="Digite APAGAR"
                className="w-full bg-[#090D14] border border-[#1C2636] rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 uppercase tracking-wider font-mono focus:outline-none focus:border-rose-500 transition-colors"
              />
            </div>
          </div>

        </div>

        {/* Modal Actions */}
        <div className="p-4 border-t border-[#192230] bg-[#0A0E14] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#141B26] hover:bg-[#1A2332] text-slate-300 border border-[#233144] transition-colors"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleReset}
            disabled={!isConfirmEnabled || isDeleting}
            className="px-5 py-2.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white flex items-center gap-2 shadow-lg shadow-rose-950/60 transition-all active:scale-95"
          >
            {isDeleting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Apagando todos os dados...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                <span>Sim, Apagar Tudo Geral</span>
              </>
            )}
          </button>
        </div>

      </div>
    </div>
  );
};
