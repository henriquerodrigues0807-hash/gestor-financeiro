import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Cpu,
  Play,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Power,
  Terminal,
  Database,
  Clock,
  Trash2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  SlidersHorizontal,
  Wrench,
  CalendarClock,
  Pause,
  Wand2,
} from 'lucide-react';
import { FinancialAccount, Category, PayableItem, FinancialGoal, Transaction } from '../types/financial';
import {
  DeskcommSettings,
  DeskcommLog,
  McpToolDefinition,
  McpResourceDefinition,
  McpSchedule,
  McpScheduleFrequency,
  McpScheduleTargetKind,
} from '../types/deskcomm';
import { financialService } from '../services/financialService';
import { getMcpToolDefinitions, getMcpResourceDefinitions } from '../utils/deskcommIntegration';
import { MCP_MUTATING_TOOLS, mcpToolGrava } from '../utils/mcpMutatingTools';
import { ActionConfirmModal, ConfirmAction } from './ActionConfirmModal';
import {
  WEEKDAY_LABELS_PT,
  formatScheduleCadence,
  parseNaturalMcpSchedulePrompt,
} from '../utils/mcpScheduler';

interface McpViewProps {
  accounts: FinancialAccount[];
  categories: Category[];
  payables: PayableItem[];
  goals?: FinancialGoal[];
  transactions?: Transaction[];
  onDataModified: () => Promise<void> | void;
  showToast: (message: string, type?: 'success' | 'error') => void;
}

type McpSubTab = 'tools' | 'resources' | 'schedules' | 'clients' | 'logs';
type ClientSnippetFormat = 'cursor' | 'claude' | 'curl';

// Ferramentas MCP que gravam: agora vem de src/utils/mcpMutatingTools.ts, o
// mesmo conjunto que o servidor usa. Nenhuma delas roda sem confirmação na tela.
const MUTATING_TOOLS = MCP_MUTATING_TOOLS;

function buildDefaultArgsForTool(
  tool: McpToolDefinition | undefined,
  accounts: FinancialAccount[],
  categories: Category[],
  payables: PayableItem[],
  goals: FinancialGoal[],
  transactions: Transaction[],
  settings: DeskcommSettings | null
): Record<string, any> {
  if (!tool) return {};
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date();
  const activeAccountsList = accounts.filter(a => a.is_active && !a.deleted_at);
  const activeAccId =
    settings?.default_account_id ||
    activeAccountsList[0]?.id ||
    '';
  const secondActiveAccId =
    activeAccountsList.find(a => a.id !== activeAccId)?.id || '';
  const pendingPayableId =
    payables.find(p => p.status === 'pendente' && !p.deleted_at)?.id || '';
  const expenseCatId =
    categories.find(c => !c.deleted_at && c.type === 'despesa')?.id || '';
  const firstGoalId = goals[0]?.id || '';
  const latestTxId =
    transactions.find(t => !t.deleted_at)?.id || '';

  switch (tool.name) {
    case 'get_financial_summary':
    case 'list_budgets_and_goals':
      return {
        month: now.getMonth() + 1,
        year: now.getFullYear(),
      };
    case 'list_accounts':
      return { active_only: true };
    case 'create_account':
      return {
        name: 'Nova Carteira MCP',
        account_type: 'banco',
        initial_balance: 0,
        initial_balance_date: `${today.slice(0, 7)}-01`,
        color: '#10B981',
      };
    case 'list_categories':
      return {};
    case 'create_category':
      return {
        name: 'Nova Categoria MCP',
        type: 'despesa',
        color: '#10B981',
      };
    case 'list_pending_payables':
      return { overdue_only: false };
    case 'search_transactions':
      return { query: '', limit: 10 };
    case 'create_transaction':
      return {
        description: 'Lançamento via MCP',
        amount: 100,
        type: 'receita',
        account_id: activeAccId,
        category_id: settings?.default_category_id || '',
        transaction_date: today,
        status: 'realizado',
        payment_method: 'pix',
      };
    case 'transfer_between_accounts':
      return {
        source_account_id: activeAccId,
        destination_account_id: secondActiveAccId,
        amount: 50,
        description: 'Transferência entre carteiras via MCP',
        transaction_date: today,
        status: 'realizado',
      };
    case 'create_installment_purchase':
      return {
        account_id: activeAccId,
        description: 'Compra Parcelada via MCP',
        total_amount: 300,
        installments_count: 3,
        purchase_date: today,
        payment_method: 'cartao_credito',
        initial_status: 'realizado',
      };
    case 'delete_transaction':
      return {
        transaction_id: latestTxId,
        delete_group: false,
      };
    case 'create_payable':
      return {
        description: 'Nova conta via MCP',
        amount: 120,
        due_date: today,
        expected_account_id: activeAccId,
      };
    case 'pay_payable':
      return {
        payable_id: pendingPayableId,
        account_id: activeAccId,
        payment_date: today,
        payment_method: 'pix',
      };
    case 'create_budget':
      return {
        category_id: expenseCatId,
        budget_amount: 500,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        alert_threshold_percentage: 80,
      };
    case 'create_goal':
      return {
        title: 'Meta Financeira MCP',
        target_amount: 1000,
        current_amount: 0,
        account_id: activeAccId,
      };
    case 'contribute_goal':
      return {
        goal_id: firstGoalId,
        type: 'aporte',
        amount: 100,
        date: today,
      };
    default:
      return {};
  }
}

