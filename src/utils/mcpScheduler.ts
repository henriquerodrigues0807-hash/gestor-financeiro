import {
  McpJsonRpcResponse,
  McpSchedule,
  McpScheduleFrequency,
  McpScheduleTargetKind,
} from '../types/deskcomm';
import { getMcpResourceDefinitions, getMcpToolDefinitions } from './deskcommIntegration';

export const WEEKDAY_LABELS_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export interface ParsedScheduleSuggestion {
  name: string;
  command_text: string;
  target_kind: McpScheduleTargetKind;
  tool_name?: string;
  tool_args?: Record<string, any>;
  resource_uri?: string;
  frequency: McpScheduleFrequency;
  day_of_month?: number;
  day_of_week?: number;
  run_time: string;
  run_date?: string;
}

export function parseRunTime(runTime?: string): { hours: number; minutes: number } {
  const raw = (runTime || '08:00').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { hours: 8, minutes: 0 };
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || hours < 0 || hours > 23 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    return { hours: 8, minutes: 0 };
  }
  return { hours, minutes };
}

export function isValidRunTime(runTime?: string): boolean {
  if (typeof runTime !== 'string') return false;
  const match = runTime.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function computeNextRunAt(
  schedule: Pick<
    McpSchedule,
    'is_active' | 'frequency' | 'day_of_month' | 'day_of_week' | 'run_time' | 'run_date' | 'last_run_at'
  >,
  fromDate: Date = new Date()
): string | null {
  if (!schedule.is_active) return null;

  const { hours, minutes } = parseRunTime(schedule.run_time);
  const fromMs = fromDate.getTime();

  if (schedule.frequency === 'once') {
    if (schedule.last_run_at) return null;
    const dateStr = (schedule.run_date || fromDate.toISOString().slice(0, 10)).trim();
    const dateMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch) return null;
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]) - 1;
    const day = Number(dateMatch[3]);
    const target = new Date(year, month, day, hours, minutes, 0, 0);
    return target.toISOString();
  }

  if (schedule.frequency === 'daily') {
    const candidate = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate(),
      hours,
      minutes,
      0,
      0
    );
    if (candidate.getTime() <= fromMs) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }

  if (schedule.frequency === 'weekly') {
    const targetDow =
      typeof schedule.day_of_week === 'number' && schedule.day_of_week >= 0 && schedule.day_of_week <= 6
        ? Math.floor(schedule.day_of_week)
        : 1;
    const candidate = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate(),
      hours,
      minutes,
      0,
      0
    );
    const diff = (targetDow - candidate.getDay() + 7) % 7;
    candidate.setDate(candidate.getDate() + diff);
    if (candidate.getTime() <= fromMs) {
      candidate.setDate(candidate.getDate() + 7);
    }
    return candidate.toISOString();
  }

  // Monthly
  const requestedDay =
    typeof schedule.day_of_month === 'number' && schedule.day_of_month >= 1 && schedule.day_of_month <= 31
      ? Math.floor(schedule.day_of_month)
      : 1;

  let year = fromDate.getFullYear();
  let month = fromDate.getMonth();
  let clampedDay = Math.min(requestedDay, daysInMonth(year, month));
  let candidate = new Date(year, month, clampedDay, hours, minutes, 0, 0);

  if (candidate.getTime() <= fromMs) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    clampedDay = Math.min(requestedDay, daysInMonth(year, month));
    candidate = new Date(year, month, clampedDay, hours, minutes, 0, 0);
  }

  return candidate.toISOString();
}

export function isScheduleDue(schedule: McpSchedule, now: Date = new Date()): boolean {
  if (!schedule.is_active || !schedule.next_run_at) return false;
  const nextMs = new Date(schedule.next_run_at).getTime();
  if (Number.isNaN(nextMs)) return false;
  return nextMs <= now.getTime();
}

