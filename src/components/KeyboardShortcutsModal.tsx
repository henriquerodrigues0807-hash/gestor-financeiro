import React from 'react';
import { X, Keyboard, Sparkles, Plus, CalendarClock, ArrowRightLeft, HelpCircle } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  const shortcuts = [
    { key: 'N', desc: 'Criar nova movimentação (Receita / Despesa)', icon: Plus, color: 'text-[#a3e635]' },
    { key: 'P', desc: 'Criar nova conta a pagar (Obrigação futura)', icon: CalendarClock, color: 'text-amber-400' },
    { key: 'T', desc: 'Fazer transferência entre contas / carteiras', icon: ArrowRightLeft, color: 'text-indigo-400' },
    { key: 'B', desc: 'Abrir consultor financeiro inteligente Gemini IA', icon: Sparkles, color: 'text-[#a3e635]' },
    { key: '?', desc: 'Abrir / fechar este painel de atalhos rápidos', icon: HelpCircle, color: 'text-cyan-400' },
    { key: 'Esc', desc: 'Fechar modais ou janelas ativas', icon: X, color: 'text-slate-400' },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
      <div className="w-full max-w-md rounded-2xl bg-[#0D141F] border border-[#1E2B3E] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-5 border-b border-[#1A2637] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#a3e635]/15 text-[#a3e635] border border-[#a3e635]/25">
              <Keyboard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Atalhos de Teclado</h3>
              <p className="text-xs text-slate-400">Produtividade instantânea sem tirar as mãos do teclado</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1A2637] transition-colors cursor-pointer"
            aria-label="Fechar atalhos"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shortcuts List */}
        <div className="p-5 space-y-3">
          {shortcuts.map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.key}
                className="p-3 rounded-xl bg-[#111A28] border border-[#1A283C] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${s.color} flex-shrink-0`} />
                  <span className="text-xs text-slate-300 font-medium">{s.desc}</span>
                </div>
                <kbd className="px-2.5 py-1 rounded-lg bg-[#182333] border border-[#2A3A4F] text-xs font-extrabold text-white font-mono shadow-inner min-w-[28px] text-center">
                  {s.key}
                </kbd>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="p-4 bg-[#0A0F17] border-t border-[#182333] text-center">
          <p className="text-[11px] text-slate-500">
            Os atalhos funcionam em qualquer tela quando você não estiver digitando em campos de texto.
          </p>
        </div>
      </div>
    </div>
  );
};