export const McpView: React.FC<McpViewProps> = ({
  accounts,
  categories,
  payables,
  goals = [],
  transactions = [],
  onDataModified,
  showToast,
}) => {
  const [settings, setSettings] = useState<DeskcommSettings | null>(null);
  const [isLoadingSettings, setIsLoadingSettings] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  const [subTab, setSubTab] = useState<McpSubTab>('tools');
  const [showKey, setShowKey] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [handshakeState, setHandshakeState] = useState<{
    checked: boolean;
    ok: boolean;
    durationMs?: number;
    serverName?: string;
    serverVersion?: string;
    protocolVersion?: string;
    errorMessage?: string;
  }>({ checked: false, ok: false });
  const [isTestingHandshake, setIsTestingHandshake] = useState(false);

  const [tools, setTools] = useState<McpToolDefinition[]>(() => getMcpToolDefinitions());
  const [resources, setResources] = useState<McpResourceDefinition[]>(() => getMcpResourceDefinitions());

  const [selectedToolName, setSelectedToolName] = useState<string>('get_financial_summary');
  const [inputMode, setInputMode] = useState<'form' | 'json'>('form');
  const [toolFormArgs, setToolFormArgs] = useState<Record<string, any>>({});
  const [toolJsonArgs, setToolJsonArgs] = useState<string>('{}');
  const [isExecutingTool, setIsExecutingTool] = useState(false);
  const [lastRpcExchange, setLastRpcExchange] = useState<{
    durationMs: number;
    httpStatus: number;
    ok: boolean;
    request: any;
    response: any;
  } | null>(null);

  const [selectedResourceUri, setSelectedResourceUri] = useState<string>('financial://summary/current');
  const [isReadingResource, setIsReadingResource] = useState(false);
  const [resourceOutput, setResourceOutput] = useState<{
    uri: string;
    durationMs: number;
    ok: boolean;
    parsedData?: any;
    rawResponse: any;
  } | null>(null);

  const [clientFormat, setClientFormat] = useState<ClientSnippetFormat>('cursor');
  const [includeSecretInSnippet, setIncludeSecretInSnippet] = useState(false);

  const [logs, setLogs] = useState<DeskcommLog[]>([]);
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'success' | 'error'>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  // Scheduled MCP commands state
  const [schedules, setSchedules] = useState<McpSchedule[]>([]);
  const [isLoadingSchedules, setIsLoadingSchedules] = useState(false);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [runningScheduleId, setRunningScheduleId] = useState<string | null>(null);
  // Confirmação obrigatória antes de qualquer ferramenta MCP que grava
  const [confirmacao, setConfirmacao] = useState<{ acao: ConfirmAction; aoConfirmar: () => void } | null>(null);
  const [confirmDeleteScheduleId, setConfirmDeleteScheduleId] = useState<string | null>(null);
  const [expandedScheduleId, setExpandedScheduleId] = useState<string | null>(null);

  const [schedPrompt, setSchedPrompt] = useState('verificar contas a pagar todo dia 01');
  const [schedName, setSchedName] = useState('Verificar contas a pagar todo dia 01');
  const [schedTargetKind, setSchedTargetKind] = useState<McpScheduleTargetKind>('tool');
  const [schedToolName, setSchedToolName] = useState('list_pending_payables');
  const [schedResourceUri, setSchedResourceUri] = useState('financial://payables/pending');
  const [schedToolArgsJson, setSchedToolArgsJson] = useState('{\n  "overdue_only": false\n}');
  const [schedFrequency, setSchedFrequency] = useState<McpScheduleFrequency>('monthly');
  const [schedDayOfMonth, setSchedDayOfMonth] = useState<number>(1);
  const [schedDayOfWeek, setSchedDayOfWeek] = useState<number>(1);
  const [schedRunTime, setSchedRunTime] = useState('08:00');
  const [schedRunDate, setSchedRunDate] = useState(() => new Date().toISOString().slice(0, 10));

  const activeAccounts = useMemo(
    () => accounts.filter(a => a.is_active && !a.deleted_at),
    [accounts]
  );
  const activeCategories = useMemo(
    () => categories.filter(c => !c.deleted_at),
    [categories]
  );
  const pendingPayables = useMemo(
    () => payables.filter(p => p.status === 'pendente' && !p.deleted_at),
    [payables]
  );
  const recentTransactions = useMemo(
    () =>
      transactions
        .filter(t => !t.deleted_at)
        .slice()
        .sort((a, b) => (b.transaction_date || '').localeCompare(a.transaction_date || ''))
        .slice(0, 40),
    [transactions]
  );

  const mcpEndpointUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/api/mcp';
    return `${window.location.origin}/api/mcp`;
  }, []);

  const selectedTool = useMemo(
    () => tools.find(t => t.name === selectedToolName) || tools[0],
    [tools, selectedToolName]
  );

  const loadLogs = useCallback(async () => {
    setIsLoadingLogs(true);
    try {
      const mcpLogs = await financialService.getDeskcommLogs('mcp');
      setLogs(mcpLogs || []);
    } catch {
      // ignore initial log failure if not authenticated
    } finally {
      setIsLoadingLogs(false);
    }
  }, []);

  const runHandshakeAndCatalog = useCallback(async (apiKey: string, silent = false) => {
    setIsTestingHandshake(true);
    try {
      const initRes = await financialService.callMcpRpc(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            clientInfo: { name: 'gestor-financeiro-mcp-studio', version: '1.0.0' },
          },
        },
        apiKey
      );

      if (!initRes.ok) {
        const msg = initRes.body?.error?.message || `Falha HTTP ${initRes.status}`;
        setHandshakeState({
          checked: true,
          ok: false,
          durationMs: initRes.durationMs,
          errorMessage: msg,
        });
        if (!silent) showToast(msg, 'error');
        return;
      }

      const [pingRes, toolsRes, resourcesRes] = await Promise.all([
        financialService.callMcpRpc({ jsonrpc: '2.0', id: 2, method: 'ping' }, apiKey),
        financialService.callMcpRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, apiKey),
        financialService.callMcpRpc({ jsonrpc: '2.0', id: 4, method: 'resources/list' }, apiKey),
      ]);

      if (toolsRes.ok && Array.isArray(toolsRes.body?.result?.tools)) {
        setTools(toolsRes.body.result.tools);
      }
      if (resourcesRes.ok && Array.isArray(resourcesRes.body?.result?.resources)) {
        setResources(resourcesRes.body.result.resources);
      }

      const serverInfo = initRes.body?.result?.serverInfo || {};
      const avgLatency = Math.round((initRes.durationMs + pingRes.durationMs) / 2);
      setHandshakeState({
        checked: true,
        ok: pingRes.ok,
        durationMs: avgLatency,
        serverName: serverInfo.name || 'financial-deskcomm-mcp',
        serverVersion: serverInfo.version || '1.1.0',
        protocolVersion: initRes.body?.result?.protocolVersion || '2024-11-05',
      });

      if (!silent) {
        showToast('Handshake MCP validado com sucesso.', 'success');
      }
    } catch (err: any) {
      setHandshakeState({
        checked: true,
        ok: false,
        errorMessage: err?.message || 'Erro de rede ao conectar no servidor MCP.',
      });
      if (!silent) showToast(err?.message || 'Erro ao testar conexão MCP.', 'error');
    } finally {
      setIsTestingHandshake(false);
    }
  }, [showToast]);

  const loadSchedules = useCallback(async () => {
    setIsLoadingSchedules(true);
    try {
      const items = await financialService.getMcpSchedules();
      setSchedules(items || []);
    } catch {
      // ignore if unauthenticated
    } finally {
      setIsLoadingSchedules(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      setIsLoadingSettings(true);
      try {
        const [fetchedSettings, fetchedLogs, fetchedSchedules] = await Promise.all([
          financialService.getDeskcommSettings(),
          financialService.getDeskcommLogs('mcp'),
          financialService.getMcpSchedules(),
        ]);
        if (!active) return;
        setSettings(fetchedSettings);
        setLogs(fetchedLogs || []);
        setSchedules(fetchedSchedules || []);
        if (fetchedSettings?.mcp_enabled === false) {
          setHandshakeState({
            checked: true,
            ok: false,
            errorMessage: 'Servidor MCP desativado nas configurações.',
          });
        } else if (fetchedSettings?.mcp_api_key) {
          await runHandshakeAndCatalog(fetchedSettings.mcp_api_key, true);
        }
      } catch (err: any) {
        if (active) showToast(err?.message || 'Erro ao carregar configurações MCP.', 'error');
      } finally {
        if (active) setIsLoadingSettings(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [runHandshakeAndCatalog, showToast]);

  useEffect(() => {
    const defaults = buildDefaultArgsForTool(
      selectedTool,
      accounts,
      categories,
      payables,
      goals,
      transactions,
      settings
    );
    setToolFormArgs(defaults);
    setToolJsonArgs(JSON.stringify(defaults, null, 2));
  }, [selectedToolName, tools, settings?.default_account_id, settings?.default_category_id]);

  const handleCopy = (text: string, id: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 2200);
  };

  const handleToggleMcpServer = async () => {
    if (!settings) return;
    const nextEnabled = !settings.mcp_enabled;
    setIsSavingSettings(true);
    try {
      const updated = await financialService.updateDeskcommSettings({
        ...settings,
        mcp_enabled: nextEnabled,
      });
      setSettings(updated);
      showToast(
        nextEnabled ? 'Servidor MCP ativado.' : 'Servidor MCP desativado.',
        'success'
      );
      if (nextEnabled) {
        await runHandshakeAndCatalog(updated.mcp_api_key, true);
      } else {
        setHandshakeState({
          checked: true,
          ok: false,
          errorMessage: 'Servidor MCP desativado nas configurações.',
        });
      }
    } catch (err: any) {
      showToast(err?.message || 'Erro ao alterar status do servidor MCP.', 'error');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleSaveDefaults = async () => {
    if (!settings) return;
    setIsSavingSettings(true);
    try {
      const updated = await financialService.updateDeskcommSettings({
        ...settings,
        default_account_id: settings.default_account_id || '',
        default_category_id: settings.default_category_id || '',
      });
      setSettings(updated);
      showToast('Padrões de execução MCP salvos.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar padrões do servidor MCP.', 'error');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleRegenerateKey = async () => {
    setIsRegenerating(true);
    try {
      const res = await financialService.regenerateDeskcommSecret('mcp');
      const nextKey = res.mcp_api_key || '';
      setSettings(prev => (prev ? { ...prev, mcp_api_key: nextKey } : prev));
      setConfirmRegenerate(false);
      showToast('Nova chave de acesso MCP gerada. A chave anterior foi revogada.', 'success');
      if (nextKey) {
        await runHandshakeAndCatalog(nextKey, true);
      }
    } catch (err: any) {
      showToast(err?.message || 'Erro ao regenerar chave MCP.', 'error');
    } finally {
      setIsRegenerating(false);
    }
  };

  const updateToolArg = (key: string, value: any) => {
    setToolFormArgs(prev => {
      const next = { ...prev, [key]: value };
      setToolJsonArgs(JSON.stringify(next, null, 2));
      return next;
    });
  };

  const handleSwitchInputMode = (nextMode: 'form' | 'json') => {
    if (nextMode === 'form' && inputMode === 'json') {
      try {
        const parsed = JSON.parse(toolJsonArgs || '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setToolFormArgs(parsed);
        }
      } catch {
        showToast('JSON inválido: corrija a sintaxe antes de alternar para o formulário.', 'error');
        return;
      }
    } else if (nextMode === 'json' && inputMode === 'form') {
      setToolJsonArgs(JSON.stringify(toolFormArgs, null, 2));
    }
    setInputMode(nextMode);
  };

  const executarFerramentaMcp = async (argsToSend: Record<string, any>) => {
    if (!selectedTool) return;

    const rpcPayload = {
      jsonrpc: '2.0' as const,
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: selectedTool.name,
        arguments: argsToSend,
      },
    };

    setIsExecutingTool(true);
    try {
      const res = await financialService.callMcpRpc(rpcPayload, settings?.mcp_api_key);
      setLastRpcExchange({
        durationMs: res.durationMs,
        httpStatus: res.status,
        ok: res.ok,
        request: rpcPayload,
        response: res.body,
      });

      if (!res.ok) {
        showToast(res.body?.error?.message || `Erro MCP (${res.status})`, 'error');
      } else {
        showToast(`Ferramenta '${selectedTool.name}' executada com sucesso.`, 'success');
        if (MUTATING_TOOLS.has(selectedTool.name)) {
          await onDataModified();
        }
      }
      await loadLogs();
    } catch (err: any) {
      showToast(err?.message || 'Erro ao executar ferramenta MCP.', 'error');
    } finally {
      setIsExecutingTool(false);
    }
  };

  const handleExecuteTool = async () => {
    if (!selectedTool) return;
    let argsToSend: Record<string, any> = {};

    if (inputMode === 'json') {
      try {
        argsToSend = JSON.parse(toolJsonArgs || '{}');
      } catch {
        showToast('JSON de argumentos inválido. Verifique a sintaxe.', 'error');
        return;
      }
    } else {
      argsToSend = { ...toolFormArgs };
      for (const [key, val] of Object.entries(argsToSend)) {
        if (val === '' || val === undefined) {
          delete argsToSend[key];
        }
      }
    }

    // Ferramenta que grava: nada roda antes do dono ver o que será gravado.
    if (mcpToolGrava(selectedTool.name)) {
      setConfirmacao({
        acao: {
          titulo: `Vou executar a ferramenta "${selectedTool.name}" que grava no seu banco.`,
          detalhes: [
            `Ferramenta: ${selectedTool.name}`,
            `Argumentos: ${JSON.stringify(argsToSend, null, 2) || '{}'}`,
          ],
          aviso: 'Nada foi gravado até agora: confirme para executar ou cancele para descartar.',
        },
        aoConfirmar: () => executarFerramentaMcp(argsToSend),
      });
      return;
    }

    await executarFerramentaMcp(argsToSend);
  };

  const handleReadResource = async (uri: string) => {
    setSelectedResourceUri(uri);
    setIsReadingResource(true);
    try {
      const res = await financialService.callMcpRpc(
        {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'resources/read',
          params: { uri },
        },
        settings?.mcp_api_key
      );

      let parsedData: any = undefined;
      const rawText = res.body?.result?.contents?.[0]?.text;
      if (typeof rawText === 'string') {
        try {
          parsedData = JSON.parse(rawText);
        } catch {
          parsedData = rawText;
        }
      }

      setResourceOutput({
        uri,
        durationMs: res.durationMs,
        ok: res.ok,
        parsedData,
        rawResponse: res.body,
      });

      if (!res.ok) {
        showToast(res.body?.error?.message || 'Erro ao ler recurso MCP.', 'error');
      }
      await loadLogs();
    } catch (err: any) {
      showToast(err?.message || 'Erro de rede ao ler recurso MCP.', 'error');
    } finally {
      setIsReadingResource(false);
    }
  };

  const handleInterpretSchedulePrompt = (customPrompt?: string) => {
    const text = (customPrompt ?? schedPrompt).trim();
    if (!text) {
      showToast('Digite um comando para interpretar (ex: verificar contas a pagar todo dia 01).', 'error');
      return;
    }
    const parsed = parseNaturalMcpSchedulePrompt(text);
    setSchedPrompt(text);
    setSchedName(parsed.name);
    setSchedTargetKind(parsed.target_kind);
    if (parsed.tool_name) setSchedToolName(parsed.tool_name);
    if (parsed.resource_uri) setSchedResourceUri(parsed.resource_uri);
    setSchedToolArgsJson(JSON.stringify(parsed.tool_args || {}, null, 2));
    setSchedFrequency(parsed.frequency);
    if (parsed.day_of_month) setSchedDayOfMonth(parsed.day_of_month);
    if (parsed.day_of_week !== undefined) setSchedDayOfWeek(parsed.day_of_week);
    setSchedRunTime(parsed.run_time);
    showToast(`Comando interpretado: ${parsed.tool_name || parsed.resource_uri}`, 'success');
  };

  const handlePrefillScheduleFromCurrentTool = () => {
    if (!selectedTool) return;
    let argsObj: Record<string, any> = {};
    if (inputMode === 'json') {
      try {
        argsObj = JSON.parse(toolJsonArgs || '{}');
      } catch {
        argsObj = {};
      }
    } else {
      argsObj = { ...toolFormArgs };
      for (const [k, v] of Object.entries(argsObj)) {
        if (v === '' || v === undefined) delete argsObj[k];
      }
    }
    setSchedTargetKind('tool');
    setSchedToolName(selectedTool.name);
    setSchedToolArgsJson(JSON.stringify(argsObj, null, 2));
    setSchedName(`Executar ${selectedTool.name} todo dia ${String(schedDayOfMonth).padStart(2, '0')}`);
    setSchedPrompt('');
    setSubTab('schedules');
  };

  const salvarAgendaMcp = async (parsedArgs: Record<string, any>) => {
    setIsSavingSchedule(true);
    try {
      const created = await financialService.createMcpSchedule({
        name: schedName.trim(),
        command_text: schedPrompt.trim() || schedName.trim(),
        target_kind: schedTargetKind,
        tool_name: schedTargetKind === 'tool' ? schedToolName : undefined,
        tool_args: schedTargetKind === 'tool' ? parsedArgs : undefined,
        resource_uri: schedTargetKind === 'resource' ? schedResourceUri : undefined,
        frequency: schedFrequency,
        day_of_month: schedFrequency === 'monthly' ? schedDayOfMonth : undefined,
        day_of_week: schedFrequency === 'weekly' ? schedDayOfWeek : undefined,
        run_time: schedRunTime,
        run_date: schedFrequency === 'once' ? schedRunDate : undefined,
        is_active: true,
      });
      setSchedules(prev => [created, ...prev]);
      showToast('Comando MCP agendado e salvo com sucesso.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar agendamento MCP.', 'error');
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedArgs: Record<string, any> = {};
    if (schedTargetKind === 'tool') {
      try {
        const obj = JSON.parse(schedToolArgsJson || '{}');
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          showToast('Argumentos da ferramenta devem ser um objeto JSON válido.', 'error');
          return;
        }
        parsedArgs = obj;
      } catch {
        showToast('JSON de argumentos inválido. Verifique a sintaxe antes de salvar.', 'error');
        return;
      }
    }

    // Ferramenta que grava: o dono confirma, porque esse agendamento vai
    // gravar sozinho na hora marcada, sem pedir nada de novo.
    if (schedTargetKind === 'tool' && mcpToolGrava(schedToolName)) {
      const cadencia =
        schedFrequency === 'daily' ? 'todo dia'
        : schedFrequency === 'weekly' ? 'toda semana'
        : schedFrequency === 'monthly' ? 'todo mês'
        : 'uma única vez';
      setConfirmacao({
        acao: {
          titulo: `Este agendamento vai gravar no seu banco sozinho, ${cadencia}.`,
          detalhes: [
            `Nome: ${schedName.trim() || '(sem nome)'}`,
            `Ferramenta: ${schedToolName}`,
            `Argumentos: ${JSON.stringify(parsedArgs, null, 2)}`,
          ],
          aviso: 'Confirme para criar o agendamento com escrita. Ele vai rodar sozinho na hora marcada.',
        },
        aoConfirmar: () => salvarAgendaMcp(parsedArgs),
      });
      return;
    }

    await salvarAgendaMcp(parsedArgs);
  };

  const executarAgendaMcp = async (sched: McpSchedule) => {
    setRunningScheduleId(sched.id);
    try {
      const result = await financialService.runMcpScheduleNow(sched.id);
      setSchedules(prev => prev.map(item => (item.id === sched.id ? result.schedule : item)));
      setExpandedScheduleId(sched.id);
      if (result.schedule.last_status === 'error') {
        showToast(result.schedule.last_summary || 'Erro ao executar comando agendado.', 'error');
      } else {
        showToast(`Agendamento '${sched.name}' executado (${result.durationMs} ms).`, 'success');
        if (sched.target_kind === 'tool' && sched.tool_name && MUTATING_TOOLS.has(sched.tool_name)) {
          await onDataModified();
        }
      }
      await loadLogs();
    } catch (err: any) {
      showToast(err?.message || 'Erro ao executar agendamento MCP.', 'error');
    } finally {
      setRunningScheduleId(null);
    }
  };

  const handleRunScheduleNow = async (sched: McpSchedule) => {
    // Agendamento que grava: mesma confirmação antes de rodar.
    if (sched.target_kind === 'tool' && mcpToolGrava(sched.tool_name)) {
      setConfirmacao({
        acao: {
          titulo: `Vou executar agora o agendamento "${sched.name}", que grava no seu banco.`,
          detalhes: [
            `Ferramenta: ${sched.tool_name}`,
            `Argumentos: ${JSON.stringify(sched.tool_args || {}, null, 2)}`,
          ],
          aviso: 'Nada foi gravado até agora: confirme para executar ou cancele para descartar.',
        },
        aoConfirmar: () => executarAgendaMcp(sched),
      });
      return;
    }
    await executarAgendaMcp(sched);
  };

  const handleToggleScheduleActive = async (sched: McpSchedule) => {
    try {
      const updated = await financialService.updateMcpSchedule(sched.id, {
        is_active: !sched.is_active,
      });
      setSchedules(prev => prev.map(item => (item.id === sched.id ? updated : item)));
      showToast(updated.is_active ? 'Agendamento ativado.' : 'Agendamento pausado.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao atualizar agendamento.', 'error');
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      await financialService.deleteMcpSchedule(id);
      setSchedules(prev => prev.filter(item => item.id !== id));
      setConfirmDeleteScheduleId(null);
      showToast('Agendamento MCP excluído.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao excluir agendamento MCP.', 'error');
    }
  };

  const handleClearLogs = async () => {
    try {
      await financialService.clearDeskcommLogs('mcp');
      setLogs([]);
      setConfirmClearLogs(false);
      showToast('Histórico de logs MCP limpo.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao limpar logs MCP.', 'error');
    }
  };

  const filteredLogs = useMemo(() => {
    if (logStatusFilter === 'all') return logs;
    return logs.filter(l => l.status === logStatusFilter);
  }, [logs, logStatusFilter]);

  const maskedKey = settings?.mcp_api_key
    ? `${settings.mcp_api_key.slice(0, 10)}${'•'.repeat(16)}`
    : '';

  const snippetToken = includeSecretInSnippet && settings?.mcp_api_key
    ? settings.mcp_api_key
    : 'SEU_TOKEN_MCP_AQUI';

  const clientSnippet = useMemo(() => {
    if (clientFormat === 'curl') {
      return `curl -X POST "${mcpEndpointUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${snippetToken}" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
    }
    if (clientFormat === 'claude') {
      return JSON.stringify(
        {
          mcpServers: {
            'gestor-financeiro': {
              type: 'http',
              url: mcpEndpointUrl,
              headers: {
                Authorization: `Bearer ${snippetToken}`,
              },
            },
          },
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          'gestor-financeiro': {
            url: mcpEndpointUrl,
            headers: {
              Authorization: `Bearer ${snippetToken}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [clientFormat, mcpEndpointUrl, snippetToken]);

  const parsedToolResultText = useMemo(() => {
    const raw = lastRpcExchange?.response?.result?.content?.[0]?.text;
    if (typeof raw !== 'string') return null;
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }, [lastRpcExchange]);

  if (isLoadingSettings && !settings) {
    return (
      <div className="bg-[#0B0F15] border border-[#192230] rounded-xl p-8 text-center">
        <p className="text-xs text-slate-400">Carregando servidor MCP...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Server Control Bar */}
      <section className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#a3e635] shrink-0" />
            <h2 className="text-base font-bold text-white tracking-tight">
              Servidor MCP Financeiro
            </h2>
            <span className="text-xs font-mono text-slate-400">
              JSON-RPC 2.0 · Protocolo {handshakeState.protocolVersion || '2024-11-05'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Execute ferramentas financeiras, leia snapshots em tempo real e conecte agentes externos autenticados por Bearer Token.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="text-xs font-mono tabular-nums text-slate-300 px-3 py-2 rounded-lg bg-[#080C10] border border-[#192230]">
            {handshakeState.checked ? (
              handshakeState.ok ? (
                <span className="text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Handshake OK · {handshakeState.durationMs} ms
                </span>
              ) : (
                <span className="text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {settings?.mcp_enabled === false ? 'Servidor Desativado' : 'Falha na Conexão'}
                </span>
              )
            ) : (
              <span className="text-slate-400">Não verificado</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => settings?.mcp_api_key && runHandshakeAndCatalog(settings.mcp_api_key, false)}
            disabled={isTestingHandshake || !settings?.mcp_api_key}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTestingHandshake ? 'animate-spin' : ''}`} />
            <span>Testar Conexão MCP</span>
          </button>

          <button
            type="button"
            onClick={handleToggleMcpServer}
            disabled={isSavingSettings || !settings}
            aria-pressed={Boolean(settings?.mcp_enabled)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
              settings?.mcp_enabled
                ? 'bg-[#a3e635] hover:bg-[#91d129] text-[#080C10]'
                : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{settings?.mcp_enabled ? 'MCP Ativo' : 'MCP Desativado'}</span>
          </button>
        </div>
      </section>

      {/* Credentials & Execution Defaults */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <KeyRound className="w-3.5 h-3.5 text-[#a3e635]" />
              Endpoint & Credencial Bearer
            </h3>
            <span className="text-[11px] font-mono text-slate-500">HTTP POST / GET</span>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="mcp-endpoint-url" className="block text-[11px] font-medium text-slate-400">
              URL do Servidor MCP
            </label>
            <div className="flex items-center gap-2">
              <input
                id="mcp-endpoint-url"
                type="text"
                readOnly
                value={mcpEndpointUrl}
                className="flex-1 min-w-0 bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-[#a3e635]"
              />
              <button
                type="button"
                onClick={() => handleCopy(mcpEndpointUrl, 'endpoint')}
                aria-label="Copiar URL do Servidor MCP"
                className="px-3 py-2 rounded-lg bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedId === 'endpoint' ? <Check className="w-3.5 h-3.5 text-[#a3e635]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'endpoint' ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="mcp-api-key-input" className="block text-[11px] font-medium text-slate-400">
              Chave de Acesso MCP (Authorization: Bearer)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="mcp-api-key-input"
                type="text"
                readOnly
                value={showKey ? (settings?.mcp_api_key || '') : maskedKey}
                className="flex-1 min-w-0 bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-[#a3e635]"
              />
              <button
                type="button"
                onClick={() => setShowKey(v => !v)}
                aria-label={showKey ? 'Ocultar chave MCP' : 'Revelar chave MCP'}
                className="p-2 rounded-lg bg-[#101722] hover:bg-[#172233] text-slate-300 border border-[#1E293B] cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => settings?.mcp_api_key && handleCopy(settings.mcp_api_key, 'apikey')}
                aria-label="Copiar chave MCP"
                className="p-2 rounded-lg bg-[#101722] hover:bg-[#172233] text-slate-300 border border-[#1E293B] cursor-pointer"
              >
                {copiedId === 'apikey' ? <Check className="w-4 h-4 text-[#a3e635]" /> : <Copy className="w-4 h-4" />}
              </button>

              {!confirmRegenerate ? (
                <button
                  type="button"
                  onClick={() => setConfirmRegenerate(true)}
                  className="px-2.5 py-2 rounded-lg bg-[#101722] hover:bg-[#172233] text-slate-300 border border-[#1E293B] text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  Rotacionar
                </button>
              ) : (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleRegenerateKey}
                    disabled={isRegenerating}
                    className="px-2.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#080C10] text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(false)}
                    className="px-2 py-2 rounded-lg bg-[#101722] text-slate-400 hover:text-white border border-[#1E293B] text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <h3 className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#a3e635]" />
              Padrões para Lançamentos via MCP
            </h3>
            <span className="text-[11px] text-slate-500">Aplicados quando omitidos na chamada</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="mcp-default-account" className="block text-[11px] font-medium text-slate-400">
                Carteira Padrão
              </label>
              <select
                id="mcp-default-account"
                value={settings?.default_account_id || ''}
                onChange={e => setSettings(prev => (prev ? { ...prev, default_account_id: e.target.value } : prev))}
                className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              >
                <option value="">Primeira carteira ativa</option>
                {activeAccounts.map(acc => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mcp-default-category" className="block text-[11px] font-medium text-slate-400">
                Categoria Padrão
              </label>
              <select
                id="mcp-default-category"
                value={settings?.default_category_id || ''}
                onChange={e => setSettings(prev => (prev ? { ...prev, default_category_id: e.target.value } : prev))}
                className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              >
                <option value="">Compatível com o tipo</option>
                {activeCategories.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name} ({cat.type})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <p className="text-[11px] text-slate-400">
              Todas as chamadas MCP respeitam o isolamento do usuário e validam carteiras existentes.
            </p>
            <button
              type="button"
              onClick={handleSaveDefaults}
              disabled={isSavingSettings}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-white border border-[#1E293B] cursor-pointer shrink-0 disabled:opacity-50"
            >
              Salvar Padrões
            </button>
          </div>
        </div>
      </section>

      {/* Workbench Navigation */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#192230] pb-px" role="tablist" aria-label="Áreas do Servidor MCP">
        {[
          { id: 'tools' as McpSubTab, label: `Ferramentas · ${tools.length}`, icon: Wrench },
          { id: 'resources' as McpSubTab, label: `Recursos · ${resources.length}`, icon: Database },
          { id: 'schedules' as McpSubTab, label: `Agendamentos · ${schedules.length}`, icon: CalendarClock },
          { id: 'clients' as McpSubTab, label: 'Conectar Cliente', icon: Terminal },
          { id: 'logs' as McpSubTab, label: `Logs MCP · ${logs.length}`, icon: Clock },
        ].map(tab => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.id)}
              className={`px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#a3e635] text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#a3e635]' : ''}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TOOLS WORKBENCH */}
      {subTab === 'tools' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left catalog */}
          <div className="lg:col-span-4 bg-[#0B0F15] border border-[#192230] rounded-xl divide-y divide-[#192230] overflow-hidden">
            <div className="px-4 py-3 bg-[#0E141D]">
              <h3 className="text-xs font-bold text-slate-200">Catálogo de Ferramentas</h3>
              <p className="text-[11px] text-slate-400">Obtido dinamicamente via tools/list</p>
            </div>
            {tools.map(tool => {
              const isSelected = tool.name === selectedTool?.name;
              const isMutating = MUTATING_TOOLS.has(tool.name);
              return (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => setSelectedToolName(tool.name)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[#121A26]' : 'hover:bg-[#0F1520]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-mono font-semibold ${isSelected ? 'text-[#a3e635]' : 'text-white'}`}>
                      {tool.name}
                    </span>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {isMutating ? 'Escrita' : 'Leitura'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                    {tool.description}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Right Executor & Inspector */}
          <div className="lg:col-span-8 space-y-4">
            {selectedTool && (
              <div className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#192230] pb-3.5">
                  <div>
                    <h3 className="text-sm font-mono font-bold text-white">{selectedTool.name}</h3>
                    <p className="text-xs text-slate-400 mt-0.5">{selectedTool.description}</p>
                  </div>
                  <div className="flex items-center bg-[#080C10] border border-[#192230] rounded-lg p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSwitchInputMode('form')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                        inputMode === 'form' ? 'bg-[#172130] text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Formulário
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchInputMode('json')}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                        inputMode === 'json' ? 'bg-[#172130] text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      JSON Bruto
                    </button>
                  </div>
                </div>

                {inputMode === 'form' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {Object.entries(selectedTool.inputSchema?.properties || {}).map(([key, schema]) => {
                      const isRequired = selectedTool.inputSchema?.required?.includes(key);
                      const val = toolFormArgs[key];
                      const inputId = `mcp-arg-${selectedTool.name}-${key}`;

                      if (
                        key === 'account_id' ||
                        key === 'expected_account_id' ||
                        key === 'source_account_id' ||
                        key === 'destination_account_id'
                      ) {
                        const isTransferEndpoint =
                          key === 'source_account_id' || key === 'destination_account_id';
                        return (
                          <div key={key} className="space-y-1">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              <option value="">
                                {isTransferEndpoint ? 'Selecione a carteira...' : 'Usar carteira padrão'}
                              </option>
                              {activeAccounts.map(acc => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.name}
                                </option>
                              ))}
                            </select>
                            {schema.description && (
                              <p className="text-[11px] text-slate-500">{schema.description}</p>
                            )}
                          </div>
                        );
                      }

                      if (key === 'category_id') {
                        const selectableCategories =
                          selectedTool.name === 'create_budget'
                            ? activeCategories.filter(c => c.type === 'despesa')
                            : activeCategories;
                        return (
                          <div key={key} className="space-y-1">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              <option value="">
                                {isRequired ? 'Selecione a categoria...' : 'Automática / Padrão'}
                              </option>
                              {selectableCategories.map(cat => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name} ({cat.type})
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }

                      if (key === 'payable_id') {
                        return (
                          <div key={key} className="space-y-1 sm:col-span-2">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              <option value="">Selecione uma conta a pagar pendente...</option>
                              {pendingPayables.map(p => (
                                <option key={p.id} value={p.id}>
                                  {p.description} — R$ {Number(p.amount).toFixed(2)} (venc. {p.due_date})
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }

                      if (key === 'goal_id') {
                        return (
                          <div key={key} className="space-y-1 sm:col-span-2">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              <option value="">Selecione uma meta financeira...</option>
                              {goals.map(g => (
                                <option key={g.id} value={g.id}>
                                  {g.title} — R$ {Number(g.current_amount || 0).toFixed(2)} / R$ {Number(g.target_amount).toFixed(2)}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }

                      if (key === 'transaction_id') {
                        return (
                          <div key={key} className="space-y-1 sm:col-span-2">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              <option value="">Selecione uma movimentação...</option>
                              {recentTransactions.map(tx => (
                                <option key={tx.id} value={tx.id}>
                                  {tx.transaction_date} · {tx.description} ({tx.type}) — R$ {Number(tx.amount).toFixed(2)}
                                </option>
                              ))}
                            </select>
                            {schema.description && (
                              <p className="text-[11px] text-slate-500">{schema.description}</p>
                            )}
                          </div>
                        );
                      }

                      if (schema.enum && schema.enum.length > 0) {
                        return (
                          <div key={key} className="space-y-1">
                            <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                              <span className="font-mono">{key}</span>
                              {isRequired ? ' *' : ''}
                            </label>
                            <select
                              id={inputId}
                              value={val ?? ''}
                              onChange={e => updateToolArg(key, e.target.value)}
                              className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                            >
                              {!isRequired && <option value="">Opcional / Padrão</option>}
                              {schema.enum.map(opt => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }

                      if (schema.type === 'boolean') {
                        return (
                          <div key={key} className="flex items-center gap-2.5 pt-5">
                            <input
                              id={inputId}
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={e => updateToolArg(key, e.target.checked)}
                              className="w-4 h-4 rounded border-[#192230] bg-[#080C10] accent-[#a3e635]"
                            />
                            <label htmlFor={inputId} className="text-xs font-medium text-slate-300 cursor-pointer">
                              <span className="font-mono">{key}</span>
                              {schema.description ? ` — ${schema.description}` : ''}
                            </label>
                          </div>
                        );
                      }

                      const isDateField = key.includes('date') || key === 'deadline';
                      const isNumberField = schema.type === 'number';
                      const isMonetaryField =
                        key === 'amount' ||
                        key === 'total_amount' ||
                        key === 'budget_amount' ||
                        key === 'target_amount' ||
                        key === 'current_amount' ||
                        key === 'initial_balance';

                      return (
                        <div key={key} className="space-y-1">
                          <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
                            <span className="font-mono">{key}</span>
                            {isRequired ? ' *' : ''}
                          </label>
                          <input
                            id={inputId}
                            type={isDateField ? 'date' : isNumberField ? 'number' : 'text'}
                            step={isMonetaryField ? '0.01' : '1'}
                            value={val ?? ''}
                            onChange={e => {
                              const raw = e.target.value;
                              if (isNumberField) {
                                updateToolArg(key, raw === '' ? '' : Number(raw));
                              } else {
                                updateToolArg(key, raw);
                              }
                            }}
                            placeholder={schema.description || ''}
                            className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                          />
                          {schema.description && (
                            <p className="text-[11px] text-slate-500">{schema.description}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label htmlFor="mcp-raw-json-args" className="block text-[11px] font-medium text-slate-400">
                      Argumentos JSON (params.arguments)
                    </label>
                    <textarea
                      id="mcp-raw-json-args"
                      rows={7}
                      value={toolJsonArgs}
                      onChange={e => setToolJsonArgs(e.target.value)}
                      className="w-full bg-[#080C10] border border-[#192230] rounded-lg p-3 text-xs text-[#a3e635] font-mono focus:outline-none focus:border-[#a3e635]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <span className="text-[11px] text-slate-400">
                    Autenticado com <span className="font-mono text-slate-300">mcp_api_key</span>
                    {MUTATING_TOOLS.has(selectedTool.name) ? ' · Atualiza os saldos do painel ao concluir' : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePrefillScheduleFromCurrentTool}
                      className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CalendarClock className="w-3.5 h-3.5 text-[#a3e635]" />
                      <span>Agendar Comando</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExecuteTool}
                      disabled={isExecutingTool}
                      className="px-4 py-2 rounded-lg text-xs font-bold bg-[#a3e635] hover:bg-[#91d129] text-[#080C10] flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isExecutingTool ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      <span>Executar Ferramenta</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* RPC Exchange Result */}
            {lastRpcExchange && (
              <div className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-200">
                    Resposta JSON-RPC 2.0
                  </h4>
                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                    <span className={lastRpcExchange.ok ? 'text-emerald-400' : 'text-rose-400'}>
                      {lastRpcExchange.ok ? 'SUCESSO' : 'ERRO'} · HTTP {lastRpcExchange.httpStatus}
                    </span>
                    <span className="text-slate-400">{lastRpcExchange.durationMs} ms</span>
                  </div>
                </div>

                {parsedToolResultText ? (
                  <pre className="p-3.5 rounded-lg bg-[#080C10] border border-[#192230] text-xs font-mono text-slate-200 overflow-x-auto max-h-80">
                    {parsedToolResultText}
                  </pre>
                ) : (
                  <pre className="p-3.5 rounded-lg bg-[#080C10] border border-[#192230] text-xs font-mono text-rose-300 overflow-x-auto max-h-80">
                    {JSON.stringify(lastRpcExchange.response, null, 2)}
                  </pre>
                )}

                <details className="text-xs">
                  <summary className="text-slate-400 hover:text-slate-200 cursor-pointer select-none">
                    Ver envelope JSON-RPC completo (request + response)
                  </summary>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2.5">
                    <pre className="p-3 rounded-lg bg-[#080C10] border border-[#192230] text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60">
                      {JSON.stringify(lastRpcExchange.request, null, 2)}
                    </pre>
                    <pre className="p-3 rounded-lg bg-[#080C10] border border-[#192230] text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60">
                      {JSON.stringify(lastRpcExchange.response, null, 2)}
                    </pre>
                  </div>
                </details>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: RESOURCES BROWSER */}
      {subTab === 'resources' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 bg-[#0B0F15] border border-[#192230] rounded-xl divide-y divide-[#192230] overflow-hidden">
            <div className="px-4 py-3 bg-[#0E141D]">
              <h3 className="text-xs font-bold text-slate-200">Recursos MCP Disponíveis</h3>
              <p className="text-[11px] text-slate-400">Snapshots somente leitura via resources/read</p>
            </div>
            {resources.map(resItem => {
              const active = selectedResourceUri === resItem.uri && resourceOutput?.uri === resItem.uri;
              return (
                <div key={resItem.uri} className={`p-4 flex items-start justify-between gap-3 ${active ? 'bg-[#121A26]' : ''}`}>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white">{resItem.name}</p>
                    <p className="text-[11px] font-mono text-[#a3e635] truncate mt-0.5">{resItem.uri}</p>
                    <p className="text-[11px] text-slate-400 mt-1">{resItem.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleReadResource(resItem.uri)}
                    disabled={isReadingResource}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    Ler Recurso
                  </button>
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-7 bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[#192230] pb-3">
              <div>
                <h3 className="text-xs font-bold text-slate-200">Conteúdo do Recurso</h3>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {resourceOutput ? resourceOutput.uri : 'Selecione um recurso ao lado e clique em Ler Recurso'}
                </p>
              </div>
              {resourceOutput && (
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {resourceOutput.durationMs} ms
                </span>
              )}
            </div>

            {resourceOutput ? (
              <pre className="p-3.5 rounded-lg bg-[#080C10] border border-[#192230] text-xs font-mono text-slate-200 overflow-x-auto max-h-[420px]">
                {JSON.stringify(resourceOutput.parsedData ?? resourceOutput.rawResponse, null, 2)}
              </pre>
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                Clique em "Ler Recurso" para consultar dados ao vivo do servidor MCP.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SCHEDULED MCP COMMANDS */}
      {subTab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Create Scheduled Command */}
          <form
            onSubmit={handleCreateSchedule}
            className="lg:col-span-5 bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 space-y-4"
          >
            <div className="border-b border-[#192230] pb-3">
              <h3 className="text-xs font-bold text-slate-200 flex items-center gap-2">
                <CalendarClock className="w-3.5 h-3.5 text-[#a3e635]" />
                Agendar Comando MCP
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Persistido no banco do aplicativo e executado automaticamente na frequência configurada.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mcp-sched-prompt" className="block text-[11px] font-medium text-slate-300">
                Comando em linguagem natural
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="mcp-sched-prompt"
                  type="text"
                  value={schedPrompt}
                  onChange={e => setSchedPrompt(e.target.value)}
                  placeholder="Ex: verificar contas a pagar todo dia 01"
                  className="flex-1 min-w-0 bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                />
                <button
                  type="button"
                  onClick={() => handleInterpretSchedulePrompt()}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[#a3e635]" />
                  <span>Interpretar</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleInterpretSchedulePrompt('verificar contas a pagar todo dia 01')}
                  className="px-2.5 py-1 rounded-md text-[11px] bg-[#080C10] hover:bg-[#101722] text-slate-300 border border-[#192230] cursor-pointer"
                >
                  Contas a pagar · dia 01
                </button>
                <button
                  type="button"
                  onClick={() => handleInterpretSchedulePrompt('resumo financeiro todo dia 01 às 09:00')}
                  className="px-2.5 py-1 rounded-md text-[11px] bg-[#080C10] hover:bg-[#101722] text-slate-300 border border-[#192230] cursor-pointer"
                >
                  Resumo mensal · dia 01
                </button>
                <button
                  type="button"
                  onClick={() => handleInterpretSchedulePrompt('verificar contas vencidas toda segunda')}
                  className="px-2.5 py-1 rounded-md text-[11px] bg-[#080C10] hover:bg-[#101722] text-slate-300 border border-[#192230] cursor-pointer"
                >
                  Vencidas · segunda
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="mcp-sched-name" className="block text-[11px] font-medium text-slate-300">
                Nome do Agendamento *
              </label>
              <input
                id="mcp-sched-name"
                type="text"
                required
                value={schedName}
                onChange={e => setSchedName(e.target.value)}
                placeholder="Ex: Verificar contas a pagar todo dia 01"
                className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mcp-sched-kind" className="block text-[11px] font-medium text-slate-300">
                  Tipo de Comando
                </label>
                <select
                  id="mcp-sched-kind"
                  value={schedTargetKind}
                  onChange={e => setSchedTargetKind(e.target.value as McpScheduleTargetKind)}
                  className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                >
                  <option value="tool">Ferramenta (tools/call)</option>
                  <option value="resource">Recurso (resources/read)</option>
                </select>
              </div>

              {schedTargetKind === 'tool' ? (
                <div className="space-y-1">
                  <label htmlFor="mcp-sched-tool" className="block text-[11px] font-medium text-slate-300">
                    Ferramenta MCP
                  </label>
                  <select
                    id="mcp-sched-tool"
                    value={schedToolName}
                    onChange={e => {
                      const nextName = e.target.value;
                      setSchedToolName(nextName);
                      const toolDef = tools.find(t => t.name === nextName);
                      const defs = buildDefaultArgsForTool(
                        toolDef,
                        accounts,
                        categories,
                        payables,
                        goals,
                        transactions,
                        settings
                      );
                      setSchedToolArgsJson(JSON.stringify(defs, null, 2));
                    }}
                    className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                  >
                    {tools.map(t => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-1">
                  <label htmlFor="mcp-sched-resource" className="block text-[11px] font-medium text-slate-300">
                    Recurso MCP
                  </label>
                  <select
                    id="mcp-sched-resource"
                    value={schedResourceUri}
                    onChange={e => setSchedResourceUri(e.target.value)}
                    className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                  >
                    {resources.map(r => (
                      <option key={r.uri} value={r.uri}>
                        {r.uri}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {schedTargetKind === 'tool' && (
              <div className="space-y-1">
                <label htmlFor="mcp-sched-args" className="block text-[11px] font-medium text-slate-300">
                  Argumentos JSON
                </label>
                <textarea
                  id="mcp-sched-args"
                  rows={3}
                  value={schedToolArgsJson}
                  onChange={e => setSchedToolArgsJson(e.target.value)}
                  className="w-full bg-[#080C10] border border-[#192230] rounded-lg p-2.5 text-xs text-[#a3e635] font-mono focus:outline-none focus:border-[#a3e635]"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="mcp-sched-frequency" className="block text-[11px] font-medium text-slate-300">
                  Frequência
                </label>
                <select
                  id="mcp-sched-frequency"
                  value={schedFrequency}
                  onChange={e => setSchedFrequency(e.target.value as McpScheduleFrequency)}
                  className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                >
                  <option value="monthly">Mensal</option>
                  <option value="weekly">Semanal</option>
                  <option value="daily">Diário</option>
                  <option value="once">Data única</option>
                </select>
              </div>

              {schedFrequency === 'monthly' && (
                <div className="space-y-1">
                  <label htmlFor="mcp-sched-dom" className="block text-[11px] font-medium text-slate-300">
                    Dia do Mês (1-31)
                  </label>
                  <input
                    id="mcp-sched-dom"
                    type="number"
                    min={1}
                    max={31}
                    value={schedDayOfMonth}
                    onChange={e => setSchedDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-[#a3e635]"
                  />
                </div>
              )}

              {schedFrequency === 'weekly' && (
                <div className="space-y-1">
                  <label htmlFor="mcp-sched-dow" className="block text-[11px] font-medium text-slate-300">
                    Dia da Semana
                  </label>
                  <select
                    id="mcp-sched-dow"
                    value={schedDayOfWeek}
                    onChange={e => setSchedDayOfWeek(Number(e.target.value))}
                    className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a3e635]"
                  >
                    {WEEKDAY_LABELS_PT.map((label, idx) => (
                      <option key={label} value={idx}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {schedFrequency === 'once' && (
                <div className="space-y-1">
                  <label htmlFor="mcp-sched-date" className="block text-[11px] font-medium text-slate-300">
                    Data
                  </label>
                  <input
                    id="mcp-sched-date"
                    type="date"
                    value={schedRunDate}
                    onChange={e => setSchedRunDate(e.target.value)}
                    className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-[#a3e635]"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="mcp-sched-time" className="block text-[11px] font-medium text-slate-300">
                  Horário (HH:MM)
                </label>
                <input
                  id="mcp-sched-time"
                  type="time"
                  required
                  value={schedRunTime}
                  onChange={e => setSchedRunTime(e.target.value)}
                  className="w-full bg-[#080C10] border border-[#192230] rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-[#a3e635]"
                />
              </div>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="submit"
                disabled={isSavingSchedule}
                className="w-full sm:w-auto px-4 py-2 rounded-lg text-xs font-bold bg-[#a3e635] hover:bg-[#91d129] text-[#080C10] flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>{isSavingSchedule ? 'Salvando...' : 'Salvar Agendamento'}</span>
              </button>
            </div>
          </form>

          {/* Right: Persisted Scheduled Commands */}
          <div className="lg:col-span-7 bg-[#0B0F15] border border-[#192230] rounded-xl overflow-hidden">
            <div className="p-4 border-b border-[#192230] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold text-slate-200">
                  Comandos Agendados ({schedules.length})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Verificados automaticamente pelo servidor e executáveis sob demanda.
                </p>
              </div>
              <button
                type="button"
                onClick={loadSchedules}
                disabled={isLoadingSchedules}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101722] hover:bg-[#172233] text-slate-300 border border-[#1E293B] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSchedules ? 'animate-spin' : ''}`} />
                <span>Atualizar</span>
              </button>
            </div>

            {schedules.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-slate-400">
                  Nenhum comando MCP agendado ainda. Crie um ao lado para automatizar verificações periódicas.
                </p>
                <button
                  type="button"
                  onClick={() => handleInterpretSchedulePrompt('verificar contas a pagar todo dia 01')}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] cursor-pointer"
                >
                  Preencher Exemplo: Contas a Pagar Dia 01
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#192230]">
                {schedules.map(sched => {
                  const targetLabel = sched.target_kind === 'resource' ? sched.resource_uri : sched.tool_name;
                  const isRunning = runningScheduleId === sched.id;
                  const isExpanded = expandedScheduleId === sched.id;

                  return (
                    <div key={sched.id} className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-xs font-bold text-white">{sched.name}</h4>
                            <span
                              className={`text-[11px] font-semibold ${
                                sched.is_active ? 'text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {sched.is_active ? 'Ativo' : 'Pausado'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono tabular-nums">
                            <span className="text-[#a3e635]">{targetLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatScheduleCadence(sched)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Próxima:{' '}
                              {sched.next_run_at
                                ? new Date(sched.next_run_at).toLocaleString('pt-BR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : 'Sem agendamento futuro'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRunScheduleNow(sched)}
                            disabled={isRunning}
                            aria-label={`Executar agora ${sched.name}`}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#a3e635] hover:bg-[#91d129] text-[#080C10] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {isRunning ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            <span>Executar Agora</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleScheduleActive(sched)}
                            aria-label={sched.is_active ? `Pausar ${sched.name}` : `Ativar ${sched.name}`}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#101722] hover:bg-[#172233] text-slate-200 border border-[#1E293B] flex items-center gap-1 cursor-pointer"
                          >
                            {sched.is_active ? <Pause className="w-3 h-3" /> : <Power className="w-3 h-3" />}
                            <span>{sched.is_active ? 'Pausar' : 'Ativar'}</span>
                          </button>

                          {confirmDeleteScheduleId !== sched.id ? (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteScheduleId(sched.id)}
                              aria-label={`Excluir ${sched.name}`}
                              className="p-1.5 rounded-lg bg-[#101722] hover:bg-rose-500/15 text-slate-400 hover:text-rose-300 border border-[#1E293B] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteSchedule(sched.id)}
                                className="px-2 py-1.5 rounded-lg text-[11px] font-bold bg-rose-500 hover:bg-rose-400 text-white cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteScheduleId(null)}
                                className="px-2 py-1.5 rounded-lg text-[11px] bg-[#101722] text-slate-400 border border-[#1E293B] cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {sched.last_run_at && (
                        <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span
                              className={`font-semibold ${
                                sched.last_status === 'error' ? 'text-rose-400' : 'text-emerald-400'
                              }`}
                            >
                              {sched.last_status === 'error' ? 'Última falhou' : 'Última OK'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {new Date(sched.last_run_at).toLocaleString('pt-BR')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{sched.run_count} exec.</span>
                            {sched.last_summary && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-300 truncate">{sched.last_summary}</span>
                              </>
                            )}
                          </div>
                          {sched.last_output !== undefined && sched.last_output !== null && (
                            <button
                              type="button"
                              onClick={() => setExpandedScheduleId(isExpanded ? null : sched.id)}
                              className="text-[11px] text-[#a3e635] hover:underline cursor-pointer shrink-0"
                            >
                              {isExpanded ? 'Ocultar resultado' : 'Ver resultado'}
                            </button>
                          )}
                        </div>
                      )}

                      {isExpanded && sched.last_output !== undefined && sched.last_output !== null && (
                        <pre className="p-3 rounded-lg bg-[#080C10] border border-[#192230] text-[11px] font-mono text-slate-200 overflow-x-auto max-h-56">
                          {JSON.stringify(sched.last_output, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CLIENT CONFIG SNIPPETS */}
      {subTab === 'clients' && (
        <section className="bg-[#0B0F15] border border-[#192230] rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-1.5 bg-[#080C10] border border-[#192230] rounded-lg p-1 w-fit">
              {[
                { id: 'cursor' as ClientSnippetFormat, label: 'Cursor / Windsurf' },
                { id: 'claude' as ClientSnippetFormat, label: 'Claude Desktop' },
                { id: 'curl' as ClientSnippetFormat, label: 'cURL (HTTP)' },
              ].map(fmt => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setClientFormat(fmt.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    clientFormat === fmt.id ? 'bg-[#172130] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {fmt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSecretInSnippet}
                  onChange={e => setIncludeSecretInSnippet(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-[#192230] bg-[#080C10] accent-[#a3e635]"
                />
                <span>Incluir chave real no snippet</span>
              </label>

              <button
                type="button"
                onClick={() => handleCopy(clientSnippet, 'snippet')}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#a3e635] hover:bg-[#91d129] text-[#080C10] flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'snippet' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'snippet' ? 'Copiado' : 'Copiar Configuração'}</span>
              </button>
            </div>
          </div>

          <pre className="p-4 rounded-lg bg-[#080C10] border border-[#192230] text-xs font-mono text-[#a3e635] overflow-x-auto">
            {clientSnippet}
          </pre>
        </section>
      )}

      {/* TAB 4: EXECUTION LOGS */}
      {subTab === 'logs' && (
        <section className="bg-[#0B0F15] border border-[#192230] rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[#192230] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold text-slate-200">Histórico de Chamadas MCP</h3>
              <select
                aria-label="Filtrar logs MCP por status"
                value={logStatusFilter}
                onChange={e => setLogStatusFilter(e.target.value as 'all' | 'success' | 'error')}
                className="bg-[#080C10] border border-[#192230] rounded-lg px-2.5 py-1 text-xs text-slate-300 focus:outline-none"
              >
                <option value="all">Todos ({logs.length})</option>
                <option value="success">Sucesso</option>
                <option value="error">Erro</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadLogs}
                disabled={isLoadingLogs}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101722] hover:bg-[#172233] text-slate-300 border border-[#1E293B] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
                <span>Atualizar</span>
              </button>

              {logs.length > 0 && (!confirmClearLogs ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearLogs(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101722] hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 border border-[#1E293B] flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Logs</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleClearLogs}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-500 hover:bg-rose-400 text-white cursor-pointer"
                  >
                    Confirmar Limpeza
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLogs(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs bg-[#101722] text-slate-400 border border-[#1E293B] cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ))}
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nenhuma chamada registrada ainda. Execute uma ferramenta ou leia um recurso MCP para registrar aqui.
            </div>
          ) : (
            <div className="divide-y divide-[#192230]">
              {filteredLogs.map(log => {
                const isExpanded = expandedLogId === log.id;
                return (
                  <div key={log.id} className="bg-[#0B0F15]">
                    <button
                      type="button"
                      onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#0F1520] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`text-[11px] font-mono font-bold ${log.status === 'success' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {log.status_code}
                        </span>
                        <span className="text-xs font-mono text-white truncate">{log.event}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono tabular-nums text-slate-400">
                        <span>{new Date(log.created_at).toLocaleString('pt-BR')}</span>
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#080C10] border-t border-[#192230] pt-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-slate-400 mb-1">Payload Enviado</p>
                          <pre className="p-2.5 rounded-lg bg-[#0B0F15] border border-[#192230] text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                            {JSON.stringify(log.payload, null, 2)}
                          </pre>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-slate-400 mb-1">Resposta</p>
                          <pre className="p-2.5 rounded-lg bg-[#0B0F15] border border-[#192230] text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                            {JSON.stringify(log.response, null, 2)}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <ActionConfirmModal
        isOpen={Boolean(confirmacao)}
        acao={confirmacao?.acao ?? null}
        loading={isExecutingTool || isSavingSchedule || Boolean(runningScheduleId)}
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
