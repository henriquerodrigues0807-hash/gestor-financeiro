import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Send,
  Sparkles,
  Bot,
  User,
  RotateCcw,
  Cpu,
  TrendingUp,
  AlertTriangle,
  Wallet,
  Calendar,
  Copy,
  Check,
  Zap,
  Flame,
  CheckCircle2,
  ShieldCheck,
  PlusCircle,
  Receipt,
  ArrowRightLeft,
  Target
} from 'lucide-react';
import { financialService } from '../services/financialService';
import { formatCurrencyBRL } from '../utils/financialCalculations';
import { MonthlyKPIs, FinancialAccount, CategoryBudget } from '../types/financial';

interface ActionExecuted {
  type: string;
  title: string;
  description: string;
  details?: any;
}

// Proposta de ação que só é gravada depois que o usuário confirma na tela
interface PendingAction {
  id: string;
  name: string;
  args: any;
  title: string;
  description: string;
}

interface Message {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: string;
  actionsExecuted?: ActionExecuted[];
  pendingActions?: PendingAction[];
  cancelled?: boolean;
}

interface GeminiChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedMonth: number;
  selectedYear: number;
  kpis: MonthlyKPIs;
  accounts: FinancialAccount[];
  budgets: CategoryBudget[];
  onDataModified?: () => void;
}

const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

const SUGGESTED_PROMPTS = [
  {
    title: '⚡ Lançar Despesa',
    prompt: 'Lance uma despesa de R$ 50,00 no almoço hoje pago no Pix na Conta Corrente',
    icon: PlusCircle,
  },
  {
    title: '🧾 Pagar Conta a Pagar',
    prompt: 'Pague a conta de energia elétrica de R$ 215,40 debitando da Conta Corrente',
    icon: Receipt,
  },
  {
    title: '🎯 Definir Orçamento',
    prompt: 'Defina um orçamento de R$ 800,00 para Alimentação neste mês com alerta em 80%',
    icon: Target,
  },
  {
    title: '🔄 Transferência',
    prompt: 'Transfira R$ 100,00 da Conta Corrente Principal para a Carteira / Dinheiro',
    icon: ArrowRightLeft,
  },
  {
    title: '📊 Diagnóstico de Saúde',
    prompt: 'Faça um diagnóstico completo das minhas finanças neste mês. Estou no azul ou no vermelho?',
    icon: TrendingUp,
  },
  {
    title: '⚠️ Checar Vencimentos',
    prompt: 'Quais são as minhas próximas contas a pagar e quais já estão vencidas?',
    icon: AlertTriangle,
  },
];