export function formatScheduleCadence(schedule: Pick<McpSchedule, 'frequency' | 'day_of_month' | 'day_of_week' | 'run_time' | 'run_date'>): string {
  const time = isValidRunTime(schedule.run_time) ? schedule.run_time : '08:00';
  if (schedule.frequency === 'daily') {
    return `Todos os dias · ${time}`;
  }
  if (schedule.frequency === 'weekly') {
    const dow = typeof schedule.day_of_week === 'number' && schedule.day_of_week >= 0 && schedule.day_of_week <= 6
      ? WEEKDAY_LABELS_PT[schedule.day_of_week]
      : WEEKDAY_LABELS_PT[1];
    return `Toda ${dow} · ${time}`;
  }
  if (schedule.frequency === 'monthly') {
    const day = String(schedule.day_of_month || 1).padStart(2, '0');
    return `Todo dia ${day} · ${time}`;
  }
  const datePart = schedule.run_date || 'Data única';
  return `Uma vez em ${datePart} · ${time}`;
}

export function validateScheduleInput(input: any): {
  valid: boolean;
  error?: string;
  normalized?: {
    name: string;
    command_text: string;
    target_kind: McpScheduleTargetKind;
    tool_name?: string;
    tool_args?: Record<string, any>;
    resource_uri?: string;
    frequency: McpScheduleFrequency;
    day_of_month?: number;
    day_of_week?: number;
    run_time: string;
    run_date?: string;
    is_active: boolean;
  };
} {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Dados de agendamento inválidos.' };
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) {
    return { valid: false, error: 'Informe um nome para o agendamento MCP.' };
  }

  const targetKind: McpScheduleTargetKind = input.target_kind === 'resource' ? 'resource' : 'tool';
  const availableTools = getMcpToolDefinitions();
  const availableResources = getMcpResourceDefinitions();

  let toolName: string | undefined;
  let toolArgs: Record<string, any> | undefined;
  let resourceUri: string | undefined;

  if (targetKind === 'tool') {
    toolName = typeof input.tool_name === 'string' ? input.tool_name.trim() : '';
    if (!toolName || !availableTools.some(t => t.name === toolName)) {
      return { valid: false, error: `Ferramenta MCP '${toolName || ''}' não reconhecida.` };
    }
    if (input.tool_args !== undefined && (typeof input.tool_args !== 'object' || input.tool_args === null || Array.isArray(input.tool_args))) {
      return { valid: false, error: 'Os argumentos da ferramenta MCP devem ser um objeto JSON válido.' };
    }
    toolArgs = input.tool_args ? { ...input.tool_args } : {};
  } else {
    resourceUri = typeof input.resource_uri === 'string' ? input.resource_uri.trim() : '';
    if (!resourceUri || !availableResources.some(r => r.uri === resourceUri)) {
      return { valid: false, error: `Recurso MCP '${resourceUri || ''}' não reconhecido.` };
    }
  }

  const allowedFreq: McpScheduleFrequency[] = ['daily', 'weekly', 'monthly', 'once'];
  const frequency: McpScheduleFrequency = allowedFreq.includes(input.frequency) ? input.frequency : 'monthly';

  const runTime = typeof input.run_time === 'string' && input.run_time.trim() ? input.run_time.trim() : '08:00';
  if (!isValidRunTime(runTime)) {
    return { valid: false, error: 'Horário inválido. Utilize o formato HH:MM (ex: 08:00).' };
  }

  let dayOfMonth: number | undefined;
  let dayOfWeek: number | undefined;
  let runDate: string | undefined;

  if (frequency === 'monthly') {
    const dom = Number(input.day_of_month ?? 1);
    if (!Number.isInteger(dom) || dom < 1 || dom > 31) {
      return { valid: false, error: 'Dia do mês deve estar entre 1 e 31.' };
    }
    dayOfMonth = dom;
  } else if (frequency === 'weekly') {
    const dow = Number(input.day_of_week ?? 1);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      return { valid: false, error: 'Dia da semana deve estar entre 0 (Domingo) e 6 (Sábado).' };
    }
    dayOfWeek = dow;
  } else if (frequency === 'once') {
    const rd = typeof input.run_date === 'string' ? input.run_date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rd)) {
      return { valid: false, error: 'Data de execução única deve estar no formato YYYY-MM-DD.' };
    }
    runDate = rd;
  }

  return {
    valid: true,
    normalized: {
      name,
      command_text: typeof input.command_text === 'string' ? input.command_text.trim() : '',
      target_kind: targetKind,
      tool_name: toolName,
      tool_args: toolArgs,
      resource_uri: resourceUri,
      frequency,
      day_of_month: dayOfMonth,
      day_of_week: dayOfWeek,
      run_time: runTime,
      run_date: runDate,
      is_active: input.is_active !== false,
    },
  };
}

