import React, { useState, useEffect } from 'react';
import {
  X,
  Webhook,
  Cpu,
  Send,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  Terminal,
  Zap,
  Clock,
  Play,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Settings2
} from 'lucide-react';
import { financialService } from '../services/financialService';
import { FinancialAccount, Category } from '../types/financial';
import { DeskcommSettings, DeskcommLog } from '../types/deskcomm';
import { mcpToolGrava } from '../utils/mcpMutatingTools';
import { ActionConfirmModal, ConfirmAction } from './ActionConfirmModal';

interface DeskcommModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: FinancialAccount[];
  categories: Category[];
  onTransactionCreated?: () => void;
  showToast: (message: string, type?: 'success' | 'error') => void;
}

export const DeskcommModal: React.FC<DeskcommModalProps> = ({
  isOpen,
  onClose,
  accounts,
  categories,
  onTransactionCreated,
  showToast,
}) => {
  const [activeTab, setActiveTab] = useState<'inbound' | 'outbound' | 'mcp'>('inbound');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Settings
  const [settings, setSettings] = useState<DeskcommSettings>({
    user_id: '',
    enabled: true,
    webhook_secret: '',
    default_account_id: '',
    default_category_id: '',
    auto_confirm_transactions: true,
    mcp_enabled: true,
    mcp_api_key: '',
    outbound_webhook_url: '',
    outbound_token: '',
    outbound_events: {
      on_income: true,
      on_expense: true,
      on_payable_due: true,
      on_goal_achieved: true,
    },
  });

  // Logs
  const [logs, setLogs] = useState<DeskcommLog[]>([]);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  // Inbound Simulation Form
  const [simScenario, setSimScenario] = useState<'deal' | 'lead' | 'pix'>('deal');
  const [simClient, setSimClient] = useState('Carlos Alcantara');
  const [simAmount, setSimAmount] = useState('1500.00');
  const [simTitle, setSimTitle] = useState('Contrato de Consultoria Deskcomm');
  const [isSimulating, setIsSimulating] = useState(false);

  // Outbound Test
  const [isTestingOutbound, setIsTestingOutbound] = useState(false);
  const [outboundTestResult, setOutboundTestResult] = useState<any>(null);

  // MCP Test
  const [selectedMcpTool, setSelectedMcpTool] = useState('get_financial_summary');
  const [mcpTestArgs, setMcpTestArgs] = useState('{}');
  const [mcpResult, setMcpResult] = useState<any>(null);
  const [isTestingMcp, setIsTestingMcp] = useState(false);
  // Confirmação obrigatória antes de rodar uma ferramenta MCP que grava
  const [confirmacao, setConfirmacao] = useState<{ acao: ConfirmAction; aoConfirmar: () => void } | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const inboundWebhookUrl = `${origin}/api/integrations/deskcomm/webhook`;
  const mcpEndpointUrl = `${origin}/api/mcp`;

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [fetchedSettings, fetchedLogs] = await Promise.all([
        financialService.getDeskcommSettings(),
        financialService.getDeskcommLogs(),
      ]);
      setSettings(fetchedSettings);
      setLogs(fetchedLogs || []);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao carregar configurações do Deskcomm.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const handleSaveSettings = async () => {
    setIsSaving(true);
    try {
      const updated = await financialService.updateDeskcommSettings(settings);
      setSettings(updated);
      showToast('Configurações do Deskcomm CRM salvas com sucesso!', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar configurações.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRegenerate = async (type: 'webhook' | 'mcp') => {
    if (!confirm(`Deseja realmente gerar um novo segredo de ${type.toUpperCase()}? Conexões existentes precisarão ser atualizadas.`)) {
      return;
    }
    try {
      const res = await financialService.regenerateDeskcommSecret(type);
      setSettings(prev => ({
        ...prev,
        webhook_secret: res.secret || prev.webhook_secret,
        mcp_api_key: res.mcp_api_key || prev.mcp_api_key,
      }));
      showToast(`Novo segredo de ${type.toUpperCase()} gerado com sucesso!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao regenerar segredo.', 'error');
    }
  };

  const handleSimulateInbound = async () => {
    setIsSimulating(true);
    try {
      const payload: any = {
        event: simScenario === 'deal' ? 'deal.won' : (simScenario === 'lead' ? 'lead.won' : 'payment.received'),
        data: {
          id: `deskcomm-deal-${Date.now().toString().slice(-4)}`,
          title: simTitle,
          value: parseFloat(simAmount) || 100,
          contact: {
            name: simClient,
            email: `${simClient.toLowerCase().replace(/\s+/g, '.')}@deskcomm-lead.com`,
            phone: '11999998888',
          },
          payment_method: simScenario === 'pix' ? 'pix' : 'cartao_credito',
          date: new Date().toISOString().slice(0, 10),
        },
      };

      const res = await financialService.simulateDeskcommInbound(payload);
      showToast(res.message || 'Transação simulada e registrada com sucesso!', 'success');
      if (onTransactionCreated) onTransactionCreated();
      // Reload logs
      const updatedLogs = await financialService.getDeskcommLogs();
      setLogs(updatedLogs || []);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao simular webhook.', 'error');
    } finally {
      setIsSimulating(false);
    }
  };

  const handleTestOutbound = async () => {
    setIsTestingOutbound(true);
    setOutboundTestResult(null);
    try {
      const res = await financialService.testDeskcommOutbound({
        url: settings.outbound_webhook_url,
        token: settings.outbound_token,
      });
      setOutboundTestResult(res);
      showToast(res.success ? 'Webhook enviado ao Deskcomm com sucesso!' : 'Falha na resposta do Deskcomm.', res.success ? 'success' : 'error');
      const updatedLogs = await financialService.getDeskcommLogs();
      setLogs(updatedLogs || []);
    } catch (err: any) {
      setOutboundTestResult({ success: false, error: err.message });
      showToast(err?.message || 'Erro ao enviar webhook de teste.', 'error');
    } finally {
      setIsTestingOutbound(false);
    }
  };

  const executarTesteMcp = async () => {
    setIsTestingMcp(true);
    setMcpResult(null);
    try {
      let parsedArgs = {};
      try { parsedArgs = JSON.parse(mcpTestArgs || '{}'); } catch { /* ignore */ }
      const res = await financialService.testMcpCall(selectedMcpTool, parsedArgs);
      setMcpResult(res);
      showToast('Chamada MCP processada!', 'success');
      const updatedLogs = await financialService.getDeskcommLogs();
      setLogs(updatedLogs || []);
    } catch (err: any) {
      setMcpResult({ error: err.message });
      showToast(err?.message || 'Erro ao executar ferramenta MCP.', 'error');
    } finally {
      setIsTestingMcp(false);
    }
  };

  const handleTestMcp = async () => {
    if (!mcpToolGrava(selectedMcpTool)) {
      await executarTesteMcp();
      return;
    }
    setConfirmacao({
      acao: {
        titulo: `Vou chamar "${selectedMcpTool}", que grava no seu banco.`,
        detalhes: [
          `Ferramenta: ${selectedMcpTool}`,
          `Parâmetros: ${(() => { try { return JSON.stringify(JSON.parse(mcpTestArgs || '{}'), null, 2); } catch { return mcpTestArgs; } })()}`,
        ],
        aviso: 'Nada foi gravado até agora: confirme para executar ou cancele para descartar.',
      },
      aoConfirmar: executarTesteMcp,
    });
  };

  const mcpConfigJson = JSON.stringify({
    mcpServers: {
      "deskcomm-financial": {
        "url": mcpEndpointUrl,
        "headers": {
          "Authorization": `Bearer ${settings.mcp_api_key}`
        }
      }
    }
  }, null, 2);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="relative w-full max-w-4xl max-h-[92vh] bg-[#0D121C] border border-[#1E293B] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-[#1E293B] bg-[#0B0F17] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 to-blue-600/30 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-lg shadow-cyan-500/10">
              <Webhook className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white tracking-tight">
                  Integração Deskcomm CRM
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-950 text-cyan-300 border border-cyan-800/60">
                  WEBHOOK & MCP
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  settings.enabled ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/50' : 'bg-rose-950 text-rose-400 border border-rose-800/50'
                }`}>
                  {settings.enabled ? 'Ativo' : 'Pausado'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Conecte vendas, leads e cobranças do Deskcomm via Webhooks bidirecionais ou Model Context Protocol (MCP).
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-[#1E293B] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Selector */}
        <div className="flex border-b border-[#1E293B] bg-[#0E1522] px-5">
          <button
            onClick={() => setActiveTab('inbound')}
            className={`py-3 px-4 font-semibold text-xs border-b-2 flex items-center gap-2 transition-all ${
              activeTab === 'inbound'
                ? 'border-cyan-400 text-cyan-300 bg-cyan-950/20'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ArrowDownLeft className="w-4 h-4 text-cyan-400" />
            Webhook Receptor (Deskcomm → Sistema)
          </button>
          <button
            onClick={() => setActiveTab('outbound')}
            className={`py-3 px-4 font-semibold text-xs border-b-2 flex items-center gap-2 transition-all ${
              activeTab === 'outbound'
                ? 'border-blue-400 text-blue-300 bg-blue-950/20'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <ArrowUpRight className="w-4 h-4 text-blue-400" />
            Webhook Emissor (Sistema → Deskcomm)
          </button>
          <button
            onClick={() => setActiveTab('mcp')}
            className={`py-3 px-4 font-semibold text-xs border-b-2 flex items-center gap-2 transition-all ${
              activeTab === 'mcp'
                ? 'border-emerald-400 text-emerald-300 bg-emerald-950/20'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cpu className="w-4 h-4 text-emerald-400" />
            Servidor MCP (Agentes Inteligentes)
          </button>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
              <RefreshCw className="w-8 h-8 animate-spin text-cyan-400" />
              <p className="text-sm">Carregando configurações do Deskcomm...</p>
            </div>
          ) : (
            <>
              {/* TAB 1: INBOUND WEBHOOK */}
              {activeTab === 'inbound' && (
                <div className="space-y-6">
                  {/* Status Banner */}
                  <div className="p-4 rounded-xl bg-[#121A28] border border-cyan-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div>
                      <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Zap className="w-4 h-4 text-cyan-400" />
                        URL de Destino no Deskcomm CRM
                      </h4>
                      <p className="text-xs text-slate-400 mt-1">
                        Cadastre esta URL nas configurações de Webhook do seu Deskcomm CRM (eventos: <code className="text-cyan-300">deal.won</code>, <code className="text-cyan-300">lead.won</code>, <code className="text-cyan-300">payment.received</code>).
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.enabled}
                          onChange={e => setSettings(prev => ({ ...prev, enabled: e.target.checked }))}
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-cyan-500"></div>
                      </label>
                      <span className="text-xs font-semibold text-slate-300">
                        {settings.enabled ? 'Ativado' : 'Desativado'}
                      </span>
                    </div>
                  </div>

                  {/* Webhook URL & Secret Display */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* URL */}
                    <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-2">
                      <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                        <span>URL do Webhook Receptor</span>
                        <span className="text-[10px] text-cyan-400">Endpoint HTTP POST</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={inboundWebhookUrl}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(inboundWebhookUrl, 'inbound-url')}
                          className="p-2 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 transition-colors"
                          title="Copiar URL"
                        >
                          {copiedKey === 'inbound-url' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Você também pode passar via URL direta: <code className="text-slate-300 break-all">{inboundWebhookUrl}?token={settings.webhook_secret}</code>
                      </p>
                    </div>

                    {/* Secret Token */}
                    <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-2">
                      <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                        <span>Segredo de Autenticação (Token)</span>
                        <span className="text-[10px] text-slate-400">Header: X-Deskcomm-Token</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={settings.webhook_secret}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(settings.webhook_secret, 'inbound-secret')}
                          className="p-2 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 transition-colors"
                          title="Copiar Token"
                        >
                          {copiedKey === 'inbound-secret' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerate('webhook')}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 transition-colors"
                          title="Regenerar Segredo"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Protege seu sistema contra requisições não autorizadas.
                      </p>
                    </div>
                  </div>

                  {/* Destination Account & Category Selectors */}
                  <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-4">
                    <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                      <Settings2 className="w-3.5 h-3.5 text-cyan-400" />
                      Mapeamento Padrão de Vendas do Deskcomm
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Account */}
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">
                          Conta Bancária de Destino
                        </label>
                        <select
                          value={settings.default_account_id || ''}
                          onChange={e => setSettings(prev => ({ ...prev, default_account_id: e.target.value }))}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                        >
                          <option value="">(Primeira conta ativa disponível)</option>
                          {accounts.filter(a => a.is_active && !a.deleted_at).map(a => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Category */}
                      <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">
                          Categoria Financeira
                        </label>
                        <select
                          value={settings.default_category_id || ''}
                          onChange={e => setSettings(prev => ({ ...prev, default_category_id: e.target.value }))}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                        >
                          <option value="">(Auto-detectar Receitas de Vendas)</option>
                          {categories.filter(c => !c.deleted_at && c.type === 'receita').map(c => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Status switch */}
                      <div className="flex flex-col justify-end">
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 py-2">
                          <input
                            type="checkbox"
                            checked={settings.auto_confirm_transactions}
                            onChange={e => setSettings(prev => ({ ...prev, auto_confirm_transactions: e.target.checked }))}
                            className="rounded bg-slate-900 border-slate-700 text-cyan-500 focus:ring-0"
                          />
                          <span>Confirmar como <strong>Realizado</strong> (debita/credita de imediato)</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        disabled={isSaving}
                        className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors shadow-lg shadow-cyan-600/20"
                      >
                        {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        Salvar Mapeamentos
                      </button>
                    </div>
                  </div>

                  {/* Simulator Box */}
                  <div className="p-4 rounded-xl bg-gradient-to-br from-[#0F1726] to-[#0A101A] border border-cyan-500/30 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Play className="w-4 h-4 text-cyan-400" />
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                          Simulador de Venda Deskcomm (Teste ao Vivo)
                        </h4>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        Cria uma transação real para testar o fluxo
                      </span>
                    </div>

                    {/* Presets */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSimScenario('deal');
                          setSimClient('Carlos Alcantara');
                          setSimAmount('1850.00');
                          setSimTitle('Contrato Anual - Deskcomm CRM');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          simScenario === 'deal'
                            ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                            : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        💼 Contrato Fechado (R$ 1.850,00)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSimScenario('lead');
                          setSimClient('Mariana Souza');
                          setSimAmount('450.00');
                          setSimTitle('Assinatura Mensal Deskcomm');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          simScenario === 'lead'
                            ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                            : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        🎯 Lead Convertido (R$ 450,00)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSimScenario('pix');
                          setSimClient('Roberto Dias');
                          setSimAmount('800.00');
                          setSimTitle('Cobrança Pix Liquidada');
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          simScenario === 'pix'
                            ? 'bg-cyan-950 text-cyan-300 border-cyan-500'
                            : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        ⚡ Pagamento Pix (R$ 800,00)
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">Título / Oportunidade</label>
                        <input
                          type="text"
                          value={simTitle}
                          onChange={e => setSimTitle(e.target.value)}
                          className="w-full bg-[#080D14] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">Cliente / Lead</label>
                        <input
                          type="text"
                          value={simClient}
                          onChange={e => setSimClient(e.target.value)}
                          className="w-full bg-[#080D14] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">Valor (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={simAmount}
                          onChange={e => setSimAmount(e.target.value)}
                          className="w-full bg-[#080D14] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleSimulateInbound}
                        disabled={isSimulating}
                        className="px-4 py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-lg shadow-cyan-600/25 transition-all"
                      >
                        {isSimulating ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                        Disparar Simulação para o Sistema
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: OUTBOUND WEBHOOK */}
              {activeTab === 'outbound' && (
                <div className="space-y-6">
                  <div className="p-4 rounded-xl bg-[#121A28] border border-blue-500/20">
                    <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Send className="w-4 h-4 text-blue-400" />
                      Disparos Automáticos para o Deskcomm CRM
                    </h4>
                    <p className="text-xs text-slate-400 mt-1">
                      Configure a URL do Deskcomm para receber notificações em tempo real sempre que movimentações, receitas ou pagamentos ocorrerem no sistema.
                    </p>
                  </div>

                  {/* Destination URL & Token */}
                  <div className="space-y-4 p-4 rounded-xl bg-[#0F1623] border border-[#1E293B]">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        URL do Webhook do Deskcomm CRM
                      </label>
                      <input
                        type="url"
                        placeholder="https://api.deskcomm.com.br/v1/webhooks/sua-chave"
                        value={settings.outbound_webhook_url || ''}
                        onChange={e => setSettings(prev => ({ ...prev, outbound_webhook_url: e.target.value }))}
                        className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400 font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        Token de Autorização / API Key do Deskcomm (Opcional)
                      </label>
                      <input
                        type="password"
                        placeholder="Bearer token ou API Key fornecida pelo Deskcomm"
                        value={settings.outbound_token || ''}
                        onChange={e => setSettings(prev => ({ ...prev, outbound_token: e.target.value }))}
                        className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-400 font-mono"
                      />
                    </div>

                    {/* Trigger Event Toggles */}
                    <div className="pt-2">
                      <label className="block text-xs font-semibold text-slate-300 mb-2">
                        Eventos que disparam para o Deskcomm
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#090D14] border border-[#1E293B] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.outbound_events?.on_income}
                            onChange={e => setSettings(prev => ({
                              ...prev,
                              outbound_events: { ...prev.outbound_events, on_income: e.target.checked }
                            }))}
                            className="rounded bg-slate-900 border-slate-700 text-blue-500 focus:ring-0"
                          />
                          <span className="text-xs text-slate-200">Nova Receita / Pagamento Recebido</span>
                        </label>
                        <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#090D14] border border-[#1E293B] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.outbound_events?.on_expense}
                            onChange={e => setSettings(prev => ({
                              ...prev,
                              outbound_events: { ...prev.outbound_events, on_expense: e.target.checked }
                            }))}
                            className="rounded bg-slate-900 border-slate-700 text-blue-500 focus:ring-0"
                          />
                          <span className="text-xs text-slate-200">Nova Despesa / Conta Paga</span>
                        </label>
                        <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#090D14] border border-[#1E293B] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.outbound_events?.on_payable_due}
                            onChange={e => setSettings(prev => ({
                              ...prev,
                              outbound_events: { ...prev.outbound_events, on_payable_due: e.target.checked }
                            }))}
                            className="rounded bg-slate-900 border-slate-700 text-blue-500 focus:ring-0"
                          />
                          <span className="text-xs text-slate-200">Conta a Pagar Vencendo</span>
                        </label>
                        <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#090D14] border border-[#1E293B] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.outbound_events?.on_goal_achieved}
                            onChange={e => setSettings(prev => ({
                              ...prev,
                              outbound_events: { ...prev.outbound_events, on_goal_achieved: e.target.checked }
                            }))}
                            className="rounded bg-slate-900 border-slate-700 text-blue-500 focus:ring-0"
                          />
                          <span className="text-xs text-slate-200">Meta Financeira Atingida</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <button
                        type="button"
                        onClick={handleTestOutbound}
                        disabled={isTestingOutbound || !settings.outbound_webhook_url}
                        className="px-3.5 py-2 bg-blue-950 hover:bg-blue-900 text-blue-300 border border-blue-700/50 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-50"
                      >
                        {isTestingOutbound ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        Testar Conexão com Deskcomm (Ping)
                      </button>

                      <button
                        type="button"
                        onClick={handleSaveSettings}
                        disabled={isSaving}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors shadow-lg shadow-blue-600/20"
                      >
                        {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        Salvar Configurações
                      </button>
                    </div>

                    {outboundTestResult && (
                      <div className={`p-3 rounded-lg border text-xs font-mono mt-3 ${
                        outboundTestResult.success
                          ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300'
                          : 'bg-rose-950/40 border-rose-700/50 text-rose-300'
                      }`}>
                        <div className="flex items-center gap-2 font-bold mb-1">
                          {outboundTestResult.success ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                          Resultado do Teste: {outboundTestResult.status ? `HTTP ${outboundTestResult.status}` : 'Erro'}
                        </div>
                        <pre className="text-[11px] overflow-x-auto whitespace-pre-wrap">
                          {JSON.stringify(outboundTestResult, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: MCP (MODEL CONTEXT PROTOCOL) */}
              {activeTab === 'mcp' && (
                <div className="space-y-6">
                  <div className="p-4 rounded-xl bg-gradient-to-br from-[#0F1E19] to-[#0A1410] border border-emerald-500/30">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/40">
                        <Cpu className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white flex items-center gap-2">
                          Servidor MCP (Model Context Protocol) Ativo
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-900/60 text-emerald-300 border border-emerald-700">
                            JSON-RPC 2.0
                          </span>
                        </h4>
                        <p className="text-xs text-slate-400">
                          Permite que agentes autônomos do Deskcomm CRM e assistentes LLM (Claude, Cursor, OpenAI) consultem saldos e criem movimentações nativamente.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* MCP Endpoints & Token */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-2">
                      <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                        <span>URL do Servidor MCP</span>
                        <span className="text-[10px] text-emerald-400">Endpoint HTTP / SSE</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={mcpEndpointUrl}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(mcpEndpointUrl, 'mcp-url')}
                          className="p-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors"
                          title="Copiar URL"
                        >
                          {copiedKey === 'mcp-url' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Compatível com qualquer cliente compatível com a especificação Model Context Protocol.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-2">
                      <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                        <span>Chave de Acesso MCP (API Key)</span>
                        <span className="text-[10px] text-slate-400">Bearer Token</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={settings.mcp_api_key}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopy(settings.mcp_api_key, 'mcp-key')}
                          className="p-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors"
                          title="Copiar Token"
                        >
                          {copiedKey === 'mcp-key' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerate('mcp')}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 transition-colors"
                          title="Regenerar Token MCP"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Chave única passada no cabeçalho <code className="text-emerald-300">Authorization: Bearer</code>
                      </p>
                    </div>
                  </div>

                  {/* MCP Config Snippet */}
                  <div className="p-4 rounded-xl bg-[#0B0F17] border border-[#1E293B] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300 flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                        Configuração para Agentes Deskcomm / Claude Desktop / Cursor
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(mcpConfigJson, 'mcp-json')}
                        className="px-2.5 py-1 text-xs bg-[#1E293B] hover:bg-[#2A374D] text-slate-200 rounded flex items-center gap-1 transition-colors"
                      >
                        {copiedKey === 'mcp-json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        Copiar JSON de Conexão
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-[#06090E] border border-[#16202E] text-[11px] text-emerald-300 font-mono overflow-x-auto">
                      {mcpConfigJson}
                    </pre>
                  </div>

                  {/* MCP Interactive Tool Tester */}
                  <div className="p-4 rounded-xl bg-[#0F1623] border border-[#1E293B] space-y-4">
                    <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      Testador de Ferramenta MCP Interativo
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">Ferramenta MCP</label>
                        <select
                          value={selectedMcpTool}
                          onChange={e => {
                            const val = e.target.value;
                            setSelectedMcpTool(val);
                            if (val === 'get_financial_summary') setMcpTestArgs('{}');
                            else if (val === 'list_accounts') setMcpTestArgs('{}');
                            else if (val === 'create_transaction') setMcpTestArgs('{\n  "description": "Venda Deskcomm",\n  "amount": 250.00,\n  "type": "receita",\n  "client_name": "Cliente VIP"\n}');
                            else if (val === 'list_pending_payables') setMcpTestArgs('{\n  "overdue_only": false\n}');
                            else if (val === 'search_transactions') setMcpTestArgs('{\n  "query": "Deskcomm",\n  "limit": 5\n}');
                          }}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-2 text-xs text-white focus:outline-none"
                        >
                          <option value="get_financial_summary">get_financial_summary (Resumo Mensal)</option>
                          <option value="list_accounts">list_accounts (Saldos de Carteiras)</option>
                          <option value="create_transaction">create_transaction (Registrar Venda)</option>
                          <option value="list_pending_payables">list_pending_payables (Contas Pendentes)</option>
                          <option value="search_transactions">search_transactions (Buscar Transações)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">Parâmetros JSON (arguments)</label>
                        <textarea
                          rows={3}
                          value={mcpTestArgs}
                          onChange={e => setMcpTestArgs(e.target.value)}
                          className="w-full bg-[#090D14] border border-[#1F2C3F] rounded-lg px-3 py-1.5 text-xs text-emerald-300 font-mono focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleTestMcp}
                        disabled={isTestingMcp}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors shadow-lg shadow-emerald-600/20"
                      >
                        {isTestingMcp ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                        Executar Chamada MCP
                      </button>
                    </div>

                    {mcpResult && (
                      <div className="p-3 rounded-lg bg-[#06090E] border border-emerald-900/50 text-xs font-mono space-y-1">
                        <span className="text-[10px] text-emerald-400 font-bold uppercase">Resposta JSON-RPC 2.0:</span>
                        <pre className="text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-48">
                          {JSON.stringify(mcpResult, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* INTEGRATED LOGS / AUDIT TRAIL */}
              <div className="p-4 rounded-xl bg-[#0B0F17] border border-[#1E293B] space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    Histórico & Logs de Integração Deskcomm ({logs.length})
                  </h4>
                  <button
                    type="button"
                    onClick={async () => {
                      const updated = await financialService.getDeskcommLogs();
                      setLogs(updated || []);
                    }}
                    className="text-xs text-slate-400 hover:text-white flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Atualizar
                  </button>
                </div>

                {logs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    Nenhum evento registrado ainda. Dispare uma simulação acima para ver os logs em tempo real.
                  </p>
                ) : (
                  <div className="divide-y divide-[#1E293B] max-h-60 overflow-y-auto">
                    {logs.map(log => {
                      const isExpanded = expandedLogId === log.id;
                      return (
                        <div key={log.id} className="py-2.5">
                          <div
                            onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                            className="flex items-center justify-between cursor-pointer hover:bg-[#121A26] p-1.5 rounded-lg transition-colors"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                log.direction === 'inbound'
                                  ? 'bg-cyan-950 text-cyan-300 border border-cyan-800'
                                  : (log.direction === 'outbound' ? 'bg-blue-950 text-blue-300 border border-blue-800' : 'bg-emerald-950 text-emerald-300 border border-emerald-800')
                              }`}>
                                {log.direction.toUpperCase()}
                              </span>
                              <span className={`w-2 h-2 rounded-full ${
                                log.status === 'success' ? 'bg-emerald-400' : 'bg-rose-400'
                              }`} />
                              <span className="text-xs font-semibold text-white">
                                {log.event}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                {new Date(log.created_at).toLocaleTimeString('pt-BR')} - {new Date(log.created_at).toLocaleDateString('pt-BR')}
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono text-slate-400">
                                HTTP {log.status_code}
                              </span>
                              {isExpanded ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-2 p-3 rounded-lg bg-[#070A0F] border border-[#1A2433] space-y-2 text-[11px] font-mono">
                              <div>
                                <span className="text-slate-400 block mb-0.5">Payload Enviado / Recebido:</span>
                                <pre className="text-cyan-300 overflow-x-auto whitespace-pre-wrap max-h-36">
                                  {JSON.stringify(log.payload, null, 2)}
                                </pre>
                              </div>
                              {log.response && (
                                <div>
                                  <span className="text-slate-400 block mb-0.5">Resposta do Sistema / Deskcomm:</span>
                                  <pre className="text-emerald-300 overflow-x-auto whitespace-pre-wrap max-h-36">
                                    {JSON.stringify(log.response, null, 2)}
                                  </pre>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#1E293B] bg-[#0B0F17] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <span>Suporte completo a Webhooks e Model Context Protocol (MCP v2024-11-05).</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-semibold transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>

      <ActionConfirmModal
        isOpen={Boolean(confirmacao)}
        acao={confirmacao?.acao ?? null}
        loading={isTestingMcp}
        onConfirm={() => {
          const acao = confirmacao;
          setConfirmacao(null);
          if (acao) void acao.aoConfirmar();
        }}
        onCancel={() => setConfirmacao(null)}
      />
    </div>
  );
};
