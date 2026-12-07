import React, { useState } from 'react';
import { Download, Share2, Smartphone, X, Check } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full' | 'sidebar';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);

  // If already running in standalone mode (already installed), hide
  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      setIsInstalling(true);
      try {
        await install();
      } finally {
        setIsInstalling(false);
      }
    } else if (isIOS) {
      setShowIOSModal(true);
    } else {
      // General instructions modal if browser doesn't support beforeinstallprompt yet
      setShowIOSModal(true);
    }
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={isInstalling}
          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#111822] hover:bg-[#182332] text-[#a3e635] border border-[#a3e635]/30 hover:border-[#a3e635]/60 transition-all cursor-pointer shadow-sm group"
          title="Instalar Gestor Financeiro no celular ou computador"
        >
          <div className="w-6 h-6 rounded-lg bg-[#a3e635]/15 flex items-center justify-center text-[#a3e635] group-hover:scale-110 transition-transform">
            <Download className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
          <div className="flex flex-col text-left">
            <span className="font-bold text-white tracking-tight">Instalar Aplicativo</span>
            <span className="text-[10px] text-slate-400 font-normal">Acesso rápido e offline</span>
          </div>
        </button>
      ) : variant === 'full' ? (
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={isInstalling}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-transform active:scale-95 shadow-md shadow-[#a3e635]/20 cursor-pointer"
        >
          <Download className="w-4 h-4 stroke-[2.5]" />
          <span>Instalar App</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={isInstalling}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#141B26] hover:bg-[#1E293B] text-slate-200 hover:text-[#a3e635] border border-[#233144] hover:border-[#a3e635]/40 transition-colors cursor-pointer"
          title="Instalar aplicativo na tela inicial"
        >
          <Download className="w-3.5 h-3.5 text-[#a3e635]" />
          <span>Instalar App</span>
        </button>
      )}

      {/* iOS Safari & Manual Install Guide Modal */}
      {showIOSModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-sm rounded-2xl bg-[#0B0F15] border border-[#1E293B] p-6 shadow-2xl relative text-left">
            <button
              onClick={() => setShowIOSModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#182333] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-10 h-10 rounded-xl bg-[#a3e635]/15 border border-[#a3e635]/30 flex items-center justify-center text-[#a3e635] mb-4">
              <Smartphone className="w-5 h-5" />
            </div>

            <h3 className="text-base font-bold text-white tracking-tight">
              Instalar na Tela Inicial
            </h3>
            <p className="mt-1 text-xs text-slate-400 leading-relaxed">
              Tenha o Gestor Financeiro como um aplicativo nativo no seu iPhone ou celular Android com tela cheia e acesso offline.
            </p>

            <div className="mt-4 space-y-3 p-3.5 rounded-xl bg-[#101722] border border-[#192332] text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-md bg-[#182333] text-[#a3e635] font-bold flex items-center justify-center text-[11px] shrink-0">
                  1
                </span>
                <span>
                  No Safari ou navegador móvel, toque no botão <strong>Compartilhar</strong> <Share2 className="w-3.5 h-3.5 inline text-indigo-400 align-text-bottom ml-0.5" />.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-md bg-[#182333] text-[#a3e635] font-bold flex items-center justify-center text-[11px] shrink-0">
                  2
                </span>
                <span>
                  Role a lista para baixo e toque em <strong>"Adicionar à Tela de Início"</strong>.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-md bg-[#182333] text-[#a3e635] font-bold flex items-center justify-center text-[11px] shrink-0">
                  3
                </span>
                <span>
                  Toque em <strong>Adicionar</strong> no canto superior direito para concluir.
                </span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] transition-colors"
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
