import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  MessageSquare,
  Send,
  Phone,
  CheckCircle2,
  AlertCircle,
  Shield,
  Sparkles,
  Bot,
  User,
  Settings,
  RefreshCw,
  Clock,
  ArrowRight,
  HelpCircle,
  Copy,
  Check,
  Zap,
  Lock,
  Unlock,
  QrCode,
  Smartphone,
  Wifi,
  WifiOff,
  Power,
  ExternalLink,
  ShieldCheck,
  BatteryCharging,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { financialService } from '../services/financialService';
import { WhatsAppSettings, WhatsAppChatMessage, WhatsAppInstanceStatus } from '../types/financial';

interface WhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshData?: () => void;
}

export const WhatsAppModal: React.FC<WhatsAppModalProps> = ({
  isOpen,
  onClose,
  onRefreshData,
}) => {
  const [activeTab, setActiveTab] = useState<'qrcode' | 'chat' | 'settings'>('qrcode');
  
  // Instance & QR Code State
  const [instanceStatus, setInstanceStatus] = useState<WhatsAppInstanceStatus | null>(null);
  const [isLoadingQr, setIsLoadingQr] = useState(false);
  const [qrCountdown, setQrCountdown] = useState(60);
  const [connectionMethod, setConnectionMethod] = useState<'qr' | 'code'>('qr');
  const [copiedPairingCode, setCopiedPairingCode] = useState(false);
  
  // Custom Evolution Server State
  const [customServerOpen, setCustomServerOpen] = useState(false);
  const [evolutionUrlInput, setEvolutionUrlInput] = useState('');
  const [evolutionApiKeyInput, setEvolutionApiKeyInput] = useState('');
  const [evolutionInstanceNameInput, setEvolutionInstanceNameInput] = useState('gestor-financeiro');
  const [isSavingServerConfig, setIsSavingServerConfig] = useState(false);
  const [serverConfigSuccess, setServerConfigSuccess] = useState<string | null>(null);

  // Quick Simulation Test State
  const [simulatedPhoneInput, setSimulatedPhoneInput] = useState('+55 11 99876-5432');
  const [simulatedNameInput, setSimulatedNameInput] = useState('Henrique Rodrigues');
  const [isSimulatingScan, setIsSimulatingScan] = useState(false);
  const [isSendingTestMessage, setIsSendingTestMessage] = useState(false);
  const [testMessageSuccess, setTestMessageSuccess] = useState<string | null>(null);
  const [testMessageError, setTestMessageError] = useState<string | null>(null);

  // WhatsApp Assistant Settings State
  const [settings, setSettings] = useState<WhatsAppSettings>({
    allow_write_actions: false,
    daily_message_limit: 100,
    monthly_token_limit: 500000,
    notifications_enabled: true,
    active_phone: null,
    is_verified: false,
  });

  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [linkStep, setLinkStep] = useState<'phone' | 'code'>('phone');
  const [linkDevCode, setLinkDevCode] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkSuccess, setLinkSuccess] = useState<string | null>(null);
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);

  // Chat Simulator State
  const [messages, setMessages] = useState<WhatsAppChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: `Olá! Eu sou seu *Assistente Financeiro Pessoal* no WhatsApp 🤖\n\nEstou conectado aos seus dados reais. Você pode me perguntar sobre seus saldos, contas a vencer, resumo mensal ou pedir análises de gastos.\n\nExperimente um dos comandos rápidos abaixo ou digite sua mensagem:`,
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      agent: 'atendente',
    }
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const countdownIntervalRef = useRef<any>(null);

  useEffect(() => {
    if (isOpen) {
      loadSettings();
      loadInstanceStatus();
    }
  }, [isOpen]);

  // Handle QR code countdown timer and automatic refresh
  useEffect(() => {
    if (isOpen && activeTab === 'qrcode' && instanceStatus?.state !== 'open') {
      countdownIntervalRef.current = setInterval(() => {
        setQrCountdown((prev) => {
          if (prev <= 1) {
            handleGenerateQrCode(false);
            return 60;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }
    }

    return () => {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }
    };
  }, [isOpen, activeTab, instanceStatus?.state]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const loadSettings = async () => {
    setIsLoadingSettings(true);
    try {
      const data = await financialService.getWhatsAppSettings();
      setSettings(data);
      if (data.active_phone) {
        if (!phoneInput) setPhoneInput(data.active_phone);
        if (!simulatedPhoneInput) setSimulatedPhoneInput(data.active_phone);
      }
    } catch (err: any) {
      console.error('Failed to load WhatsApp settings:', err);
    } finally {
      setIsLoadingSettings(false);
    }
  };

  const loadInstanceStatus = async () => {
    setIsLoadingQr(true);
    try {
      const data = await financialService.getWhatsAppInstanceStatus();
      setInstanceStatus(data);
      if (data.evolutionUrl) setEvolutionUrlInput(data.evolutionUrl);
      if (data.instanceName) setEvolutionInstanceNameInput(data.instanceName);

      // If disconnected and no QR code yet, generate automatically
      if (data.state === 'close' || !data.qrcode) {
        await handleGenerateQrCode(false);
      }
    } catch (err: any) {
      console.error('Failed to load WhatsApp instance status:', err);
    } finally {
      setIsLoadingQr(false);
    }
  };

  const handleGenerateQrCode = async (showLoading = true) => {
    if (showLoading) setIsLoadingQr(true);
    try {
      const updated = await financialService.connectWhatsAppInstance();
      setInstanceStatus(updated);
      setQrCountdown(60);
    } catch (err: any) {
      console.error('Failed to generate WhatsApp QR Code:', err);
    } finally {
      if (showLoading) setIsLoadingQr(false);
    }
  };

  const handleDisconnectInstance = async () => {
    if (!confirm('Deseja realmente desconectar a sessão do WhatsApp?')) return;
    setIsLoadingQr(true);
    try {
      await financialService.disconnectWhatsAppInstance();
      await loadInstanceStatus();
      await loadSettings();
    } catch (err: any) {
      alert(err.message || 'Erro ao desconectar WhatsApp.');
    } finally {
      setIsLoadingQr(false);
    }
  };

  const handleSimulateScan = async () => {
    setIsSimulatingScan(true);
    try {
      const res = await financialService.simulateWhatsAppScan(
        simulatedPhoneInput.trim(),
        simulatedNameInput.trim()
      );
      setInstanceStatus(res);
      await loadSettings();
      if (onRefreshData) onRefreshData();
    } catch (err: any) {
      alert(err.message || 'Erro ao simular conexão.');
    } finally {
      setIsSimulatingScan(false);
    }
  };

  const handleSendTestMessage = async () => {
    setIsSendingTestMessage(true);
    setTestMessageSuccess(null);
    setTestMessageError(null);
    try {
      const res = await financialService.sendWhatsAppTestMessage(instanceStatus?.phone || undefined);
      setTestMessageSuccess(res.message);
      setTimeout(() => setTestMessageSuccess(null), 5000);
    } catch (err: any) {
      setTestMessageError(err.message || 'Erro ao enviar mensagem de teste.');
      setTimeout(() => setTestMessageError(null), 5000);
    } finally {
      setIsSendingTestMessage(false);
    }
  };

  const handleSaveCustomServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingServerConfig(true);
    setServerConfigSuccess(null);
    try {
      await financialService.saveWhatsAppInstanceConfig({
        evolutionUrl: evolutionUrlInput.trim(),
        apiKey: evolutionApiKeyInput.trim(),
        instanceName: evolutionInstanceNameInput.trim(),
      });
      setServerConfigSuccess('Configurações da Evolution API salvas! Gerando nova conexão...');
      await handleGenerateQrCode(true);
    } catch (err: any) {
      alert(err.message || 'Erro ao salvar configurações.');
    } finally {
      setIsSavingServerConfig(false);
    }
  };

  const handleCopyPairingCode = () => {
    if (!instanceStatus?.pairingCode) return;
    navigator.clipboard.writeText(instanceStatus.pairingCode);
    setCopiedPairingCode(true);
    setTimeout(() => setCopiedPairingCode(false), 2000);
  };

  const handleRequestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    setLinkSuccess(null);
    if (!phoneInput.trim()) {
      setLinkError('Informe o número de telefone com DDD (ex: +55 11 99999-8888).');
      return;
    }

    setIsSubmittingLink(true);
    try {
      const res = await financialService.requestPhoneLink(phoneInput.trim());
      setLinkStep('code');
      setLinkSuccess(res.message);
      if (res.code_dev) {
        setLinkDevCode(res.code_dev);
      }
    } catch (err: any) {
      setLinkError(err.message || 'Falha ao solicitar código de verificação.');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleConfirmLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    setLinkSuccess(null);
    if (!codeInput.trim()) {
      setLinkError('Informe o código de 6 dígitos recebido.');
      return;
    }

    setIsSubmittingLink(true);
    try {
      const res = await financialService.confirmPhoneLink(codeInput.trim());
      setLinkSuccess(res.message);
      setLinkStep('phone');
      setCodeInput('');
      setLinkDevCode(null);
      await loadSettings();
    } catch (err: any) {
      setLinkError(err.message || 'Código incorreto ou expirado.');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleUnlink = async () => {
    if (!confirm('Deseja realmente desvincular este número de WhatsApp?')) return;
    setIsSubmittingLink(true);
    try {
      await financialService.deletePhoneLink();
      await loadSettings();
      setLinkStep('phone');
      setCodeInput('');
      setLinkDevCode(null);
      setLinkSuccess('Telefone desvinculado com sucesso.');
    } catch (err: any) {
      setLinkError(err.message || 'Falha ao desvincular telefone.');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleToggleWriteActions = async () => {
    const newStatus = !settings.allow_write_actions;
    try {
      const updated = await financialService.updateWhatsAppSettings({
        allow_write_actions: newStatus,
      });
      setSettings(prev => ({ ...prev, allow_write_actions: updated.allow_write_actions }));
    } catch (err: any) {
      alert(err.message || 'Erro ao atualizar configurações.');
    }
  };

  const handleSendMessage = async (textToSend?: string) => {
    const message = (textToSend || inputText).trim();
    if (!message || isSending) return;

    setInputText('');
    const userMsg: WhatsAppChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text: message,
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages(prev => [...prev, userMsg]);
    setIsSending(true);

    try {
      const res = await financialService.simulateWhatsApp(message);
      const assistantMsg: WhatsAppChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: res.reply,
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        agent: res.agent,
        pendingAction: res.pendingAction,
      };

      setMessages(prev => [...prev, assistantMsg]);

      // If a financial action was confirmed (e.g. user answered "SIM"), refresh app balance
      if (message.toUpperCase() === 'SIM' || message.toUpperCase() === '1' || message.toUpperCase() === 'CONFIRMAR') {
        if (onRefreshData) onRefreshData();
      }
    } catch (err: any) {
      setMessages(prev => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: `⚠️ Erro ao processar mensagem: ${err.message || 'Serviço temporariamente indisponível.'}`,
          timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          agent: 'atendente',
        }
      ]);
    } finally {
      setIsSending(false);
    }
  };

  if (!isOpen) return null;

  const quickPrompts = [
    { label: '💳 Qual é meu saldo?', text: 'Qual é o meu saldo atual?' },
    { label: '⏰ Contas a vencer', text: 'Quais contas vencem essa semana?' },
    { label: '📊 Resumo do mês', text: 'Resumo financeiro deste mês' },
    { label: '🥧 Onde mais gastei?', text: 'Onde mais gastei este mês?' },
    { label: '📋 Últimas movimentações', text: 'Extrato das últimas movimentações' },
    { label: '💸 Lançar despesa (Fase 2)', text: 'Gastei R$ 45 no mercado' },
  ];

  const webhookUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/wa/webhook` : '/api/wa/webhook';

  const copyWebhookToClipboard = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  const isConnected = instanceStatus?.state === 'open';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-[#0B0F15] border border-[#192230] rounded-2xl shadow-2xl text-slate-100 overflow-hidden">

        {/* Modal Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[#16202D] bg-[#0E131B]">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors ${
              isConnected
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
            }`}>
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white">Conexão WhatsApp & Assistente IA</h2>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border flex items-center gap-1.5 ${
                  isConnected
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`}></span>
                  {isConnected ? 'WhatsApp Conectado' : 'Aguardando Leitura'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Pareamento via QR Code Baileys / Evolution API com segurança e controle de dados
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#16202D] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center border-b border-[#16202D] bg-[#090D13] px-4 pt-1">
          <button
            onClick={() => setActiveTab('qrcode')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'qrcode'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>Conectar via QR Code</span>
            {isConnected && (
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('chat')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'chat'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>Simulador Interativo (WhatsApp Chat)</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'settings'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Vínculo Telefônico & Webhook</span>
            {settings.is_verified && (
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
            )}
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">

          {/* TAB 1: QR CODE CONNECTION INTERFACE */}
          {activeTab === 'qrcode' && (
            <div className="space-y-6">

              {/* Connected Status Card */}
              {isConnected ? (
                <div className="p-6 rounded-2xl bg-gradient-to-br from-emerald-950/40 via-[#0E1520] to-[#0A0F17] border border-emerald-500/30 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shadow-lg">
                        <CheckCircle2 className="w-8 h-8" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-bold text-white">
                            WhatsApp Conectado e Operacional
                          </h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            ONLINE
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 mt-0.5">
                          Aparelho pareado: <span className="font-semibold text-white">{instanceStatus?.profileName || 'Usuário'}</span>
                        </p>
                        <p className="text-xs text-emerald-400 font-mono mt-0.5">
                          {instanceStatus?.phone || settings.active_phone || 'Telefone autenticado'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSendTestMessage}
                        disabled={isSendingTestMessage}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-[#090D12] flex items-center gap-1.5 shadow transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isSendingTestMessage ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>Testar Notificação</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleDisconnectInstance}
                        disabled={isLoadingQr}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-950/60 hover:bg-rose-900/70 text-rose-300 border border-rose-800/40 flex items-center gap-1.5 transition-colors"
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>Desconectar</span>
                      </button>
                    </div>
                  </div>

                  {testMessageSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>{testMessageSuccess}</span>
                    </div>
                  )}

                  {testMessageError && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{testMessageError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-emerald-900/30 text-xs">
                    <div className="p-3 rounded-xl bg-[#121A26] border border-[#1C283A] flex items-center gap-3">
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                      <div>
                        <p className="text-[10px] text-slate-400">Instância Ativa</p>
                        <p className="font-semibold text-slate-200">{instanceStatus?.instanceName || 'gestor-financeiro'}</p>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#121A26] border border-[#1C283A] flex items-center gap-3">
                      <BatteryCharging className="w-4 h-4 text-emerald-400" />
                      <div>
                        <p className="text-[10px] text-slate-400">Bateria do Aparelho</p>
                        <p className="font-semibold text-slate-200">{instanceStatus?.battery || 88}% Conectado</p>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#121A26] border border-[#1C283A] flex items-center gap-3">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      <div>
                        <p className="text-[10px] text-slate-400">Segurança de Dados</p>
                        <p className="font-semibold text-slate-200">Isolamento via user_id</p>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => setActiveTab('chat')}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-[#141B26] hover:bg-[#1A2332] text-slate-200 border border-[#233144] flex items-center gap-2 transition-colors"
                    >
                      <Bot className="w-4 h-4 text-emerald-400" />
                      <span>Abrir Simulador de Conversa com Agentes</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                /* QR Code Scanner & Pairing Code View */
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                  {/* Left Column: QR Code & Pairing Display */}
                  <div className="lg:col-span-6 flex flex-col items-center justify-center p-6 bg-[#0E131B] border border-[#192230] rounded-2xl relative">
                    
                    {/* Switcher: QR Code vs Phone Pairing Code */}
                    <div className="w-full flex items-center bg-[#141B26] p-1 rounded-xl mb-5 border border-[#233144]">
                      <button
                        type="button"
                        onClick={() => setConnectionMethod('qr')}
                        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors ${
                          connectionMethod === 'qr'
                            ? 'bg-emerald-500 text-[#090D12] shadow'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Escanear QR Code</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConnectionMethod('code')}
                        className={`flex-1 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors ${
                          connectionMethod === 'code'
                            ? 'bg-emerald-500 text-[#090D12] shadow'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Código de 8 Dígitos</span>
                      </button>
                    </div>

                    {connectionMethod === 'qr' ? (
                      <div className="flex flex-col items-center">
                        {/* QR Code Container */}
                        <div className="relative p-4 bg-white rounded-2xl shadow-2xl border-4 border-slate-700/50">
                          {isLoadingQr ? (
                            <div className="w-64 h-64 flex flex-col items-center justify-center bg-slate-100 rounded-xl text-slate-700">
                              <RefreshCw className="w-8 h-8 animate-spin text-emerald-600 mb-2" />
                              <span className="text-xs font-semibold">Gerando QR Code seguro...</span>
                            </div>
                          ) : instanceStatus?.qrcode ? (
                            <img
                              src={instanceStatus.qrcode}
                              alt="WhatsApp Connection QR Code"
                              className="w-64 h-64 object-contain rounded-lg"
                            />
                          ) : (
                            <div className="w-64 h-64 flex flex-col items-center justify-center bg-slate-100 rounded-xl text-slate-700 p-4 text-center">
                              <AlertCircle className="w-8 h-8 text-amber-600 mb-2" />
                              <span className="text-xs font-semibold">Clique abaixo para gerar o QR Code</span>
                            </div>
                          )}

                          {/* Scanner Corner Markers */}
                          <div className="absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-emerald-500"></div>
                          <div className="absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-emerald-500"></div>
                          <div className="absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-emerald-500"></div>
                          <div className="absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-emerald-500"></div>
                        </div>

                        {/* Expiration Countdown & Refresh Button */}
                        <div className="mt-4 flex items-center gap-3">
                          <span className="text-[11px] text-slate-400 flex items-center gap-1.5 font-mono">
                            <Clock className="w-3.5 h-3.5 text-emerald-400" />
                            Novo código em <strong className="text-emerald-400 font-bold">{qrCountdown}s</strong>
                          </span>

                          <button
                            type="button"
                            onClick={() => handleGenerateQrCode(true)}
                            disabled={isLoadingQr}
                            className="p-1.5 rounded-lg bg-[#141B26] hover:bg-[#1E293B] text-slate-300 hover:text-white border border-[#233144] transition-colors"
                            title="Atualizar QR Code agora"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingQr ? 'animate-spin text-emerald-400' : ''}`} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Pairing Code View */
                      <div className="w-full flex flex-col items-center py-6 px-4 text-center space-y-4">
                        <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                          <Smartphone className="w-6 h-6" />
                        </div>
                        <div>
                          <p className="text-xs text-slate-400">Código de Conexão do Aparelho:</p>
                          <div className="mt-2 text-3xl font-mono font-bold tracking-widest text-emerald-400 bg-[#121924] border border-[#233144] px-6 py-3 rounded-xl shadow-inner inline-block">
                            {instanceStatus?.pairingCode || 'GERANDO...'}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleCopyPairingCode}
                          className="px-4 py-2 rounded-xl bg-[#141B26] hover:bg-[#1A2332] text-xs font-semibold text-slate-200 border border-[#233144] flex items-center gap-2 transition-colors"
                        >
                          {copiedPairingCode ? (
                            <>
                              <Check className="w-4 h-4 text-emerald-400" />
                              <span className="text-emerald-400">Código Copiado!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-4 h-4" />
                              <span>Copiar Código</span>
                            </>
                          )}
                        </button>

                        <p className="text-[11px] text-slate-400 max-w-xs">
                          No WhatsApp, toque em <strong>Aparelhos Conectados &gt; Conectar com número de telefone</strong> e digite o código acima.
                        </p>
                      </div>
                    )}

                  </div>

                  {/* Right Column: Instructions & Simulation Panel */}
                  <div className="lg:col-span-6 space-y-4">

                    {/* Step-by-Step Instructions */}
                    <div className="p-5 rounded-2xl bg-[#0E131B] border border-[#192230] space-y-3.5">
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-emerald-400" />
                        Instruções para Conectar no WhatsApp
                      </h4>

                      <ol className="space-y-2.5 text-xs text-slate-300">
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-emerald-500/30">
                            1
                          </span>
                          <span>Abra o <strong>WhatsApp</strong> no seu celular.</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-emerald-500/30">
                            2
                          </span>
                          <span>
                            Toque em <strong>Mais opções</strong> (no Android) ou <strong>Configurações</strong> (no iPhone).
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-emerald-500/30">
                            3
                          </span>
                          <span>
                            Selecione <strong>Aparelhos conectados</strong> e toque em <strong>Conectar um aparelho</strong>.
                          </span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-emerald-500/30">
                            4
                          </span>
                          <span>
                            Aponte a câmera do seu celular para esta tela para ler o <strong>QR Code</strong>.
                          </span>
                        </li>
                      </ol>
                    </div>

                    {/* Instant Simulation Card (For Development / Instant Testing) */}
                    <div className="p-5 rounded-2xl bg-gradient-to-br from-[#121A26] to-[#0D141E] border border-[#1E293B] space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-white flex items-center gap-2">
                          <Zap className="w-4 h-4 text-amber-400" />
                          Simulação & Homologação Imediata
                        </h4>
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Pronto para Teste
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Deseja testar o assistente agora sem precisar escanear o aparelho físico? Informe seu telefone e simule a leitura do QR Code instantaneamente:
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Telefone WhatsApp:</label>
                          <input
                            type="text"
                            value={simulatedPhoneInput}
                            onChange={(e) => setSimulatedPhoneInput(e.target.value)}
                            placeholder="+55 11 99876-5432"
                            className="w-full bg-[#0A0E15] border border-[#233144] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Nome no Aparelho:</label>
                          <input
                            type="text"
                            value={simulatedNameInput}
                            onChange={(e) => setSimulatedNameInput(e.target.value)}
                            placeholder="Henrique Rodrigues"
                            className="w-full bg-[#0A0E15] border border-[#233144] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleSimulateScan}
                        disabled={isSimulatingScan}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#090D12] font-bold text-xs flex items-center justify-center gap-2 shadow transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isSimulatingScan ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <QrCode className="w-4 h-4" />
                        )}
                        <span>⚡ Simular Leitura do QR Code & Conectar</span>
                      </button>
                    </div>

                    {/* Custom Evolution API Connection Collapsible */}
                    <div className="rounded-2xl bg-[#090D13] border border-[#16202D] overflow-hidden text-xs">
                      <button
                        type="button"
                        onClick={() => setCustomServerOpen(!customServerOpen)}
                        className="w-full p-3.5 flex items-center justify-between text-slate-300 hover:text-white hover:bg-[#0E141E] transition-colors"
                      >
                        <span className="font-semibold flex items-center gap-2">
                          <Settings className="w-3.5 h-3.5 text-slate-400" />
                          Configurar Servidor Evolution API Externo (Opcional)
                        </span>
                        {customServerOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>

                      {customServerOpen && (
                        <form onSubmit={handleSaveCustomServer} className="p-4 border-t border-[#16202D] space-y-3 bg-[#0B0F15]">
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">URL da Evolution API:</label>
                            <input
                              type="text"
                              value={evolutionUrlInput}
                              onChange={(e) => setEvolutionUrlInput(e.target.value)}
                              placeholder="https://api.meudominio.com ou http://localhost:8080"
                              className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">API Key (Global ou da Instância):</label>
                              <input
                                type="password"
                                value={evolutionApiKeyInput}
                                onChange={(e) => setEvolutionApiKeyInput(e.target.value)}
                                placeholder="Chave de autenticação apikey"
                                className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Nome da Instância:</label>
                              <input
                                type="text"
                                value={evolutionInstanceNameInput}
                                onChange={(e) => setEvolutionInstanceNameInput(e.target.value)}
                                placeholder="gestor-financeiro"
                                className="w-full bg-[#121822] border border-[#1E293B] rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                          </div>

                          {serverConfigSuccess && (
                            <p className="text-[11px] text-emerald-400">{serverConfigSuccess}</p>
                          )}

                          <button
                            type="submit"
                            disabled={isSavingServerConfig}
                            className="px-3.5 py-2 rounded-xl bg-[#192230] hover:bg-[#233144] text-xs font-semibold text-slate-200 border border-[#2D3F58] flex items-center gap-1.5 transition-colors disabled:opacity-50"
                          >
                            {isSavingServerConfig ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : 'Salvar Servidor & Reconectar'}
                          </button>
                        </form>
                      )}
                    </div>

                  </div>

                </div>
              )}

            </div>
          )}

          {/* TAB 2: INTERACTIVE CHAT SIMULATOR */}
          {activeTab === 'chat' && (
            <div className="flex flex-col h-[520px] max-h-[60vh] bg-[#070A0E] rounded-xl border border-[#16202D] overflow-hidden">
              
              {/* WhatsApp Chat Header */}
              <div className="p-3 bg-[#0F1622] border-b border-[#192230] flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-emerald-600 flex items-center justify-center text-white font-bold text-xs shadow">
                    GF
                  </div>
                  <div>
                    <p className="text-xs font-bold text-white flex items-center gap-1.5">
                      Gestor Financeiro Pessoal
                      <Shield className="w-3 h-3 text-emerald-400" />
                    </p>
                    <p className="text-[10px] text-emerald-400 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                      online • {settings.allow_write_actions ? 'Fase 2 (Leitura + Escrita Confirmada)' : 'Fase 1 (Somente Leitura)'}
                    </p>
                  </div>
                </div>

                <div className="text-[11px] text-slate-400 flex items-center gap-2">
                  {instanceStatus?.state === 'open' ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800/40 text-[10px]">
                      {instanceStatus.phone || settings.active_phone} (QR Code Ativo)
                    </span>
                  ) : settings.is_verified ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-300 border border-emerald-800/40 text-[10px]">
                      {settings.active_phone} (Vinculado)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-amber-950/60 text-amber-300 border border-amber-800/40 text-[10px]">
                      Modo Homologação / Simulado
                    </span>
                  )}
                </div>
              </div>

              {/* Chat Messages Stream */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-[radial-gradient(#151d2a_1px,transparent_1px)] [background-size:16px_16px]">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} animate-in fade-in duration-150`}
                    >
                      <div
                        className={`max-w-[85%] sm:max-w-[75%] rounded-2xl p-3.5 shadow-md text-xs leading-relaxed ${
                          isUser
                            ? 'bg-[#14532d] text-emerald-50 rounded-tr-none border border-emerald-600/40'
                            : 'bg-[#121924] text-slate-100 rounded-tl-none border border-[#1E293B]'
                        }`}
                      >
                        {/* Agent Identifier Badge */}
                        {!isUser && msg.agent && (
                          <div className="flex items-center gap-1.5 mb-1.5 text-[10px] font-semibold text-emerald-400 pb-1 border-b border-[#1E293B]/60">
                            {msg.agent === 'analista' ? (
                              <>
                                <Sparkles className="w-3 h-3 text-amber-400" />
                                <span className="text-amber-300">Agente Analista (Diagnóstico Avançado)</span>
                              </>
                            ) : (
                              <>
                                <Bot className="w-3 h-3 text-emerald-400" />
                                <span>Agente Atendente (Orquestrador)</span>
                              </>
                            )}
                          </div>
                        )}

                        <div className="whitespace-pre-wrap font-sans">
                          {msg.text}
                        </div>

                        {/* Interactive Buttons for Pending Actions (Fase 2) */}
                        {msg.pendingAction && msg.pendingAction.status === 'aguardando' && (
                          <div className="mt-3 pt-2.5 border-t border-[#1E293B] flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSendMessage('SIM')}
                              className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#090D12] font-bold text-xs flex items-center justify-center gap-1 shadow transition-transform active:scale-95"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>SIM (Confirmar)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSendMessage('NÃO')}
                              className="flex-1 py-1.5 px-3 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 text-rose-300 border border-rose-800/40 font-semibold text-xs flex items-center justify-center gap-1 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>NÃO (Cancelar)</span>
                            </button>
                          </div>
                        )}

                        <div className={`mt-1 text-[9px] text-right ${isUser ? 'text-emerald-300/70' : 'text-slate-400'}`}>
                          {msg.timestamp}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {isSending && (
                  <div className="flex items-center gap-2 text-xs text-slate-400 p-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                    <span>Agente processando consulta com regras financeiras...</span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Quick Prompt Chips */}
              <div className="p-2 bg-[#0A0E15] border-t border-[#16202D] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {quickPrompts.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSendMessage(q.text)}
                    disabled={isSending}
                    className="whitespace-nowrap px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#141B26] hover:bg-[#1A2332] text-slate-300 hover:text-white border border-[#233144] transition-colors"
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              {/* Message Input Box */}
              <div className="p-3 bg-[#0E131B] border-t border-[#192230] flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Digite sua mensagem para o assistente WhatsApp..."
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  disabled={isSending}
                  className="flex-1 bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                />

                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  disabled={!inputText.trim() || isSending}
                  className="p-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#090D12] font-bold shadow transition-transform active:scale-95"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>

            </div>
          )}

          {/* TAB 3: PHONE LINK & SETTINGS */}
          {activeTab === 'settings' && (
            <div className="space-y-6">

              {/* Verified Phone Status */}
              {settings.is_verified ? (
                <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/30 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-400">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-white">Telefone Vinculado & Verificado</p>
                      <p className="text-sm font-mono text-emerald-400">{settings.active_phone}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleUnlink}
                    disabled={isSubmittingLink}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-950/60 hover:bg-rose-900/70 text-rose-300 border border-rose-800/40 transition-colors"
                  >
                    Desvincular
                  </button>
                </div>
              ) : (
                /* Phone Verification Form */
                <div className="p-5 rounded-xl bg-[#0E131B] border border-[#192230] space-y-4">
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                      Vínculo Manual de Telefone com Código de 6 Dígitos
                    </h3>
                  </div>

                  <p className="text-xs text-slate-400">
                    O vínculo por código SMS/WhatsApp garante que somente o seu número autorizado acesse suas contas financeiras.
                  </p>

                  {linkError && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{linkError}</span>
                    </div>
                  )}

                  {linkSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>{linkSuccess}</span>
                    </div>
                  )}

                  {linkDevCode && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center justify-between">
                      <span>Código de homologação: <strong className="text-amber-200 text-sm font-mono">{linkDevCode}</strong></span>
                      <button
                        onClick={() => setCodeInput(linkDevCode)}
                        className="px-2 py-1 rounded bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 text-[10px]"
                      >
                        Preencher
                      </button>
                    </div>
                  )}

                  {linkStep === 'phone' ? (
                    <form onSubmit={handleRequestLink} className="space-y-3">
                      <div>
                        <label className="text-xs text-slate-300 block mb-1">
                          Número de Telefone (formato internacional com DDD):
                        </label>
                        <input
                          type="text"
                          placeholder="+55 11 99999-8888"
                          value={phoneInput}
                          onChange={(e) => setPhoneInput(e.target.value)}
                          className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmittingLink || !phoneInput.trim()}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#090D12] font-bold text-xs shadow flex items-center justify-center gap-2 disabled:opacity-40"
                      >
                        {isSubmittingLink ? <RefreshCw className="w-4 h-4 animate-spin" /> : 'Enviar Código de Verificação'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleConfirmLink} className="space-y-3">
                      <div>
                        <label className="text-xs text-slate-300 block mb-1">
                          Código de 6 dígitos recebido:
                        </label>
                        <input
                          type="text"
                          maxLength={6}
                          placeholder="123456"
                          value={codeInput}
                          onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
                          className="w-full bg-[#121822] border border-[#1E293B] rounded-xl px-3.5 py-2.5 text-center text-lg tracking-widest text-emerald-400 font-mono focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLinkStep('phone')}
                          className="py-2.5 px-3 rounded-xl bg-[#141B26] text-slate-300 text-xs hover:bg-[#1A2332]"
                        >
                          Voltar
                        </button>
                        <button
                          type="submit"
                          disabled={isSubmittingLink || codeInput.length < 6}
                          className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#090D12] font-bold text-xs shadow flex items-center justify-center gap-2 disabled:opacity-40"
                        >
                          {isSubmittingLink ? <RefreshCw className="w-4 h-4 animate-spin" /> : 'Confirmar Vínculo'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Mode & Permissions Toggle */}
              <div className="p-4 rounded-xl bg-[#0E131B] border border-[#192230] space-y-4">
                <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                  Controle de Permissões & Fases
                </h4>

                <div className="flex items-center justify-between p-3 rounded-xl bg-[#141B26] border border-[#233144]">
                  <div className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      settings.allow_write_actions
                        ? 'bg-amber-500/10 text-amber-400'
                        : 'bg-emerald-500/10 text-emerald-400'
                    }`}>
                      {settings.allow_write_actions ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-white">
                        {settings.allow_write_actions
                          ? 'Fase 2: Escrita com Confirmação Explícita'
                          : 'Fase 1: Somente Leitura (Segurança Máxima)'}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {settings.allow_write_actions
                          ? 'Permite propor despesas e receitas. O lançamento só ocorre após seu "SIM" explícito.'
                          : 'O assistente responde apenas a consultas de saldo, extrato e relatórios. Nenhuma escrita é permitida.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleWriteActions}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      settings.allow_write_actions
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
                        : 'bg-emerald-500 text-[#090D12] hover:bg-emerald-400'
                    }`}
                  >
                    {settings.allow_write_actions ? 'Desativar Escrita' : 'Habilitar Fase 2'}
                  </button>
                </div>
              </div>

              {/* Webhook & Evolution API Details */}
              <div className="p-4 rounded-xl bg-[#080C10] border border-[#16202D] space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                    <Zap className="w-3.5 h-3.5 text-amber-400" />
                    Parâmetros para Integração Externa (Evolution API)
                  </h4>
                  <span className="text-[10px] text-slate-500">Produção</span>
                </div>

                <div className="space-y-2 text-[11px]">
                  <div>
                    <label className="text-slate-400 block mb-1">URL do Webhook (POST):</label>
                    <div className="flex items-center gap-2 bg-[#121822] p-2 rounded-lg border border-[#1E293B] font-mono text-slate-200">
                      <span className="flex-1 truncate">{webhookUrl}</span>
                      <button
                        onClick={copyWebhookToClipboard}
                        className="text-slate-400 hover:text-white p-1"
                        title="Copiar URL"
                      >
                        {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">Header de Autenticação:</label>
                    <div className="bg-[#121822] p-2 rounded-lg border border-[#1E293B] font-mono text-slate-300">
                      <code>x-wa-secret: gestor-wa-secret-2026</code>
                    </div>
                  </div>
                </div>
              </div>

            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-[#16202D] bg-[#0E131B] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`}></span>
              {isConnected ? 'Sessão WhatsApp Ativa' : 'Aguardando Pareamento'}
            </span>
            <span className="hidden sm:inline">•</span>
            <span className="hidden sm:inline">Isolamento rigoroso por user_id</span>
            <span className="hidden sm:inline">•</span>
            <span className="hidden sm:inline">Idempotência ativada</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-[#141B26] hover:bg-[#1A2332] text-slate-300 border border-[#233144] transition-colors"
          >
            Fechar
          </button>
        </div>

      </div>
    </div>
  );
};