/**
 * Parses Portuguese natural schedule descriptions such as:
 * - "verificar contas a pagar todo dia 01"
 * - "resumo financeiro todo dia às 09:00"
 * - "listar carteiras toda segunda"
 * - "verificar orçamentos e metas todo dia 15 às 10:30"
 */
export function parseNaturalMcpSchedulePrompt(rawPrompt: string): ParsedScheduleSuggestion {
  const prompt = (rawPrompt || '').trim();
  const norm = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // 1. Parse time (e.g. "09:30", "às 08:00", "as 14h", "às 9h30")
  let runTime = '08:00';
  const colonTimeMatch = norm.match(/\b(\d{1,2}):(\d{2})\b/);
  const hourTimeMatch = norm.match(/(?:as|a)\s+(\d{1,2})\s*h(?:\s*(\d{2}))?/);
  if (colonTimeMatch) {
    const hh = Math.min(23, Math.max(0, Number(colonTimeMatch[1])));
    const mm = Math.min(59, Math.max(0, Number(colonTimeMatch[2])));
    runTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  } else if (hourTimeMatch) {
    const hh = Math.min(23, Math.max(0, Number(hourTimeMatch[1])));
    const mm = hourTimeMatch[2] ? Math.min(59, Math.max(0, Number(hourTimeMatch[2]))) : 0;
    runTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  // 2. Parse frequency & day
  let frequency: McpScheduleFrequency = 'monthly';
  let dayOfMonth: number | undefined = 1;
  let dayOfWeek: number | undefined;

  const dayOfMonthMatch = norm.match(/(?:todo\s+(?:o\s+)?dia|dia)\s+(\d{1,2})/);
  const weekdayMap: Array<{ regex: RegExp; dow: number }> = [
    { regex: /\bdomingo\b/, dow: 0 },
    { regex: /\bsegunda(?:-feira)?\b/, dow: 1 },
    { regex: /\bterca(?:-feira)?\b/, dow: 2 },
    { regex: /\bquarta(?:-feira)?\b/, dow: 3 },
    { regex: /\bquinta(?:-feira)?\b/, dow: 4 },
    { regex: /\bsexta(?:-feira)?\b/, dow: 5 },
    { regex: /\bsabado\b/, dow: 6 },
  ];

  const matchedWeekday = weekdayMap.find(w => w.regex.test(norm));

  if (dayOfMonthMatch) {
    frequency = 'monthly';
    dayOfMonth = Math.min(31, Math.max(1, Number(dayOfMonthMatch[1])));
  } else if (matchedWeekday) {
    frequency = 'weekly';
    dayOfMonth = undefined;
    dayOfWeek = matchedWeekday.dow;
  } else if (/\b(diariamente|todos\s+os\s+dias|todo\s+dia|cada\s+dia)\b/.test(norm)) {
    frequency = 'daily';
    dayOfMonth = undefined;
  } else if (/\b(semanalmente|toda\s+semana)\b/.test(norm)) {
    frequency = 'weekly';
    dayOfMonth = undefined;
    dayOfWeek = 1;
  } else if (/\b(mensalmente|todo\s+mes)\b/.test(norm)) {
    frequency = 'monthly';
    dayOfMonth = 1;
  }

  // 3. Match target MCP tool/resource
  let targetKind: McpScheduleTargetKind = 'tool';
  let toolName = 'list_pending_payables';
  let toolArgs: Record<string, any> = { overdue_only: false };
  let resourceUri: string | undefined;

  if (norm.includes('vencid') || norm.includes('atrasad')) {
    toolName = 'list_pending_payables';
    toolArgs = { overdue_only: true };
  } else if (norm.includes('pagar') || norm.includes('boleto') || norm.includes('obrigac') || norm.includes('conta a pagar') || norm.includes('contas pendentes')) {
    toolName = 'list_pending_payables';
    toolArgs = { overdue_only: false };
  } else if (norm.includes('resumo') || norm.includes('kpis') || norm.includes('visao geral') || norm.includes('fechamento') || norm.includes('balanco')) {
    toolName = 'get_financial_summary';
    toolArgs = {};
  } else if (norm.includes('carteira') || norm.includes('conta bancaria') || norm.includes('saldos')) {
    toolName = 'list_accounts';
    toolArgs = { active_only: true };
  } else if (norm.includes('categoria')) {
    toolName = 'list_categories';
    toolArgs = {};
  } else if (norm.includes('orcamento') || norm.includes('meta') || norm.includes('teto')) {
    toolName = 'list_budgets_and_goals';
    toolArgs = {};
  } else if (norm.includes('movimentac') || norm.includes('transac') || norm.includes('extrato')) {
    toolName = 'search_transactions';
    toolArgs = { query: '', limit: 15 };
  }

  const displayName = prompt
    ? prompt.charAt(0).toUpperCase() + prompt.slice(1)
    : 'Verificar contas a pagar todo dia 01';

  return {
    name: displayName,
    command_text: prompt || displayName,
    target_kind: targetKind,
    tool_name: toolName,
    tool_args: toolArgs,
    resource_uri: resourceUri,
    frequency,
    day_of_month: dayOfMonth,
    day_of_week: dayOfWeek,
    run_time: runTime,
  };
}

export function summarizeMcpExecutionResult(
  targetName: string,
  response: McpJsonRpcResponse
): { status: 'success' | 'error'; summary: string; parsedOutput: any } {
  if (response?.error) {
    return {
      status: 'error',
      summary: response.error.message || 'Erro ao executar comando agendado.',
      parsedOutput: response.error,
    };
  }

  const rawText =
    response?.result?.content?.[0]?.text ??
    response?.result?.contents?.[0]?.text;

  let parsedOutput: any = response?.result ?? null;
  if (typeof rawText === 'string') {
    try {
      parsedOutput = JSON.parse(rawText);
    } catch {
      parsedOutput = rawText;
    }
  }

  if (targetName === 'list_pending_payables' || targetName === 'financial://payables/pending') {
    if (Array.isArray(parsedOutput)) {
      const total = parsedOutput.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
      return {
        status: 'success',
        summary: `${parsedOutput.length} conta(s) a pagar pendente(s) · Total R$ ${total.toFixed(2).replace('.', ',')}`,
        parsedOutput,
      };
    }
  }

  if (targetName === 'get_financial_summary' || targetName === 'financial://summary/current') {
    if (parsedOutput && typeof parsedOutput === 'object' && parsedOutput.currentTotalBalance !== undefined) {
      const bal = Number(parsedOutput.currentTotalBalance) || 0;
      const proj = Number(parsedOutput.projectedBalance) || 0;
      return {
        status: 'success',
        summary: `Saldo consolidado R$ ${bal.toFixed(2).replace('.', ',')} · Projetado R$ ${proj.toFixed(2).replace('.', ',')}`,
        parsedOutput,
      };
    }
  }

  if (targetName === 'list_accounts' || targetName === 'financial://accounts') {
    if (Array.isArray(parsedOutput)) {
      return {
        status: 'success',
        summary: `${parsedOutput.length} carteira(s) consultada(s) com saldos atualizados.`,
        parsedOutput,
      };
    }
  }

  if (parsedOutput && typeof parsedOutput === 'object' && typeof parsedOutput.message === 'string') {
    return {
      status: 'success',
      summary: parsedOutput.message,
      parsedOutput,
    };
  }

  return {
    status: 'success',
    summary: `Comando '${targetName}' executado com sucesso.`,
    parsedOutput,
  };
}
