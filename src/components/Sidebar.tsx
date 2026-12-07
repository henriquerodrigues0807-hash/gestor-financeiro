import React from 'react';
import {
  LayoutDashboard,
  ArrowLeftRight,
  Wallet,
  CalendarClock,
  Tags,
  BarChart3,
  LogOut,
  Sparkles,
  Target,
  SlidersHorizontal,
  Cpu,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PWAInstallButton } from './PWAInstallButton';

export type NavTab = 'dashboard' | 'transactions' | 'accounts' | 'payables' | 'categories' | 'budgets' | 'reports' | 'mcp';

interface SidebarProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  openSystemCenter: () => void;
  pendingPayablesCount: number;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  openSystemCenter,
  pendingPayablesCount,
  mobileOpen,
  setMobileOpen,
}) => {
  const { user, logout } = useAuth();

  const navItems = [
    { id: 'dashboard' as NavTab, label: 'Visão Geral', icon: LayoutDashboard },
    { id: 'transactions' as NavTab, label: 'Movimentações', icon: ArrowLeftRight },
    { id: 'accounts' as NavTab, label: 'Contas & Carteiras', icon: Wallet },
    {
      id: 'payables' as NavTab,
      label: 'Contas a Pagar',
      icon: CalendarClock,
      badge: pendingPayablesCount > 0 ? pendingPayablesCount : undefined,
    },
    { id: 'categories' as NavTab, label: 'Categorias', icon: Tags },
    { id: 'budgets' as NavTab, label: 'Orçamentos & Metas', icon: Target },
    { id: 'reports' as NavTab, label: 'Relatórios & PDF', icon: BarChart3 },
    { id: 'mcp' as NavTab, label: 'Servidor MCP', icon: Cpu },
  ];

  const handleNavClick = (tabId: NavTab) => {
    setActiveTab(tabId);
    setMobileOpen(false);
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0B0F15] border-r border-[#192230] flex flex-col transition-transform duration-200 ease-out lg:translate-x-0 no-print ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="px-5 py-5 border-b border-[#192230]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#84cc16] to-[#a3e635] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#0B0F15]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-white tracking-tight truncate">
                Gestor Financeiro
              </h1>
              <p className="text-[11px] text-slate-400 truncate">
                Controle Pessoal
              </p>
            </div>
          </div>
        </div>

        {/* Navigation Section */}
        <nav className="flex-1 min-h-0 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Módulos Financeiros">
          <p className="px-3 text-[11px] font-semibold text-slate-500 mb-2">
            Módulos Financeiros
          </p>

          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#a3e635] text-[#090D12] font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-[#131B26]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#090D12]' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </div>
                {item.badge !== undefined && (
                  <span
                    className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${
                      isActive ? 'text-[#090D12]' : 'text-amber-400'
                    }`}
                    title={`${item.badge} conta(s) pendente(s)`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Consolidated System Center & User Footer */}
        <div className="p-3 border-t border-[#192230] space-y-2.5 bg-[#0B0F15] shrink-0">
          <PWAInstallButton variant="sidebar" />

          <button
            type="button"
            onClick={() => {
              openSystemCenter();
              setMobileOpen(false);
            }}
            className="w-full px-3 py-2.5 rounded-xl bg-[#101620] hover:bg-[#16202D] border border-[#1E293B] flex items-center gap-3 text-left transition-colors cursor-pointer group"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#a3e635] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">
                Central & Integrações
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                IA, WhatsApp, CRM, Backup
              </p>
            </div>
          </button>

          {user && (
            <div className="pt-2 border-t border-[#161F2C] flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#141C27] border border-[#243246] flex items-center justify-center text-xs font-bold text-[#a3e635] shrink-0">
                  {user.full_name?.charAt(0).toUpperCase() || 'U'}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{user.full_name}</p>
                  <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={logout}
                title="Sair da Conta"
                aria-label="Sair da Conta"
                className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
