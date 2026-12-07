import React from 'react';
import { WifiOff, Database } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#121924]/95 border border-amber-500/40 text-amber-300 text-xs font-semibold shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-3 duration-200">
      <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
      <WifiOff className="w-3.5 h-3.5 text-amber-400" />
      <div className="flex items-center gap-1.5 text-[11px]">
        <span>Modo Offline</span>
        <span className="text-slate-400">·</span>
        <span className="text-slate-300 flex items-center gap-1">
          <Database className="w-3 h-3 text-[#a3e635]" />
          Armazenamento local ativo
        </span>
      </div>
    </div>
  );
};
