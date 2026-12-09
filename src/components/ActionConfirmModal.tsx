import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';

export interface ConfirmAction {
  titulo: string;
  detalhes: string[];
  aviso?: string;
}

interface ActionConfirmModalProps {
  isOpen: boolean;
  acao: ConfirmAction | null;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmação obrigatória antes de qualquer ação que grava no banco.
 * Mesmo padrão do chat do Gemini: mostra o que será gravado, só grava depois
 * do "Confirmar" explícito; "Cancelar" descarta sem tocar em nada.
 */
export const ActionConfirmModal: React.FC<ActionConfirmModalProps> = ({
  isOpen,
  acao,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  if (!isOpen || !acao) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-[#0B0F15] border border-amber-400/40 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white">
              Confirmação obrigatória — nada foi gravado
            </h3>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed break-words">
              {acao.titulo}
            </p>
          </div>
        </div>

        <div className="space-y-1.5 max-h-[45vh] overflow-y-auto">
          {acao.detalhes.map((linha, idx) => (
            <div
              key={idx}
              className="text-[11px] text-slate-300 bg-[#141C26] border border-[#222E40] rounded-lg px-3 py-2 font-mono whitespace-pre-wrap break-words"
            >
              {linha}
            </div>
          ))}
        </div>

        {acao.aviso && (
          <p className="text-[11px] text-amber-300 leading-relaxed">{acao.aviso}</p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className="px-3.5 py-2 rounded-lg bg-[#a3e635] hover:bg-[#91d129] text-[#080C10] font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" />
            {loading ? 'Executando...' : 'Confirmar e executar'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-3.5 py-2 rounded-lg bg-[#141C26] hover:bg-[#1A2533] border border-[#222E40] text-slate-300 hover:text-white font-medium text-xs transition-all disabled:opacity-50"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
};