export const GeminiChatModal: React.FC<GeminiChatModalProps> = ({
  isOpen,
  onClose,
  selectedMonth,
  selectedYear,
  kpis,
  accounts,
  budgets,
  onDataModified,
}) => {
  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>('gemini-4-hydrogen');
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const buildGreetingContent = () =>
    `Olá! Sou seu **Consultor Financeiro Gemini IA** com **confirmação obrigatória**: eu proponho, e nada é gravado sem você aprovar.\n\nEstou conectado em tempo real aos seus dados de **${MONTH_NAMES[selectedMonth - 1]} de ${selectedYear}**:\n\n• **Saldo Total Consolidado:** ${formatCurrencyBRL(kpis.currentTotalBalance)}\n• **Receitas no Mês:** ${formatCurrencyBRL(kpis.monthlyRevenue)}\n• **Despesas no Mês:** ${formatCurrencyBRL(kpis.monthlyExpense)}\n• **Resultado Atual:** ${kpis.monthlyResult >= 0 ? '🟢 Superávit de ' : '🔴 Déficit de '}${formatCurrencyBRL(Math.abs(kpis.monthlyResult))}\n\n🛡️ **Dados 100% Reais:** Trabalho exclusivamente com seus dados reais, sem inventar valores ou criar lançamentos fictícios. Quando você pedir um lançamento, mostro o que será gravado e **só gravo depois que você confirmar**.`;

  const [messages, setMessages] = useState<Message[]>(() => [
    {
      id: 'welcome',
      role: 'model',
      content: buildGreetingContent(),
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setMessages(prev =>
      prev.map(m =>
        m.id === 'welcome'
          ? { ...m, content: buildGreetingContent() }
          : m
      )
    );
  }, [
    selectedMonth,
    selectedYear,
    kpis.currentTotalBalance,
    kpis.monthlyRevenue,
    kpis.monthlyExpense,
    kpis.monthlyResult,
  ]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      textareaRef.current?.focus();
    }
  }, [isOpen, messages, isLoading]);

  if (!isOpen) return null;

  const handleSendMessage = async (customPrompt?: string) => {
    const textToSend = customPrompt || input.trim();
    if (!textToSend || isLoading) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: textToSend,
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    };

    const newMessages = [...messages, userMessage];
    setMessages(newMessages);
    if (!customPrompt) setInput('');
    setIsLoading(true);

    try {
      // Map to server-expected format (omit IDs and UI metadata)
      const payloadMessages = newMessages
        .filter(m => m.id !== 'welcome' || m.role === 'user')
        .map(m => ({
          role: m.role,
          content: m.content,
        }));

      if (payloadMessages.length === 0) {
        payloadMessages.push({ role: 'user', content: textToSend });
      }

      const res = await financialService.sendGeminiChatMessage({
        messages: payloadMessages,
        model,
        period: { month: selectedMonth, year: selectedYear },
      });

      const botMessage: Message = {
        id: crypto.randomUUID(),
        role: 'model',
        content: res.reply || 'Recebi sua mensagem.',
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        actionsExecuted: res.actionsExecuted && res.actionsExecuted.length > 0 ? res.actionsExecuted : undefined,
        pendingActions: res.pendingActions && res.pendingActions.length > 0 ? res.pendingActions : undefined,
      };

      setMessages(prev => [...prev, botMessage]);

      // If autonomous actions were executed, refresh platform data immediately!
      if (res.actionsExecuted && res.actionsExecuted.length > 0) {
        if (onDataModified) {
          onDataModified();
        }
      }
    } catch (err: any) {
      console.error('Erro na conversa com Gemini:', err);
      const errorMessage: Message = {
        id: crypto.randomUUID(),
        role: 'model',
        content: `⚠️ Não foi possível obter resposta no momento (${err.message || 'Erro de conexão'}). Por favor, tente novamente ou verifique as configurações.`,
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Confirmação explícita: é o único caminho que grava no banco
  const handleConfirmActions = async (msg: Message) => {
    if (!msg.pendingActions || msg.pendingActions.length === 0 || isLoading) return;

    setConfirmingId(msg.id);
    setIsLoading(true);
    try {
      const payloadMessages = messages
        .filter(m => m.id !== 'welcome' || m.role === 'user')
        .map(m => ({ role: m.role, content: m.content }));

      const res = await financialService.sendGeminiChatMessage({
        messages: payloadMessages.length > 0 ? payloadMessages : [{ role: 'user', content: 'Confirmar ação' }],
        model,
        period: { month: selectedMonth, year: selectedYear },
        confirmed: true,
        pendingActions: msg.pendingActions,
      });

      setMessages(prev =>
        prev.map(m =>
          m.id === msg.id
            ? {
                ...m,
                content: res.reply || m.content,
                pendingActions: undefined,
                cancelled: false,
                actionsExecuted:
                  res.actionsExecuted && res.actionsExecuted.length > 0 ? res.actionsExecuted : undefined,
                timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
              }
            : m
        )
      );

      if (res.actionsExecuted && res.actionsExecuted.length > 0 && onDataModified) {
        onDataModified();
      }
    } catch (err: any) {
      console.error('Erro ao confirmar ação do Gemini:', err);
      const errorMessage: Message = {
        id: crypto.randomUUID(),
        role: 'model',
        content: `⚠️ Não foi possível gravar (${err.message || 'Erro de conexão'}). **Nada foi alterado** — você pode tentar confirmar de novo.`,
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
      setConfirmingId(null);
    }
  };

  // Cancelar descarta a proposta sem tocar em nenhum dado
  const handleCancelActions = (msg: Message) => {
    setMessages(prev =>
      prev.map(m => (m.id === msg.id ? { ...m, pendingActions: undefined, cancelled: true } : m))
    );
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleResetChat = () => {
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        content: buildGreetingContent(),
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  };

  // Formatter for markdown-like text
  const renderFormattedMessage = (content: string) => {
    const lines = content.split('\n');
    return (
      <div className="space-y-1.5 text-xs sm:text-sm leading-relaxed">
        {lines.map((line, idx) => {
          const trimmed = line.trim();
          if (!trimmed) {
            return <div key={idx} className="h-1.5" />;
          }

          // Headers
          if (trimmed.startsWith('### ')) {
            return (
              <h4 key={idx} className="text-sm sm:text-base font-bold text-[#a3e635] pt-1">
                {trimmed.replace('### ', '')}
              </h4>
            );
          }
          if (trimmed.startsWith('## ')) {
            return (
              <h3 key={idx} className="text-base font-bold text-white pt-1.5">
                {trimmed.replace('## ', '')}
              </h3>
            );
          }

          // Bullet points
          if (trimmed.startsWith('• ') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            const clean = trimmed.replace(/^[•\-*]\s+/, '');
            return (
              <div key={idx} className="flex items-start gap-2 pl-1">
                <span className="text-[#a3e635] text-sm leading-none mt-1">•</span>
                <span dangerouslySetInnerHTML={{ __html: parseBoldAndPills(clean) }} />
              </div>
            );
          }

          return (
            <p
              key={idx}
              dangerouslySetInnerHTML={{ __html: parseBoldAndPills(trimmed) }}
            />
          );
        })}
      </div>
    );
  };

  // Helper to highlight **bold** and currency
  const parseBoldAndPills = (text: string) => {
    const safe = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    let formatted = safe.replace(/\*\*(.*?)\*\*/g, '<strong class="font-semibold text-white">$1</strong>');

    formatted = formatted.replace(
      /(R\$\s*[\d\.\,]+)/g,
      '<span class="font-mono font-bold text-[#a3e635]">$1</span>'
    );

    return formatted;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-[#0B0F15] border border-[#192230] rounded-2xl w-full max-w-4xl h-[92vh] max-h-[880px] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#192230] bg-[#0E141D] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-[#84cc16] to-[#a3e635] flex items-center justify-center shadow-md shadow-[#84cc16]/25">
              <Sparkles className="w-5 h-5 text-[#0B0F15]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  Consultor Financeiro Gemini IA
                </h3>
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-400 text-[#090D12] shadow-sm">
                  <ShieldCheck className="w-3 h-3 stroke-[3]" />
                  Confirmação Obrigatória
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Lê seus dados e propõe lançamentos, pagamentos e transferências — nada é gravado sem a sua confirmação
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Model Selector */}
            <div className="hidden sm:flex items-center bg-[#141C26] border border-[#222E40] rounded-xl p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setModel('gemini-4-hydrogen')}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                  model === 'gemini-4-hydrogen'
                    ? 'bg-[#a3e635] text-[#090D12] font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Modelo Padrão: equilíbrio perfeito entre velocidade e inteligência"
              >
                4 Flash
              </button>
              <button
                type="button"
                onClick={() => setModel('gemini-3.1-flash-lite')}
                className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                  model === 'gemini-3.1-flash-lite'
                    ? 'bg-[#a3e635] text-[#090D12] font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Ultra rápido para perguntas e comandos ágeis"
              >
                3.1 Lite
              </button>
            </div>

            {/* Reset Chat */}
            <button
              onClick={handleResetChat}
              title="Reiniciar conversa"
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#1A2533] transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#1A2533] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Live Context Banner */}
        <div className="bg-[#121822]/80 border-b border-[#192230] px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#a3e635] animate-pulse"></span>
            <span className="font-semibold text-white">Contexto Ativo:</span>
            <span>{MONTH_NAMES[selectedMonth - 1]} / {selectedYear}</span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span>Saldo: <strong className="text-white">{formatCurrencyBRL(kpis.currentTotalBalance)}</strong></span>
            <span>Resultado: <strong className={kpis.monthlyResult >= 0 ? 'text-[#a3e635]' : 'text-rose-400'}>{formatCurrencyBRL(kpis.monthlyResult)}</strong></span>
            <span>Contas a Pagar: <strong className="text-amber-400">{kpis.pendingPayablesCount}</strong></span>
          </div>
        </div>

        {/* Messages Scroll Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {messages.map((msg) => {
            const isBot = msg.role === 'model';
            return (
              <div
                key={msg.id}
                className={`flex gap-3 max-w-[95%] sm:max-w-[88%] ${
                  isBot ? 'mr-auto' : 'ml-auto flex-row-reverse'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 ${
                    isBot
                      ? 'bg-gradient-to-tr from-[#84cc16] to-[#a3e635] text-[#0B0F15]'
                      : 'bg-[#1E293B] text-slate-200 border border-[#334155]'
                  }`}
                >
                  {isBot ? <Bot className="w-4 h-4" /> : <User className="w-4 h-4" />}
                </div>

                <div
                  className={`rounded-2xl p-3.5 sm:p-4 relative group ${
                    isBot
                      ? 'bg-[#121822] border border-[#1E293B] text-slate-200 shadow-md'
                      : 'bg-[#a3e635] text-[#090D12] font-medium shadow-md shadow-[#a3e635]/10'
                  }`}
                >
                  {/* Autonomous Action Badges (if any action was executed on this turn) */}
                  {isBot && msg.actionsExecuted && msg.actionsExecuted.length > 0 && (
                    <div className="mb-3 space-y-1.5">
                      {msg.actionsExecuted.map((act, actIdx) => (
                        <div
                          key={actIdx}
                          className="p-2.5 rounded-xl bg-[#142312] border border-[#a3e635]/50 flex items-start gap-2.5 text-xs text-[#a3e635] shadow-sm animate-in fade-in slide-in-from-top-1"
                        >
                          <div className="w-5 h-5 rounded-lg bg-[#a3e635] text-[#090D12] flex items-center justify-center font-extrabold flex-shrink-0 mt-0.5 shadow-sm">
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-white text-xs">{act.title}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#a3e635]/20 text-[#a3e635] font-extrabold tracking-wide uppercase">
                                Ação Executada com Sucesso
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 mt-0.5">{act.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Proposta de ação: aguarda confirmação explícita do usuário */}
                  {isBot && msg.pendingActions && msg.pendingActions.length > 0 && (
                    <div className="mb-3 p-3 rounded-xl bg-[#1E1B12] border border-amber-400/40 space-y-2 shadow-sm">
                      <div className="flex items-center gap-1.5 text-amber-300 text-xs font-bold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Aguardando sua confirmação — nada foi gravado
                      </div>
                      {msg.pendingActions.map((pa, paIdx) => (
                        <div
                          key={pa.id || paIdx}
                          className="text-[11px] text-slate-300 bg-[#141C26] border border-[#222E40] rounded-lg p-2.5"
                        >
                          <span className="font-bold text-white">{pa.title}</span>
                          <p className="mt-0.5 leading-relaxed">{pa.description}</p>
                        </div>
                      ))}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleConfirmActions(msg)}
                          disabled={isLoading}
                          className="px-3 py-1.5 rounded-lg bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" />
                          {confirmingId === msg.id ? 'Gravando...' : 'Confirmar e gravar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelActions(msg)}
                          disabled={isLoading}
                          className="px-3 py-1.5 rounded-lg bg-[#141C26] hover:bg-[#1A2533] border border-[#222E40] text-slate-300 hover:text-white font-medium text-xs transition-all disabled:opacity-40"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Proposta cancelada pelo usuário */}
                  {isBot && msg.cancelled && (
                    <div className="mb-2 text-[11px] text-slate-400 flex items-center gap-1.5">
                      <X className="w-3 h-3" />
                      Ação cancelada — nada foi gravado.
                    </div>
                  )}

                  {isBot ? (
                    renderFormattedMessage(msg.content)
                  ) : (
                    <p className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  )}

                  <div
                    className={`flex items-center justify-between gap-3 mt-2 pt-1 border-t text-[10px] ${
                      isBot ? 'border-[#1E293B] text-slate-500' : 'border-black/10 text-[#090D12]/70'
                    }`}
                  >
                    <span>{msg.timestamp}</span>
                    {isBot && (
                      <button
                        onClick={() => handleCopy(msg.content, msg.id)}
                        className="opacity-0 group-hover:opacity-100 transition-opacity hover:text-white flex items-center gap-1"
                        title="Copiar resposta"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#a3e635]" />
                            <span className="text-[#a3e635]">Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copiar</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Loading Indicator */}
          {isLoading && (
            <div className="flex gap-3 max-w-[85%] mr-auto items-center">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#84cc16] to-[#a3e635] text-[#0B0F15] flex items-center justify-center flex-shrink-0 animate-pulse">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="bg-[#121822] border border-[#1E293B] rounded-2xl px-4 py-3 flex items-center gap-2">
                <div className="flex gap-1">
                  <div className="w-2 h-2 rounded-full bg-[#a3e635] animate-bounce [animation-delay:-0.3s]" />
                  <div className="w-2 h-2 rounded-full bg-[#a3e635] animate-bounce [animation-delay:-0.15s]" />
                  <div className="w-2 h-2 rounded-full bg-[#a3e635] animate-bounce" />
                </div>
                <span className="text-xs text-slate-400 font-medium">
                  Processando sua solicitação...
                </span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Suggested Action Chips */}
        <div className="px-4 sm:px-6 py-2 bg-[#0E141D] border-t border-[#192230] overflow-x-auto scrollbar-none flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap flex items-center gap-1">
            <Zap className="w-3 h-3 text-[#a3e635]" />
            Ações Rápidas:
          </span>
          {SUGGESTED_PROMPTS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <button
                key={idx}
                onClick={() => handleSendMessage(item.prompt)}
                disabled={isLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#141C26] hover:bg-[#1A2533] border border-[#222E40] hover:border-[#a3e635]/40 text-slate-300 hover:text-white text-xs whitespace-nowrap transition-all flex-shrink-0 group disabled:opacity-50"
              >
                <Icon className="w-3.5 h-3.5 text-[#a3e635] group-hover:scale-110 transition-transform" />
                <span>{item.title}</span>
              </button>
            );
          })}
        </div>

        {/* Input Bar */}
        <div className="p-3 sm:p-4 bg-[#0B0F15] border-t border-[#192230]">
          <div className="flex items-end gap-2 bg-[#121822] border border-[#1E293B] focus-within:border-[#a3e635]/60 rounded-xl p-2 transition-colors">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Peça: 'Lance despesa de...', 'Pague a conta de...', 'Defina orçamento de...' — eu proponho e você confirma antes de gravar"
              disabled={isLoading}
              className="flex-1 bg-transparent border-0 text-xs sm:text-sm text-slate-100 placeholder-slate-500 resize-none focus:outline-none max-h-32 min-h-[36px] py-1.5 px-1 leading-normal"
            />

            <button
              onClick={() => handleSendMessage()}
              disabled={!input.trim() || isLoading}
              className="px-3.5 py-2 rounded-lg bg-[#a3e635] hover:bg-[#90cf2c] text-[#090D12] font-bold text-xs flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed hover:scale-[1.02] active:scale-[0.98] shadow-md shadow-[#a3e635]/15"
            >
              <Send className="w-3.5 h-3.5 stroke-[2.5]" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 mt-2 px-1">
            <span>Pressione <strong>Enter</strong> para enviar, <strong>Shift + Enter</strong> para nova linha</span>
            <span className="flex items-center gap-1">
              <Cpu className="w-3 h-3 text-[#a3e635]" />
              Modelo ativo: <strong>{model}</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
