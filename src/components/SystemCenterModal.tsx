import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkles,
  MessageSquare,
  Webhook,
  HardDrive,
  Download,
  Upload,
  Keyboard,
  Trash2,
  ChevronRight,
  SlidersHorizontal,
  Database,
  Smartphone,
  ShieldAlert,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

export type SystemCenterSection = 'integracoes' | 'dados' | 'app' | 'perigo';

interface SystemCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSection?: SystemCenterSection;
  onOpenGeminiChat: () => void;
  onOpenWhatsApp: () => void;
  onOpenDeskcomm: () => void;
  onOpenStorageStatus: () => void;
  onExportBackup: () => void;
  onTriggerRestoreBackup: () => void;
  onOpenShortcuts: () => void;
  onOpenResetAll: () => void;
}

export const SystemCenterModal: React.FC<SystemCenterModalProps> = ({
  isOpen,
  onClose,
  initialSection = 'integracoes',
  onOpenGeminiChat,
  onOpenWhatsApp,
  onOpenDeskcomm,
  onOpenStorageStatus,
  onExportBackup,
  onTriggerRestoreBackup,
  onOpenShortcuts,
  onOpenResetAll,
}) => {
  const [section, setSection] = useState<SystemCenterSection>(initialSection);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
    }
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const launchModal = (fn: () => void) => {
    onClose();
    fn();
  };

  const tabs: { id: SystemCenterSection; label: string; icon: React.FC<{ className?: string }> }[] = [
    { id: 'integracoes', label: 'Integrações & IA', icon: Sparkles },
    { id: 'dados', label: 'Backup & Dados', icon: Database },
    { id: 'app', label: 'Atalhos & App', icon: Smartphone },
    { id: 'perigo', label: 'Zona de Perigo', icon: ShieldAlert },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#0B0F15] border border-[#1E293B] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#192230] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#141C28] border border-[#233144] flex items-center justify-center text-[#a3e635]">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">
                Central de Sistema & Integrações
              </h3>
              <p className="text-xs text-slate-400">
                Assistentes, conexões externas, cópias de segurança e preferências
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#16202D] transition-colors"
            aria-label="Fechar central de sistema"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="px-6 pt-3 border-b border-[#192230] flex items-center gap-1 overflow-x-auto bg-[#0D131C]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            const isDanger = tab.id === 'perigo';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? isDanger
                      ? 'border-rose-400 text-rose-400'
                      : 'border-[#a3e635] text-[#a3e635]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-3">
          {section === 'integracoes' && (
            <div className="divide-y divide-[#192230] border border-[#192230] rounded-xl bg-[#0D131C] overflow-hidden">
              <button
                type="button"
                onClick={() => launchModal(onOpenGeminiChat)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#162214] border border-[#a3e635]/30 flex items-center justify-center text-[#a3e635] shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Consultor Gemini IA</p>
                    <p className="text-xs text-slate-400 truncate">
                      Análise financeira em linguagem natural, criação e liquidação assistida
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-xs font-semibold text-[#a3e635]">
                  <span>Abrir Chat</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => launchModal(onOpenWhatsApp)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-950/50 border border-emerald-800/40 flex items-center justify-center text-emerald-400 shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Assistente WhatsApp</p>
                    <p className="text-xs text-slate-400 truncate">
                      Pareamento por QR Code, verificação de número e lançamentos por mensagem
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-xs font-semibold text-emerald-400">
                  <span>Configurar</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => launchModal(onOpenDeskcomm)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-cyan-950/50 border border-cyan-800/40 flex items-center justify-center text-cyan-400 shrink-0">
                    <Webhook className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Deskcomm CRM (MCP & Webhooks)</p>
                    <p className="text-xs text-slate-400 truncate">
                      Recebimento automático de vendas ganhas e consulta em tempo real via MCP
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-xs font-semibold text-cyan-400">
                  <span>Gerenciar</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>
            </div>
          )}

          {section === 'dados' && (
            <div className="divide-y divide-[#192230] border border-[#192230] rounded-xl bg-[#0D131C] overflow-hidden">
              <button
                type="button"
                onClick={() => launchModal(onOpenStorageStatus)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#141D2B] border border-[#233144] flex items-center justify-center text-[#a3e635] shrink-0">
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Persistência & Sincronização</p>
                    <p className="text-xs text-slate-400">
                      Status de armazenamento duplo (navegador e servidor) e diagnóstico
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => launchModal(onExportBackup)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#141D2B] border border-[#233144] flex items-center justify-center text-emerald-400 shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Exportar Backup Completo (.json)</p>
                    <p className="text-xs text-slate-400">
                      Baixa contas, categorias, movimentações, contas a pagar e parcelas
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-slate-300 shrink-0">Baixar</span>
              </button>

              <button
                type="button"
                onClick={() => launchModal(onTriggerRestoreBackup)}
                className="w-full p-4 flex items-center justify-between gap-4 hover:bg-[#121A26] transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#141D2B] border border-[#233144] flex items-center justify-center text-cyan-400 shrink-0">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">Restaurar Backup (.json)</p>
                    <p className="text-xs text-slate-400">
                      Importa e reconcilia um arquivo de backup previamente salvo
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-slate-300 shrink-0">Selecionar arquivo</span>
              </button>
            </div>
          )}

          {section === 'app' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#0D131C] border border-[#192230] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-white">Instalar no Dispositivo (PWA)</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Use em tela cheia com acesso rápido no desktop ou celular
                  </p>
                </div>
                <PWAInstallButton variant="full" />
              </div>

              <div className="p-4 rounded-xl bg-[#0D131C] border border-[#192230] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Keyboard className="w-4 h-4 text-[#a3e635]" />
                    <p className="text-sm font-semibold text-white">Atalhos de Teclado</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => launchModal(onOpenShortcuts)}
                    className="text-xs font-semibold text-[#a3e635] hover:underline cursor-pointer"
                  >
                    Abrir painel completo
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300 pt-1">
                  <div className="flex items-center justify-between py-1.5 border-b border-[#192230]">
                    <span>Nova Movimentação</span>
                    <kbd className="px-2 py-0.5 rounded bg-[#141D2B] border border-[#233144] font-mono text-[11px] text-white">N</kbd>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#192230]">
                    <span>Nova Conta a Pagar</span>
                    <kbd className="px-2 py-0.5 rounded bg-[#141D2B] border border-[#233144] font-mono text-[11px] text-white">P</kbd>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-[#192230] sm:border-b-0">
                    <span>Transferir entre Contas</span>
                    <kbd className="px-2 py-0.5 rounded bg-[#141D2B] border border-[#233144] font-mono text-[11px] text-white">T</kbd>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span>Consultor Gemini IA / Atalhos</span>
                    <span className="flex items-center gap-1">
                      <kbd className="px-2 py-0.5 rounded bg-[#141D2B] border border-[#233144] font-mono text-[11px] text-white">B</kbd>
                      <kbd className="px-2 py-0.5 rounded bg-[#141D2B] border border-[#233144] font-mono text-[11px] text-white">?</kbd>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'perigo' && (
            <div className="p-5 rounded-xl bg-rose-950/20 border border-rose-900/40 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-rose-300 flex items-center gap-2">
                  <Trash2 className="w-4 h-4" />
                  Apagar Tudo (Reset Geral)
                </h4>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  Remove permanentemente suas contas, movimentações, contas a pagar, parcelas, orçamentos e metas no navegador e no servidor. Recomendamos exportar um backup antes de continuar.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-rose-900/30">
                <button
                  type="button"
                  onClick={() => launchModal(onExportBackup)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-200 bg-[#141C28] hover:bg-[#1A2535] border border-[#233144] transition-colors cursor-pointer"
                >
                  Exportar Backup Antes
                </button>
                <button
                  type="button"
                  onClick={() => launchModal(onOpenResetAll)}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
                >
                  Iniciar Reset Geral
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
