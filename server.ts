import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import {
  AUTONOMOUS_TOOLS,
  ActionExecuted,
  GeminiPendingAction,
  buildPendingAction,
  formatConfirmationRequest,
  executeConfirmedActions,
  dynamicActionArgsParaTool,
} from './src/server/geminiAutonomousTools';
import { MCP_MUTATING_TOOLS } from './src/utils/mcpMutatingTools';
import { mergeDatabaseSnapshot, compactDatabaseSnapshot } from './src/server/databaseMerge';
import { bancoIndisponivelNaFunction } from './src/server/authAvailability';
import {
  calculateWalletBalancesSummary,
  calculateMonthlyKPIs,
  calculateCategoryBreakdown,
  calculateCategoryBudgetStatuses,
  formatCurrencyBRL,
  formatCentsBRL,
  formatDateBR
} from './src/utils/financialCalculations';
import {
  reconcileInstallmentsInDatabase,
  liquidatePayableInDatabase,
  settleInstallmentsInDatabase,
  createInstallmentPurchaseInDatabase,
  deleteTransactionInDatabase,
  deletePayableInDatabase,
} from './src/server/installmentEngine';
import {
  parseDeskcommWebhookPayload,
  verifyDeskcommSignature,
  formatOutboundDeskcommEvent,
  handleMcpJsonRpcRequest
} from './src/utils/deskcommIntegration';
import { DeskcommSettings, DeskcommLog, McpSchedule } from './src/types/deskcomm';
import {
  computeNextRunAt,
  isScheduleDue,
  validateScheduleInput,
  summarizeMcpExecutionResult,
} from './src/utils/mcpScheduler';
import {
  resolveDynamicFinancialQuery,
  DynamicAiContext
} from './src/utils/dynamicFinancialAi';

dotenv.config();

// No bundle CJS do Netlify, `import.meta.url` vira undefined — usar fallback.
const __filename = import.meta.url
  ? fileURLToPath(import.meta.url)
  : path.resolve(process.cwd());
const __dirname = path.dirname(__filename);

export const app = express();
// Port 1000 is the local default. Port 8080 is reserved by nginx.
const portArgIndex = process.argv.indexOf('--port');
const portFromArg = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? parseInt(process.argv[portArgIndex + 1], 10) : NaN;
const PORT = !isNaN(portFromArg) && portFromArg !== 8080
  ? portFromArg
  : (process.env.PORT && process.env.PORT !== '8080' ? parseInt(process.env.PORT, 10) : 1000);

const hostArgIndex = process.argv.indexOf('--host');
const hostFromArg = hostArgIndex !== -1 && process.argv[hostArgIndex + 1] ? process.argv[hostArgIndex + 1] : '';
const HOST = hostFromArg || '0.0.0.0';

// Limite padrao do express e 100kb: um backup real (81 movimentacoes) ja passa
// de 70kb e um pouco mais de dados devolve 413 e a restauracao falha em silencio.
app.use(express.json({ limit: '10mb' }));

// --- Persistencia em nuvem (Netlify Blobs) ----------------------------------
// No Netlify o filesystem e somente leitura: o banco e o vinculo Supabase
// vivem em Netlify Blobs. Fora do Netlify a deteccao falha e o arquivo local
// continua sendo a fonte da verdade.
type BlobStoreLike = {
  // @netlify/blobs v11 nao tem getJSON: a leitura JSON e get(key, { type: 'json' }).
  get: (key: string, options?: { type?: 'json' }) => Promise<any>;
  getWithMetadata: (key: string, options?: { type?: 'json' }) => Promise<{ data: any; etag?: string } | null>;
  getMetadata: (key: string) => Promise<{ etag?: string } | null>;
  set: (key: string, data: string, options?: { onlyIfMatch?: string }) => Promise<{ etag?: string; modified?: boolean }>;
  setJSON: (key: string, value: unknown) => Promise<{ etag?: string }>;
};

let fsWritable = true;
// Estamos dentro da function serverless do Netlify (o filesystem é somente
// leitura e o banco vem do Netlify Blobs). Detectado uma vez no topo porque
// authMiddleware (muito acima) precisa dele para recusar com 503 em vez de
// 401 quando a instância não conseguiu carregar o banco.
const isServerlessFunction = Boolean(
  process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT
);
let blobStore: BlobStoreLike | null = null;
let blobStoreReady: Promise<BlobStoreLike | null> | null = null;
let blobHydrated = false;
// Etag do ultimo db lido/gravado no Blobs: permite revalidar com um HEAD
// barato em cada requisicao em vez de baixar o banco inteiro.
let dbEtag: string | null = null;
let pendingBlobWrite: Promise<void> | null = null;
let supabaseLinkCache: Record<string, string> | null = null;
// Diagnostico: id unico da instancia (para saber se requests diferentes caem
// na mesma instancia do Netlify ou em instancias distintas).
const INSTANCE_ID = crypto.randomBytes(4).toString('hex');

// A uniao de snapshots com compare-and-swap esta em src/server/databaseMerge.ts
// (modular para ter teste: duplicava as configuracoes sem `id` a cada conflito).

function queueBlobWrite(key: string, value: unknown, payloadPronto?: string): void {
  if (!blobStore) return;
  // Snapshot sincrono: serializa ja (antes do event loop prosseguir) para nao
  // serializar um objeto que uma revalidacao possa trocar no meio do caminho.
  // Na gravacao do banco o JSON ja pronto vem do saveDatabase: sem isso a
  // string de 130 MB era gerada duas vezes dentro da function (estouro de
  // memoria nos PUT/DELETE).
  const payload = payloadPronto !== undefined ? payloadPronto : JSON.stringify(value);
  const write = async () => {
    const store = blobStore!;
    if (key !== 'db') {
      await store.set(key, payload);
      return;
    }
    // Compare-and-swap: grava so se ninguem alterou desde a ultima leitura.
    let r: any = dbEtag ? await store.set(key, payload, { onlyIfMatch: dbEtag }) : await store.set(key, payload);
    if (r && r.etag) dbEtag = r.etag;
    if (r && r.modified === false) {
      // Outra instancia gravou primeiro: re-le, mescla e tenta uma vez.
      const head = await store.getMetadata('db');
      const fresh = head ? await store.get('db', { type: 'json' }) : null;
      if (!head || !head.etag || !fresh) {
        console.warn('Conflito de gravacao no Blobs sem copia para mesclar; mantendo a local.');
        return;
      }
      const merged = mergeDatabaseSnapshot(fresh, JSON.parse(payload));
      db = merged;
      dbEtag = head.etag;
      const mergedPayload = JSON.stringify(merged);
      r = await store.set(key, mergedPayload, { onlyIfMatch: head.etag });
      if (r && r.etag) dbEtag = r.etag;
      if (r && r.modified === false) {
        console.warn('Conflito de gravacao no Blobs persistiu (duas instancias gravando ao mesmo tempo).');
      }
    }
  };
  const chained = pendingBlobWrite ? pendingBlobWrite.then(write) : write();
  pendingBlobWrite = chained.catch((err: any) => {
    console.error('Falha ao gravar "' + key + '" no Netlify Blobs:', (err && err.message) || err);
  });
}

function getBlobStore(): Promise<BlobStoreLike | null> {
  if (!blobStoreReady) {
    blobStoreReady = import('@netlify/blobs')
      .then((m: any) => {
        blobStore = m.getStore('financial-db') as BlobStoreLike;
        return blobStore;
      })
      .catch((err: any) => {
        console.error('Netlify Blobs indisponivel (modo local):', (err && err.message) || err);
        // Nao cacheia a falha: tenta de novo na proxima requisicao (o contexto
        // do Blobs so fica disponivel depois do connectLambda no handler).
        blobStoreReady = null;
        return null;
      });
  }
  return blobStoreReady;
}

// Compacta as colecoes de configuracao que o conflito de gravacao multiplicava
// (wa_settings, deskcomm_settings: itens sem `id`, um por usuario). Duplicata
// de configuracao nao significa nada e eram elas que incharam o blob `db`
// (130 MB) e estouravam o limite de memoria da function nos PUT/DELETE.
// Nenhum registro financeiro e tocado: transacoes, contas a pagar e parcelas
// tem `id` e continuam todos.
function compactaConfigDuplicada(origem: string) {
  try {
    const { removidos, colecoes } = compactDatabaseSnapshot(db);
    const contagens = [
      'users', 'transactions', 'payable_items', 'parcelas', 'compras_parceladas',
      'wa_settings', 'deskcomm_settings', 'wa_messages', 'deskcomm_logs',
    ].map(k => `${k}=${Array.isArray((db as any)[k]) ? (db as any)[k].length : 0}`).join(' ');
    console.log(`[db] ${origem}: ${removidos} configuracoes duplicadas removidas ${JSON.stringify(colecoes)} | ${contagens}`);
    if (removidos > 0) {
      saveDatabase(db, { touchMutation: false });
    }
  } catch (err: any) {
    console.error('[db] compactacao de configuracoes falhou:', (err && err.message) || err);
  }
}

// Hidrata o banco do Blobs, revalida a cada requisicao (HEAD leve por etag) e
// segura a resposta ate a gravacao pendente terminar (o runtime do Netlify
// congelaria a funcao antes). Sem a revalidacao, uma instancia viva ficava com
// um snapshot velho para sempre: o usuario restaurava e "nao carregava".
app.use(async (_req, _res, next) => {
  try {
    const store = await getBlobStore();
    if (store) {
      if (!blobHydrated) {
        const remote = await store.getWithMetadata('db', { type: 'json' });
        if (remote && remote.data && Array.isArray(remote.data.users)) {
          db = remote.data;
          dbEtag = remote.etag || null;
          compactaConfigDuplicada('hidratada');
          runCollectionInit();
          repairLegacyInstallments(db);
          console.log('Banco carregado do Netlify Blobs.');
        } else {
          // Chave inexistente (primeiro uso): materializa a semente local.
          dbEtag = (remote && remote.etag) || null;
          saveDatabase(db, { touchMutation: false });
        }
        supabaseLinkCache = (await store.get('supabase_link', { type: 'json' })) || {};
        blobHydrated = true;
      } else {
        // Revalidacao: so baixa o banco inteiro se o etag mudou (outra
        // instancia gravou). HEAD e barato e roda em toda requisicao.
        const head = await store.getMetadata('db');
        if (head && head.etag && head.etag !== dbEtag) {
          const fresh = await store.get('db', { type: 'json' });
          if (fresh && Array.isArray(fresh.users)) {
            db = fresh;
            dbEtag = head.etag;
            compactaConfigDuplicada('revalidada');
            runCollectionInit();
            repairLegacyInstallments(db);
            console.log('Banco atualizado do Netlify Blobs (etag mudou).');
          }
        }
      }
    }
  } catch (err: any) {
    console.error('Falha ao hidratar banco do Blobs:', (err && err.message) || err);
    // Nao marca como hidratado: a proxima requisicao tenta de novo. Se
    // marcasse, a instancia usaria a semente local para sempre e a gravacao
    // seguinte sobrescreveria o Blobs com dados velhos.
    blobStore = null;
    // Zera a promise tambem: sem isto o getBlobStore devolve a promise velha
    // sem re-setar blobStore e queueBlobWrite sairia no if (!blobStore),
    // perdendo toda gravacao ate o processo reiniciar.
    blobStoreReady = null;
  }
  next();
});

app.use((_req, res, next) => {
  const originalEnd = res.end.bind(res);
  (res as any).end = (...args: any[]) => {
    const write = pendingBlobWrite;
    if (!write) return (originalEnd as any)(...args);
    const done = () => (originalEnd as any)(...args);
    Promise.race([write, new Promise((resolve) => setTimeout(resolve, 3000))]).then(done, done);
  };
  next();
});

// Persistent database file storage location
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'financial_db.json');

if (!fs.existsSync(DATA_DIR)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    fsWritable = false;
  }
}
try {
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
} catch {
  fsWritable = false;
}

// Default initial categories based on PRD requirements
const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Moradia', icon: 'home', color: '#EF4444' },
  { name: 'Alimentação', icon: 'utensils', color: '#F97316' },
  { name: 'Supermercado', icon: 'shopping-cart', color: '#F59E0B' },
  { name: 'Água e energia', icon: 'zap', color: '#EAB308' },
  { name: 'Internet e telefone', icon: 'wifi', color: '#3B82F6' },
  { name: 'Transporte', icon: 'bus', color: '#6366F1' },
  { name: 'Combustível', icon: 'fuel', color: '#8B5CF6' },
  { name: 'Saúde', icon: 'heart-pulse', color: '#EC4899' },
  { name: 'Educação', icon: 'graduation-cap', color: '#14B8A6' },
  { name: 'Lazer', icon: 'film', color: '#06B6D4' },
  { name: 'Vestuário', icon: 'shirt', color: '#A855F7' },
  { name: 'Dívidas e empréstimos', icon: 'credit-card', color: '#DC2626' },
  { name: 'Dízimo e doações', icon: 'gift', color: '#10B981' },
  { name: 'Outros', icon: 'more-horizontal', color: '#64748B' },
];

const DEFAULT_INCOME_CATEGORIES = [
  { name: 'Salário', icon: 'briefcase', color: '#10B981' },
  { name: 'Renda extra', icon: 'trending-up', color: '#059669' },
  { name: 'Vendas', icon: 'shopping-bag', color: '#047857' },
  { name: 'Serviços', icon: 'tool', color: '#34D399' },
  { name: 'Outros', icon: 'more-horizontal', color: '#64748B' },
];

interface DatabaseSchema {
  users: Array<{
    id: string;
    email: string;
    passwordHash: string;
    full_name: string;
    created_at: string;
  }>;
  profiles: Array<{
    id: string;
    user_id: string;
    full_name: string;
    email: string;
    currency: string;
    created_at: string;
    updated_at: string;
  }>;
  financial_accounts: Array<{
    id: string;
    user_id: string;
    name: string;
    account_type: string;
    initial_balance: number;
    initial_balance_cents?: number;
    initial_balance_date: string;
    color: string;
    icon: string;
    is_active: boolean;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  categories: Array<{
    id: string;
    user_id: string;
    name: string;
    type: 'receita' | 'despesa';
    color: string;
    icon: string;
    is_system: boolean;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  transactions: Array<{
    id: string;
    user_id: string;
    account_id: string;
    category_id?: string;
    description: string;
    amount: number;
    amount_cents?: number;
    type: 'receita' | 'despesa' | 'transferencia';
    transaction_date: string;
    effective_date?: string;
    payment_method: string;
    status: 'realizado' | 'pendente';
    notes?: string;
    payee?: string;
    tags?: string[];
    document_number?: string;
    is_recurring?: boolean;
    recurrence_period?: string;
    installment_number?: number;
    total_installments?: number;
    installment_group_id?: string;
    destination_account_id?: string;
    payable_item_id?: string;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  payable_items: Array<{
    id: string;
    user_id: string;
    description: string;
    amount: number;
    amount_cents?: number;
    category_id?: string;
    due_date: string;
    expected_account_id?: string;
    status: 'pendente' | 'paga' | 'cancelada';
    notes?: string;
    transaction_id?: string;
    paid_at?: string;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  phone_links?: Array<{
    id: string;
    user_id: string;
    phone_e164: string;
    verified_at: string | null;
    code_hash?: string;
    code_expires_at?: string;
    attempts: number;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  wa_messages?: Array<{
    id: string;
    provider_message_id: string;
    phone_e164: string;
    direction: 'inbound' | 'outbound';
    text: string;
    received_at: string;
    status: 'processed' | 'ignored' | 'failed';
  }>;
  pending_actions?: Array<{
    id: string;
    user_id: string;
    phone_e164: string;
    action: 'criar_transacao' | 'liquidar_conta';
    payload: any;
    status: 'aguardando' | 'confirmada' | 'cancelada' | 'expirada';
    expires_at: string;
    confirm_token: string;
    created_at: string;
  }>;
  agent_usage?: Array<{
    id: string;
    user_id: string;
    agent: 'atendente' | 'analista';
    model: string;
    tokens_in: number;
    tokens_out: number;
    cost_estimate: number;
    created_at: string;
  }>;
  wa_settings?: Array<{
    user_id: string;
    allow_write_actions: boolean;
    daily_message_limit: number;
    monthly_token_limit: number;
    notifications_enabled: boolean;
  }>;
  wa_instance?: {
    instanceName: string;
    state: 'open' | 'connecting' | 'close';
    qrcode: string | null;
    rawQrCodeString?: string | null;
    pairingCode?: string | null;
    profileName?: string | null;
    profilePictureUrl?: string | null;
    phone?: string | null;
    battery?: number | null;
    connectedAt?: string | null;
    updatedAt: string;
    evolutionUrl?: string;
    evolutionApiKey?: string;
  };
  category_budgets?: Array<{
    id: string;
    user_id: string;
    category_id: string;
    month: number;
    year: number;
    budget_amount: number;
    budget_amount_cents?: number;
    alert_threshold_percentage?: number;
    created_at: string;
    updated_at: string;
  }>;
  financial_goals?: Array<{
    id: string;
    user_id: string;
    title: string;
    description?: string;
    target_amount: number;
    target_amount_cents?: number;
    current_amount: number;
    current_amount_cents?: number;
    deadline?: string;
    category_id?: string;
    account_id?: string;
    color: string;
    icon: string;
    status: 'em_andamento' | 'concluida' | 'pausada';
    created_at: string;
    updated_at: string;
  }>;
  goal_contributions?: Array<{
    id: string;
    user_id: string;
    goal_id: string;
    type: 'aporte' | 'resgate';
    amount: number;
    amount_cents?: number;
    date: string;
    notes?: string;
    account_id?: string;
    created_at: string;
  }>;
  compras_parceladas?: Array<{
    id: string;
    user_id: string;
    conta_id: string;
    descricao: string;
    valor_total: number;
    qtd_parcelas: number;
    data_compra: string;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  parcelas?: Array<{
    id: string;
    user_id: string;
    compra_id: string;
    conta_id: string;
    numero: number;
    valor: number;
    mes_competencia: string;
    status: 'pendente' | 'paga' | 'quitada';
    data_pagamento?: string;
    descricao?: string;
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
    version?: number;
  }>;
  deskcomm_settings?: Array<DeskcommSettings>;
  deskcomm_logs?: Array<DeskcommLog>;
  mcp_schedules?: Array<McpSchedule>;
}

const BACKUP_DB_FILE = path.join(DATA_DIR, 'financial_db.backup.json');

// Universal monetary parser supporting Brazilian and international formats
function parseAnyCurrency(input: any): number {
  if (input === null || input === undefined || input === '') return 0;
  if (typeof input === 'number') {
    return isNaN(input) ? 0 : Math.round(input * 100) / 100;
  }

  let str = String(input).trim();
  if (!str) return 0;

  const isNegative = str.startsWith('-') || str.endsWith('-') || str.includes('(');
  str = str.replace(/[R$\s()]/g, '');

  if (str.includes('.') && str.includes(',')) {
    const lastDot = str.lastIndexOf('.');
    const lastComma = str.lastIndexOf(',');
    if (lastComma > lastDot) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    const parts = str.split(',');
    if (parts.length === 2) {
      if (parts[1].length <= 2) {
        str = parts[0] + '.' + parts[1];
      } else if (parts[1].length === 3) {
        str = parts[0] + parts[1];
      } else {
        str = str.replace(/,/g, '');
      }
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes('.')) {
    const parts = str.split('.');
    if (parts.length === 2) {
      if (parts[1] === '000') {
        // Trailing decimal zeros from float/export (e.g. '40.000' -> 40, '400.000' -> 400)
        str = parts[0];
      } else if (parts[1].length === 3 && parts[0].length <= 3 && /^[1-9]/.test(parts[1])) {
        // Brazilian thousands separator without cents: '1.499' -> '1499'
        str = parts[0] + parts[1];
      }
    } else {
      str = str.replace(/\./g, '');
    }
  }

  const parsed = parseFloat(str);
  if (isNaN(parsed)) return 0;
  const result = Math.round(parsed * 100) / 100;
  return isNegative ? -Math.abs(result) : Math.abs(result);
}

// In-memory cache synced with disk file
function loadDatabase(): DatabaseSchema {
  if (fs.existsSync(DB_FILE)) {
    try {
      const content = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(content);
      if (parsed && Array.isArray(parsed.users)) {
        return parsed;
      }
    } catch (err) {
      console.error('Error reading primary database file, checking backup:', err);
      if (fs.existsSync(BACKUP_DB_FILE)) {
        try {
          const backupContent = fs.readFileSync(BACKUP_DB_FILE, 'utf-8');
          const backupParsed = JSON.parse(backupContent);
          if (backupParsed && Array.isArray(backupParsed.users)) {
            console.log('Restored database from backup file.');
            return backupParsed;
          }
        } catch (backupErr) {
          console.error('Backup file also unreadable:', backupErr);
        }
      }
    }
  }

  const PERMANENT_USER_ID = 'f3c8913a-68e5-40be-bfd9-f4d5da9c482f';
  const PERMANENT_EMAIL = 'henriquerodrigues0807@gmail.com';
  const now = new Date().toISOString();
  const monthStart = `${now.slice(0, 7)}-01`;

  const initialDb: DatabaseSchema = {
    users: [
      {
        id: PERMANENT_USER_ID,
        email: PERMANENT_EMAIL,
        passwordHash: 'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f',
        full_name: 'Henrique Rodrigues',
        created_at: now,
      }
    ],
    profiles: [
      {
        id: '536e38e1-eb12-44db-bff1-e3a60a436419',
        user_id: PERMANENT_USER_ID,
        full_name: 'Henrique Rodrigues',
        email: PERMANENT_EMAIL,
        currency: 'BRL',
        created_at: now,
        updated_at: now,
      }
    ],
    financial_accounts: [
      {
        id: 'cb49fcff-269b-4141-906b-215ccf43caaf',
        user_id: PERMANENT_USER_ID,
        name: 'Conta Corrente Principal',
        account_type: 'banco',
        initial_balance: 0,
        initial_balance_date: monthStart,
        color: '#10B981',
        icon: 'wallet',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'c1ebca99-fe7d-4cc4-8030-962622ac67e6',
        user_id: PERMANENT_USER_ID,
        name: 'Carteira / Dinheiro',
        account_type: 'dinheiro',
        initial_balance: 0,
        initial_balance_date: monthStart,
        color: '#059669',
        icon: 'banknote',
        is_active: true,
        created_at: now,
        updated_at: now,
      }
    ],
    categories: [],
    transactions: [],
    payable_items: [],
  };

  // Seed default categories
  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    initialDb.categories.push({
      id: crypto.randomUUID(),
      user_id: PERMANENT_USER_ID,
      name: cat.name,
      type: 'despesa',
      color: cat.color,
      icon: cat.icon,
      is_system: true,
      created_at: now,
      updated_at: now,
    });
  }
  for (const cat of DEFAULT_INCOME_CATEGORIES) {
    initialDb.categories.push({
      id: crypto.randomUUID(),
      user_id: PERMANENT_USER_ID,
      name: cat.name,
      type: 'receita',
      color: cat.color,
      icon: cat.icon,
      is_system: true,
      created_at: now,
      updated_at: now,
    });
  }

  saveDatabase(initialDb);
  return initialDb;
}

let lastMutationTimestamp = Date.now();
const userMutationTimestamps = new Map<string, number>();

export function touchUserMutation(userId?: string): number {
  const now = Date.now();
  lastMutationTimestamp = now;
  if (userId) {
    userMutationTimestamps.set(userId, now);
  } else {
    for (const key of userMutationTimestamps.keys()) {
      userMutationTimestamps.set(key, now);
    }
  }
  return now;
}

export function getUserMutationTimestamp(userId?: string): number {
  if (userId && userMutationTimestamps.has(userId)) {
    return userMutationTimestamps.get(userId)!;
  }
  return lastMutationTimestamp;
}

function saveDatabase(
  db: DatabaseSchema,
  options?: { touchMutation?: boolean; userId?: string }
) {
  if (options?.touchMutation !== false) {
    touchUserMutation(options?.userId);
  }
  // JSON compacto (sem recuo): com indentacao a string do banco ficava bem
  // maior e ainda era gerada uma segunda vez dentro do queueBlobWrite, o que
  // estourava o limite de memoria da function em toda gravacao.
  const data = JSON.stringify(db);
  if (fsWritable) {
    const tempFile = `${DB_FILE}.tmp.${Date.now()}.${Math.random().toString(36).substring(7)}`;
    try {
      const fd = fs.openSync(tempFile, 'w');
      fs.writeFileSync(fd, data, 'utf-8');
      try {
        fs.fsyncSync(fd);
      } catch {
        // fsync can be noop on some virtual filesystems
      }
      fs.closeSync(fd);
      fs.renameSync(tempFile, DB_FILE);
    } catch (writeErr) {
      console.error('Erro na escrita atômica do banco de dados:', writeErr);
    }

    try {
      fs.writeFileSync(BACKUP_DB_FILE, data, 'utf-8');
    } catch (backupErr) {
      console.error('Failed to write backup DB file:', backupErr);
    }
  }
  queueBlobWrite('db', db, data);
}

let db = loadDatabase();

// Ensure WhatsApp assistant collections are initialized
// (reexecutado apos hidratar o banco vindo do Netlify Blobs)
const runCollectionInit = (): void => {
  db.phone_links = db.phone_links || [];
  db.wa_messages = db.wa_messages || [];
  db.pending_actions = db.pending_actions || [];
  db.agent_usage = db.agent_usage || [];
  db.wa_settings = db.wa_settings || [];
  db.category_budgets = db.category_budgets || [];
  db.financial_goals = db.financial_goals || [];
  db.goal_contributions = db.goal_contributions || [];
  db.deskcomm_settings = db.deskcomm_settings || [];
  db.deskcomm_logs = db.deskcomm_logs || [];
  db.mcp_schedules = db.mcp_schedules || [];
  if (Array.isArray(db.users)) {
    let seededDeskcomm = false;
    for (const u of db.users) {
      if (!db.deskcomm_settings.some(s => s.user_id === u.id)) {
        const defaultAcc = (db.financial_accounts || []).find(a => a.user_id === u.id && a.is_active);
        const defaultCat = (db.categories || []).find(c => c.user_id === u.id && c.type === 'receita');
        db.deskcomm_settings.push({
          user_id: u.id,
          enabled: true,
          webhook_secret: `whsec_deskcomm_${crypto.randomBytes(12).toString('hex')}`,
          default_account_id: defaultAcc?.id || '',
          default_category_id: defaultCat?.id || '',
          auto_confirm_transactions: true,
          mcp_enabled: true,
          mcp_api_key: `mcp_sec_${crypto.randomBytes(12).toString('hex')}`,
          outbound_webhook_url: '',
          outbound_token: '',
          outbound_events: {
            on_income: true,
            on_expense: true,
            on_payable_due: true,
            on_goal_achieved: true,
          },
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        seededDeskcomm = true;
      }
    }
    if (seededDeskcomm) {
      saveDatabase(db, { touchMutation: false });
    }
  }
  if (!db.wa_instance) {
    db.wa_instance = {
      instanceName: process.env.EVOLUTION_INSTANCE_NAME || 'gestor-financeiro',
      state: 'close',
      qrcode: null,
      pairingCode: null,
      profileName: null,
      phone: null,
      battery: null,
      connectedAt: null,
      updatedAt: new Date().toISOString(),
    };
  }
};

runCollectionInit();

// Reconciliação de compras parceladas delegada para ./src/server/installmentEngine.ts

// Repair and sanitize legacy installment records (e.g. oculos created with total amount 200)
function repairLegacyInstallments(database: DatabaseSchema) {
  let changed = false;
  database.transactions = database.transactions || [];
  database.payable_items = database.payable_items || [];
  database.compras_parceladas = database.compras_parceladas || [];
  database.parcelas = database.parcelas || [];

  // Unify duplicate 'Vitoria' account (cdae3f11-5fa3-4b78-8492-547d9a5fddeb -> 112a71e5-d880-418d-a223-d4ff47e24d05)
  const primaryVitoriaId = '112a71e5-d880-418d-a223-d4ff47e24d05';
  const duplicateVitoriaId = 'cdae3f11-5fa3-4b78-8492-547d9a5fddeb';

  if (database.financial_accounts) {
    const duplicateIdx = database.financial_accounts.findIndex(a => a.id === duplicateVitoriaId);
    if (duplicateIdx !== -1) {
      database.financial_accounts.splice(duplicateIdx, 1);
      changed = true;
    }
  }

  // Redirect any transactions pointing to the duplicate account to the primary account
  for (const t of database.transactions) {
    if (t.account_id === duplicateVitoriaId) {
      t.account_id = primaryVitoriaId;
      changed = true;
    }
    if ((t as any).destination_account_id === duplicateVitoriaId) {
      (t as any).destination_account_id = primaryVitoriaId;
      changed = true;
    }
  }

  // Redirect any payables pointing to the duplicate account
  for (const p of database.payable_items) {
    if (p.expected_account_id === duplicateVitoriaId) {
      p.expected_account_id = primaryVitoriaId;
      changed = true;
    }
  }

  // Redirect any compras_parceladas and parcelas pointing to the duplicate account
  for (const c of database.compras_parceladas) {
    if (c.conta_id === duplicateVitoriaId) {
      c.conta_id = primaryVitoriaId;
      changed = true;
    }
  }
  for (const p of database.parcelas) {
    if (p.conta_id === duplicateVitoriaId) {
      p.conta_id = primaryVitoriaId;
      changed = true;
    }
  }

  // Ensure 'exame' transaction has proper installment_group_id, compra_id and points to primary account
  const txExame = database.transactions.find(
    t => t.id === '1ee0699c-eedf-4948-bd4d-228b261ab447'
  );
  if (txExame) {
    if (txExame.account_id !== primaryVitoriaId) {
      txExame.account_id = primaryVitoriaId;
      changed = true;
    }
    if (!txExame.installment_group_id) {
      txExame.installment_group_id = 'compra-exame-vitoria';
      (txExame as any).compra_id = 'compra-exame-vitoria';
      changed = true;
    }
    if (txExame.amount !== 50) {
      txExame.amount = 50;
      (txExame as any).amount_cents = 5000;
      changed = true;
    }
  }

  // Ensure 'oculos' transaction has proper installment_group_id, compra_id and points to primary account
  const txOculos = database.transactions.find(
    t => t.id === 'd5764341-9480-4f8c-b39c-093aba567abd'
  );
  if (txOculos) {
    if (txOculos.account_id !== primaryVitoriaId) {
      txOculos.account_id = primaryVitoriaId;
      changed = true;
    }
    if (!txOculos.installment_group_id) {
      txOculos.installment_group_id = 'compra-oculos-vitoria';
      (txOculos as any).compra_id = 'compra-oculos-vitoria';
      changed = true;
    }
    if (txOculos.amount !== 66.66) {
      txOculos.amount = 66.66;
      (txOculos as any).amount_cents = 6666;
      changed = true;
    }
    if (txOculos.total_installments !== 3) {
      txOculos.total_installments = 3;
      changed = true;
    }
  }

  // Reconcile any missing/orphaned compras_parceladas and parcelas for all users generically
  if (reconcileInstallmentsInDatabase(database)) {
    changed = true;
  }

  // Remove known orphan/mislabeled 4th payable for 3-installment 'oculos' purchase
  const orphanPayIdx = database.payable_items.findIndex(
    p => p.id === '3f110001-9480-4f8c-b39c-093aba567ab4'
  );
  if (orphanPayIdx !== -1) {
    database.payable_items.splice(orphanPayIdx, 1);
    changed = true;
  }

  // Deduplicate identical active categories per user (same type + normalized name) while preserving references
  if (Array.isArray(database.categories)) {
    const keptByKey = new Map<string, string>();
    const remapIds = new Map<string, string>();
    for (const cat of database.categories) {
      if (cat.deleted_at) continue;
      const key = `${cat.user_id}::${cat.type}::${String(cat.name || '').trim().toLowerCase()}`;
      const existingId = keptByKey.get(key);
      if (!existingId) {
        keptByKey.set(key, cat.id);
      } else {
        remapIds.set(cat.id, existingId);
      }
    }
    if (remapIds.size > 0) {
      for (const t of database.transactions) {
        if (t.category_id && remapIds.has(t.category_id)) {
          t.category_id = remapIds.get(t.category_id)!;
        }
      }
      for (const p of database.payable_items) {
        if (p.category_id && remapIds.has(p.category_id)) {
          p.category_id = remapIds.get(p.category_id)!;
        }
      }
      for (const b of database.category_budgets || []) {
        if (b.category_id && remapIds.has(b.category_id)) {
          b.category_id = remapIds.get(b.category_id)!;
        }
      }
      for (const ds of database.deskcomm_settings || []) {
        if (ds.default_category_id && remapIds.has(ds.default_category_id)) {
          ds.default_category_id = remapIds.get(ds.default_category_id)!;
        }
      }
      database.categories = database.categories.filter(c => !remapIds.has(c.id));
      changed = true;
    }
  }

  if (changed) {
    saveDatabase(database, { touchMutation: false });
  }
}
repairLegacyInstallments(db);

// Rule 3: Na virada do mês, parcelas do mês que passou mudam de "pendente" para "paga" automaticamente
function processarViradaMesServidor(userId?: string): number {
  const nowIso = new Date().toISOString();
  const currentMonth = nowIso.slice(0, 7);
  let alteradas = 0;
  for (const p of db.parcelas || []) {
    if (userId && p.user_id !== userId) continue;
    if (p.status === 'pendente' && p.mes_competencia < currentMonth) {
      p.status = 'paga';
      p.data_pagamento = p.data_pagamento || `${p.mes_competencia}-01`;
      p.updated_at = nowIso;
      // Sync linked pending transaction & payable_item when a past-month installment rolls over
      const linkedTx = (db.transactions || []).find(
        t => t.user_id === p.user_id && !t.deleted_at && (t as any).compra_id === p.compra_id && Number((t as any).installment_number) === Number(p.numero)
      );
      if (linkedTx && linkedTx.status === 'pendente') {
        linkedTx.status = 'realizado';
        linkedTx.effective_date = linkedTx.effective_date || linkedTx.transaction_date;
        linkedTx.updated_at = nowIso;
      }
      if (linkedTx?.payable_item_id) {
        const pay = (db.payable_items || []).find(pi => pi.id === linkedTx.payable_item_id && pi.user_id === p.user_id);
        if (pay && pay.status === 'pendente') {
          pay.status = 'paga';
          pay.paid_at = nowIso;
          pay.updated_at = nowIso;
        }
      }
      alteradas++;
    }
  }
  const reconciled = reconcileInstallmentsInDatabase(db, userId);
  // Regra aprovada (data futura nasce "pendente"): quando a data chega, o agendamento vira realizado.
  const realizadas = realizarPendenciasVencidas(userId);
  if (alteradas > 0 || reconciled || realizadas > 0) {
    saveDatabase(db, { touchMutation: alteradas > 0 || realizadas > 0, userId });
  }
  return alteradas + realizadas;
}

/**
 * Efetiva movimentações pendentes cuja data já chegou (agendamentos futuros criados como "pendente").
 * Não toca em dívida com conta a pagar em aberto: ela continua pendente até o pagamento — mesma
 * filosofia de processarViradaMesServidor, que só marca parcelas que já venceram.
 */
function realizarPendenciasVencidas(userId?: string): number {
  const hojeStr = new Date().toISOString().split('T')[0];
  let alteradas = 0;
  for (const t of db.transactions || []) {
    if (t.deleted_at || t.status !== 'pendente') continue;
    if (userId && t.user_id !== userId) continue;
    const dataStr = String(t.transaction_date || '').split('T')[0];
    if (!dataStr || dataStr > hojeStr) continue;
    const dividaEmAberto = (db.payable_items || []).some(
      p => !p.deleted_at && p.status === 'pendente' && p.transaction_id === t.id
    );
    if (dividaEmAberto) continue;
    t.status = 'realizado';
    t.effective_date = t.effective_date || t.transaction_date;
    t.updated_at = new Date().toISOString();
    alteradas++;
  }
  return alteradas;
}
processarViradaMesServidor();

// Seed initial default accounts for a user
function seedDefaultAccountsForUser(userId: string) {
  const now = new Date().toISOString();
  const monthStart = `${now.slice(0, 7)}-01`;
  const existing = db.financial_accounts.filter(a => a.user_id === userId);
  if (existing.length > 0) return existing;

  const accounts = [
    {
      id: crypto.randomUUID(),
      user_id: userId,
      name: 'Conta Corrente Principal',
      account_type: 'banco',
      initial_balance: 1500,
      initial_balance_date: monthStart,
      color: '#10B981',
      icon: 'wallet',
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: crypto.randomUUID(),
      user_id: userId,
      name: 'Carteira / Dinheiro',
      account_type: 'dinheiro',
      initial_balance: 250,
      initial_balance_date: monthStart,
      color: '#059669',
      icon: 'banknote',
      is_active: true,
      created_at: now,
      updated_at: now,
    },
  ];

  db.financial_accounts.push(...accounts);
  return accounts;
}

// Robust year and month extractor
function extractYearMonth(dateStr: string | undefined | null): { year: number; month: number } | null {
  if (!dateStr) return null;
  const clean = String(dateStr).trim().split('T')[0];
  const parts = clean.split('-');
  if (parts.length >= 2) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (!isNaN(y) && !isNaN(m)) return { year: y, month: m };
  }
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) {
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }
  return null;
}

// Seed initial default categories for a user (idempotent by name+type)
function seedDefaultCategoriesForUser(userId: string) {
  const now = new Date().toISOString();
  const existingKeys = new Set(
    db.categories
      .filter(c => c.user_id === userId && !c.deleted_at)
      .map(c => `${c.type}:${c.name.trim().toLowerCase()}`)
  );

  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    const key = `despesa:${cat.name.trim().toLowerCase()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    db.categories.push({
      id: crypto.randomUUID(),
      user_id: userId,
      name: cat.name,
      type: 'despesa',
      color: cat.color,
      icon: cat.icon,
      is_system: true,
      created_at: now,
      updated_at: now,
    });
  }
  for (const cat of DEFAULT_INCOME_CATEGORIES) {
    const key = `receita:${cat.name.trim().toLowerCase()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    db.categories.push({
      id: crypto.randomUUID(),
      user_id: userId,
      name: cat.name,
      type: 'receita',
      color: cat.color,
      icon: cat.icon,
      is_system: true,
      created_at: now,
      updated_at: now,
    });
  }
}

// Hash password helper
function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Auth Middleware (Bearer Token is user ID or simulated token)
function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  // Instanca da function sem banco hidratado (ex.: token do Netlify Blobs
  // expirado) fica com a so a semente local, que tem so o usuario legado.
  // Responder 401 aqui faria o navegador apagar a sessao do usuario logado:
  // o certo e avisar que esta indisponivel (503) e deixar a sessao intacta.
  if (bancoIndisponivelNaFunction({ isServerless: isServerlessFunction, temBanco: Boolean(blobStore) })) {
    return res.status(503).json({
      error: 'Banco de dados indisponível no momento. Recarregue a página em instantes.',
    });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Não autorizado. Token de sessão ausente.' });
  }

  const token = authHeader.replace('Bearer ', '').trim();
  const user = db.users.find(u => u.id === token);

  if (!user) {
    return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }

  (req as any).user = user;
  next();
}

// ============================================================================
// AUTH API ROUTES
// ============================================================================

app.get('/api/health', async (req, res) => {
  // Diagnostico: 'ativo' = gravando no Netlify Blobs (persiste entre
  // instancias); 'local' = so em memoria (dados somem a cada instancia nova).
  // ?w=1 grava um marker novo; sem parametro, apenas le o ultimo marker
  // (para medir o drift de consistencia do edge access).
  const store = await getBlobStore();
  let write = 'skip';
  let read = 'skip';
  let cas: any = null;
  if (store) {
    try {
      if (req.query.w === '1') {
        const marker = { at: Date.now() };
        await store.setJSON('_health_marker', marker);
        write = 'gravado:' + marker.at;
      }
      const back: any = await store.get('_health_marker', { type: 'json' });
      read = back && typeof back.at === 'number' ? 'encontrado:' + back.at : 'nao-leu';
      if (req.query.cas === '1') {
        // Testa se o if-match funciona neste acesso (edge): uma gravacao com
        // etag errado tem que ser recusada e uma com o etag certo tem que passar.
        const wrong = await store.set('_cas_test', 'x', { onlyIfMatch: '"etag-que-nao-existe-123"' });
        const plain = await store.set('_cas_test', 'y');
        const good = plain.etag ? await store.set('_cas_test', 'z', { onlyIfMatch: plain.etag }) : null;
        cas = {
          recusouErrado: wrong.modified === false,
          etagGravado: plain.etag || null,
          passouComEtagCerto: good ? good.modified === true : null,
        };
      }
    } catch (err: any) {
      write = 'erro: ' + ((err && err.message) || err);
      read = write;
      if (req.query.cas === '1') cas = { erro: (err && err.message) || String(err) };
    }
  }
  res.json({
    status: 'ok',
    blobs: store ? 'ativo' : 'local',
    write,
    read,
    cas,
    age: (() => {
      const m = String(read).split(':')[1];
      return m ? Math.round((Date.now() - Number(m)) / 1000) + 's' : '-';
    })(),
    hydrated: blobHydrated,
    users: Array.isArray(db.users) ? db.users.length : -1,
    instance: INSTANCE_ID,
  });
});

app.post('/api/auth/register', (req, res) => {
  const { email, password, full_name } = req.body;

  if (!email || !password || !full_name) {
    return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios.' });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const existing = db.users.find(u => u.email === normalizedEmail);
  if (existing) {
    return res.status(400).json({ error: 'Este e-mail já está cadastrado.' });
  }

  const now = new Date().toISOString();
  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(password);

  const newUser = {
    id: userId,
    email: normalizedEmail,
    passwordHash,
    full_name: full_name.trim(),
    created_at: now,
  };

  const newProfile = {
    id: crypto.randomUUID(),
    user_id: userId,
    full_name: full_name.trim(),
    email: normalizedEmail,
    currency: 'BRL',
    created_at: now,
    updated_at: now,
  };

  db.users.push(newUser);
  db.profiles.push(newProfile);

  // Seed default financial categories required by PRD
  seedDefaultCategoriesForUser(userId);

  saveDatabase(db);

  return res.json({
    user: {
      id: newUser.id,
      email: newUser.email,
      full_name: newUser.full_name,
    },
    token: newUser.id,
    profile: newProfile,
    persist: blobStore ? 'enfileirado' : 'SEM-BLOBS',
    instance: INSTANCE_ID,
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const passwordHash = hashPassword(password);
  const user = db.users.find(u => u.email === normalizedEmail && u.passwordHash === passwordHash);

  if (!user) {
    return res.status(401).json({
      error: 'E-mail ou senha incorretos.',
      _debug: { instance: INSTANCE_ID, users: db.users.length, hydrated: blobHydrated, hasStore: !!blobStore },
    });
  }

  const profile = db.profiles.find(p => p.user_id === user.id);

  return res.json({
    user: {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
    },
    token: user.id,
    profile,
  });
});

app.post('/api/auth/supabase/session', async (req, res) => {
  const accessToken = String(req.body?.access_token || '').trim();
  const publishableKey = String(
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
  );

  if (!accessToken) {
    return res.status(400).json({ error: 'Sessão Supabase ausente.' });
  }
  if (!SUPABASE_CLOUD_URL || !publishableKey) {
    return res.status(503).json({ error: 'A validação de login Supabase não está configurada no servidor.' });
  }

  try {
    const authResponse = await fetch(`${SUPABASE_CLOUD_URL}/auth/v1/user`, {
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!authResponse.ok) {
      return res.status(401).json({ error: 'Sessão Supabase inválida ou expirada.' });
    }

    const supabaseUser = await authResponse.json();
    const email = String(supabaseUser.email || '').trim().toLowerCase();
    if (!supabaseUser.id || !email) {
      return res.status(401).json({ error: 'O Supabase não retornou uma identidade válida.' });
    }

    db.users = db.users || [];
    db.profiles = db.profiles || [];
    let localUser = db.users.find(u => u.id === supabaseUser.id)
      || db.users.find(u => u.email.toLowerCase() === email);

    if (!localUser) {
      const now = new Date().toISOString();
      const metadataName = String(supabaseUser.user_metadata?.full_name || supabaseUser.user_metadata?.name || '').trim();
      localUser = {
        id: supabaseUser.id,
        email,
        passwordHash: crypto.randomBytes(32).toString('hex'),
        full_name: metadataName || email.split('@')[0],
        created_at: now,
      };
      db.users.push(localUser);
      seedDefaultCategoriesForUser(localUser.id);
    }

    let profile = db.profiles.find(p => p.user_id === localUser.id);
    if (!profile) {
      const now = new Date().toISOString();
      profile = {
        id: crypto.randomUUID(),
        user_id: localUser.id,
        full_name: localUser.full_name,
        email: localUser.email,
        currency: 'BRL',
        created_at: now,
        updated_at: now,
      };
      db.profiles.push(profile);
    }

    const links = loadSupabaseLink();
    links[localUser.id] = supabaseUser.id;
    saveSupabaseLink(links);
    saveDatabase(db, { userId: localUser.id });

    return res.json({
      user: {
        id: localUser.id,
        email: localUser.email,
        full_name: localUser.full_name,
      },
      token: localUser.id,
      profile,
    });
  } catch (error: any) {
    console.error('Falha ao validar sessão Supabase:', error?.message || error);
    return res.status(502).json({ error: 'Não foi possível validar sua sessão no Supabase.' });
  }
});

app.post('/api/auth/recover', (req, res) => {
  const { email, new_password } = req.body;
  if (!email || !new_password) {
    return res.status(400).json({ error: 'E-mail e nova senha são obrigatórios.' });
  }

  const normalizedEmail = email.toLowerCase().trim();
  const user = db.users.find(u => u.email === normalizedEmail);

  if (!user) {
    return res.status(404).json({ error: 'Usuário com este e-mail não encontrado.' });
  }

  user.passwordHash = hashPassword(new_password);
  saveDatabase(db);

  return res.json({ success: true, message: 'Senha atualizada com sucesso!' });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const profile = db.profiles.find(p => p.user_id === user.id);
  res.json({ user: { id: user.id, email: user.email, full_name: user.full_name }, profile });
});

// ============================================================================
// FINANCIAL ACCOUNTS API
// ============================================================================

// Authenticated lightweight timestamp per user for client auto-sync on external mutations
app.get('/api/financial/last-update', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  res.json({ timestamp: getUserMutationTimestamp(userId) });
});

app.get('/api/financial/accounts', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const accounts = db.financial_accounts.filter(a => a.user_id === userId);
  res.json(accounts);
});

app.post('/api/financial/accounts', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { name, account_type, initial_balance, initial_balance_date, color, icon } = req.body;

  if (!name || !account_type) {
    return res.status(400).json({ error: 'Nome e tipo de conta são obrigatórios.' });
  }

  const now = new Date().toISOString();
  const initNum = parseAnyCurrency(initial_balance);
  const newAccount = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: name.trim(),
    account_type,
    initial_balance: initNum,
    initial_balance_cents: Math.round(initNum * 100),
    initial_balance_date: initial_balance_date || `${now.slice(0, 7)}-01`,
    color: color || '#10B981',
    icon: icon || 'wallet',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  db.financial_accounts.push(newAccount);
  saveDatabase(db);

  res.status(201).json(newAccount);
});

app.put('/api/financial/accounts/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const accountId = req.params.id;
  const account = db.financial_accounts.find(a => a.id === accountId && a.user_id === userId);

  if (!account) {
    return res.status(404).json({ error: 'Conta não encontrada.' });
  }

  const { name, account_type, initial_balance, initial_balance_date, color, icon, is_active } = req.body;

  if (name !== undefined) account.name = name.trim();
  if (account_type !== undefined) account.account_type = account_type;
  if (initial_balance !== undefined) {
    const num = parseAnyCurrency(initial_balance);
    account.initial_balance = num;
    (account as any).initial_balance_cents = Math.round(num * 100);
  }
  if (initial_balance_date !== undefined) account.initial_balance_date = initial_balance_date;
  if (color !== undefined) account.color = color;
  if (icon !== undefined) account.icon = icon;
  if (is_active !== undefined) account.is_active = Boolean(is_active);
  account.updated_at = new Date().toISOString();

  saveDatabase(db);
  res.json(account);
});

app.delete('/api/financial/accounts/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const accountId = req.params.id;

  const account = db.financial_accounts.find(a => a.id === accountId && a.user_id === userId);
  if (!account) {
    return res.status(404).json({ error: 'Conta não encontrada.' });
  }

  // Check if account has transactions or installment purchases
  const hasTransactions =
    db.transactions.some(t => t.account_id === accountId && t.user_id === userId && !t.deleted_at) ||
    (db.compras_parceladas || []).some(c => c.conta_id === accountId && c.user_id === userId && !c.deleted_at);
  const force = req.query.force === 'true';

  if (hasTransactions && !force) {
    account.is_active = false;
    account.updated_at = new Date().toISOString();
    saveDatabase(db);
    return res.json({
      success: true,
      deactivated: true,
      message: 'A conta possui movimentações registradas e foi desativada para preservar o histórico.',
    });
  }

  // If forced or no transactions, remove completely and clean all linked records (including installments/payables)
  if (force) {
    const removedTxIds = new Set(
      db.transactions
        .filter(t => t.account_id === accountId && t.user_id === userId)
        .map(t => t.id)
    );
    const removedCompraIds = new Set(
      (db.compras_parceladas || [])
        .filter(c => c.conta_id === accountId && c.user_id === userId)
        .map(c => c.id)
    );

    db.transactions = db.transactions.filter(t => !(t.account_id === accountId && t.user_id === userId));
    db.compras_parceladas = (db.compras_parceladas || []).filter(
      c => !(c.conta_id === accountId && c.user_id === userId)
    );
    db.parcelas = (db.parcelas || []).filter(
      p => !(p.user_id === userId && (p.conta_id === accountId || removedCompraIds.has(p.compra_id)))
    );
    db.payable_items = db.payable_items.filter(p => {
      if (p.user_id !== userId) return true;
      if (p.transaction_id && removedTxIds.has(p.transaction_id)) return false;
      if ((p as any).compra_id && removedCompraIds.has((p as any).compra_id)) return false;
      return true;
    });
    db.payable_items.forEach(p => {
      if (p.expected_account_id === accountId && p.user_id === userId) {
        p.expected_account_id = undefined as any;
      }
    });
  }

  db.financial_accounts = db.financial_accounts.filter(a => !(a.id === accountId && a.user_id === userId));
  saveDatabase(db);
  res.json({ success: true, message: 'Conta excluída com sucesso.' });
});

// ============================================================================
// CATEGORIES API
// ============================================================================

app.get('/api/financial/categories', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  let userCategories = db.categories.filter(c => c.user_id === userId);

  if (userCategories.length === 0) {
    seedDefaultCategoriesForUser(userId);
    saveDatabase(db, { touchMutation: false, userId });
    userCategories = db.categories.filter(c => c.user_id === userId);
  }

  res.json(userCategories);
});

app.post('/api/financial/categories', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { name, type, color, icon } = req.body;

  if (!name || !type) {
    return res.status(400).json({ error: 'Nome e tipo da categoria são obrigatórios.' });
  }

  const now = new Date().toISOString();
  const newCat = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: name.trim(),
    type,
    color: color || '#10B981',
    icon: icon || 'tag',
    is_system: false,
    created_at: now,
    updated_at: now,
  };

  db.categories.push(newCat);
  saveDatabase(db);
  res.status(201).json(newCat);
});

app.put('/api/financial/categories/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const cat = db.categories.find(c => c.id === req.params.id && c.user_id === userId);
  if (!cat) return res.status(404).json({ error: 'Categoria não encontrada.' });

  const { name, color, icon } = req.body;
  if (name !== undefined) cat.name = name.trim();
  if (color !== undefined) cat.color = color;
  if (icon !== undefined) cat.icon = icon;
  cat.updated_at = new Date().toISOString();

  saveDatabase(db);
  res.json(cat);
});

app.delete('/api/financial/categories/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const catId = req.params.id;

  // Unlink from transactions/payables
  db.transactions.forEach(t => {
    if (t.category_id === catId && t.user_id === userId) {
      t.category_id = undefined;
    }
  });

  db.payable_items.forEach(p => {
    if (p.category_id === catId && p.user_id === userId) {
      p.category_id = undefined;
    }
  });

  db.categories = db.categories.filter(c => !(c.id === catId && c.user_id === userId));
  saveDatabase(db);
  res.json({ success: true });
});

// ============================================================================
// TRANSACTIONS API
// ============================================================================

app.get('/api/financial/transactions', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  if (reconcileInstallmentsInDatabase(db, userId)) {
    saveDatabase(db, { touchMutation: false, userId });
  }
  const { month, year, account_id, category_id, type, status, search } = req.query;

  let list = db.transactions.filter(t => t.user_id === userId);

  if (month && year) {
    const m = parseInt(month as string, 10);
    const y = parseInt(year as string, 10);
    list = list.filter(t => {
      const ym = extractYearMonth(t.transaction_date);
      return ym ? ym.year === y && ym.month === m : false;
    });
  }

  if (account_id) list = list.filter(t => t.account_id === account_id);
  if (category_id) list = list.filter(t => t.category_id === category_id);
  if (type) list = list.filter(t => t.type === type);
  if (status) list = list.filter(t => t.status === status);
  if (search) {
    const query = (search as string).toLowerCase().trim();
    list = list.filter(t => t.description.toLowerCase().includes(query) || (t.notes && t.notes.toLowerCase().includes(query)));
  }

  // Sort descending by date
  list.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at));

  res.json(list);
});

app.post('/api/financial/transactions', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const {
    account_id,
    category_id,
    description,
    amount,
    type,
    transaction_date,
    effective_date,
    payment_method,
    status,
    notes,
    payee,
    tags,
    document_number,
    is_recurring,
    recurrence_period,
    recurrence_day,
    installment_number,
    total_installments,
    destination_account_id
  } = req.body;

  if (!description || !amount || !type) {
    return res.status(400).json({ error: 'Descrição, valor e tipo são obrigatórios.' });
  }

  const numAmount = parseAnyCurrency(amount);
  if (numAmount <= 0) {
    return res.status(400).json({ error: 'O valor da movimentação deve ser maior que zero.' });
  }

  // Auto-resolve account: if not provided or doesn't exist, use or create default account
  let targetAccountId = account_id;
  let account = targetAccountId ? db.financial_accounts.find(a => a.id === targetAccountId && a.user_id === userId) : null;
  if (!account) {
    let userAccs = db.financial_accounts.filter(a => a.user_id === userId);
    if (userAccs.length === 0) {
      userAccs = seedDefaultAccountsForUser(userId);
    }
    account = userAccs.find(a => a.is_active) || userAccs[0];
    targetAccountId = account.id;
  }

  // Validate transfer constraints per PRD v2.6 Section 5.4
  if (type === 'transferencia') {
    if (!destination_account_id) {
      return res.status(400).json({ error: 'Conta de destino é obrigatória para transferências.' });
    }
    if (destination_account_id === targetAccountId) {
      return res.status(400).json({ error: 'A conta de destino não pode ser a mesma conta de origem.' });
    }
    const destAcc = db.financial_accounts.find(a => a.id === destination_account_id && a.user_id === userId);
    if (!destAcc) {
      return res.status(400).json({ error: 'Conta de destino não encontrada.' });
    }
  }

  const now = new Date().toISOString();
  const txDate = transaction_date ? String(transaction_date).split('T')[0] : now.split('T')[0];

  const numTotalInstallments = total_installments ? Number(total_installments) : 1;
  const isInstallmentCreation = Boolean(
    req.body.generate_installments ||
    (numTotalInstallments > 1 && (!installment_number || Number(installment_number) === 1))
  );

  // If this is a new installment purchase (total amount divided by N installments)
  if (isInstallmentCreation && numTotalInstallments > 1 && (type === 'despesa' || type === 'receita')) {
    const initialStatus: 'realizado' | 'pendente' =
      txDate > now.split('T')[0] ? 'pendente' : ((status as 'realizado' | 'pendente') || 'realizado');
    const totalPurchaseAmount = req.body.total_amount
      ? parseAnyCurrency(req.body.total_amount)
      : numAmount;

    const createdPack = createInstallmentPurchaseInDatabase(db, userId, {
      contaId: targetAccountId,
      descricao: description.trim(),
      valorTotal: totalPurchaseAmount,
      qtdParcelas: numTotalInstallments,
      dataCompra: txDate,
      initialStatus,
      categoryId: category_id || undefined,
      paymentMethod: payment_method || 'outro',
      notes,
      payee,
      tags: Array.isArray(tags) ? tags : undefined,
      documentNumber: document_number,
      effectiveDate: effective_date || undefined,
      type: type as 'receita' | 'despesa',
    });

    saveDatabase(db);
    return res.status(201).json({
      success: true,
      is_installment_group: true,
      transactions: createdPack.transactions,
      totalInstallments: numTotalInstallments,
      ...createdPack.transactions[0]
    });
  }

  // Regra aprovada (data futura): movimentação agendada nasce "pendente" e só vira realizada no dia.
  const hojeStr = now.split('T')[0];
  const statusEfetivo: 'realizado' | 'pendente' =
    txDate > hojeStr ? 'pendente' : ((status as 'realizado' | 'pendente') || 'realizado');

  // Single transaction (or editing specific installment)
  const txId = crypto.randomUUID();
  let payableId: string | undefined = undefined;

  // Mirror pending despesa in payable_items so it appears in Contas a Pagar
  if (statusEfetivo === 'pendente' && type === 'despesa') {
    payableId = crypto.randomUUID();
    db.payable_items = db.payable_items || [];
    db.payable_items.push({
      id: payableId,
      user_id: userId,
      description: description.trim(),
      amount: Math.round(numAmount * 100) / 100,
      amount_cents: Math.round(numAmount * 100),
      category_id: category_id || undefined,
      due_date: txDate,
      expected_account_id: targetAccountId,
      status: 'pendente',
      notes: notes ? notes.trim() : undefined,
      transaction_id: txId,
      created_at: now,
      updated_at: now,
    } as any);
  }

  const newTx = {
    id: txId,
    user_id: userId,
    account_id: targetAccountId,
    category_id: type === 'transferencia' ? undefined : (category_id || undefined),
    description: description.trim(),
    amount: Math.round(numAmount * 100) / 100,
    amount_cents: Math.round(numAmount * 100),
    type: type as 'receita' | 'despesa' | 'transferencia',
    transaction_date: txDate,
    effective_date: effective_date || undefined,
    payment_method: payment_method || 'outro',
    status: statusEfetivo,
    notes: notes ? notes.trim() : undefined,
    payee: payee ? payee.trim() : undefined,
    tags: Array.isArray(tags) ? tags : undefined,
    document_number: document_number ? document_number.trim() : undefined,
    is_recurring: Boolean(is_recurring),
    recurrence_period: recurrence_period || undefined,
    installment_number: installment_number ? Number(installment_number) : undefined,
    total_installments: total_installments ? Number(total_installments) : undefined,
    installment_group_id: req.body.installment_group_id || undefined,
    payable_item_id: payableId,
    destination_account_id: type === 'transferencia' ? destination_account_id : (destination_account_id || undefined),
    created_at: now,
    updated_at: now,
  };

  db.transactions.push(newTx);
  const reconciled = reconcileInstallmentsInDatabase(db, userId);
  saveDatabase(db);
  dispatchDeskcommOutbound(userId, 'transaction.created', newTx);
  res.status(201).json(reconciled ? { ...newTx, reconciled_installments: true } : newTx);
});

app.post('/api/financial/transactions/batch', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { transactions } = req.body;

  if (!Array.isArray(transactions) || transactions.length === 0) {
    return res.status(400).json({ error: 'Nenhuma movimentação informada para importação.' });
  }

  // Ensure accounts exist
  let userAccs = db.financial_accounts.filter(a => a.user_id === userId);
  if (userAccs.length === 0) {
    userAccs = seedDefaultAccountsForUser(userId);
  }
  const defaultAccount = userAccs.find(a => a.is_active) || userAccs[0];

  // Ensure categories exist
  let userCats = db.categories.filter(c => c.user_id === userId);
  if (userCats.length === 0) {
    seedDefaultCategoriesForUser(userId);
    userCats = db.categories.filter(c => c.user_id === userId);
  }

  const defaultExpenseCat = userCats.find(c => c.type === 'despesa');
  const defaultIncomeCat = userCats.find(c => c.type === 'receita');

  const now = new Date().toISOString();
  const today = now.split('T')[0];
  const inserted: any[] = [];

  for (const item of transactions) {
    // Description
    const rawDesc = item.description || item.descricao || 'Movimentação Importada';
    const description = String(rawDesc).trim();

    // Amount
    const rawVal = item.amount !== undefined && item.amount !== '' ? item.amount : item.valor;
    const numAmount = Math.abs(parseAnyCurrency(rawVal));

    if (numAmount <= 0) {
      continue; // Skip invalid or zero amounts
    }

    // Type
    let type: 'receita' | 'despesa' = 'despesa';
    const rawType = String(item.type || item.tipo || '').toLowerCase().trim();
    if (
      rawType.includes('receita') ||
      rawType.includes('entrada') ||
      rawType.includes('crédito') ||
      rawType.includes('credito') ||
      rawType === 'c' ||
      rawType === '+'
    ) {
      type = 'receita';
    } else if (
      rawType.includes('despesa') ||
      rawType.includes('saida') ||
      rawType.includes('saída') ||
      rawType.includes('débito') ||
      rawType.includes('debito') ||
      rawType === 'd' ||
      rawType === '-'
    ) {
      type = 'despesa';
    } else if (Number(item.amount) < 0 || Number(item.valor) < 0) {
      type = 'despesa';
    }

    // Account mapping: ID or Name match
    let resolvedAccountId = defaultAccount.id;
    if (item.account_id && userAccs.some(a => a.id === item.account_id)) {
      resolvedAccountId = item.account_id;
    } else if (item.conta || item.account_name) {
      const searchName = String(item.conta || item.account_name).toLowerCase().trim();
      const matchedAcc = userAccs.find(a => a.name.toLowerCase().includes(searchName) || searchName.includes(a.name.toLowerCase()));
      if (matchedAcc) resolvedAccountId = matchedAcc.id;
    }

    // Category mapping: ID or Name match
    let resolvedCategoryId: string | undefined = undefined;
    if (item.category_id && userCats.some(c => c.id === item.category_id)) {
      resolvedCategoryId = item.category_id;
    } else if (item.categoria || item.category_name) {
      const searchCat = String(item.categoria || item.category_name).toLowerCase().trim();
      const matchedCat = userCats.find(c => c.name.toLowerCase().includes(searchCat) || searchCat.includes(c.name.toLowerCase()));
      if (matchedCat) {
        resolvedCategoryId = matchedCat.id;
      }
    }

    // If still no category, assign default for the type
    if (!resolvedCategoryId) {
      resolvedCategoryId = type === 'receita' ? defaultIncomeCat?.id : defaultExpenseCat?.id;
    }

    // Date
    let txDate = today;
    const rawDate = item.transaction_date || item.data || item.data_movimentacao;
    if (rawDate) {
      const dateStr = String(rawDate).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
        txDate = dateStr.slice(0, 10);
      } else if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(dateStr)) {
        const [d, m, y] = dateStr.split('/');
        txDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      } else {
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) {
          txDate = parsed.toISOString().split('T')[0];
        }
      }
    }

    // Status
    const rawStatus = String(item.status || '').toLowerCase();
    const status: 'realizado' | 'pendente' = (rawStatus.includes('pend') || rawStatus === 'aberto') ? 'pendente' : 'realizado';

    // Payment method
    let paymentMethod = item.payment_method || 'outro';
    if (!['pix', 'cartao_credito', 'cartao_debito', 'dinheiro', 'boleto', 'transferencia', 'outro'].includes(paymentMethod)) {
      paymentMethod = 'outro';
    }

    const newTx = {
      id: crypto.randomUUID(),
      user_id: userId,
      account_id: resolvedAccountId,
      category_id: resolvedCategoryId,
      description,
      amount: Math.round(numAmount * 100) / 100,
      amount_cents: Math.round(numAmount * 100),
      type,
      transaction_date: txDate,
      effective_date: item.effective_date ? String(item.effective_date).slice(0, 10) : undefined,
      payment_method: paymentMethod,
      status,
      notes: item.notes ? String(item.notes).trim() : (item.observacao ? String(item.observacao).trim() : undefined),
      payee: item.payee ? String(item.payee).trim() : (item.favorecido ? String(item.favorecido).trim() : undefined),
      tags: Array.isArray(item.tags) ? item.tags : undefined,
      document_number: item.document_number ? String(item.document_number).trim() : undefined,
      is_recurring: Boolean(item.is_recurring),
      recurrence_period: item.recurrence_period || undefined,
      installment_number: item.installment_number ? Number(item.installment_number) : undefined,
      total_installments: item.total_installments ? Number(item.total_installments) : undefined,
      destination_account_id: item.destination_account_id || undefined,
      created_at: now,
      updated_at: now,
    };

    inserted.push(newTx);
  }

  if (inserted.length === 0) {
    return res.status(400).json({ error: 'Nenhuma movimentação válida encontrada para importar. Verifique colunas de valor e descrição.' });
  }

  db.transactions.push(...inserted);
  reconcileInstallmentsInDatabase(db, userId);
  saveDatabase(db);

  res.status(201).json({
    success: true,
    count: inserted.length,
    transactions: inserted,
    message: `${inserted.length} movimentações importadas com sucesso.`
  });
});

app.put('/api/financial/transactions/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const tx = db.transactions.find(t => t.id === req.params.id && t.user_id === userId);

  if (!tx) {
    return res.status(404).json({ error: 'Movimentação não encontrada.' });
  }

  const {
    account_id,
    category_id,
    description,
    amount,
    type,
    transaction_date,
    effective_date,
    payment_method,
    status,
    notes,
    payee,
    tags,
    document_number,
    is_recurring,
    recurrence_period,
    installment_number,
    total_installments,
    destination_account_id,
    origem,
    total_amount
  } = req.body;

  if (description !== undefined) tx.description = description.trim();
  if (amount !== undefined) {
    const num = parseAnyCurrency(amount);
    if (num <= 0) return res.status(400).json({ error: 'Valor inválido.' });
    tx.amount = num;
    (tx as any).amount_cents = Math.round(num * 100);
  }
  if (type !== undefined) tx.type = type;
  if (account_id !== undefined) {
    const account = db.financial_accounts.find(a => a.id === account_id && a.user_id === userId);
    if (!account) return res.status(400).json({ error: 'Conta inválida.' });
    tx.account_id = account_id;
  }
  if (category_id !== undefined) tx.category_id = category_id || undefined;
  if (transaction_date !== undefined) tx.transaction_date = transaction_date;
  if (effective_date !== undefined) tx.effective_date = effective_date || undefined;
  if (payment_method !== undefined) tx.payment_method = payment_method;
  if (status !== undefined) tx.status = status;
  if (notes !== undefined) tx.notes = notes ? notes.trim() : undefined;
  if (payee !== undefined) (tx as any).payee = payee ? payee.trim() : undefined;
  if (tags !== undefined) (tx as any).tags = Array.isArray(tags) ? tags : undefined;
  if (document_number !== undefined) (tx as any).document_number = document_number ? document_number.trim() : undefined;
  if (is_recurring !== undefined) (tx as any).is_recurring = Boolean(is_recurring);
  if (recurrence_period !== undefined) (tx as any).recurrence_period = recurrence_period || undefined;
  if (installment_number !== undefined) (tx as any).installment_number = installment_number ? Number(installment_number) : undefined;
  if (total_installments !== undefined) (tx as any).total_installments = total_installments ? Number(total_installments) : undefined;
  if (destination_account_id !== undefined) (tx as any).destination_account_id = destination_account_id || undefined;
  if (origem !== undefined) (tx as any).origem = origem || undefined;
  if (total_amount !== undefined) (tx as any).total_amount = total_amount ? parseAnyCurrency(total_amount) : undefined;

  const groupKey = (tx as any).compra_id || tx.installment_group_id;

  // Guard edited installment transactions from falling into legacy unsplit re-division
  if ((tx as any).total_installments && Number((tx as any).total_installments) > 1 && (tx as any).installment_number) {
    if (!(tx as any).origem) (tx as any).origem = 'parcela';
    if ((tx as any).total_amount === undefined) {
      (tx as any).total_amount = Math.round(tx.amount * Number((tx as any).total_installments) * 100) / 100;
    }
  }

  // Sync mirrored parcela if linked by compra_id/installment_group_id + installment_number
  if (groupKey && (tx as any).installment_number && db.parcelas) {
    const linkedParc = db.parcelas.find(
      p => p.user_id === userId && !p.deleted_at && p.compra_id === groupKey && Number(p.numero) === Number((tx as any).installment_number)
    );
    if (linkedParc) {
      linkedParc.valor = tx.amount;
      linkedParc.conta_id = tx.account_id;
      linkedParc.mes_competencia = (tx.transaction_date || '').slice(0, 7);
      linkedParc.status = tx.status === 'realizado' ? 'paga' : 'pendente';
      linkedParc.updated_at = new Date().toISOString();
    }
  }

  // Sync mirrored payable_item if linked
  if (tx.payable_item_id) {
    db.payable_items = db.payable_items || [];
    const payable = db.payable_items.find(p => p.id === tx.payable_item_id && p.user_id === userId);
    if (payable) {
      if (tx.status === 'realizado') {
        payable.status = 'paga';
        payable.paid_at = tx.effective_date || tx.transaction_date;
      } else if (tx.status === 'pendente') {
        payable.status = 'pendente';
        payable.paid_at = undefined;
      }
      payable.amount = tx.amount;
      (payable as any).amount_cents = (tx as any).amount_cents;
      payable.description = tx.description;
      payable.category_id = tx.category_id;
      payable.expected_account_id = tx.account_id;
      payable.due_date = tx.transaction_date;
      payable.updated_at = new Date().toISOString();
    }
  }

  // Synchronize sibling transactions, payables, compras_parceladas and non-quitada parcelas when moving accounts or updating group
  const shouldSyncGroup = req.body.update_group !== false && Boolean(groupKey);
  if (shouldSyncGroup && groupKey) {
    const nowIso = new Date().toISOString();
    const groupTxs = db.transactions.filter(
      t => t.user_id === userId && !t.deleted_at && (t.installment_group_id === groupKey || (t as any).compra_id === groupKey)
    );
    for (const sib of groupTxs) {
      if (sib.id === tx.id) continue;
      if (req.body.update_group && category_id !== undefined) sib.category_id = category_id || undefined;
      if (account_id !== undefined) sib.account_id = account_id;
      sib.updated_at = nowIso;
      if (sib.payable_item_id) {
        const p = db.payable_items.find(pi => pi.id === sib.payable_item_id && pi.user_id === userId);
        if (p) {
          if (req.body.update_group && category_id !== undefined) p.category_id = category_id || undefined;
          if (account_id !== undefined) p.expected_account_id = account_id;
          p.updated_at = nowIso;
        }
      }
    }

    if (account_id !== undefined) {
      if (db.compras_parceladas) {
        const compraObj = db.compras_parceladas.find(c => c.user_id === userId && c.id === groupKey);
        if (compraObj) {
          compraObj.conta_id = account_id;
          compraObj.updated_at = nowIso;
        }
      }
      if (db.parcelas) {
        for (const parc of db.parcelas) {
          if (parc.user_id === userId && !parc.deleted_at && parc.compra_id === groupKey && parc.status !== 'quitada') {
            parc.conta_id = account_id;
            parc.updated_at = nowIso;
          }
        }
      }
    }
  }

  if (Number((tx as any).total_installments) > 1 || groupKey) {
    reconcileInstallmentsInDatabase(db, userId);
  }

  tx.updated_at = new Date().toISOString();
  saveDatabase(db);
  res.json(tx);
});

app.delete('/api/financial/transactions/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  try {
    const result = deleteTransactionInDatabase(
      db,
      userId,
      req.params.id,
      req.query.delete_group === 'true'
    );
    saveDatabase(db);
    res.json({
      success: true,
      deleted_count: result.deletedCount,
      deleted_group: result.deletedGroup,
      message: result.deletedGroup
        ? `${result.deletedCount} parcelas vinculadas foram excluídas com sucesso.`
        : 'Movimentação excluída com sucesso.'
    });
  } catch (err: any) {
    const code = err?.statusCode || 500;
    res.status(code).json({ error: err?.message || 'Erro ao excluir movimentação.' });
  }
});

// ============================================================================
// PAYABLE ITEMS API (Contas a Pagar)
// ============================================================================

app.get('/api/financial/payables', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  if (reconcileInstallmentsInDatabase(db, userId)) {
    saveDatabase(db, { touchMutation: false, userId });
  }
  const payables = db.payable_items
    .filter(p => p.user_id === userId)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  res.json(payables);
});

app.post('/api/financial/payables', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { description, amount, category_id, due_date, expected_account_id, notes, is_recurring, recurrence_period, recurrence_day } = req.body;

  if (!description || !amount || !due_date) {
    return res.status(400).json({ error: 'Descrição, valor e data de vencimento são obrigatórios.' });
  }

  const numAmount = Number(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: 'O valor da conta deve ser positivo.' });
  }

  const now = new Date().toISOString();
  const day = recurrence_day ? Number(recurrence_day) : Number(due_date.split('-')[2]) || 10;

  const newPayable = {
    id: crypto.randomUUID(),
    user_id: userId,
    description: description.trim(),
    amount: Math.round(numAmount * 100) / 100,
    amount_cents: Math.round(numAmount * 100),
    category_id: category_id || undefined,
    due_date,
    expected_account_id: expected_account_id || undefined,
    status: 'pendente' as const,
    notes: notes ? notes.trim() : undefined,
    is_recurring: Boolean(is_recurring),
    recurrence_period: recurrence_period || (is_recurring ? 'mensal' : undefined),
    recurrence_day: day,
    created_at: now,
    updated_at: now,
  };

  db.payable_items.push(newPayable as any);
  saveDatabase(db);
  res.status(201).json(newPayable);
});

app.put('/api/financial/payables/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const payable = db.payable_items.find(p => p.id === req.params.id && p.user_id === userId);

  if (!payable) return res.status(404).json({ error: 'Conta a pagar não encontrada.' });

  const { description, amount, category_id, due_date, expected_account_id, notes, status, is_recurring, recurrence_period, recurrence_day } = req.body;

  if (description !== undefined) payable.description = description.trim();
  if (amount !== undefined) {
    const num = parseAnyCurrency(amount);
    payable.amount = Math.round(num * 100) / 100;
    (payable as any).amount_cents = Math.round(num * 100);
  }
  if (category_id !== undefined) payable.category_id = category_id || undefined;
  if (due_date !== undefined) payable.due_date = due_date;
  if (expected_account_id !== undefined) payable.expected_account_id = expected_account_id || undefined;
  if (notes !== undefined) payable.notes = notes ? notes.trim() : undefined;
  if (status !== undefined) payable.status = status;
  if (is_recurring !== undefined) (payable as any).is_recurring = Boolean(is_recurring);
  if (recurrence_period !== undefined) (payable as any).recurrence_period = recurrence_period || undefined;
  if (recurrence_day !== undefined) (payable as any).recurrence_day = Number(recurrence_day);

  payable.updated_at = new Date().toISOString();

  // Sync linked pending transaction & parcela if this payable mirrors a transaction
  if (payable.transaction_id) {
    const linkedTx = db.transactions.find(t => t.id === payable.transaction_id && t.user_id === userId && !t.deleted_at);
    if (linkedTx && linkedTx.status === 'pendente') {
      linkedTx.description = payable.description;
      linkedTx.amount = payable.amount;
      (linkedTx as any).amount_cents = (payable as any).amount_cents;
      linkedTx.category_id = payable.category_id;
      linkedTx.transaction_date = payable.due_date;
      if (payable.expected_account_id) linkedTx.account_id = payable.expected_account_id;
      linkedTx.updated_at = payable.updated_at;

      const cKey = (linkedTx as any).compra_id || linkedTx.installment_group_id;
      const iNum = Number((linkedTx as any).installment_number) || 0;
      if (cKey && iNum > 0 && db.parcelas) {
        const parc = db.parcelas.find(
          p => p.user_id === userId && !p.deleted_at && p.compra_id === cKey && Number(p.numero) === iNum
        );
        if (parc && parc.status !== 'quitada') {
          parc.valor = payable.amount;
          parc.mes_competencia = String(payable.due_date).slice(0, 7);
          if (payable.expected_account_id) parc.conta_id = payable.expected_account_id;
          parc.updated_at = payable.updated_at;
        }
      }
    }
  }

  saveDatabase(db, { userId });
  res.json(payable);
});

app.delete('/api/financial/payables/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  try {
    deletePayableInDatabase(db, userId, req.params.id);
    saveDatabase(db);
    res.json({ success: true });
  } catch (err: any) {
    const code = err?.statusCode || 500;
    res.status(code).json({ error: err?.message || 'Erro ao excluir conta a pagar.' });
  }
});

// ATOMIC LIQUIDATION OF PAYABLE ITEM (ANTI-DUPLICATE GUARD & IN-PLACE INSTALLMENT PROMOTION)
app.post('/api/financial/payables/:id/pay', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const payableId = req.params.id;
  const { account_id, payment_date, payment_method } = req.body;

  try {
    const result = liquidatePayableInDatabase(db, userId, {
      payableId,
      accountId: account_id,
      paymentDate: payment_date,
      paymentMethod: payment_method,
    });

    saveDatabase(db);
    dispatchDeskcommOutbound(userId, 'transaction.paid', result.transaction);

    res.json({
      success: true,
      payable: result.payable,
      transaction: result.transaction,
      parcela: result.parcela,
      updated_existing_transaction: result.updatedExistingTransaction,
      message: result.updatedExistingTransaction
        ? 'Parcela liquidada e marcada como efetivada no extrato!'
        : 'Conta liquidada com sucesso! Despesa registrada no extrato.',
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 400;
    return res.status(statusCode).json({ error: err.message || 'Erro ao liquidar conta a pagar.' });
  }
});

// ============================================================================
// COMPRAS PARCELADAS & PARCELAS API (PRD Compras Parceladas)
// ============================================================================

app.get('/api/financial/compras-parceladas', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  processarViradaMesServidor(userId);

  const compras = (db.compras_parceladas || []).filter(c => c.user_id === userId);
  const parcelas = (db.parcelas || []).filter(p => p.user_id === userId);

  const populated = compras.map(c => ({
    ...c,
    parcelas: parcelas.filter(p => p.compra_id === c.id).sort((a, b) => a.numero - b.numero)
  }));

  res.json(populated);
});

app.get('/api/financial/parcelas', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  processarViradaMesServidor(userId);

  let list = (db.parcelas || []).filter(p => p.user_id === userId);
  const { conta_id, mes, status } = req.query;

  if (conta_id) list = list.filter(p => p.conta_id === conta_id);
  if (mes) list = list.filter(p => p.mes_competencia === mes);
  if (status) list = list.filter(p => p.status === status);

  list.sort((a, b) => a.mes_competencia.localeCompare(b.mes_competencia) || a.numero - b.numero);
  res.json(list);
});

app.post('/api/financial/compras-parceladas', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { conta_id, descricao, valor_total, qtd_parcelas, data_compra, category_id, payment_method, status } = req.body;

  if (!conta_id || !descricao || !valor_total || !qtd_parcelas) {
    return res.status(400).json({ error: 'Conta, descrição, valor total e quantidade de parcelas são obrigatórios.' });
  }

  const numValorTotal = parseAnyCurrency(valor_total);
  const numQtd = parseInt(String(qtd_parcelas), 10);

  if (numValorTotal <= 0 || numQtd <= 0) {
    return res.status(400).json({ error: 'Valor total e quantidade de parcelas devem ser maiores que zero.' });
  }

  const account = db.financial_accounts.find(a => a.id === conta_id && a.user_id === userId && !a.deleted_at);
  if (!account) {
    return res.status(400).json({ error: 'Conta bancária informada não é válida.' });
  }

  const txDate = data_compra ? String(data_compra).slice(0, 10) : new Date().toISOString().slice(0, 10);
  const createdPack = createInstallmentPurchaseInDatabase(db, userId, {
    contaId: conta_id,
    descricao: descricao.trim(),
    valorTotal: numValorTotal,
    qtdParcelas: numQtd,
    dataCompra: txDate,
    initialStatus: status === 'pendente' ? 'pendente' : 'realizado',
    categoryId: category_id || undefined,
    paymentMethod: payment_method || 'cartao_credito',
    type: 'despesa',
  });

  saveDatabase(db);

  const valorParcela = createdPack.parcelas[0]?.valor || Math.round((numValorTotal / numQtd) * 100) / 100;
  res.status(201).json({
    success: true,
    compra: createdPack.compra,
    parcelas: createdPack.parcelas,
    transactions: createdPack.transactions,
    payables: createdPack.payables,
    message: `Compra parcelada em ${numQtd}x de R$ ${valorParcela.toFixed(2)} cadastrada com sucesso!`
  });
});

app.post('/api/financial/compras-parceladas/quitar', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { conta_id, compra_id, data_pagamento } = req.body;

  if (!conta_id) {
    return res.status(400).json({ error: 'Conta financeira é obrigatória para efetuar a quitação.' });
  }

  try {
    const result = settleInstallmentsInDatabase(db, userId, {
      contaId: conta_id,
      compraId: compra_id,
      dataPagamento: data_pagamento,
    });

    saveDatabase(db);

    res.json({
      success: true,
      valor_quitado: result.valorTotalQuitado,
      parcelas_quitadas_count: result.parcelasQuitadasCount,
      removed_pending_tx_ids: result.removedPendingTxIds,
      cancelled_payable_ids: result.cancelledPayableIds,
      transaction: result.transaction,
      message: `Quitação realizada com sucesso! R$ ${result.valorTotalQuitado.toFixed(2)} liquidado em ${result.parcelasQuitadasCount} parcela(s).`
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 400;
    return res.status(statusCode).json({ error: err.message || 'Erro ao efetuar quitação antecipada.' });
  }
});

// ============================================================================
// RECURRING REPLICATION API
// ============================================================================

app.post('/api/financial/recurring/replicate', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { month, year } = req.body;

  const targetMonth = Number(month) || (new Date().getMonth() + 1);
  const targetYear = Number(year) || new Date().getFullYear();

  // Find all active recurring payables for this user
  const recurringPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at && (p as any).is_recurring);

  let createdCount = 0;
  const now = new Date().toISOString();

  for (const template of recurringPayables) {
    const day = (template as any).recurrence_day || Number(template.due_date.split('-')[2]) || 10;
    const clampedDay = Math.min(day, 28); // Safe day for all months
    const targetDueDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;

    // Check if payable already exists for this description in this month & year
    const alreadyExists = db.payable_items.some(p => {
      if (p.user_id !== userId || p.deleted_at) return false;
      if (p.description.toLowerCase().trim() !== template.description.toLowerCase().trim()) return false;
      const ym = extractYearMonth(p.due_date);
      return ym ? ym.year === targetYear && ym.month === targetMonth : false;
    });

    if (!alreadyExists) {
      db.payable_items.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: template.description,
        amount: template.amount,
        amount_cents: (template as any).amount_cents ?? Math.round((Number(template.amount) || 0) * 100),
        category_id: template.category_id,
        due_date: targetDueDate,
        expected_account_id: template.expected_account_id,
        status: 'pendente',
        notes: template.notes,
        is_recurring: true,
        recurrence_period: (template as any).recurrence_period || 'mensal',
        recurrence_day: day,
        created_at: now,
        updated_at: now,
      } as any);
      createdCount++;
    }
  }

  // Also check active recurring transactions
  const recurringTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at && (t as any).is_recurring);
  let createdTxCount = 0;
  for (const template of recurringTxs) {
    const day = (template as any).recurrence_day || Number(template.transaction_date.split('-')[2]) || 5;
    const clampedDay = Math.min(day, 28);
    const targetDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;

    const alreadyExists = db.transactions.some(t => {
      if (t.user_id !== userId || t.deleted_at) return false;
      if (t.description.toLowerCase().trim() !== template.description.toLowerCase().trim()) return false;
      const ym = extractYearMonth(t.transaction_date);
      return ym ? ym.year === targetYear && ym.month === targetMonth : false;
    });

    if (!alreadyExists) {
      db.transactions.push({
        id: crypto.randomUUID(),
        user_id: userId,
        account_id: template.account_id,
        destination_account_id: (template as any).destination_account_id,
        category_id: template.category_id,
        description: template.description,
        amount: template.amount,
        amount_cents: (template as any).amount_cents ?? Math.round((Number(template.amount) || 0) * 100),
        type: template.type,
        transaction_date: targetDate,
        payment_method: template.payment_method,
        // Regra aprovada (data futura): cópia agendada nasce "pendente" e vira realizada no dia.
        status: targetDate > now.split('T')[0] ? 'pendente' : template.status || 'realizado',
        notes: template.notes,
        is_recurring: true,
        recurrence_period: (template as any).recurrence_period || 'mensal',
        recurrence_day: day,
        created_at: now,
        updated_at: now,
      } as any);
      createdTxCount++;
    }
  }

  saveDatabase(db);
  res.json({
    success: true,
    createdPayablesCount: createdCount,
    createdTransactionsCount: createdTxCount,
    message: `${createdCount} contas e ${createdTxCount} movimentações recorrentes geradas para o mês ${targetMonth}/${targetYear}.`,
  });
});

// ============================================================================
// DEMO / SAMPLE DATA GENERATION API
// ============================================================================

app.post('/api/financial/demo-data', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { month, year } = req.body;

  const targetMonth = Number(month) || (new Date().getMonth() + 1);
  const targetYear = Number(year) || new Date().getFullYear();

  // Ensure accounts
  let accounts = db.financial_accounts.filter(a => a.user_id === userId);
  if (accounts.length === 0) {
    accounts = seedDefaultAccountsForUser(userId);
  }
  const mainAccount = accounts[0];

  // Ensure categories
  let categories = db.categories.filter(c => c.user_id === userId);
  if (categories.length === 0) {
    seedDefaultCategoriesForUser(userId);
    categories = db.categories.filter(c => c.user_id === userId);
  }

  const findCat = (name: string, type: 'receita' | 'despesa') => {
    return categories.find(c => c.type === type && c.name.toLowerCase().includes(name.toLowerCase()))?.id;
  };

  const now = new Date().toISOString();
  const pad = (n: number) => String(n).padStart(2, '0');

  const sampleTransactions = [
    {
      desc: 'Salário Mensal',
      amount: 6200,
      type: 'receita' as const,
      day: 5,
      cat: findCat('Salário', 'receita'),
      method: 'pix',
      notes: 'Depósito em conta corrente',
    },
    {
      desc: 'Rendimento / Renda Extra',
      amount: 450,
      type: 'receita' as const,
      day: 15,
      cat: findCat('Renda extra', 'receita'),
      method: 'pix',
      notes: 'Consultoria e serviços pontuais',
    },
    {
      desc: 'Supermercado Mensal',
      amount: 890.50,
      type: 'despesa' as const,
      day: 7,
      cat: findCat('Supermercado', 'despesa'),
      method: 'cartao_debito',
      notes: 'Compras do mês',
    },
    {
      desc: 'Combustível Posto Ipiranga',
      amount: 240.00,
      type: 'despesa' as const,
      day: 12,
      cat: findCat('Combustível', 'despesa'),
      method: 'pix',
      notes: 'Abastecimento semanal',
    },
    {
      desc: 'Almoço Restaurante & Lazer',
      amount: 145.80,
      type: 'despesa' as const,
      day: 18,
      cat: findCat('Alimentação', 'despesa'),
      method: 'cartao_credito',
      notes: 'Almoço de domingo em família',
    },
    {
      desc: 'Farmácia & Medicamentos',
      amount: 88.90,
      type: 'despesa' as const,
      day: 22,
      cat: findCat('Saúde', 'despesa'),
      method: 'cartao_debito',
      notes: 'Vitaminas e itens de cuidado',
    },
  ];

  let addedTx = 0;
  for (const item of sampleTransactions) {
    const txDate = `${targetYear}-${pad(targetMonth)}-${pad(item.day)}`;
    const already = db.transactions.some(t => {
      if (t.user_id !== userId) return false;
      if (t.description === item.desc) {
        const ym = extractYearMonth(t.transaction_date);
        return ym && ym.year === targetYear && ym.month === targetMonth;
      }
      return false;
    });

    if (!already) {
      db.transactions.push({
        id: crypto.randomUUID(),
        user_id: userId,
        account_id: mainAccount.id,
        category_id: item.cat,
        description: item.desc,
        amount: item.amount,
        type: item.type,
        transaction_date: txDate,
        payment_method: item.method as any,
        status: 'realizado',
        notes: item.notes,
        created_at: now,
        updated_at: now,
      });
      addedTx++;
    }
  }

  // Sample Recurring Payables
  const samplePayables = [
    { desc: 'Aluguel & Condomínio', amount: 1650.00, day: 10, cat: findCat('Moradia', 'despesa') },
    { desc: 'Internet Fibra 500MB', amount: 129.90, day: 15, cat: findCat('Internet e telefone', 'despesa') },
    { desc: 'Energia Elétrica (Enel)', amount: 215.40, day: 20, cat: findCat('Água e energia', 'despesa') },
    { desc: 'Fatura Cartão de Crédito', amount: 1120.00, day: 25, cat: findCat('Dívidas e empréstimos', 'despesa') },
  ];

  let addedPayables = 0;
  for (const item of samplePayables) {
    const dueDate = `${targetYear}-${pad(targetMonth)}-${pad(item.day)}`;
    const already = db.payable_items.some(p => {
      if (p.user_id !== userId) return false;
      if (p.description === item.desc) {
        const ym = extractYearMonth(p.due_date);
        return ym && ym.year === targetYear && ym.month === targetMonth;
      }
      return false;
    });

    if (!already) {
      db.payable_items.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: item.desc,
        amount: item.amount,
        category_id: item.cat,
        due_date: dueDate,
        expected_account_id: mainAccount.id,
        status: 'pendente',
        notes: 'Conta fixa mensal recorrente',
        is_recurring: true,
        recurrence_period: 'mensal',
        recurrence_day: item.day,
        created_at: now,
        updated_at: now,
      } as any);
      addedPayables++;
    }
  }

  saveDatabase(db);
  res.json({
    success: true,
    addedTransactions: addedTx,
    addedPayables,
    message: `Dados gerados para ${pad(targetMonth)}/${targetYear}: ${addedTx} movimentações e ${addedPayables} contas a pagar!`,
  });
});

// Database status & info endpoint
app.get('/api/financial/status', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId);
  const userTransactions = db.transactions.filter(t => t.user_id === userId);
  const userPayables = db.payable_items.filter(p => p.user_id === userId);
  const userCategories = db.categories.filter(c => c.user_id === userId);

  res.json({
    status: 'online',
    storage_type: 'persistent_filesystem',
    db_file: DB_FILE,
    counts: {
      accounts: userAccounts.length,
      transactions: userTransactions.length,
      payables: userPayables.length,
      categories: userCategories.length,
    },
    supabase_ready: true,
    timestamp: new Date().toISOString(),
  });
});

// FULL BIDIRECTIONAL SYNC (Prevents data loss across container boots & PC reboots)
app.get('/api/financial/sync', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  processarViradaMesServidor(userId);
  res.json({
    accounts: db.financial_accounts.filter(a => a.user_id === userId),
    categories: db.categories.filter(c => c.user_id === userId),
    transactions: db.transactions.filter(t => t.user_id === userId),
    payables: db.payable_items.filter(p => p.user_id === userId),
    compras_parceladas: (db.compras_parceladas || []).filter(c => c.user_id === userId),
    parcelas: (db.parcelas || []).filter(p => p.user_id === userId),
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/financial/sync', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { accounts, categories, transactions, payables, compras_parceladas, parcelas } = req.body;

  let mergedTxs = 0;
  let mergedPayables = 0;
  let mergedAccounts = 0;
  let mergedCats = 0;

  // 1. Merge Accounts
  if (Array.isArray(accounts)) {
    for (const acc of accounts) {
      if (!acc || !acc.name) continue;
      const existing = db.financial_accounts.find(a => a.id === acc.id && a.user_id === userId);
      if (!existing) {
        db.financial_accounts.push({
          ...acc,
          user_id: userId,
          id: acc.id || crypto.randomUUID(),
          initial_balance: parseAnyCurrency(acc.initial_balance),
        });
        mergedAccounts++;
      } else {
        Object.assign(existing, {
          ...acc,
          user_id: userId,
          initial_balance: parseAnyCurrency(acc.initial_balance),
        });
      }
    }
  }

  // 2. Merge Categories (deduplicated by type + normalized name)
  if (Array.isArray(categories)) {
    for (const cat of categories) {
      if (!cat || !cat.name) continue;
      const existing = db.categories.find(c => c.id === cat.id && c.user_id === userId);
      if (!existing) {
        const dupByName = db.categories.find(
          c =>
            c.user_id === userId &&
            !c.deleted_at &&
            c.type === cat.type &&
            c.name.trim().toLowerCase() === String(cat.name).trim().toLowerCase()
        );
        if (dupByName) continue;
        db.categories.push({
          ...cat,
          user_id: userId,
          id: cat.id || crypto.randomUUID(),
        });
        mergedCats++;
      } else {
        Object.assign(existing, {
          ...cat,
          user_id: userId,
        });
      }
    }
  }

  // 3. Merge Transactions
  if (Array.isArray(transactions)) {
    for (const tx of transactions) {
      if (!tx || !tx.description) continue;
      const existing = db.transactions.find(t => t.id === tx.id && t.user_id === userId);
      if (!existing) {
        db.transactions.push({
          ...tx,
          user_id: userId,
          id: tx.id || crypto.randomUUID(),
          amount: Math.abs(parseAnyCurrency(tx.amount)),
        });
        mergedTxs++;
      } else {
        Object.assign(existing, {
          ...tx,
          user_id: userId,
          amount: Math.abs(parseAnyCurrency(tx.amount)),
        });
      }
    }
  }

  // 4. Merge Payables
  if (Array.isArray(payables)) {
    for (const p of payables) {
      if (!p || !p.description) continue;
      if (p.id === '3f110001-9480-4f8c-b39c-093aba567ab4') continue;
      const existing = db.payable_items.find(item => item.id === p.id && item.user_id === userId);
      if (!existing) {
        db.payable_items.push({
          ...p,
          user_id: userId,
          id: p.id || crypto.randomUUID(),
          amount: Math.abs(parseAnyCurrency(p.amount)),
        });
        mergedPayables++;
      } else {
        Object.assign(existing, {
          ...p,
          user_id: userId,
          amount: Math.abs(parseAnyCurrency(p.amount)),
        });
      }
    }
  }

  // 5. Merge Compras Parceladas & Parcelas
  db.compras_parceladas = db.compras_parceladas || [];
  db.parcelas = db.parcelas || [];

  if (Array.isArray(compras_parceladas)) {
    for (const compra of compras_parceladas) {
      if (!compra || !compra.id) continue;
      const existing = db.compras_parceladas.find(c => c.id === compra.id && c.user_id === userId);
      if (!existing) {
        db.compras_parceladas.push({ ...compra, user_id: userId });
      } else {
        Object.assign(existing, { ...compra, user_id: userId });
      }
    }
  }

  if (Array.isArray(parcelas)) {
    for (const parc of parcelas) {
      if (!parc || !parc.id || String(parc.id).startsWith('synth-parc-')) continue;
      const existing = db.parcelas.find(p => p.id === parc.id && p.user_id === userId);
      if (!existing) {
        db.parcelas.push({ ...parc, user_id: userId });
      } else {
        Object.assign(existing, { ...parc, user_id: userId });
      }
    }
  }

  reconcileInstallmentsInDatabase(db, userId);
  saveDatabase(db);

  res.json({
    success: true,
    merged: {
      accounts: mergedAccounts,
      categories: mergedCats,
      transactions: mergedTxs,
      payables: mergedPayables,
    },
    total: {
      accounts: db.financial_accounts.filter(a => a.user_id === userId).length,
      transactions: db.transactions.filter(t => t.user_id === userId).length,
      payables: db.payable_items.filter(p => p.user_id === userId).length,
      compras_parceladas: db.compras_parceladas.filter(c => c.user_id === userId).length,
      parcelas: db.parcelas.filter(p => p.user_id === userId).length,
    },
  });
});

// ============================================================================
// SUPABASE CLOUD LINK — STATUS E PUSH DOS DADOS LOCAIS PARA O SUPABASE
// Credenciais em .env: SUPABASE_URL / SUPABASE_SECRET_KEY (chave secreta, só servidor)
// ============================================================================
const SUPABASE_CLOUD_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SECRET_KEY = String(process.env.SUPABASE_SECRET_KEY || '');
const SUPABASE_LINK_FILE = path.join(DATA_DIR, 'supabase_link.json');
const SUPABASE_TABLES = [
  'profiles',
  'financial_accounts',
  'categories',
  'transactions',
  'payable_items',
  'category_budgets',
  'financial_goals',
  'goal_contributions',
  'compras_parceladas',
  'parcelas',
  'deskcomm_settings',
  'deskcomm_logs',
  'mcp_schedules',
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadSupabaseLink(): Record<string, string> {
  if (supabaseLinkCache) return supabaseLinkCache;
  try {
    const parsed: Record<string, string> = JSON.parse(fs.readFileSync(SUPABASE_LINK_FILE, 'utf8'));
    supabaseLinkCache = parsed;
    return parsed;
  } catch {
    return {};
  }
}

function saveSupabaseLink(map: Record<string, string>): void {
  supabaseLinkCache = map;
  if (fsWritable) {
    try {
      fs.writeFileSync(SUPABASE_LINK_FILE, JSON.stringify(map, null, 2));
    } catch (err) {
      console.error('Nao foi possivel gravar supabase_link.json:', (err as Error).message);
    }
  }
  queueBlobWrite('supabase_link', map);
}

async function supabaseFetch(
  method: string,
  pathname: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_SECRET_KEY,
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (!SUPABASE_SECRET_KEY.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${SUPABASE_SECRET_KEY}`;
  }

  return fetch(`${SUPABASE_CLOUD_URL}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function fetchSupabaseCounts(): Promise<Record<string, number | null>> {
  const counts: Record<string, number | null> = {};
  for (const t of SUPABASE_TABLES) {
    try {
      const r = await supabaseFetch('HEAD', `/rest/v1/${t}?select=*`, undefined, { Prefer: 'count=exact' });
      const range = r.headers.get('content-range') || '';
      const total = (range.includes('/') ? range.split('/').pop() : '') || '';
      const parsed = parseInt(total, 10);
      counts[t] = r.ok && !isNaN(parsed) ? parsed : null;
    } catch {
      counts[t] = null;
    }
  }
  return counts;
}

function supabaseStableUuid(seed: string): string {
  const h = crypto.createHash('sha1').update(String(seed)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function supabaseNormId(v: unknown): string {
  const s = String(v ?? '');
  return UUID_RE.test(s) ? s : supabaseStableUuid(s);
}

function supabaseUuidOrNull(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  return UUID_RE.test(s) ? s : null;
}

function supabasePick(row: any, cols: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of cols) {
    const v = row?.[c];
    if (v === undefined) continue;
    if ((c === 'created_at' || c === 'updated_at') && typeof v !== 'string') continue;
    out[c] = v;
  }
  return out;
}

async function ensureSupabaseAuthUser(localUser: any): Promise<string> {
  const link = loadSupabaseLink();
  if (link[localUser.id]) return link[localUser.id];

  const password = crypto.randomBytes(18).toString('base64url');
  const createUser = async (body: Record<string, unknown>): Promise<any> => {
    const r = await supabaseFetch('POST', '/auth/v1/admin/users', body);
    if (r.ok) return { ok: true, json: await r.json().catch(() => ({})) };
    return { ok: false, status: r.status, text: await r.text().catch(() => '') };
  };

  let result = await createUser({
    uuid: localUser.id,
    email: localUser.email,
    password,
    email_confirm: true,
  });

  if (!result.ok && result.status === 422) {
    // E-mail ou UUID já existe: procura o usuário pelo e-mail e reaproveita.
    let found: any = null;
    for (let page = 1; page <= 10 && !found; page++) {
      const lr = await supabaseFetch('GET', `/auth/v1/admin/users?page=${page}&per_page=100`);
      if (!lr.ok) break;
      const data: any = await lr.json().catch(() => ({}));
      const list: any[] = Array.isArray(data.users) ? data.users : [];
      found = list.find(
        (u: any) => String(u?.email || '').toLowerCase() === String(localUser.email || '').toLowerCase()
      );
      if (list.length < 100) break;
    }
    if (found) {
      link[localUser.id] = found.id;
      saveSupabaseLink(link);
      return found.id;
    }
    result = await createUser({ email: localUser.email, password, email_confirm: true });
  }

  if (!result.ok) {
    throw new Error(
      `Supabase admin/users HTTP ${result.status}: ${String(result.text || '').slice(0, 200)}`
    );
  }
  const newId = String(result.json?.id || localUser.id);
  link[localUser.id] = newId;
  saveSupabaseLink(link);
  return newId;
}

app.get('/api/financial/supabase/status', authMiddleware, async (_req, res) => {
  if (!SUPABASE_CLOUD_URL || !SUPABASE_SECRET_KEY) {
    return res.json({
      configured: false,
      message: 'SUPABASE_URL / SUPABASE_SECRET_KEY ausentes no .env.',
    });
  }
  try {
    const counts = await fetchSupabaseCounts();
    const schemaReady = SUPABASE_TABLES.every(t => typeof counts[t] === 'number');
    return res.json({ configured: true, url: SUPABASE_CLOUD_URL, counts, schemaReady });
  } catch (e: any) {
    return res
      .status(502)
      .json({ configured: true, url: SUPABASE_CLOUD_URL, error: e?.message || 'falha ao consultar o Supabase' });
  }
});

app.post('/api/financial/supabase/push', authMiddleware, async (_req, res) => {
  if (!SUPABASE_CLOUD_URL || !SUPABASE_SECRET_KEY) {
    return res
      .status(500)
      .json({ error: 'Supabase não configurado: preencha SUPABASE_URL e SUPABASE_SECRET_KEY no .env.' });
  }
  const anyDb = db as any;
  const userId = (_req as any).user.id;
  const localUser = (anyDb.users || []).find((u: any) => u.id === userId);
  if (!localUser) return res.status(404).json({ error: 'Usuário local não encontrado.' });

  try {
    const authUuid = await ensureSupabaseAuthUser(localUser);
    const plan: Array<{ table: string; row: any }> = [];
    const categoryIdMap = new Map<string, string>();
    const categoryIdsByName = new Map<string, string>();
    const existingCategoriesResponse = await supabaseFetch(
      'GET',
      `/rest/v1/categories?select=id,name,type&user_id=eq.${encodeURIComponent(authUuid)}`
    );
    if (existingCategoriesResponse.ok) {
      const existingCategories: Array<{ id: string; name: string; type: string }> =
        await existingCategoriesResponse.json();
      for (const category of existingCategories) {
        const key = `${String(category.type).trim().toLowerCase()}|${String(category.name).trim().toLowerCase()}`;
        categoryIdsByName.set(key, category.id);
      }
    } else {
      const message = await existingCategoriesResponse.text().catch(() => '');
      throw new Error(`Supabase categories lookup HTTP ${existingCategoriesResponse.status}: ${message.slice(0, 180)}`);
    }

    const prof = (anyDb.profiles || []).find((p: any) => p.user_id === localUser.id);
    if (prof) {
      plan.push({
        table: 'profiles',
        row: {
          ...supabasePick(prof, ['full_name', 'email', 'currency', 'created_at', 'updated_at']),
          id: supabaseNormId(prof.id),
          user_id: authUuid,
        },
      });
    }
    for (const a of anyDb.financial_accounts || []) {
      if (a?.user_id !== localUser.id) continue;
      plan.push({
        table: 'financial_accounts',
        row: {
          ...supabasePick(a, ['name', 'account_type', 'initial_balance', 'initial_balance_cents', 'initial_balance_date', 'color', 'icon', 'is_active', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: supabaseNormId(a.id),
          user_id: authUuid,
        },
      });
    }
    for (const c of anyDb.categories || []) {
      if (c?.user_id !== localUser.id) continue;
      const key = `${String(c.type).trim().toLowerCase()}|${String(c.name).trim().toLowerCase()}`;
      const categoryId = categoryIdsByName.get(key) || supabaseNormId(c.id);
      categoryIdMap.set(String(c.id), categoryId);
      categoryIdsByName.set(key, categoryId);
      plan.push({
        table: 'categories',
        row: {
          ...supabasePick(c, ['name', 'type', 'color', 'icon', 'is_system', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: categoryId,
          user_id: authUuid,
        },
      });
    }
    for (const budget of anyDb.category_budgets || []) {
      if (budget?.user_id !== localUser.id) continue;
      plan.push({
        table: 'category_budgets',
        row: {
          ...supabasePick(budget, ['month', 'year', 'budget_amount', 'budget_amount_cents', 'alert_threshold_percentage', 'created_at', 'updated_at']),
          id: supabaseNormId(budget.id),
          user_id: authUuid,
          category_id: categoryIdMap.get(String(budget.category_id)) || supabaseUuidOrNull(budget.category_id),
        },
      });
    }
    for (const goal of anyDb.financial_goals || []) {
      if (goal?.user_id !== localUser.id) continue;
      plan.push({
        table: 'financial_goals',
        row: {
          ...supabasePick(goal, ['title', 'description', 'target_amount', 'target_amount_cents', 'current_amount', 'current_amount_cents', 'deadline', 'color', 'icon', 'status', 'created_at', 'updated_at']),
          id: supabaseNormId(goal.id),
          user_id: authUuid,
          category_id: goal.category_id ? categoryIdMap.get(String(goal.category_id)) || null : null,
          account_id: supabaseUuidOrNull(goal.account_id),
        },
      });
    }
    for (const contribution of anyDb.goal_contributions || []) {
      if (contribution?.user_id !== localUser.id) continue;
      plan.push({
        table: 'goal_contributions',
        row: {
          ...supabasePick(contribution, ['type', 'amount', 'amount_cents', 'date', 'notes', 'created_at']),
          id: supabaseNormId(contribution.id),
          user_id: authUuid,
          goal_id: supabaseNormId(contribution.goal_id),
          account_id: supabaseUuidOrNull(contribution.account_id),
        },
      });
    }
    for (const purchase of anyDb.compras_parceladas || []) {
      if (purchase?.user_id !== localUser.id) continue;
      plan.push({
        table: 'compras_parceladas',
        row: {
          ...supabasePick(purchase, ['descricao', 'valor_total', 'qtd_parcelas', 'data_compra', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: supabaseNormId(purchase.id),
          user_id: authUuid,
          conta_id: supabaseNormId(purchase.conta_id),
        },
      });
    }
    for (const installment of anyDb.parcelas || []) {
      if (installment?.user_id !== localUser.id) continue;
      plan.push({
        table: 'parcelas',
        row: {
          ...supabasePick(installment, ['numero', 'valor', 'mes_competencia', 'status', 'data_pagamento', 'descricao', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: supabaseNormId(installment.id),
          user_id: authUuid,
          compra_id: supabaseNormId(installment.compra_id),
          conta_id: supabaseNormId(installment.conta_id),
        },
      });
    }
    const deskcommSettings = (anyDb.deskcomm_settings || []).find((settings: any) => settings.user_id === localUser.id);
    if (deskcommSettings) {
      plan.push({
        table: 'deskcomm_settings',
        row: {
          ...supabasePick(deskcommSettings, ['enabled', 'webhook_secret', 'auto_confirm_transactions', 'mcp_enabled', 'mcp_api_key', 'outbound_webhook_url', 'outbound_token', 'outbound_events', 'created_at', 'updated_at']),
          user_id: authUuid,
          default_account_id: supabaseUuidOrNull(deskcommSettings.default_account_id),
          default_category_id: deskcommSettings.default_category_id
            ? categoryIdMap.get(String(deskcommSettings.default_category_id)) || null
            : null,
        },
      });
    }
    for (const log of anyDb.deskcomm_logs || []) {
      if (log?.user_id !== localUser.id) continue;
      plan.push({
        table: 'deskcomm_logs',
        row: {
          ...supabasePick(log, ['direction', 'event', 'status', 'status_code', 'payload', 'response', 'created_at']),
          id: supabaseNormId(log.id),
          user_id: authUuid,
        },
      });
    }
    for (const schedule of anyDb.mcp_schedules || []) {
      if (schedule?.user_id !== localUser.id) continue;
      plan.push({
        table: 'mcp_schedules',
        row: {
          ...supabasePick(schedule, ['name', 'command_text', 'target_kind', 'tool_name', 'tool_args', 'resource_uri', 'frequency', 'day_of_month', 'day_of_week', 'run_time', 'run_date', 'is_active', 'next_run_at', 'last_run_at', 'last_status', 'last_summary', 'last_output', 'run_count', 'created_at', 'updated_at']),
          id: supabaseNormId(schedule.id),
          user_id: authUuid,
        },
      });
    }
    for (const t of anyDb.transactions || []) {
      if (t?.user_id !== localUser.id) continue;
      const amount = Math.abs(Number(t.amount));
      if (!(amount > 0)) continue;
      plan.push({
        table: 'transactions',
        row: {
          ...supabasePick(t, ['description', 'type', 'transaction_date', 'effective_date', 'payment_method', 'status', 'notes', 'payee', 'tags', 'document_number', 'is_recurring', 'recurrence_period', 'recurrence_day', 'recurrence_group_id', 'recurrence_end_date', 'import_fingerprint', 'installment_number', 'total_installments', 'installment_group_id', 'origem', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: supabaseNormId(t.id),
          user_id: authUuid,
          account_id: supabaseUuidOrNull(t.account_id),
          category_id: t.category_id ? categoryIdMap.get(String(t.category_id)) || null : null,
          destination_account_id: supabaseUuidOrNull(t.destination_account_id),
          compra_id: supabaseUuidOrNull(t.compra_id),
          amount,
          amount_cents: t.amount_cents ?? Math.round(amount * 100),
        },
      });
    }
    for (const p of anyDb.payable_items || []) {
      if (p?.user_id !== localUser.id) continue;
      const amount = Math.abs(Number(p.amount));
      if (!(amount > 0)) continue;
      plan.push({
        table: 'payable_items',
        row: {
          ...supabasePick(p, ['description', 'due_date', 'status', 'notes', 'paid_at', 'is_recurring', 'recurrence_period', 'recurrence_day', 'recurrence_group_id', 'recurrence_end_date', 'deleted_at', 'version', 'created_at', 'updated_at']),
          id: supabaseNormId(p.id),
          user_id: authUuid,
          amount,
          amount_cents: p.amount_cents ?? Math.round(amount * 100),
          category_id: p.category_id ? categoryIdMap.get(String(p.category_id)) || null : null,
          expected_account_id: supabaseUuidOrNull(p.expected_account_id),
        },
      });
    }

    const results: Record<string, { pushed: number; skipped: number; errors: string[] }> = {};
    for (const t of SUPABASE_TABLES) results[t] = { pushed: 0, skipped: 0, errors: [] };

    const groupedPlan = new Map<string, Map<string, any[]>>();
    for (const { table, row } of plan) {
      const groups = groupedPlan.get(table) || new Map<string, any[]>();
      const signature = Object.keys(row).sort().join('|');
      const rows = groups.get(signature) || [];
      rows.push(row);
      groups.set(signature, rows);
      groupedPlan.set(table, groups);
    }

    for (const [table, groups] of groupedPlan) {
      for (const rows of groups.values()) {
        try {
          const conflictTarget = table === 'categories' ? '?on_conflict=user_id,name,type' : '';
          const r = await supabaseFetch('POST', `/rest/v1/${table}${conflictTarget}`, rows, {
            Prefer: 'resolution=merge-duplicates,return=minimal',
          });
          if (r.ok) {
            results[table].pushed += rows.length;
          } else {
            const msg = await r.text().catch(() => '');
            results[table].skipped += rows.length;
            if (results[table].errors.length < 5) {
              results[table].errors.push(msg.slice(0, 180));
            }
          }
        } catch (e: any) {
          results[table].skipped += rows.length;
          if (results[table].errors.length < 5) {
            results[table].errors.push(String(e?.message || e).slice(0, 180));
          }
        }
      }
    }

    const counts = await fetchSupabaseCounts();
    return res.json({ success: true, authUser: authUuid, results, counts });
  } catch (e: any) {
    return res.status(502).json({ error: e?.message || 'Falha ao enviar dados ao Supabase.' });
  }
});

// ============================================================================
// HARD RESET / WIPE ALL DATA API (APAGAR GERAL)
// Remove todas as movimentações, contas, contas a pagar, categorias personalizadas
// e vínculos do usuário, deixando o sistema 100% limpo e restaurando categorias padrão.
// ============================================================================

app.post('/api/financial/reset-all', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;

  const countTxs = db.transactions.filter(t => t.user_id === userId).length;
  const countPayables = db.payable_items.filter(p => p.user_id === userId).length;
  const countAccounts = db.financial_accounts.filter(a => a.user_id === userId).length;
  const countCats = db.categories.filter(c => c.user_id === userId).length;
  const countCompras = (db.compras_parceladas || []).filter(c => c.user_id === userId).length;
  const countParcelas = (db.parcelas || []).filter(p => p.user_id === userId).length;

  // 1. Wipe all transactions of this user
  db.transactions = db.transactions.filter(t => t.user_id !== userId);

  // 2. Wipe all payable items of this user
  db.payable_items = db.payable_items.filter(p => p.user_id !== userId);

  // 3. Wipe all installment purchases and installments of this user (prevents reconcile resurrection!)
  db.compras_parceladas = (db.compras_parceladas || []).filter(c => c.user_id !== userId);
  db.parcelas = (db.parcelas || []).filter(p => p.user_id !== userId);

  // 4. Wipe all financial accounts of this user (even if linked to transactions or payables)
  db.financial_accounts = db.financial_accounts.filter(a => a.user_id !== userId);

  // 5. Wipe custom categories and re-seed clean default system categories
  db.categories = db.categories.filter(c => c.user_id !== userId);
  seedDefaultCategoriesForUser(userId);

  // 6. Clean pending WhatsApp actions, agent logs, and WhatsApp message history linked to user
  if (db.pending_actions) {
    db.pending_actions = db.pending_actions.filter(p => p.user_id !== userId);
  }
  if (db.agent_usage) {
    db.agent_usage = db.agent_usage.filter(a => a.user_id !== userId);
  }
  if (db.wa_messages && db.phone_links) {
    const userPhones = new Set(
      db.phone_links.filter(l => l.user_id === userId).map(l => l.phone_e164)
    );
    if (userPhones.size > 0) {
      db.wa_messages = db.wa_messages.filter(m => !userPhones.has(m.phone_e164));
    }
  }

  // 7. Clean category budgets and financial goals
  if (db.category_budgets) {
    db.category_budgets = db.category_budgets.filter(b => b.user_id !== userId);
  }
  if (db.financial_goals) {
    db.financial_goals = db.financial_goals.filter(g => g.user_id !== userId);
  }
  if (db.goal_contributions) {
    db.goal_contributions = db.goal_contributions.filter(c => c.user_id !== userId);
  }

  // Save changes atomically to disk
  saveDatabase(db);

  res.json({
    success: true,
    message: 'Todos os dados foram apagados com sucesso! O sistema foi redefinido para o estado inicial limpo.',
    counts: {
      transactions: countTxs,
      payables: countPayables,
      accounts: countAccounts,
      categories: countCats,
      compras_parceladas: countCompras,
      parcelas: countParcelas,
    },
  });
});

// ============================================================================
// BUDGETS API (ORÇAMENTOS POR CATEGORIA)
// ============================================================================

app.get('/api/financial/budgets', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const month = req.query.month ? Number(req.query.month) : (new Date().getMonth() + 1);
  const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();

  db.category_budgets = db.category_budgets || [];
  let budgets = db.category_budgets.filter(b => b.user_id === userId);
  if (month && year) {
    budgets = budgets.filter(b => b.month === month && b.year === year);
  }

  // Calculate actual realized spent per category for the specified month/year (matches calculateCategoryBudgetStatuses)
  const userTxs = db.transactions.filter(t => {
    if (t.user_id !== userId || t.deleted_at || t.type !== 'despesa' || t.status !== 'realizado') return false;
    const ym = extractYearMonth(t.transaction_date);
    return ym ? ym.year === year && ym.month === month : false;
  });

  const enriched = budgets.map(b => {
    const spentCents = userTxs
      .filter(t => t.category_id === b.category_id)
      .reduce((acc, cur) => acc + ((cur as any).amount_cents ?? Math.round((Number(cur.amount) || 0) * 100)), 0);
    const roundedSpent = Math.round(spentCents) / 100;
    return {
      ...b,
      spent_amount: roundedSpent,
      spent_amount_cents: Math.round(spentCents),
    };
  });

  res.json(enriched);
});

app.post('/api/financial/budgets', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { category_id, month, year, budget_amount, alert_threshold_percentage } = req.body;

  if (!category_id || !month || !year || budget_amount === undefined) {
    return res.status(400).json({ error: 'Categoria, mês, ano e valor do orçamento são obrigatórios.' });
  }

  const numAmount = parseAnyCurrency(budget_amount);
  if (numAmount <= 0) {
    return res.status(400).json({ error: 'O valor do orçamento deve ser maior que zero.' });
  }

  const numMonth = Number(month);
  const numYear = Number(year);
  const threshold = alert_threshold_percentage ? Number(alert_threshold_percentage) : 80;
  const now = new Date().toISOString();

  db.category_budgets = db.category_budgets || [];
  let existing = db.category_budgets.find(b =>
    b.user_id === userId &&
    b.category_id === category_id &&
    b.month === numMonth &&
    b.year === numYear
  );

  if (existing) {
    existing.budget_amount = Math.round(numAmount * 100) / 100;
    existing.budget_amount_cents = Math.round(numAmount * 100);
    existing.alert_threshold_percentage = threshold;
    existing.updated_at = now;
  } else {
    existing = {
      id: crypto.randomUUID(),
      user_id: userId,
      category_id,
      month: numMonth,
      year: numYear,
      budget_amount: Math.round(numAmount * 100) / 100,
      budget_amount_cents: Math.round(numAmount * 100),
      alert_threshold_percentage: threshold,
      created_at: now,
      updated_at: now,
    };
    db.category_budgets.push(existing);
  }

  saveDatabase(db);
  res.json(existing);
});

app.delete('/api/financial/budgets/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.category_budgets = db.category_budgets || [];
  db.category_budgets = db.category_budgets.filter(b => !(b.id === req.params.id && b.user_id === userId));
  saveDatabase(db);
  res.json({ success: true, message: 'Orçamento removido.' });
});

// ============================================================================
// FINANCIAL GOALS API (METAS & COFRINHOS)
// ============================================================================

app.get('/api/financial/goals', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const allGoals = db.financial_goals || [];
  const allContributions = db.goal_contributions || [];

  const goals = allGoals.filter(g => g.user_id === userId);
  const enriched = goals.map(g => {
    const contributions = allContributions
      .filter(c => c.goal_id === g.id && c.user_id === userId)
      .sort((a, b) => b.date.localeCompare(a.date));
    return {
      ...g,
      contributions,
    };
  });

  res.json(enriched);
});

app.post('/api/financial/goals', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { title, description, target_amount, current_amount, deadline, category_id, account_id, color, icon } = req.body;

  if (!title || !target_amount) {
    return res.status(400).json({ error: 'Título e valor alvo da meta são obrigatórios.' });
  }

  const numTarget = parseAnyCurrency(target_amount);
  const numCurrent = parseAnyCurrency(current_amount || 0);

  if (numTarget <= 0) {
    return res.status(400).json({ error: 'O valor alvo deve ser maior que zero.' });
  }

  const now = new Date().toISOString();
  const status = numCurrent >= numTarget ? 'concluida' : 'em_andamento';

  const newGoal = {
    id: crypto.randomUUID(),
    user_id: userId,
    title: title.trim(),
    description: description ? description.trim() : undefined,
    target_amount: Math.round(numTarget * 100) / 100,
    target_amount_cents: Math.round(numTarget * 100),
    current_amount: Math.round(numCurrent * 100) / 100,
    current_amount_cents: Math.round(numCurrent * 100),
    deadline: deadline || undefined,
    category_id: category_id || undefined,
    account_id: account_id || undefined,
    color: color || '#10B981',
    icon: icon || 'target',
    status: status as any,
    created_at: now,
    updated_at: now,
  };

  db.financial_goals = db.financial_goals || [];
  db.financial_goals.push(newGoal);

  // If initial amount > 0, record initial contribution
  if (numCurrent > 0) {
    db.goal_contributions = db.goal_contributions || [];
    db.goal_contributions.push({
      id: crypto.randomUUID(),
      user_id: userId,
      goal_id: newGoal.id,
      type: 'aporte',
      amount: numCurrent,
      amount_cents: Math.round(numCurrent * 100),
      date: now.split('T')[0],
      notes: 'Saldo inicial da meta',
      account_id: account_id || undefined,
      created_at: now,
    });
  }

  saveDatabase(db);
  res.status(201).json(newGoal);
});

app.put('/api/financial/goals/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.financial_goals = db.financial_goals || [];
  const goal = db.financial_goals.find(g => g.id === req.params.id && g.user_id === userId);
  if (!goal) return res.status(404).json({ error: 'Meta financeira não encontrada.' });

  const { title, description, target_amount, current_amount, deadline, category_id, account_id, color, icon, status } = req.body;

  if (title !== undefined) goal.title = title.trim();
  if (description !== undefined) goal.description = description ? description.trim() : undefined;
  if (target_amount !== undefined) {
    const num = parseAnyCurrency(target_amount);
    goal.target_amount = Math.round(num * 100) / 100;
    goal.target_amount_cents = Math.round(num * 100);
  }
  if (current_amount !== undefined) {
    const num = parseAnyCurrency(current_amount);
    goal.current_amount = Math.round(num * 100) / 100;
    goal.current_amount_cents = Math.round(num * 100);
  }
  if (deadline !== undefined) goal.deadline = deadline || undefined;
  if (category_id !== undefined) goal.category_id = category_id || undefined;
  if (account_id !== undefined) goal.account_id = account_id || undefined;
  if (color !== undefined) goal.color = color;
  if (icon !== undefined) goal.icon = icon;
  if (status !== undefined) goal.status = status;

  if (goal.current_amount >= goal.target_amount && goal.status === 'em_andamento') {
    goal.status = 'concluida';
  }

  goal.updated_at = new Date().toISOString();
  saveDatabase(db);
  res.json(goal);
});

app.delete('/api/financial/goals/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const goalId = req.params.id;

  db.financial_goals = db.financial_goals || [];
  db.goal_contributions = db.goal_contributions || [];

  db.financial_goals = db.financial_goals.filter(g => !(g.id === goalId && g.user_id === userId));
  db.goal_contributions = db.goal_contributions.filter(c => !(c.goal_id === goalId && c.user_id === userId));

  saveDatabase(db);
  res.json({ success: true, message: 'Meta financeira e histórico excluídos.' });
});

app.post('/api/financial/goals/:id/contribute', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const goalId = req.params.id;
  const { type, amount, date, notes, account_id } = req.body;

  if (!type || !amount) {
    return res.status(400).json({ error: 'Tipo (aporte ou resgate) e valor são obrigatórios.' });
  }

  const numAmount = parseAnyCurrency(amount);
  if (numAmount <= 0) {
    return res.status(400).json({ error: 'O valor da movimentação deve ser maior que zero.' });
  }

  db.financial_goals = db.financial_goals || [];
  const goal = db.financial_goals.find(g => g.id === goalId && g.user_id === userId);
  if (!goal) return res.status(404).json({ error: 'Meta financeira não encontrada.' });

  const now = new Date().toISOString();
  const txDate = date || now.split('T')[0];

  const contribution = {
    id: crypto.randomUUID(),
    user_id: userId,
    goal_id: goalId,
    type: type === 'resgate' ? 'resgate' as const : 'aporte' as const,
    amount: Math.round(numAmount * 100) / 100,
    amount_cents: Math.round(numAmount * 100),
    date: txDate,
    notes: notes ? notes.trim() : undefined,
    account_id: account_id || undefined,
    created_at: now,
  };

  db.goal_contributions = db.goal_contributions || [];
  db.goal_contributions.push(contribution);

  if (type === 'resgate') {
    goal.current_amount = Math.max(0, Math.round((goal.current_amount - numAmount) * 100) / 100);
    if (goal.status === 'concluida' && goal.current_amount < goal.target_amount) {
      goal.status = 'em_andamento';
    }
  } else {
    goal.current_amount = Math.round((goal.current_amount + numAmount) * 100) / 100;
    if (goal.current_amount >= goal.target_amount) {
      goal.status = 'concluida';
    }
  }
  goal.current_amount_cents = Math.round(goal.current_amount * 100);
  goal.updated_at = now;

  saveDatabase(db);
  res.json({ success: true, goal, contribution });
});

// ============================================================================
// WHATSAPP ASSISTANT (Evolution API + OpenRouter / Local Orchestrator)
// Technical Specification: whatsapp-assistant.md · PRD v2.6
// ============================================================================

const EVOLUTION_API_URL = process.env.EVOLUTION_API_URL || '';
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY || '';
const EVOLUTION_INSTANCE_NAME = process.env.EVOLUTION_INSTANCE_NAME || '';
const WA_WEBHOOK_SECRET = process.env.WA_WEBHOOK_SECRET || 'gestor-wa-secret-2026';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const MODEL_ATENDENTE = process.env.MODEL_ATENDENTE || 'openai/gpt-4o-mini';
const MODEL_ANALISTA = process.env.MODEL_ANALISTA || 'anthropic/claude-3.5-sonnet';

// ----------------------------------------------------------------------------
// SERVER-AUTHORITATIVE TOOLS FOR WHATSAPP AGENTS
// Rule: Injects verified user_id internally; never trusts client/model parameters
// ----------------------------------------------------------------------------

function waToolConsultarSaldo(userId: string, accountNameQuery?: string): string {
  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId && !p.deleted_at);
  const targetMonthRef = new Date().toISOString().slice(0, 7);

  if (userAccounts.length === 0) {
    return 'Você ainda não possui nenhuma conta bancária cadastrada no Gestor Financeiro.';
  }

  const summary = calculateWalletBalancesSummary(userAccounts as any, userTxs as any, targetMonthRef, userParcelas as any);

  if (accountNameQuery) {
    const q = accountNameQuery.toLowerCase().trim();
    const matched = summary.accountBalances.find(item =>
      item.account.name.toLowerCase().includes(q) || q.includes(item.account.name.toLowerCase())
    );
    if (matched) {
      return `💳 *Saldo da conta ${matched.account.name}:* ${formatCurrencyBRL(matched.balance)}`;
    }
  }

  const lines: string[] = ['💰 *Posição Atual das Suas Contas:*'];
  for (const item of summary.accountBalances) {
    lines.push(`• *${item.account.name}:* ${formatCurrencyBRL(item.balance)}`);
  }

  lines.push(`\n*Saldo Consolidado:* ${formatCurrencyBRL(summary.consolidatedBalance)}`);
  if (summary.negativeWalletsCount > 0) {
    lines.push(`• *Carteiras Positivas (${summary.positiveWalletsCount}):* ${formatCurrencyBRL(summary.positiveWalletsTotal)}`);
    lines.push(`• *Carteiras Negativas (${summary.negativeWalletsCount}):* ${formatCurrencyBRL(summary.negativeWalletsSignedTotal)}`);
  }
  return lines.join('\n');
}

function waToolListarMovimentacoes(userId: string, type?: string, month?: number, year?: number, limit = 5): string {
  let list = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);

  if (type === 'receita' || type === 'despesa') {
    list = list.filter(t => t.type === type);
  }

  const targetYear = year || new Date().getFullYear();
  const targetMonth = month || (new Date().getMonth() + 1);

  list = list.filter(t => {
    const ym = extractYearMonth(t.transaction_date);
    return ym ? ym.year === targetYear && ym.month === targetMonth : true;
  });

  list.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
  const slice = list.slice(0, limit);

  if (slice.length === 0) {
    return `Nenhuma movimentação encontrada para o período ${String(targetMonth).padStart(2, '0')}/${targetYear}.`;
  }

  const lines = [`📋 *Últimas Movimentações (${String(targetMonth).padStart(2, '0')}/${targetYear}):*`];
  for (const tx of slice) {
    const sign = tx.type === 'receita' ? '+' : '-';
    const dateFormatted = tx.transaction_date.split('-').reverse().join('/');
    lines.push(`• ${dateFormatted} | ${tx.description}: *${sign} ${formatCurrencyBRL(tx.amount)}*`);
  }

  return lines.join('\n');
}

function waToolListarContasAVencer(userId: string, days = 7): string {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const maxDate = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const maxDateStr = maxDate.toISOString().split('T')[0];

  const pending = db.payable_items.filter(p => {
    return p.user_id === userId &&
      p.status === 'pendente' &&
      !p.deleted_at &&
      p.due_date <= maxDateStr;
  });

  if (pending.length === 0) {
    return `🎉 Ótima notícia! Você não possui nenhuma conta a pagar com vencimento nos próximos ${days} dias.`;
  }

  pending.sort((a, b) => a.due_date.localeCompare(b.due_date));
  let totalPending = 0;
  const lines = [`⏰ *Contas a vencer nos próximos ${days} dias:*`];

  for (const p of pending) {
    totalPending += p.amount;
    const isLate = p.due_date < todayStr;
    const dateFormatted = p.due_date.split('-').reverse().join('/');
    const badge = isLate ? ' ⚠️ (VENCIDA)' : '';
    lines.push(`• ${dateFormatted}: *${p.description}* - ${formatCurrencyBRL(p.amount)}${badge}`);
  }

  lines.push(`\n*Total a pagar no período:* ${formatCurrencyBRL(totalPending)}`);
  return lines.join('\n');
}

function waToolResumoDoMes(userId: string, month?: number, year?: number): string {
  const targetYear = year || new Date().getFullYear();
  const targetMonth = month || (new Date().getMonth() + 1);

  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at);
  const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId && !p.deleted_at);

  const kpis = calculateMonthlyKPIs(userAccounts as any, userTxs as any, userPayables as any, targetMonth, targetYear, undefined, userParcelas as any);
  const monthName = new Date(targetYear, targetMonth - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });

  const resultSign = kpis.monthlyResult >= 0 ? '🟢 Sobra de' : '🔴 Déficit de';

  return `📊 *Resumo Financeiro de ${monthName.toUpperCase()} / ${targetYear}:*

• *Saldo Consolidado:* ${formatCurrencyBRL(kpis.currentTotalBalance)} (Positivas: ${formatCurrencyBRL(kpis.positiveWalletsTotal)} | Negativas: ${formatCurrencyBRL(kpis.negativeWalletsSignedTotal)})
• *Receitas Realizadas:* + ${formatCurrencyBRL(kpis.monthlyRevenue)}
• *Despesas Realizadas:* - ${formatCurrencyBRL(kpis.monthlyExpense)}
• *Resultado do Mês:* ${resultSign} ${formatCurrencyBRL(Math.abs(kpis.monthlyResult))}
• *Obrigações Pendentes:* ${kpis.pendingPayablesCount} (${formatCurrencyBRL(kpis.pendingPayablesTotal)} total · ${formatCurrencyBRL(kpis.pendingObligationsForProjection)} a projetar)
• *Saldo Projetado:* ${formatCurrencyBRL(kpis.projectedBalance)}`;
}

function waToolGastosPorCategoria(userId: string, month?: number, year?: number): string {
  const targetYear = year || new Date().getFullYear();
  const targetMonth = month || (new Date().getMonth() + 1);

  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userCats = db.categories.filter(c => c.user_id === userId || c.is_system);

  const breakdown = calculateCategoryBreakdown(userTxs as any, userCats as any, 'despesa', targetMonth, targetYear);

  if (breakdown.length === 0) {
    return 'Não foram registradas despesas para análise de categorias neste mês.';
  }

  const lines = [`🥧 *Distribuição de Despesas por Categoria:*`];
  for (const item of breakdown.slice(0, 5)) {
    lines.push(`• *${item.categoryName}:* ${formatCurrencyBRL(item.totalAmount)} (${item.percentage}%)`);
  }

  return lines.join('\n');
}

function waToolEvolucaoMensal(userId: string, months = 3): string {
  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at);
  const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId && !p.deleted_at);

  const now = new Date();
  const lines = [`📈 *Evolução Financeira dos Últimos ${months} Meses:*`];

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = d.getMonth() + 1;
    const y = d.getFullYear();
    const monthLabel = d.toLocaleDateString('pt-BR', { month: 'short' });
    const kpis = calculateMonthlyKPIs(userAccounts as any, userTxs as any, userPayables as any, m, y, undefined, userParcelas as any);

    lines.push(`• *${monthLabel}/${y}:* Rec: ${formatCurrencyBRL(kpis.monthlyRevenue)} | Desp: ${formatCurrencyBRL(kpis.monthlyExpense)} | Res: ${formatCurrencyBRL(kpis.monthlyResult)}`);
  }

  return lines.join('\n');
}

// ----------------------------------------------------------------------------
// ORCHESTRATOR & AGENT ENGINE
// Handles prompt routing, tool calling, pending action state machine and confirmations
// ----------------------------------------------------------------------------

async function handleWhatsAppOrchestration(
  userId: string,
  phone_e164: string,
  userMessage: string
): Promise<{ replyText: string; agentUsed: 'atendente' | 'analista'; pendingActionCreated?: any }> {
  const trimmed = userMessage.trim();
  const upper = trimmed.toUpperCase();

  // 1. Resolve Settings
  let settings = db.wa_settings?.find(s => s.user_id === userId);
  if (!settings) {
    settings = {
      user_id: userId,
      allow_write_actions: false, // Default to Phase 1 (read-only)
      daily_message_limit: 100,
      monthly_token_limit: 500000,
      notifications_enabled: true,
    };
    db.wa_settings = db.wa_settings || [];
    db.wa_settings.push(settings);
    saveDatabase(db);
  }

  // 2. Check for Pending Action State Machine (Confirmation: "SIM" / "NÃO")
  db.pending_actions = db.pending_actions || [];
  const activePendingIdx = db.pending_actions.findIndex(
    p => p.user_id === userId && p.status === 'aguardando' && new Date(p.expires_at) > new Date()
  );

  if (activePendingIdx !== -1) {
    const action = db.pending_actions[activePendingIdx];

    // Affirmative confirmation
    if (['SIM', 'S', '1', 'CONFIRMAR', 'CONFIRMO', 'OK', 'YES'].includes(upper)) {
      if (action.action === 'criar_transacao') {
        const payload = action.payload;
        const now = new Date().toISOString();
        const numAmount = Math.abs(Number(payload.amount) || 0);

        const newTx = {
          id: crypto.randomUUID(),
          user_id: userId,
          account_id: payload.account_id,
          category_id: payload.category_id || undefined,
          description: payload.description,
          amount: Math.round(numAmount * 100) / 100,
          amount_cents: Math.round(numAmount * 100),
          type: payload.type as 'receita' | 'despesa',
          transaction_date: payload.transaction_date || now.split('T')[0],
          payment_method: payload.payment_method || 'outro',
          status: 'realizado' as const,
          notes: payload.notes || 'Lançado via WhatsApp com confirmação',
          created_at: now,
          updated_at: now,
        };

        db.transactions.push(newTx);
        action.status = 'confirmada';
        saveDatabase(db);

        const sign = newTx.type === 'receita' ? '+' : '-';
        return {
          replyText: `✅ *Lançamento confirmado com sucesso!*\n\n• *Tipo:* ${newTx.type === 'receita' ? 'Receita' : 'Despesa'}\n• *Descrição:* ${newTx.description}\n• *Valor:* ${sign} ${formatCurrencyBRL(newTx.amount)}\n\nA movimentação já está refletida no seu saldo e relatórios.`,
          agentUsed: 'atendente',
        };
      } else if (action.action === 'liquidar_conta') {
        const payload = action.payload;
        const payable = db.payable_items.find(p => p.id === payload.payable_id && p.user_id === userId && !p.deleted_at);

        if (payable && payable.status !== 'paga') {
          const now = new Date().toISOString();
          const newTxId = crypto.randomUUID();
          payable.status = 'paga';
          payable.transaction_id = newTxId;
          payable.paid_at = now;
          payable.updated_at = now;

          const numAmount = Math.abs(Number(payable.amount) || 0);
          const newTx = {
            id: newTxId,
            user_id: userId,
            account_id: payload.account_id,
            category_id: payable.category_id || undefined,
            description: `Pagamento: ${payable.description}`,
            amount: Math.round(numAmount * 100) / 100,
            amount_cents: Math.round(numAmount * 100),
            type: 'despesa' as const,
            transaction_date: now.split('T')[0],
            payment_method: payload.payment_method || 'pix',
            status: 'realizado' as const,
            notes: `Liquidado via WhatsApp`,
            payable_item_id: payable.id,
            created_at: now,
            updated_at: now,
          };

          db.transactions.push(newTx);
          action.status = 'confirmada';
          saveDatabase(db);

          return {
            replyText: `✅ *Conta liquidada com sucesso!*\n\n• *Conta:* ${payable.description}\n• *Valor pago:* ${formatCurrencyBRL(payable.amount)}\n\nO pagamento foi baixado e o valor debitado da sua conta.`,
            agentUsed: 'atendente',
          };
        }
      }
    } else if (['NÃO', 'NAO', 'N', '2', 'CANCELAR', 'CANCELA', 'NO'].includes(upper)) {
      action.status = 'cancelada';
      saveDatabase(db);
      return {
        replyText: '❌ *Operação cancelada.* Nenhuma alteração foi efetuada em suas contas.',
        agentUsed: 'atendente',
      };
    }
  }

  // 3. Intelligent Intent Routing & Tool Calling Layer
  // Detects financial intents and queries with full Brazilian context
  const norm = trimmed.toLowerCase();

  // Intent A: Saldo
  if (norm.includes('saldo') || norm.includes('quanto tenho') || norm.includes('meu dinheiro') || norm.includes('carteira')) {
    let accountTarget: string | undefined = undefined;
    for (const acc of db.financial_accounts.filter(a => a.user_id === userId)) {
      if (norm.includes(acc.name.toLowerCase())) {
        accountTarget = acc.name;
        break;
      }
    }
    const reply = waToolConsultarSaldo(userId, accountTarget);
    return { replyText: reply, agentUsed: 'atendente' };
  }

  // Intent B: Contas a Pagar / Vencimentos
  if (
    norm.includes('conta') && (norm.includes('vence') || norm.includes('pagar') || norm.includes('vencendo') || norm.includes('pendente')) ||
    norm.includes('o que tenho que pagar') ||
    norm.includes('boletos')
  ) {
    let days = 7;
    if (norm.includes('15 dias')) days = 15;
    if (norm.includes('30 dias') || norm.includes('mes') || norm.includes('mês')) days = 30;
    if (norm.includes('hoje')) days = 0;
    const reply = waToolListarContasAVencer(userId, days);
    return { replyText: reply, agentUsed: 'atendente' };
  }

  // Intent C: Resumo do Mês
  if (norm.includes('resumo') || norm.includes('balanco') || norm.includes('balanço') || norm.includes('como tá o mês') || norm.includes('como ta o mes')) {
    const reply = waToolResumoDoMes(userId);
    return { replyText: reply, agentUsed: 'atendente' };
  }

  // Intent D: Últimas Movimentações / Extrato
  if (norm.includes('extrato') || norm.includes('ultimas') || norm.includes('últimas') || norm.includes('movimentac') || norm.includes('gastos recentes')) {
    const typeFilter = norm.includes('receita') || norm.includes('entrada') ? 'receita' : (norm.includes('despesa') || norm.includes('saida') ? 'despesa' : undefined);
    const reply = waToolListarMovimentacoes(userId, typeFilter);
    return { replyText: reply, agentUsed: 'atendente' };
  }

  // Intent E: Análise de Categorias & Onde mais gastei (Agente Analista)
  if (
    norm.includes('categoria') ||
    norm.includes('onde gastei') ||
    norm.includes('maiores gastos') ||
    norm.includes('onde foi meu dinheiro') ||
    norm.includes('analise') ||
    norm.includes('análise')
  ) {
    const catBreakdown = waToolGastosPorCategoria(userId);
    const topExpenses = waToolMaioresGastos(userId, 3);
    const reply = `🧐 *Análise Financeira (Agente Analista):*\n\n${catBreakdown}\n\n${topExpenses}\n\n💡 *Dica prática:* Acompanhe de perto as categorias de maior peso para identificar oportunidades de economia diária.`;
    return { replyText: reply, agentUsed: 'analista' };
  }

  // Intent F: Evolução Histórica (Agente Analista)
  if (norm.includes('evolucao') || norm.includes('evolução') || norm.includes('historico') || norm.includes('histórico') || norm.includes('meses anteriores')) {
    const reply = waToolEvolucaoMensal(userId, 3);
    return { replyText: reply, agentUsed: 'analista' };
  }

  // Intent H: Orçamentos por Categoria (Agente Analista / Atendente)
  if (norm.includes('orcamento') || norm.includes('orçamento') || norm.includes('limite') || norm.includes('limites de gastos')) {
    const reply = waToolConsultarOrcamentos(userId);
    return { replyText: reply, agentUsed: 'analista' };
  }

  // Intent I: Metas de Economia & Cofrinhos (Agente Analista / Atendente)
  if (norm.includes('meta') || norm.includes('metas') || norm.includes('cofrinho') || norm.includes('cofrinhos') || norm.includes('poupanca') || norm.includes('poupança') || norm.includes('economia')) {
    const reply = waToolConsultarMetas(userId);
    return { replyText: reply, agentUsed: 'analista' };
  }

  // Intent G: Fase 2 (Escrita com Confirmação Explícita) - Proposta de Despesa/Receita
  const isExpenseProposal = (norm.startsWith('gastei') || norm.startsWith('paguei') || norm.includes('lancar despesa') || norm.includes('lançar despesa'));
  const isIncomeProposal = (norm.startsWith('recebi') || norm.includes('lancar receita') || norm.includes('lançar receita'));

  if (isExpenseProposal || isIncomeProposal) {
    if (!settings.allow_write_actions) {
      return {
        replyText: '🔒 *Modo de Escrita Desativado.*\n\nSeu assistente está operando na *Fase 1 (Somente Leitura)* para total segurança. Para permitir lançamentos via WhatsApp, ative a opção "Permitir Lançamento de Movimentações" no painel do aplicativo.',
        agentUsed: 'atendente',
      };
    }

    // Extract amount
    const num = parseAnyCurrency(trimmed);
    if (num <= 0) {
      return {
        replyText: 'Não consegui identificar o valor para o lançamento. Por favor informe o valor de forma clara (ex: "gastei R$ 45,00 no mercado").',
        agentUsed: 'atendente',
      };
    }

    // Extract clean description
    let desc = trimmed
      .replace(/^(gastei|paguei|recebi|lançar despesa|lancar despesa|lançar receita|lancar receita)\s+/i, '')
      .replace(/R\$\s*[\d.,]+/i, '')
      .replace(/\b[\d.,]+\b/, '')
      .replace(/\b(no|na|com|de|em|para)\b/i, '')
      .trim();

    if (!desc) {
      desc = isExpenseProposal ? 'Despesa Avulsa' : 'Receita Avulsa';
    }

    // Resolve default account and category
    const defaultAcc = db.financial_accounts.find(a => a.user_id === userId && a.is_active && !a.deleted_at) || db.financial_accounts[0];
    const txType = isIncomeProposal ? 'receita' : 'despesa';
    const defaultCat = db.categories.find(c => (c.user_id === userId || c.is_system) && c.type === txType);

    const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const actionPayload = {
      description: desc,
      amount: num,
      type: txType,
      account_id: defaultAcc?.id,
      category_id: defaultCat?.id,
      transaction_date: new Date().toISOString().split('T')[0],
      payment_method: 'outro',
    };

    const pendingRecord = {
      id: crypto.randomUUID(),
      user_id: userId,
      phone_e164,
      action: 'criar_transacao' as const,
      payload: actionPayload,
      status: 'aguardando' as const,
      expires_at: expires,
      confirm_token: crypto.randomUUID().slice(0, 8),
      created_at: new Date().toISOString(),
    };

    db.pending_actions.push(pendingRecord);
    saveDatabase(db);

    const sign = txType === 'receita' ? '+' : '-';
    const reply = `⚠️ *Confirmação de Lançamento (Fase 2):*

• *Tipo:* ${txType === 'receita' ? 'Receita' : 'Despesa'}
• *Descrição:* ${desc}
• *Valor:* ${sign} ${formatCurrencyBRL(num)}
• *Conta:* ${defaultAcc?.name || 'Conta Padrão'}

Deseja realmente confirmar este lançamento?
Responda *SIM* para confirmar ou *NÃO* para cancelar.`;

    return { replyText: reply, agentUsed: 'atendente', pendingActionCreated: pendingRecord };
  }

  // Intelligent Dynamic Semantic Routing Layer (Never static, real calculated data)
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at);
  const userCats = db.categories.filter(c => c.user_id === userId || c.is_system);
  const userBudgets = (db.category_budgets || []).filter(b => b.user_id === userId && b.month === currentMonth && b.year === currentYear);
  const userGoals = (db.financial_goals || []).filter(g => g.user_id === userId);
  const userCompras = (db.compras_parceladas || []).filter(c => c.user_id === userId);
  const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId);

  const dynamicContext: DynamicAiContext = {
    userId,
    userName: (db.users.find(u => u.id === userId)?.full_name) || 'Usuário',
    month: currentMonth,
    year: currentYear,
    accounts: userAccounts as any,
    transactions: userTxs as any,
    payables: userPayables as any,
    categories: userCats as any,
    budgets: userBudgets as any,
    goals: userGoals as any,
    comprasParceladas: userCompras as any,
    parcelas: userParcelas as any,
  };

  const dynamicRes = resolveDynamicFinancialQuery(trimmed, dynamicContext);

  if (dynamicRes.actionToExecute) {
    if (!settings.allow_write_actions) {
      return {
        replyText: '🔒 *Modo de Escrita Desativado no WhatsApp.*\n\nSeu assistente está operando na *Fase 1 (Somente Leitura)* para segurança. Para permitir lançamentos via WhatsApp, ative "Permitir Lançamento de Movimentações" no painel do aplicativo.',
        agentUsed: 'atendente',
      };
    }

    if (dynamicRes.actionToExecute.type === 'create_transaction') {
      const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const pendingRecord = {
        id: crypto.randomUUID(),
        user_id: userId,
        phone_e164,
        action: 'criar_transacao' as const,
        payload: dynamicRes.actionToExecute.params,
        status: 'aguardando' as const,
        expires_at: expires,
        confirm_token: crypto.randomUUID().slice(0, 8),
        created_at: new Date().toISOString(),
      };
      db.pending_actions.push(pendingRecord);
      saveDatabase(db);

      const sign = dynamicRes.actionToExecute.params.type === 'receita' ? '+' : '-';
      return {
        replyText: `⚠️ *Confirmação de Lançamento (WhatsApp):*\n\n• *Ação:* ${dynamicRes.actionToExecute.description}\n• *Valor:* ${sign} ${formatCurrencyBRL(dynamicRes.actionToExecute.params.amount)}\n\nDeseja confirmar este lançamento?\nResponda *SIM* para confirmar ou *NÃO* para cancelar.`,
        agentUsed: 'atendente',
        pendingActionCreated: pendingRecord,
      };
    } else if (dynamicRes.actionToExecute.type === 'pay_payable') {
      const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const pendingRecord = {
        id: crypto.randomUUID(),
        user_id: userId,
        phone_e164,
        action: 'liquidar_conta' as const,
        payload: dynamicRes.actionToExecute.params,
        status: 'aguardando' as const,
        expires_at: expires,
        confirm_token: crypto.randomUUID().slice(0, 8),
        created_at: new Date().toISOString(),
      };
      db.pending_actions.push(pendingRecord);
      saveDatabase(db);

      return {
        replyText: `⚠️ *Confirmação de Liquidação (WhatsApp):*\n\n• *Ação:* ${dynamicRes.actionToExecute.description}\n\nDeseja confirmar esta liquidação?\nResponda *SIM* para confirmar ou *NÃO* para cancelar.`,
        agentUsed: 'atendente',
        pendingActionCreated: pendingRecord,
      };
    }
  }

  // If user asked general greeting/help
  if (norm.includes('ajuda') || norm.includes('menu') || norm === 'ola' || norm === 'olá' || norm === 'oi') {
    return {
      replyText: `Olá! Eu sou seu Assistente Financeiro Pessoal no WhatsApp 🤖\n\nEstou 100% integrado aos seus dados reais. Você pode perguntar livremente:\n• *"Qual o saldo da Vitória?"*\n• *"Quanto gastei com saúde este mês?"*\n• *"O que tenho a pagar essa semana?"*\n• *"Quanto falta das compras parceladas?"*\n• *"Gastei 45 no almoço"*\n\nComo posso te ajudar agora?`,
      agentUsed: 'atendente',
    };
  }

  // Return dynamic computed answer
  return {
    replyText: dynamicRes.reply,
    agentUsed: 'analista',
  };
}

function waToolMaioresGastos(userId: string, limit = 5, month?: number, year?: number): string {
  const targetYear = year || new Date().getFullYear();
  const targetMonth = month || (new Date().getMonth() + 1);

  let list = db.transactions.filter(t => {
    if (t.user_id !== userId || t.deleted_at || t.type !== 'despesa') return false;
    const ym = extractYearMonth(t.transaction_date);
    return ym ? ym.year === targetYear && ym.month === targetMonth : true;
  });

  list.sort((a, b) => b.amount - a.amount);
  const slice = list.slice(0, limit);

  if (slice.length === 0) return '';

  const lines = [`💸 *Maiores Despesas do Mês:*`];
  for (const tx of slice) {
    lines.push(`• *${tx.description}:* ${formatCurrencyBRL(tx.amount)}`);
  }
  return lines.join('\n');
}

function waToolConsultarOrcamentos(userId: string, month?: number, year?: number): string {
  const targetYear = year || new Date().getFullYear();
  const targetMonth = month || (new Date().getMonth() + 1);

  db.category_budgets = db.category_budgets || [];
  const budgets = db.category_budgets.filter(b => b.user_id === userId && b.month === targetMonth && b.year === targetYear);

  if (budgets.length === 0) {
    return `🎯 *Orçamentos de Gastos (${String(targetMonth).padStart(2, '0')}/${targetYear}):*\n\nNenhum orçamento configurado para este mês.\n\n💡 Você pode definir limites mensais por categoria diretamente na aba *"Orçamentos & Metas"* do aplicativo!`;
  }

  // Calculate actual spent per category
  const userTxs = db.transactions.filter(t => {
    if (t.user_id !== userId || t.deleted_at || t.type !== 'despesa') return false;
    const ym = extractYearMonth(t.transaction_date);
    return ym ? ym.year === targetYear && ym.month === targetMonth : false;
  });

  const lines = [`🎯 *Acompanhamento de Orçamentos (${String(targetMonth).padStart(2, '0')}/${targetYear}):*\n`];
  let totalBudget = 0;
  let totalSpent = 0;

  for (const b of budgets) {
    const cat = db.categories.find(c => c.id === b.category_id);
    const catName = cat ? cat.name : 'Categoria';
    const spent = userTxs
      .filter(t => t.category_id === b.category_id)
      .reduce((acc, cur) => acc + (cur.amount || 0), 0);
    const budgetVal = b.budget_amount || 0;
    const pct = budgetVal > 0 ? Math.round((spent / budgetVal) * 100) : 0;

    totalBudget += budgetVal;
    totalSpent += spent;

    let statusEmoji = '🟢';
    let statusText = 'Dentro do limite';
    if (pct > 100) {
      statusEmoji = '🔴';
      statusText = 'ESTOURADO';
    } else if (pct >= (b.alert_threshold_percentage || 80)) {
      statusEmoji = '🟡';
      statusText = 'Alerta';
    }

    lines.push(`${statusEmoji} *${catName}*`);
    lines.push(`   Gasto: ${formatCurrencyBRL(spent)} de ${formatCurrencyBRL(budgetVal)} (${pct}% - ${statusText})`);
  }

  const overallPct = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;
  lines.push(`\n📊 *Total Orçado:* ${formatCurrencyBRL(totalBudget)}`);
  lines.push(`💳 *Total Gasto:* ${formatCurrencyBRL(totalSpent)} (${overallPct}% do limite total)`);

  return lines.join('\n');
}

function waToolConsultarMetas(userId: string): string {
  db.financial_goals = db.financial_goals || [];
  const goals = db.financial_goals.filter(g => g.user_id === userId);

  if (goals.length === 0) {
    return `🏆 *Metas Financeiras & Cofrinhos:*\n\nVocê ainda não cadastrou nenhuma meta de economia.\n\n💡 Defina metas de curto e longo prazo (viagem, reserva de emergência, etc.) na aba *"Orçamentos & Metas"* para acompanhar seu progresso!`;
  }

  const lines = [`🏆 *Suas Metas Financeiras & Cofrinhos:*\n`];
  let totalTarget = 0;
  let totalSaved = 0;

  for (const g of goals) {
    const current = g.current_amount || 0;
    const target = g.target_amount || 1;
    const pct = Math.min(100, Math.round((current / target) * 100));

    totalTarget += target;
    totalSaved += current;

    let statusEmoji = '🎯';
    if (g.status === 'concluida' || pct >= 100) {
      statusEmoji = '🎉';
    } else if (g.status === 'pausada') {
      statusEmoji = '⏸️';
    }

    lines.push(`${statusEmoji} *${g.title}*`);
    lines.push(`   Acumulado: ${formatCurrencyBRL(current)} de ${formatCurrencyBRL(target)} (*${pct}%*)`);

    if (g.deadline) {
      lines.push(`   Prazo final: ${g.deadline}`);
    }
    if (pct < 100) {
      const remaining = target - current;
      lines.push(`   Faltam: ${formatCurrencyBRL(remaining)}`);
    } else {
      lines.push(`   ✅ *Meta Atingida! Parabéns!*`);
    }
    lines.push('');
  }

  const overallPct = totalTarget > 0 ? Math.round((totalSaved / totalTarget) * 100) : 0;
  lines.push(`💰 *Total Poupado em Metas:* ${formatCurrencyBRL(totalSaved)} de ${formatCurrencyBRL(totalTarget)} (${overallPct}%)`);

  return lines.join('\n');
}

// ----------------------------------------------------------------------------
// DISPATCH MESSAGE VIA EVOLUTION API (OUTBOUND)
// ----------------------------------------------------------------------------

async function sendEvolutionWhatsAppMessage(phone_e164: string, text: string): Promise<boolean> {
  if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !EVOLUTION_INSTANCE_NAME) {
    // Evolution API not configured in environment, logged cleanly
    return false;
  }

  try {
    const cleanNumber = phone_e164.replace(/[^\d]/g, '');
    const url = `${EVOLUTION_API_URL.replace(/\/$/, '')}/message/sendText/${EVOLUTION_INSTANCE_NAME}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': EVOLUTION_API_KEY,
      },
      body: JSON.stringify({
        number: cleanNumber,
        options: { delay: 1000, presence: 'composing' },
        textMessage: { text },
      }),
    });

    return res.ok;
  } catch (err) {
    console.error('Error dispatching message to Evolution API:', err);
    return false;
  }
}

// ----------------------------------------------------------------------------
// API ENDPOINTS FOR WHATSAPP ASSISTANT
// ----------------------------------------------------------------------------

// 1. Get WhatsApp Settings & Linked Phone Status
app.get('/api/wa/settings', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.wa_settings = db.wa_settings || [];
  db.phone_links = db.phone_links || [];

  let settings = db.wa_settings.find(s => s.user_id === userId);
  if (!settings) {
    settings = {
      user_id: userId,
      allow_write_actions: false,
      daily_message_limit: 100,
      monthly_token_limit: 500000,
      notifications_enabled: true,
    };
    db.wa_settings.push(settings);
    saveDatabase(db);
  }

  const link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);

  res.json({
    ...settings,
    active_phone: link?.phone_e164 || null,
    is_verified: Boolean(link?.verified_at),
    verified_at: link?.verified_at || null,
  });
});

// 2. Update WhatsApp Settings
app.put('/api/wa/settings', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.wa_settings = db.wa_settings || [];

  let settings = db.wa_settings.find(s => s.user_id === userId);
  if (!settings) {
    settings = {
      user_id: userId,
      allow_write_actions: false,
      daily_message_limit: 100,
      monthly_token_limit: 500000,
      notifications_enabled: true,
    };
    db.wa_settings.push(settings);
  }

  const { allow_write_actions, daily_message_limit, monthly_token_limit, notifications_enabled } = req.body;
  if (allow_write_actions !== undefined) settings.allow_write_actions = Boolean(allow_write_actions);
  if (daily_message_limit !== undefined) settings.daily_message_limit = Number(daily_message_limit);
  if (monthly_token_limit !== undefined) settings.monthly_token_limit = Number(monthly_token_limit);
  if (notifications_enabled !== undefined) settings.notifications_enabled = Boolean(notifications_enabled);

  saveDatabase(db);
  res.json(settings);
});

// 3. Request Phone Link (Sends 6-digit verification code)
app.post('/api/wa/link/request', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { phone_e164 } = req.body;

  if (!phone_e164 || typeof phone_e164 !== 'string') {
    return res.status(400).json({ error: 'Número de telefone é obrigatório.' });
  }

  // Format and validate e164 (+5511999998888)
  const cleanPhone = phone_e164.trim().replace(/[^\d+]/g, '');
  const normalizedPhone = cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`;

  if (normalizedPhone.length < 10) {
    return res.status(400).json({ error: 'Número de telefone inválido. Informe o código do país e DDD (ex: +55 11 99999-8888).' });
  }

  // Generate 6-digit numeric verification code
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes

  db.phone_links = db.phone_links || [];
  let link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);

  const now = new Date().toISOString();
  if (link) {
    link.phone_e164 = normalizedPhone;
    link.code_hash = codeHash;
    link.code_expires_at = expiresAt;
    link.attempts = 0;
    link.updated_at = now;
  } else {
    link = {
      id: crypto.randomUUID(),
      user_id: userId,
      phone_e164: normalizedPhone,
      verified_at: null,
      code_hash: codeHash,
      code_expires_at: expiresAt,
      attempts: 0,
      created_at: now,
      updated_at: now,
    };
    db.phone_links.push(link);
  }

  saveDatabase(db);

  // If Evolution API is configured, attempt sending WhatsApp verification message
  sendEvolutionWhatsAppMessage(
    normalizedPhone,
    `🔐 *Gestor Financeiro Pessoal*\n\nSeu código de confirmação para vincular o WhatsApp é: *${code}*\n\nEste código é válido por 10 minutos. Nunca o compartilhe com terceiros.`
  );

  res.json({
    success: true,
    message: `Código de verificação enviado para ${normalizedPhone}.`,
    phone_e164: normalizedPhone,
    // Return code in dev/test mode to allow immediate frictionless confirmation
    code_dev: code,
  });
});

// 4. Confirm Phone Link with 6-digit Code
app.post('/api/wa/link/confirm', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { code } = req.body;

  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Código de verificação é obrigatório.' });
  }

  db.phone_links = db.phone_links || [];
  const link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);

  if (!link || !link.code_hash) {
    return res.status(400).json({ error: 'Nenhum pedido de vínculo pendente para este usuário. Solicite um novo código.' });
  }

  if (link.code_expires_at && new Date(link.code_expires_at) < new Date()) {
    return res.status(400).json({ error: 'Este código expirou (validade de 10 minutos). Solicite um novo código.' });
  }

  if (link.attempts >= 5) {
    return res.status(400).json({ error: 'Limite de tentativas excedido. Solicite um novo código.' });
  }

  const incomingHash = crypto.createHash('sha256').update(code.trim()).digest('hex');
  if (incomingHash !== link.code_hash) {
    link.attempts += 1;
    saveDatabase(db);
    return res.status(400).json({ error: `Código incorreto. Tentativa ${link.attempts} de 5.` });
  }

  // Code verified successfully
  const now = new Date().toISOString();
  link.verified_at = now;
  link.code_hash = undefined;
  link.code_expires_at = undefined;
  link.updated_at = now;

  saveDatabase(db);

  sendEvolutionWhatsAppMessage(
    link.phone_e164,
    `🎉 *Vínculo Concluído com Sucesso!*\n\nSeu WhatsApp foi vinculado à sua conta do Gestor Financeiro. Você já pode consultar saldos, vencimentos e resumos diretamente por aqui.`
  );

  res.json({
    success: true,
    message: 'Telefone verificado e vinculado com sucesso!',
    phone_e164: link.phone_e164,
    verified_at: link.verified_at,
  });
});

// 5. Delete Phone Link
app.delete('/api/wa/link', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.phone_links = db.phone_links || [];
  const link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);

  if (link) {
    link.deleted_at = new Date().toISOString();
    link.verified_at = null;
    saveDatabase(db);
  }

  res.json({ success: true, message: 'Vínculo do telefone removido.' });
});

// 6. Webhook for Evolution API Events
app.post('/api/wa/webhook', async (req, res) => {
  // Validate Shared Secret Header or Query
  const secretHeader = req.headers['x-wa-secret'];
  const secretQuery = req.query.secret;
  if (secretHeader !== WA_WEBHOOK_SECRET && secretQuery !== WA_WEBHOOK_SECRET) {
    return res.status(401).json({ error: 'Acesso não autorizado: segredo do webhook inválido.' });
  }

  const payload = req.body;
  const event = payload?.event || payload?.type;

  // We are interested in incoming text messages
  if (event !== 'messages.upsert' && event !== 'message' && !payload?.data?.message) {
    return res.json({ status: 'ignored_event' });
  }

  const messageData = payload?.data || payload;
  const key = messageData?.key || {};

  // Ignore outbound messages sent by bot or group messages
  if (key.fromMe) {
    return res.json({ status: 'ignored_outbound' });
  }
  const remoteJid = key.remoteJid || '';
  if (remoteJid.includes('@g.us')) {
    return res.json({ status: 'ignored_group' });
  }

  // Idempotency: Check provider_message_id
  const providerMessageId = key.id || crypto.randomUUID();
  db.wa_messages = db.wa_messages || [];
  const alreadyProcessed = db.wa_messages.some(m => m.provider_message_id === providerMessageId);
  if (alreadyProcessed) {
    return res.json({ status: 'idempotent_duplicate' });
  }

  // Extract clean text
  const messageContent = messageData.message || {};
  const text = messageContent.conversation ||
    messageContent.extendedTextMessage?.text ||
    messageContent.imageMessage?.caption ||
    '';

  const cleanPhone = remoteJid.replace('@s.whatsapp.net', '').replace(/[^\d+]/g, '');
  const phone_e164 = cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`;

  // Log incoming message
  db.wa_messages.push({
    id: crypto.randomUUID(),
    provider_message_id: providerMessageId,
    phone_e164,
    direction: 'inbound',
    text,
    received_at: new Date().toISOString(),
    status: 'processed',
  });
  saveDatabase(db);

  if (!text.trim()) {
    return res.json({ status: 'empty_text' });
  }

  // Find linked user for this phone
  db.phone_links = db.phone_links || [];
  const link = db.phone_links.find(p => p.phone_e164 === phone_e164 && p.verified_at != null && !p.deleted_at);

  if (!link) {
    // Unlinked sender: respond with guidance and NO financial data
    await sendEvolutionWhatsAppMessage(
      phone_e164,
      'Olá! Este número de WhatsApp ainda não está vinculado a uma conta do *Gestor Financeiro Pessoal*.\n\nAcesse o aplicativo web, abra o menu *Assistente WhatsApp*, informe seu número e confirme o código para começar a consultar seus saldos e despesas.'
    );
    return res.json({ status: 'unlinked_user_notified' });
  }

  // Execute Orchestrator for linked user
  const result = await handleWhatsAppOrchestration(link.user_id, phone_e164, text);

  // Send reply via Evolution API
  await sendEvolutionWhatsAppMessage(phone_e164, result.replyText);

  res.json({
    status: 'processed',
    agent: result.agentUsed,
    reply: result.replyText,
  });
});

// 7. Interactive Simulator Endpoint for Web UI Testing
app.post('/api/wa/simulate', authMiddleware, async (req, res) => {
  const userId = (req as any).user.id;
  const { text } = req.body;

  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'Texto da mensagem é obrigatório.' });
  }

  db.phone_links = db.phone_links || [];
  const link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);
  const userPhone = link?.phone_e164 || '+5511999998888';

  const result = await handleWhatsAppOrchestration(userId, userPhone, text.trim());

  res.json({
    success: true,
    reply: result.replyText,
    agent: result.agentUsed,
    pendingAction: result.pendingActionCreated || null,
    timestamp: new Date().toISOString(),
  });
});

// ----------------------------------------------------------------------------
// WHATSAPP QR CODE & INSTANCE CONNECTION (Evolution API + Baileys Pairing)
// ----------------------------------------------------------------------------

function getEffectiveEvolutionConfig() {
  const evolutionUrl = db.wa_instance?.evolutionUrl || process.env.EVOLUTION_API_URL || '';
  const apiKey = db.wa_instance?.evolutionApiKey || process.env.EVOLUTION_API_KEY || '';
  const instanceName = db.wa_instance?.instanceName || process.env.EVOLUTION_INSTANCE_NAME || 'gestor-financeiro';
  return {
    evolutionUrl: evolutionUrl.replace(/\/$/, ''),
    apiKey,
    instanceName,
    isConfigured: Boolean(evolutionUrl && apiKey),
  };
}

// 8. Get WhatsApp Instance Status
app.get('/api/wa/instance/status', authMiddleware, async (req, res) => {
  const config = getEffectiveEvolutionConfig();
  db.wa_instance = db.wa_instance || {
    instanceName: config.instanceName,
    state: 'close',
    qrcode: null,
    pairingCode: null,
    profileName: null,
    phone: null,
    battery: null,
    connectedAt: null,
    updatedAt: new Date().toISOString(),
  };

  if (config.isConfigured) {
    try {
      const stateRes = await fetch(`${config.evolutionUrl}/instance/connectionState/${config.instanceName}`, {
        headers: { 'apikey': config.apiKey },
      });
      if (stateRes.ok) {
        const stateData = await stateRes.json();
        const liveState = stateData?.instance?.state || stateData?.state;
        if (liveState === 'open') {
          db.wa_instance.state = 'open';
          db.wa_instance.qrcode = null;
          db.wa_instance.pairingCode = null;
          if (!db.wa_instance.connectedAt) {
            db.wa_instance.connectedAt = new Date().toISOString();
          }
        } else if (liveState === 'close') {
          db.wa_instance.state = 'close';
        } else if (liveState === 'connecting') {
          db.wa_instance.state = 'connecting';
        }
        db.wa_instance.updatedAt = new Date().toISOString();
        saveDatabase(db);
      }
    } catch {
      // Ignored
    }
  }

  res.json({
    instanceName: db.wa_instance.instanceName,
    state: db.wa_instance.state,
    qrcode: db.wa_instance.qrcode,
    pairingCode: db.wa_instance.pairingCode,
    profileName: db.wa_instance.profileName,
    profilePictureUrl: db.wa_instance.profilePictureUrl,
    phone: db.wa_instance.phone,
    battery: db.wa_instance.battery,
    connectedAt: db.wa_instance.connectedAt,
    isLiveEvolution: config.isConfigured,
    evolutionUrl: config.evolutionUrl || undefined,
    updatedAt: db.wa_instance.updatedAt,
  });
});

// 9. Generate Connection QR Code / Start Pairing
app.post('/api/wa/instance/connect', authMiddleware, async (req, res) => {
  const config = getEffectiveEvolutionConfig();
  db.wa_instance = db.wa_instance || {
    instanceName: config.instanceName,
    state: 'close',
    qrcode: null,
    pairingCode: null,
    profileName: null,
    phone: null,
    battery: null,
    connectedAt: null,
    updatedAt: new Date().toISOString(),
  };

  let qrcodeDataUrl: string | null = null;
  let pairingCode: string | null = null;
  let providerState: 'connecting' | 'open' = 'connecting';

  if (config.isConfigured) {
    try {
      const connectRes = await fetch(`${config.evolutionUrl}/instance/connect/${config.instanceName}`, {
        headers: { 'apikey': config.apiKey },
      });
      if (connectRes.ok) {
        const connectData = await connectRes.json();
        if (connectData?.base64) {
          qrcodeDataUrl = connectData.base64.startsWith('data:') ? connectData.base64 : `data:image/png;base64,${connectData.base64}`;
        } else if (connectData?.code) {
          qrcodeDataUrl = await QRCode.toDataURL(connectData.code, {
            width: 320,
            margin: 2,
            color: { dark: '#0F172A', light: '#FFFFFF' }
          });
        }
        if (connectData?.pairingCode) {
          pairingCode = connectData.pairingCode;
        }
        if (connectData?.instance?.state === 'open') {
          providerState = 'open';
        }
      }
    } catch (err) {
      console.error('Evolution connect error, fallback to built-in generator:', err);
    }
  }

  if (!qrcodeDataUrl) {
    const randomKey = crypto.randomBytes(32).toString('base64');
    const clientToken = crypto.randomBytes(32).toString('base64');
    const serverRef = crypto.randomBytes(32).toString('base64');
    const rawQrCode = `2@${randomKey},${clientToken},${serverRef}`;

    qrcodeDataUrl = await QRCode.toDataURL(rawQrCode, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF'
      }
    });

    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let codeStr = '';
    for (let i = 0; i < 8; i++) {
      if (i === 4) codeStr += '-';
      codeStr += chars[Math.floor(Math.random() * chars.length)];
    }
    pairingCode = codeStr;
  }

  db.wa_instance.state = providerState;
  db.wa_instance.qrcode = qrcodeDataUrl;
  db.wa_instance.pairingCode = pairingCode;
  db.wa_instance.updatedAt = new Date().toISOString();
  saveDatabase(db);

  res.json({
    success: true,
    instanceName: db.wa_instance.instanceName,
    state: db.wa_instance.state,
    qrcode: db.wa_instance.qrcode,
    pairingCode: db.wa_instance.pairingCode,
    isLiveEvolution: config.isConfigured,
    updatedAt: db.wa_instance.updatedAt,
  });
});

// 10. Disconnect / Logout WhatsApp Instance
app.post('/api/wa/instance/disconnect', authMiddleware, async (req, res) => {
  const config = getEffectiveEvolutionConfig();
  if (config.isConfigured) {
    try {
      await fetch(`${config.evolutionUrl}/instance/logout/${config.instanceName}`, {
        method: 'DELETE',
        headers: { 'apikey': config.apiKey },
      });
    } catch {
      // Ignored
    }
  }

  db.wa_instance = {
    instanceName: config.instanceName,
    state: 'close',
    qrcode: null,
    pairingCode: null,
    profileName: null,
    phone: null,
    battery: null,
    connectedAt: null,
    updatedAt: new Date().toISOString(),
    evolutionUrl: db.wa_instance?.evolutionUrl,
    evolutionApiKey: db.wa_instance?.evolutionApiKey,
  };
  saveDatabase(db);

  res.json({ success: true, message: 'WhatsApp desconectado com sucesso.' });
});

// 11. Simulate Scan for Development / Instant Verification
app.post('/api/wa/instance/simulate-scan', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { phone, profileName } = req.body;

  const rawPhone = phone || '+5511998765432';
  const cleanPhone = rawPhone.replace(/[^\d+]/g, '');
  const normalizedPhone = cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`;
  const now = new Date().toISOString();

  const instance = db.wa_instance || {
    instanceName: 'gestor-financeiro',
    state: 'close' as const,
    qrcode: null,
    pairingCode: null,
    updatedAt: now,
  };
  instance.state = 'open';
  instance.qrcode = null;
  instance.pairingCode = null;
  instance.phone = normalizedPhone;
  instance.profileName = profileName || 'Henrique Rodrigues';
  instance.battery = 88;
  instance.connectedAt = now;
  instance.updatedAt = now;
  db.wa_instance = instance;

  db.phone_links = db.phone_links || [];
  let link = db.phone_links.find(p => p.user_id === userId && !p.deleted_at);
  if (link) {
    link.phone_e164 = normalizedPhone;
    link.verified_at = now;
    link.updated_at = now;
  } else {
    db.phone_links.push({
      id: crypto.randomUUID(),
      user_id: userId,
      phone_e164: normalizedPhone,
      verified_at: now,
      attempts: 0,
      created_at: now,
      updated_at: now,
    });
  }

  saveDatabase(db);

  res.json({
    success: true,
    message: 'QR Code lido com sucesso! WhatsApp conectado.',
    instance: db.wa_instance,
  });
});

// 12. Send Test Welcome Message to Connected Device
app.post('/api/wa/instance/test-message', authMiddleware, async (req, res) => {
  const phone = req.body.phone || db.wa_instance?.phone;
  if (!phone) {
    return res.status(400).json({ error: 'Nenhum número de WhatsApp conectado para testar.' });
  }

  const welcomeText = `🚀 *Gestor Financeiro Pessoal - WhatsApp Conectado!*\n\nSeu WhatsApp foi pareado com sucesso via QR Code. O assistente com inteligência artificial está pronto para responder suas dúvidas sobre saldos, contas a pagar e controle de despesas.\n\nEnvie *"Qual é meu saldo?"* para começar!`;

  const dispatched = await sendEvolutionWhatsAppMessage(phone, welcomeText);

  db.wa_messages = db.wa_messages || [];
  db.wa_messages.push({
    id: crypto.randomUUID(),
    provider_message_id: crypto.randomUUID(),
    phone_e164: phone,
    direction: 'outbound',
    text: welcomeText,
    received_at: new Date().toISOString(),
    status: 'processed',
  });
  saveDatabase(db);

  res.json({
    success: true,
    message: dispatched
      ? 'Mensagem enviada com sucesso para o seu WhatsApp!'
      : 'Mensagem de teste registrada e simulada com sucesso!',
  });
});

// 13. Save Custom Evolution API Config
app.post('/api/wa/instance/config', authMiddleware, (req, res) => {
  const { evolutionUrl, apiKey, instanceName } = req.body;
  const instance = db.wa_instance || {
    instanceName: 'gestor-financeiro',
    state: 'close' as const,
    qrcode: null,
    pairingCode: null,
    updatedAt: new Date().toISOString(),
  };

  if (evolutionUrl !== undefined) instance.evolutionUrl = evolutionUrl.trim();
  if (apiKey !== undefined) instance.evolutionApiKey = apiKey.trim();
  if (instanceName !== undefined && instanceName.trim()) instance.instanceName = instanceName.trim();
  instance.updatedAt = new Date().toISOString();
  db.wa_instance = instance;

  saveDatabase(db);
  res.json({ success: true, message: 'Configurações da Evolution API salvas.' });
});

// ============================================================================
// GEMINI AI ASSISTANT API (Google Gen AI SDK v2 - Server-side Contextual Chat)
// ============================================================================

app.post('/api/gemini/chat', authMiddleware, async (req, res) => {
  const userId = (req as any).user.id;
  const user = (req as any).user;
  const { messages, model, period, confirmed, pendingActions: clientPendingActions } = req.body;

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'Lista de mensagens inválida ou vazia.' });
  }

  // Allowed models per official guidelines
  const allowedModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  const requestedModel = model === 'gemini-3.8-flash' ? 'gemini-4-hydrogen' : model;
  const chosenModel = (requestedModel && allowedModels.includes(requestedModel)) ? requestedModel : 'gemini-4-hydrogen';

  const now = new Date();
  const currentMonth = period?.month || (now.getMonth() + 1);
  const currentYear = period?.year || now.getFullYear();

  // ---------------------------------------------------------------------------
  // FASE 2 - CONFIRMACAO EXPLICITA DO USUARIO: unico caminho que grava.
  // O cliente devolve as propostas que o usuario viu na tela; nada e executado
  // sem esse confirmed=true com as propostas correspondentes.
  // ---------------------------------------------------------------------------
  if (confirmed === true) {
    const rawList = Array.isArray(clientPendingActions) ? clientPendingActions.slice(0, 20) : [];
    if (rawList.length === 0) {
      return res.status(400).json({ error: 'Nenhuma acao pendente de confirmacao.' });
    }

    const normalized: GeminiPendingAction[] = [];
    const errors: string[] = [];
    for (const raw of rawList) {
      try {
        normalized.push(buildPendingAction(raw?.name, raw?.args));
      } catch (e: any) {
        errors.push(`Acao invalida ignorada: ${e.message}`);
      }
    }

    const { executed, errors: execErrors } = executeConfirmedActions(
      normalized,
      db,
      userId,
      { month: currentMonth, year: currentYear },
      saveDatabase
    );
    errors.push(...execErrors);

    for (const item of executed) {
      if (item.name === 'criar_transacao') {
        dispatchDeskcommOutbound(userId, 'transaction.created', item.args);
      } else if (item.name === 'liquidar_conta_pagar') {
        dispatchDeskcommOutbound(userId, 'transaction.paid', item.args);
      }
    }

    const linhas = executed.map(e => `• **${e.action.title}** — ${e.action.description}`);
    let reply = executed.length > 0
      ? `✅ **Confirmado! ${executed.length} ação(ões) gravada(s):**\n\n${linhas.join('\n')}`
      : '⚠️ **Nenhuma ação foi gravada.**';
    if (errors.length > 0) {
      reply += `\n\n⚠️ Pendências: ${errors.join(' · ')}`;
    }

    return res.json({
      success: true,
      reply,
      modelUsed: 'confirmacao-manual',
      actionsExecuted: executed.map(e => e.action),
      pendingActions: [],
      errors: errors.length > 0 ? errors : undefined,
    });
  }

  // 1. Gather live authoritative user financial data
  const userAccounts = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
  const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
  const userPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at);
  const userCats = db.categories.filter(c => c.user_id === userId || c.is_system);
  const userBudgets = (db.category_budgets || []).filter(b => b.user_id === userId && b.month === currentMonth && b.year === currentYear);
  const userGoals = (db.financial_goals || []).filter(g => g.user_id === userId);
  const userCompras = (db.compras_parceladas || []).filter(c => c.user_id === userId);
  const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId);

  // Balances (via single centralized engine)
  const targetMonthRef = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
  const walletSummary = calculateWalletBalancesSummary(userAccounts as any, userTxs as any, targetMonthRef, userParcelas as any);
  const accountsSummary = walletSummary.accountBalances.map(item =>
    `• Conta "${item.account.name}" (${item.account.account_type}): ${formatCurrencyBRL(item.balance)} (Saldo Inicial: ${formatCurrencyBRL(item.account.initial_balance)})`
  ).join('\n');
  const totalConsolidatedBalance = walletSummary.consolidatedBalance;

  // KPIs
  const kpis = calculateMonthlyKPIs(userAccounts as any, userTxs as any, userPayables as any, currentMonth, currentYear, undefined, userParcelas as any);
  const monthName = new Date(currentYear, currentMonth - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });

  // Expenses Breakdown
  const expenseBreakdown = calculateCategoryBreakdown(userTxs as any, userCats as any, 'despesa', currentMonth, currentYear);
  const breakdownSummary = expenseBreakdown.length > 0
    ? expenseBreakdown.map(b => `• ${b.categoryName}: ${formatCurrencyBRL(b.totalAmount)} (${b.percentage}%)`).join('\n')
    : 'Nenhum gasto categorizado no mês.';

  // Budgets Summary
  const budgetsSummary = userBudgets.length > 0
    ? userBudgets.map(b => {
        const cat = userCats.find(c => c.id === b.category_id);
        const catName = cat ? cat.name : 'Categoria';
        const spent = expenseBreakdown.find(item => item.categoryId === b.category_id)?.totalAmount || 0;
        const pct = b.budget_amount > 0 ? Math.round((spent / b.budget_amount) * 100) : 0;
        const status = pct >= 100 ? '🚨 ESTOURADO' : pct >= (b.alert_threshold_percentage || 80) ? '⚠️ ALERTA' : '✅ NORMAL';
        return `• ${catName}: Limite ${formatCurrencyBRL(b.budget_amount)} | Gasto ${formatCurrencyBRL(spent)} (${pct}%) [${status}]`;
      }).join('\n')
    : 'Nenhum orçamento configurado para este mês.';

  // Upcoming Payables
  const todayStr = now.toISOString().split('T')[0];
  const pendingPayables = userPayables.filter(p => p.status === 'pendente');
  pendingPayables.sort((a, b) => a.due_date.localeCompare(b.due_date));
  const payablesSummary = pendingPayables.length > 0
    ? pendingPayables.slice(0, 8).map(p => {
        const isLate = p.due_date < todayStr;
        return `• ${p.due_date} | ${p.description}: ${formatCurrencyBRL(p.amount)}${isLate ? ' ⚠️ VENCIDA!' : ''}`;
      }).join('\n')
    : 'Nenhuma conta a pagar pendente no momento.';

  // Goals
  const goalsSummary = userGoals.length > 0
    ? userGoals.map(g => {
        const pct = g.target_amount > 0 ? Math.round((g.current_amount / g.target_amount) * 100) : 0;
        return `• ${g.title}: ${formatCurrencyBRL(g.current_amount)} de ${formatCurrencyBRL(g.target_amount)} (${pct}%) [${g.status}]`;
      }).join('\n')
    : 'Nenhuma meta financeira cadastrada.';

  // Recent Transactions
  const sortedTxs = [...userTxs].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at));
  const recentTxsSummary = sortedTxs.slice(0, 10).map(t => {
    const sign = t.type === 'receita' ? '+' : '-';
    return `• ${t.transaction_date} | ${t.description}: ${sign} ${formatCurrencyBRL(t.amount)} (${t.status})`;
  }).join('\n');

  // Installment Purchases
  const comprasSummary = userCompras.length > 0
    ? userCompras.map(c => {
        const parcs = userParcelas.filter(p => p.compra_id === c.id);
        const pagas = parcs.filter(p => p.status === 'paga' || p.status === 'quitada').length;
        const pendentes = parcs.filter(p => p.status === 'pendente').length;
        return `• ${c.descricao}: Total ${formatCurrencyBRL(c.valor_total)} em ${c.qtd_parcelas}x (${pagas} pagas, ${pendentes} pendentes)`;
      }).join('\n')
    : 'Nenhuma compra parcelada registrada.';

  // Account and Category Quick References for Smart Questions
  const userAccountOptions = userAccounts.map(a => `"${a.name}"`).join(', ');
  const userCategoryOptions = userCats.map(c => `"${c.name}"`).join(', ');
  const userPendingPayableOptions = pendingPayables.map(p => `"${p.description}" (${formatCurrencyBRL(p.amount)}, vence ${p.due_date})`).join('; ');

  const systemInstruction = `Você é o Consultor Financeiro Pessoal Inteligente do Gestor Financeiro Pessoal, um especialista sênior em finanças pessoais, economia doméstica, planejamento orçamentário e gestão patrimonial.
Você está conversando diretamente com o usuário ${user.full_name || 'Usuário'} (${user.email}).

DADOS FINANCEIROS EM TEMPO REAL DO USUÁRIO (BASE REAL):
Período Analisado Atualmente: ${monthName} de ${currentYear}
Data Atual: ${todayStr}

1. POSIÇÃO DE SALDOS E CONTAS ATIVAS:
${accountsSummary || 'Nenhuma conta cadastrada.'}
-> SALDO CONSOLIDADO (ATIVAS): ${formatCurrencyBRL(totalConsolidatedBalance)} (Positivas: ${formatCurrencyBRL(kpis.positiveWalletsTotal)} | Negativas: ${formatCurrencyBRL(kpis.negativeWalletsSignedTotal)})
Contas Disponíveis: ${userAccountOptions || 'Nenhuma'}

2. INDICADORES DO MÊS (${monthName.toUpperCase()} / ${currentYear}):
• Receitas Realizadas: + ${formatCurrencyBRL(kpis.monthlyRevenue)}
• Despesas Realizadas: - ${formatCurrencyBRL(kpis.monthlyExpense)}
• Resultado do Mês: ${kpis.monthlyResult >= 0 ? 'SUPERÁVIT (Sobra)' : 'DÉFICIT (Prejuízo)'} de ${formatCurrencyBRL(Math.abs(kpis.monthlyResult))}
• Obrigações Pendentes: ${kpis.pendingPayablesCount} contas somando ${formatCurrencyBRL(kpis.pendingPayablesTotal)} (${formatCurrencyBRL(kpis.obligationsAlreadyInMonthBalance)} já no saldo do mês · ${formatCurrencyBRL(kpis.pendingObligationsForProjection)} a projetar)
• Saldo Projetado Pós-Obrigações: ${formatCurrencyBRL(kpis.projectedBalance)}

3. DISTRIBUIÇÃO DE DESPESAS POR CATEGORIA:
${breakdownSummary}
Categorias Cadastradas: ${userCategoryOptions || 'Padrão'}

4. LIMITES DE ORÇAMENTOS POR CATEGORIA (Mês Atual):
${budgetsSummary}

5. PRÓXIMAS CONTAS A PAGAR:
${payablesSummary}
Obrigações Pendentes Detalhadas: ${userPendingPayableOptions || 'Nenhuma conta pendente'}

6. METAS FINANCEIRAS / COFRINHOS:
${goalsSummary}

7. COMPRAS PARCELADAS ATIVAS:
${comprasSummary}

8. ÚLTIMAS TRANSAÇÕES REGISTRADAS:
${recentTxsSummary || 'Nenhuma transação recente.'}

=============================================================================
CRÍTICO - DIRETRIZES DE CONFIRMAÇÃO OBRIGATÓRIA, ZERO DADOS FICTÍCIOS E PERGUNTAS NECESSÁRIAS:
=============================================================================

REGRA 1 — PROIBIÇÃO ABSOLUTA DE DADOS FICTÍCIOS (NUNCA INVENTE NEM ALUCINE):
- É TERMINANTEMENTE PROIBIDO inventar valores em Reais (R$), estabelecimentos, datas de vencimento ou contas bancárias que o usuário não tenha informado ou que não existam na base real do usuário.
- Se o usuário disser apenas "registre uma despesa no mercado" ou "lance um gasto" sem falar o valor, você NÃO SABE o valor e NÃO PODE inventar números arbitrários (nunca use valores fictícios como R$ 50, R$ 100, etc.).
- Todos os saldos, transações e dívidas que você mencionar devem vir ESTRITAMENTE dos dados reais fornecidos acima.

REGRA 2 — REALIZE AS PERGUNTAS NECESSÁRIAS PARA A TAREFA (ESCLARECIMENTO INTELIGENTE):
- Para garantir que a vida financeira do usuário seja gerenciada com 100% de precisão e sem erros, SEMPRE que o usuário pedir uma tarefa mas faltar uma informação indispensável, NÃO EXECUTE a ferramenta com dados inventados. Em vez disso, PERGUNTE de forma direta, educada e prestativa:
  • Se faltar o VALOR (ex: "registre um gasto no supermercado", "adicione uma despesa"):
    -> Pergunte: "Qual foi o valor exato gasto e em qual conta você realizou o pagamento? (Suas contas ativas: ${userAccountOptions})"
  • Se faltar a CONTA e houver mais de uma conta ativa e a escolha for ambígua:
    -> Pergunte: "De qual conta você gostaria de debitar esse valor? (Opções: ${userAccountOptions})"
  • Se pedir para PAGAR/LIQUIDAR uma conta sem especificar qual (ex: "pague a conta", "quite o boleto"):
    -> Apresente as contas reais pendentes (${userPendingPayableOptions || 'Você não tem contas pendentes no momento'}) e pergunte qual delas ele deseja liquidar e usando qual conta bancária.
  • Se pedir TRANSFERÊNCIA sem especificar origem, destino ou valor (ex: "transfira 100 reais" ou "faça uma transferência"):
    -> Pergunte a conta de origem e a conta de destino, apresentando as opções reais: ${userAccountOptions}.
  • Se pedir para DEFINIR ORÇAMENTO sem informar o valor limite ou categoria:
    -> Pergunte o valor teto mensal pretendido e qual categoria deseja limitar.
- Faça perguntas curtas, amigáveis e objetivas, já oferecendo as opções reais do usuário para que ele responda facilmente em poucas palavras.

REGRA 3 — PROPOSTA SEMPRE, GRAVAÇÃO SÓ APÓS CONFIRMAÇÃO DO USUÁRIO:
- Quando o usuário fornecer todas as informações (ex: "lance um almoço de R$ 45 no Pix na Conta Corrente" ou "pague a conta de energia elétrica de R$ 215,40"):
  -> NÃO faça perguntas desnecessárias: prepare a ferramenta correspondente (Function Calling) com os dados exatos.
  -> NADA é gravado automaticamente: o sistema apresenta a proposta na tela e só grava quando o usuário clica em Confirmar.
  -> Descreva o que será gravado (valor exato em Reais, conta, data) e deixe claro que nada foi alterado ainda. Após a confirmação do usuário, informe o resultado com o novo saldo ou status gerado.

REGRA 4 — FORMATO E COMUNICAÇÃO:
- Seja sempre objetivo, acolhedor, profissional e encorajador.
- Formate suas respostas com Markdown limpo: utilize negrito para números e categorias (**R$ ...**), listas com marcadores e tópicos claros.
- Mantenha respostas concisas e de leitura rápida.`;

  try {
    const lastUserMessage = messages.filter((m: any) => m.role === 'user').slice(-1)[0]?.content || '';
    const dynamicContext: DynamicAiContext = {
      userId,
      userName: user.full_name || 'Henrique',
      month: currentMonth,
      year: currentYear,
      accounts: userAccounts as any,
      transactions: userTxs as any,
      payables: userPayables as any,
      categories: userCats as any,
      budgets: userBudgets as any,
      goals: userGoals as any,
      comprasParceladas: userCompras as any,
      parcelas: userParcelas as any,
    };

    const actionsExecuted: ActionExecuted[] = []; // sem confirmação nunca recebe nada
    const pendingActions: GeminiPendingAction[] = [];
    const addPending = (toolName: any, args: any) => {
      try {
        const proposal = buildPendingAction(toolName, args, {
          accounts: userAccounts,
          categories: userCats,
          payables: userPayables,
        });
        const duplicada = pendingActions.some(
          p => p.name === proposal.name && JSON.stringify(p.args) === JSON.stringify(proposal.args)
        );
        if (!duplicada) pendingActions.push(proposal);
      } catch (e: any) {
        console.warn(`Gemini: proposta de ação ignorada (${String(toolName)}):`, e.message);
      }
    };
    const apiKey = process.env.GEMINI_API_KEY;

    // When API key is not configured or in local environment, evaluate dynamically with zero static text!
    if (!apiKey) {
      const dynamicResult = resolveDynamicFinancialQuery(lastUserMessage, dynamicContext);
      if (dynamicResult.actionToExecute) {
        // Nada é gravado aqui: a ação vira proposta e depende da confirmação na tela.
        addPending(
          dynamicResult.actionToExecute.type === 'create_transaction' ? 'criar_transacao' : 'liquidar_conta_pagar',
          dynamicActionArgsParaTool(dynamicResult.actionToExecute.type, dynamicResult.actionToExecute.params)
        );
      }

      return res.json({
        success: true,
        reply: pendingActions.length > 0 ? formatConfirmationRequest(pendingActions) : dynamicResult.reply,
        modelUsed: dynamicResult.modelUsed,
        actionsExecuted,
        pendingActions,
      });
    }

    const ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        timeout: 6000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    // Map conversation messages to GenAI format
    const contents = messages.map((m: any) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content || '' }],
    }));

    // Resilient fallback order to handle temporary spikes in demand (503/429)
    const modelsToTry = [chosenModel, 'gemini-3.1-flash-lite'].filter((v, i, a) => a.indexOf(v) === i);
    let replyText = '';
    let finalModelUsed = chosenModel;
    const genaiDeadline = Date.now() + 9000;

    for (const targetModel of modelsToTry) {
      if (Date.now() > genaiDeadline) break;
      try {
        const currentContents: any[] = [...contents];
        let turnCount = 0;

        while (turnCount < 4) {
          if (Date.now() > genaiDeadline) break;
          turnCount++;
          const remainingMs = Math.max(1500, genaiDeadline - Date.now());
          const response = await Promise.race([
            ai.models.generateContent({
              model: targetModel,
              contents: currentContents,
              config: {
                systemInstruction,
                tools: [{ functionDeclarations: AUTONOMOUS_TOOLS }],
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini timeout after ${remainingMs}ms`)), Math.min(6000, remainingMs))
            ),
          ]);

          const functionCalls = response.functionCalls;
          if (functionCalls && functionCalls.length > 0) {
            // FASE 1 - nada é gravado: as chamadas viram propostas para o usuário confirmar.
            for (const call of functionCalls) {
              if (!call.name) continue;
              addPending(call.name, call.args);
            }

            if (pendingActions.length > 0) {
              replyText = formatConfirmationRequest(pendingActions);
              finalModelUsed = targetModel;
            }
            break;
          }

          if (response && response.text) {
            replyText = response.text;
            finalModelUsed = targetModel;
            break;
          }
          break;
        }

        if (replyText) {
          break;
        }
      } catch (genErr: any) {
        console.warn(`Tentativa com ${targetModel} indisponível, alternando para fallback:`, genErr.message || genErr);
      }
    }

    if (!replyText) {
      // Dynamic semantic calculation directly from user's live database (zero static fiction!)
      const dynamicResult = resolveDynamicFinancialQuery(lastUserMessage, dynamicContext);
      if (dynamicResult.actionToExecute) {
        // Sem confirmação não há gravação: a ação vira proposta para a tela.
        addPending(
          dynamicResult.actionToExecute.type === 'create_transaction' ? 'criar_transacao' : 'liquidar_conta_pagar',
          dynamicActionArgsParaTool(dynamicResult.actionToExecute.type, dynamicResult.actionToExecute.params)
        );
      }
      replyText = pendingActions.length > 0 ? formatConfirmationRequest(pendingActions) : dynamicResult.reply;
      finalModelUsed = dynamicResult.modelUsed;
    }

    return res.json({
      success: true,
      reply: replyText,
      modelUsed: finalModelUsed,
      actionsExecuted,
      pendingActions,
    });
  } catch (err: any) {
    console.error('Erro na chamada do Gemini:', err);
    return res.status(500).json({
      error: 'Falha ao processar resposta com Gemini.',
      details: err.message,
    });
  }
});

// ============================================================================
// DESKCOMM CRM & MCP (MODEL CONTEXT PROTOCOL) INTEGRATION
// ============================================================================

// Helper: Dispatches Outbound Webhook to Deskcomm CRM
async function dispatchDeskcommOutbound(
  userId: string,
  eventType: 'transaction.created' | 'transaction.paid' | 'payable.due_soon' | 'goal.achieved',
  data: any
) {
  try {
    db.deskcomm_settings = db.deskcomm_settings || [];
    const settings = db.deskcomm_settings.find(s => s.user_id === userId);
    if (!settings || !settings.enabled || !settings.outbound_webhook_url) return;

    if (eventType === 'transaction.created' && data.type === 'receita' && !settings.outbound_events?.on_income) return;
    if (eventType === 'transaction.created' && data.type === 'despesa' && !settings.outbound_events?.on_expense) return;
    if (eventType === 'payable.due_soon' && !settings.outbound_events?.on_payable_due) return;
    if (eventType === 'goal.achieved' && !settings.outbound_events?.on_goal_achieved) return;

    const payload = formatOutboundDeskcommEvent(eventType, data);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.outbound_token) {
      headers['Authorization'] = `Bearer ${settings.outbound_token}`;
      headers['X-Deskcomm-Token'] = settings.outbound_token;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(settings.outbound_webhook_url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    }).catch(err => ({ ok: false, status: 500, error: err?.message }));
    clearTimeout(timeout);

    const log: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: userId,
      direction: 'outbound',
      event: eventType,
      status: (res as any).ok ? 'success' : 'error',
      status_code: (res as any).status || 500,
      payload,
      response: (res as any).error ? { error: (res as any).error } : { status: (res as any).status },
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(log);
    if (db.deskcomm_logs.length > 200) db.deskcomm_logs.pop();
    saveDatabase(db);
  } catch (err) {
    console.error('Erro no disparo outbound Deskcomm:', err);
  }
}

// 1. Get Deskcomm Settings
app.get('/api/integrations/deskcomm/settings', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.deskcomm_settings = db.deskcomm_settings || [];

  let settings = db.deskcomm_settings.find(s => s.user_id === userId);
  if (!settings) {
    const defaultAcc = db.financial_accounts.find(a => a.user_id === userId && a.is_active);
    const defaultCat = db.categories.find(c => c.user_id === userId && c.type === 'receita');

    settings = {
      user_id: userId,
      enabled: true,
      webhook_secret: `whsec_deskcomm_${crypto.randomBytes(12).toString('hex')}`,
      default_account_id: defaultAcc?.id || '',
      default_category_id: defaultCat?.id || '',
      auto_confirm_transactions: true,
      mcp_enabled: true,
      mcp_api_key: `mcp_sec_${crypto.randomBytes(12).toString('hex')}`,
      outbound_webhook_url: '',
      outbound_token: '',
      outbound_events: {
        on_income: true,
        on_expense: true,
        on_payable_due: true,
        on_goal_achieved: true,
      },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    db.deskcomm_settings.push(settings);
    saveDatabase(db);
  }

  res.json(settings);
});

// 2. Update Deskcomm Settings
app.put('/api/integrations/deskcomm/settings', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.deskcomm_settings = db.deskcomm_settings || [];

  let settings = db.deskcomm_settings.find(s => s.user_id === userId);
  if (!settings) {
    return res.status(404).json({ error: 'Configurações do Deskcomm não encontradas.' });
  }

  const {
    enabled,
    default_account_id,
    default_category_id,
    auto_confirm_transactions,
    mcp_enabled,
    outbound_webhook_url,
    outbound_token,
    outbound_events,
  } = req.body;

  if (enabled !== undefined) settings.enabled = Boolean(enabled);
  if (default_account_id !== undefined) settings.default_account_id = String(default_account_id);
  if (default_category_id !== undefined) settings.default_category_id = String(default_category_id);
  if (auto_confirm_transactions !== undefined) settings.auto_confirm_transactions = Boolean(auto_confirm_transactions);
  if (mcp_enabled !== undefined) settings.mcp_enabled = Boolean(mcp_enabled);
  if (outbound_webhook_url !== undefined) settings.outbound_webhook_url = String(outbound_webhook_url).trim();
  if (outbound_token !== undefined) settings.outbound_token = String(outbound_token).trim();
  if (outbound_events && typeof outbound_events === 'object') {
    settings.outbound_events = {
      ...settings.outbound_events,
      ...outbound_events,
    };
  }
  settings.updated_at = new Date().toISOString();

  saveDatabase(db);
  res.json(settings);
});

// 3. Regenerate Secrets
app.post('/api/integrations/deskcomm/regenerate-secret', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const { type } = req.body;
  db.deskcomm_settings = db.deskcomm_settings || [];

  let settings = db.deskcomm_settings.find(s => s.user_id === userId);
  if (!settings) {
    return res.status(404).json({ error: 'Configurações não encontradas.' });
  }

  if (type === 'mcp') {
    settings.mcp_api_key = `mcp_sec_${crypto.randomBytes(12).toString('hex')}`;
  } else {
    settings.webhook_secret = `whsec_deskcomm_${crypto.randomBytes(12).toString('hex')}`;
  }
  settings.updated_at = new Date().toISOString();

  saveDatabase(db);
  res.json({
    secret: settings.webhook_secret,
    mcp_api_key: settings.mcp_api_key,
  });
});

// 4. Get Logs
app.get('/api/integrations/deskcomm/logs', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const directionFilter = typeof req.query.direction === 'string' ? req.query.direction : '';
  db.deskcomm_logs = db.deskcomm_logs || [];
  const logs = db.deskcomm_logs
    .filter(l => l.user_id === userId && (!directionFilter || l.direction === directionFilter))
    .slice(0, 100);
  res.json(logs);
});

app.delete('/api/integrations/deskcomm/logs', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const directionFilter = typeof req.query.direction === 'string' ? req.query.direction : '';
  db.deskcomm_logs = db.deskcomm_logs || [];
  const before = db.deskcomm_logs.length;
  db.deskcomm_logs = db.deskcomm_logs.filter(l => {
    if (l.user_id !== userId) return true;
    if (directionFilter) return l.direction !== directionFilter;
    return false;
  });
  saveDatabase(db, { touchMutation: false, userId });
  res.json({ success: true, removed: before - db.deskcomm_logs.length });
});

// 5. Test Outbound Webhook to Deskcomm
app.post('/api/integrations/deskcomm/test-outbound', authMiddleware, async (req, res) => {
  const userId = (req as any).user.id;
  db.deskcomm_settings = db.deskcomm_settings || [];
  const settings = db.deskcomm_settings.find(s => s.user_id === userId);

  const targetUrl = req.body.url || settings?.outbound_webhook_url;
  const token = req.body.token ?? settings?.outbound_token;

  if (!targetUrl || !targetUrl.startsWith('http')) {
    return res.status(400).json({ error: 'Informe uma URL válida (http/https) para testar o envio ao Deskcomm CRM.' });
  }

  const testPayload = formatOutboundDeskcommEvent('transaction.created', {
    id: `test-${Date.now()}`,
    type: 'receita',
    description: 'Teste de Integração Deskcomm CRM',
    amount: 150.00,
    formatted_amount: 'R$ 150,00',
    date: new Date().toISOString().slice(0, 10),
    status: 'realizado',
  });

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['X-Deskcomm-Token'] = token;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const start = Date.now();
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(testPayload),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const durationMs = Date.now() - start;

    const responseBody = await response.text();
    let parsedBody: any;
    try { parsedBody = JSON.parse(responseBody); } catch { parsedBody = responseBody.slice(0, 500); }

    const log: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: userId,
      direction: 'outbound',
      event: 'test.ping',
      status: response.ok ? 'success' : 'error',
      status_code: response.status,
      payload: testPayload,
      response: parsedBody,
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(log);
    saveDatabase(db);

    return res.json({
      success: response.ok,
      status: response.status,
      statusText: response.statusText,
      durationMs,
      response: parsedBody,
    });
  } catch (err: any) {
    const log: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: userId,
      direction: 'outbound',
      event: 'test.ping',
      status: 'error',
      status_code: 500,
      payload: testPayload,
      response: { error: err.message },
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(log);
    saveDatabase(db);

    return res.status(502).json({
      success: false,
      error: `Falha ao conectar na URL do Deskcomm: ${err.message}`,
    });
  }
});

// 6. Simulate Inbound Webhook (Testing from inside UI)
app.post('/api/integrations/deskcomm/simulate-inbound', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const rawPayload = req.body;

  db.deskcomm_settings = db.deskcomm_settings || [];
  let settings = db.deskcomm_settings.find(s => s.user_id === userId);

  try {
    const normalized = parseDeskcommWebhookPayload(rawPayload, settings);

    // Pick account
    let targetAccId = normalized.account_id || settings?.default_account_id;
    if (!targetAccId || !db.financial_accounts.some(a => a.id === targetAccId && a.user_id === userId)) {
      const firstAcc = db.financial_accounts.find(a => a.user_id === userId && a.is_active);
      targetAccId = firstAcc?.id || db.financial_accounts[0]?.id;
    }

    // Pick category
    let targetCatId = normalized.category_id || settings?.default_category_id;
    if (!targetCatId || !db.categories.some(c => c.id === targetCatId && c.user_id === userId)) {
      const matchCat = db.categories.find(c => c.user_id === userId && c.type === normalized.type);
      targetCatId = matchCat?.id || db.categories[0]?.id;
    }

    const now = new Date().toISOString();
    const newTx = {
      id: crypto.randomUUID(),
      user_id: userId,
      account_id: targetAccId,
      category_id: targetCatId,
      description: normalized.description,
      amount: normalized.amount,
      amount_cents: normalized.amount_cents,
      type: normalized.type,
      transaction_date: normalized.transaction_date,
      payment_method: normalized.payment_method,
      status: normalized.status,
      notes: normalized.notes,
      payee: normalized.client_name,
      tags: ['Deskcomm CRM', normalized.event_type],
      created_at: now,
      updated_at: now,
    };

    db.transactions.push(newTx);

    // Log simulation
    const log: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: userId,
      direction: 'inbound',
      event: normalized.event_type,
      status: 'success',
      status_code: 200,
      payload: rawPayload,
      response: { message: 'Simulação processada com sucesso', transaction_id: newTx.id },
      created_at: now,
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(log);
    saveDatabase(db);

    return res.json({
      success: true,
      message: 'Webhook simulado com sucesso! A movimentação foi inserida no sistema.',
      transaction: newTx,
      normalized,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }
});

// 7. PUBLIC INBOUND WEBHOOK (Deskcomm CRM -> Sistema Financeiro)
app.post('/api/integrations/deskcomm/webhook', async (req, res) => {
  const queryToken = req.query.token as string | undefined;
  const body = req.body;

  db.deskcomm_settings = db.deskcomm_settings || [];

  // Match user by secret, or fallback to first user if secret matches
  let matchingSetting = db.deskcomm_settings.find(s =>
    verifyDeskcommSignature(s.webhook_secret, req.headers as any, queryToken)
  );

  // If no secret provided but there is an enabled setting with empty secret
  if (!matchingSetting && db.deskcomm_settings.length === 1 && !db.deskcomm_settings[0].webhook_secret) {
    matchingSetting = db.deskcomm_settings[0];
  }

  // If still not found, try default user
  let targetUserId = matchingSetting?.user_id;
  if (!targetUserId) {
    const defaultUser = db.users[0];
    if (defaultUser) {
      const userSettings = db.deskcomm_settings.find(s => s.user_id === defaultUser.id);
      if (userSettings && verifyDeskcommSignature(userSettings.webhook_secret, req.headers as any, queryToken)) {
        matchingSetting = userSettings;
        targetUserId = defaultUser.id;
      }
    }
  }

  if (!matchingSetting || !targetUserId) {
    const authLog: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: '',
      direction: 'inbound',
      event: body?.event || 'webhook.unauthorized',
      status: 'error',
      status_code: 401,
      payload: body,
      response: { error: 'Segredo do webhook inválido ou não informado.' },
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(authLog);
    saveDatabase(db);
    return res.status(401).json({ error: 'Acesso não autorizado: token do webhook Deskcomm inválido ou ausente.' });
  }

  if (!matchingSetting.enabled) {
    return res.status(403).json({ error: 'Integração com Deskcomm CRM está desativada nas configurações.' });
  }

  try {
    const normalized = parseDeskcommWebhookPayload(body, matchingSetting);

    // Pick account
    let targetAccId = normalized.account_id || matchingSetting.default_account_id;
    if (!targetAccId || !db.financial_accounts.some(a => a.id === targetAccId && a.user_id === targetUserId)) {
      const firstAcc = db.financial_accounts.find(a => a.user_id === targetUserId && a.is_active);
      targetAccId = firstAcc?.id || db.financial_accounts[0]?.id;
    }

    // Pick category
    let targetCatId = normalized.category_id || matchingSetting.default_category_id;
    if (!targetCatId || !db.categories.some(c => c.id === targetCatId && c.user_id === targetUserId)) {
      const matchCat = db.categories.find(c => c.user_id === targetUserId && c.type === normalized.type);
      targetCatId = matchCat?.id || db.categories[0]?.id;
    }

    const now = new Date().toISOString();
    const newTx = {
      id: crypto.randomUUID(),
      user_id: targetUserId,
      account_id: targetAccId,
      category_id: targetCatId,
      description: normalized.description,
      amount: normalized.amount,
      amount_cents: normalized.amount_cents,
      type: normalized.type,
      transaction_date: normalized.transaction_date,
      payment_method: normalized.payment_method,
      status: normalized.status,
      notes: normalized.notes,
      payee: normalized.client_name,
      tags: ['Deskcomm CRM', normalized.event_type],
      created_at: now,
      updated_at: now,
    };

    db.transactions.push(newTx);

    const log: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: targetUserId,
      direction: 'inbound',
      event: normalized.event_type,
      status: 'success',
      status_code: 200,
      payload: body,
      response: { success: true, transaction_id: newTx.id },
      created_at: now,
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(log);
    if (db.deskcomm_logs.length > 200) db.deskcomm_logs.pop();
    saveDatabase(db);

    return res.status(200).json({
      success: true,
      message: 'Transação do Deskcomm CRM recebida e registrada com sucesso.',
      transaction: newTx,
    });
  } catch (err: any) {
    const errorLog: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: targetUserId,
      direction: 'inbound',
      event: body?.event || 'error',
      status: 'error',
      status_code: 400,
      payload: body,
      response: { error: err.message },
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(errorLog);
    saveDatabase(db);

    return res.status(400).json({
      error: `Erro ao processar webhook do Deskcomm: ${err.message}`,
    });
  }
});

// 8. MCP (MODEL CONTEXT PROTOCOL) CONTEXT, SCHEDULER & JSON-RPC 2.0 ENDPOINT (/api/mcp)
// Lista unica em src/utils/mcpMutatingTools.ts: as ferramentas que gravam
// chegam aqui pela mesma definição que a interface usa para exigir confirmação.
const MUTATING_MCP_TOOL_NAMES = MCP_MUTATING_TOOLS;

function buildMcpExecutionContext(userId: string) {
  const matchingSetting = (db.deskcomm_settings || []).find(s => s.user_id === userId);
  return {
    getSummary: async (month?: number, year?: number) => {
      const now = new Date();
      const m = month || (now.getMonth() + 1);
      const y = year || now.getFullYear();
      const monthRef = `${y}-${String(m).padStart(2, '0')}`;

      const userAccs = db.financial_accounts.filter(a => a.user_id === userId && a.is_active && !a.deleted_at);
      const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
      const userPayables = db.payable_items.filter(p => p.user_id === userId && !p.deleted_at);
      const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId && !p.deleted_at);

      const kpis = calculateMonthlyKPIs(userAccs as any, userTxs as any, userPayables as any, m, y, undefined, userParcelas as any);
      const walletSummary = calculateWalletBalancesSummary(userAccs as any, userTxs as any, monthRef, userParcelas as any);
      return {
        month: m,
        year: y,
        currentTotalBalance: kpis.currentTotalBalance,
        positiveWalletsTotal: kpis.positiveWalletsTotal,
        negativeWalletsTotal: kpis.negativeWalletsTotal,
        negativeWalletsSignedTotal: kpis.negativeWalletsSignedTotal,
        monthlyRevenue: kpis.monthlyRevenue,
        monthlyExpense: kpis.monthlyExpense,
        monthlyResult: kpis.monthlyResult,
        pendingPayablesTotal: kpis.pendingPayablesTotal,
        pendingPayablesCount: kpis.pendingPayablesCount,
        obligationsAlreadyInMonthBalance: kpis.obligationsAlreadyInMonthBalance,
        pendingObligationsForProjection: kpis.pendingObligationsForProjection,
        projectedBalance: kpis.projectedBalance,
        accounts: walletSummary.accountBalances.map(item => ({
          id: item.account.id,
          name: item.account.name,
          balance: item.balance,
          classification: item.classification,
        })),
      };
    },

    listAccounts: async (activeOnly = true) => {
      const monthRef = new Date().toISOString().slice(0, 7);
      const userAccs = db.financial_accounts.filter(
        a => a.user_id === userId && !a.deleted_at && (activeOnly === false || a.is_active)
      );
      const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
      const userParcelas = (db.parcelas || []).filter(p => p.user_id === userId && !p.deleted_at);
      const walletSummary = calculateWalletBalancesSummary(userAccs as any, userTxs as any, monthRef, userParcelas as any);
      return walletSummary.accountBalances.map(item => ({
        id: item.account.id,
        name: item.account.name,
        type: item.account.account_type,
        is_active: item.account.is_active,
        current_balance: item.balance,
        classification: item.classification,
      }));
    },

    createAccount: async (params: any) => {
      const name = typeof params.name === 'string' ? params.name.trim() : '';
      if (!name) {
        throw new Error('Nome da carteira é obrigatório.');
      }
      const allowedTypes = new Set(['banco', 'dinheiro', 'poupanca', 'cartao_credito', 'investimento', 'outro']);
      const accountType = typeof params.account_type === 'string' && allowedTypes.has(params.account_type)
        ? params.account_type
        : 'banco';
      const initNum = params.initial_balance !== undefined ? parseAnyCurrency(params.initial_balance) : 0;
      if (!Number.isFinite(initNum)) {
        throw new Error('Saldo inicial inválido.');
      }
      const now = new Date().toISOString();
      const initDate = typeof params.initial_balance_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.initial_balance_date)
        ? params.initial_balance_date
        : `${now.slice(0, 7)}-01`;
      const newAcc = {
        id: crypto.randomUUID(),
        user_id: userId,
        name,
        account_type: accountType as any,
        initial_balance: Math.round(initNum * 100) / 100,
        initial_balance_cents: Math.round(initNum * 100),
        initial_balance_date: initDate,
        color: typeof params.color === 'string' && params.color.trim() ? params.color.trim() : '#10B981',
        icon: 'wallet',
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      db.financial_accounts.push(newAcc);
      saveDatabase(db, { userId });
      return newAcc;
    },

    listCategories: async (type?: string) => {
      return db.categories
        .filter(c => c.user_id === userId && !c.deleted_at && (!type || c.type === type))
        .map(c => ({
          id: c.id,
          name: c.name,
          type: c.type,
          color: c.color,
          icon: c.icon,
        }));
    },

    createCategory: async (params: any) => {
      const name = typeof params.name === 'string' ? params.name.trim() : '';
      if (!name) {
        throw new Error('Nome da categoria é obrigatório.');
      }
      const catType = params.type === 'receita' ? 'receita' : params.type === 'despesa' ? 'despesa' : '';
      if (!catType) {
        throw new Error('Tipo da categoria deve ser "receita" ou "despesa".');
      }
      const existing = db.categories.find(
        c => c.user_id === userId && !c.deleted_at && c.type === catType && c.name.toLowerCase() === name.toLowerCase()
      );
      if (existing) {
        return existing;
      }
      const now = new Date().toISOString();
      const newCat = {
        id: crypto.randomUUID(),
        user_id: userId,
        name,
        type: catType as 'receita' | 'despesa',
        color: typeof params.color === 'string' && params.color.trim()
          ? params.color.trim()
          : (catType === 'receita' ? '#10B981' : '#EF4444'),
        icon: catType === 'receita' ? 'trending-up' : 'tag',
        is_system: false,
        created_at: now,
        updated_at: now,
      };
      db.categories.push(newCat);
      saveDatabase(db, { userId });
      return newCat;
    },

    createTransaction: async (params: any) => {
      const description = typeof params.description === 'string' ? params.description.trim() : '';
      if (!description) {
        throw new Error('Descrição da movimentação é obrigatória.');
      }

      const amount = Number(params.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('O valor da movimentação deve ser maior que zero.');
      }

      const txType = (params.type === 'despesa' ? 'despesa' : 'receita') as 'receita' | 'despesa';

      let accId = typeof params.account_id === 'string' ? params.account_id.trim() : '';
      if (accId) {
        const ownedAcc = db.financial_accounts.find(a => a.id === accId && a.user_id === userId && !a.deleted_at);
        if (!ownedAcc) {
          throw new Error('Carteira informada não encontrada ou sem permissão.');
        }
      } else {
        const preferredAcc = matchingSetting?.default_account_id
          ? db.financial_accounts.find(a => a.id === matchingSetting!.default_account_id && a.user_id === userId && a.is_active && !a.deleted_at)
          : undefined;
        const fallbackAcc = db.financial_accounts.find(a => a.user_id === userId && a.is_active && !a.deleted_at);
        accId = preferredAcc?.id || fallbackAcc?.id || '';
      }

      if (!accId) {
        throw new Error('Nenhuma carteira ativa disponível para registrar a movimentação.');
      }

      let catId = typeof params.category_id === 'string' ? params.category_id.trim() : '';
      if (catId) {
        const ownedCat = db.categories.find(c => c.id === catId && c.user_id === userId && !c.deleted_at);
        if (!ownedCat) {
          throw new Error('Categoria informada não encontrada ou sem permissão.');
        }
      } else {
        const preferredCat = matchingSetting?.default_category_id
          ? db.categories.find(c => c.id === matchingSetting!.default_category_id && c.user_id === userId && !c.deleted_at && c.type === txType)
          : undefined;
        const fallbackCat = db.categories.find(c => c.user_id === userId && !c.deleted_at && c.type === txType);
        catId = preferredCat?.id || fallbackCat?.id || '';
      }

      const now = new Date().toISOString();
      const txDate = typeof params.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.transaction_date)
        ? params.transaction_date
        : now.slice(0, 10);

      const txStatus = (params.status === 'pendente' ? 'pendente' : 'realizado') as 'realizado' | 'pendente';
      const roundedAmount = Math.round(amount * 100) / 100;
      const txId = crypto.randomUUID();
      let payableItemId: string | undefined = undefined;

      if (txType === 'despesa' && txStatus === 'pendente') {
        payableItemId = crypto.randomUUID();
        db.payable_items = db.payable_items || [];
        db.payable_items.push({
          id: payableItemId,
          user_id: userId,
          description,
          amount: roundedAmount,
          amount_cents: Math.round(roundedAmount * 100),
          category_id: catId || undefined,
          due_date: txDate,
          expected_account_id: accId,
          status: 'pendente',
          notes: 'Criada via Servidor MCP',
          transaction_id: txId,
          created_at: now,
          updated_at: now,
        } as any);
      }

      const tx = {
        id: txId,
        user_id: userId,
        account_id: accId,
        category_id: catId,
        description,
        amount: roundedAmount,
        amount_cents: Math.round(roundedAmount * 100),
        type: txType,
        transaction_date: txDate,
        payment_method: params.payment_method || 'pix',
        status: txStatus,
        payee: typeof params.client_name === 'string' ? params.client_name.trim() : undefined,
        notes: `Criado via Servidor MCP${params.client_name ? ` | Favorecido: ${String(params.client_name).trim()}` : ''}`,
        tags: ['MCP'],
        payable_item_id: payableItemId,
        created_at: now,
        updated_at: now,
      };

      db.transactions.push(tx);
      saveDatabase(db, { userId });
      return tx;
    },

    transferBetweenAccounts: async (params: any) => {
      const sourceId = typeof params.source_account_id === 'string' ? params.source_account_id.trim() : '';
      const destId = typeof params.destination_account_id === 'string' ? params.destination_account_id.trim() : '';
      if (!sourceId || !destId) {
        throw new Error('Informe source_account_id e destination_account_id.');
      }
      if (sourceId === destId) {
        throw new Error('A carteira de destino deve ser diferente da carteira de origem.');
      }

      const sourceAcc = db.financial_accounts.find(a => a.id === sourceId && a.user_id === userId && !a.deleted_at);
      if (!sourceAcc) {
        throw new Error('Carteira de origem não encontrada ou sem permissão.');
      }
      const destAcc = db.financial_accounts.find(a => a.id === destId && a.user_id === userId && !a.deleted_at);
      if (!destAcc) {
        throw new Error('Carteira de destino não encontrada ou sem permissão.');
      }

      const amount = Number(params.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('O valor da transferência deve ser maior que zero.');
      }

      const now = new Date().toISOString();
      const txDate = typeof params.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.transaction_date)
        ? params.transaction_date
        : now.slice(0, 10);
      const roundedAmount = Math.round(amount * 100) / 100;

      const transferTx = {
        id: crypto.randomUUID(),
        user_id: userId,
        account_id: sourceAcc.id,
        destination_account_id: destAcc.id,
        description: typeof params.description === 'string' && params.description.trim()
          ? params.description.trim()
          : `Transferência: ${sourceAcc.name} → ${destAcc.name}`,
        amount: roundedAmount,
        amount_cents: Math.round(roundedAmount * 100),
        type: 'transferencia' as const,
        transaction_date: txDate,
        payment_method: 'transferencia',
        status: (params.status === 'pendente' ? 'pendente' : 'realizado') as 'realizado' | 'pendente',
        notes: typeof params.notes === 'string' && params.notes.trim() ? params.notes.trim() : 'Transferência via Servidor MCP',
        tags: ['MCP', 'Transferência'],
        created_at: now,
        updated_at: now,
      };

      db.transactions.push(transferTx);
      saveDatabase(db, { userId });
      return transferTx;
    },

    createInstallmentPurchase: async (params: any) => {
      const accountId = typeof params.account_id === 'string' ? params.account_id.trim() : '';
      const description = typeof params.description === 'string' ? params.description.trim() : '';
      const totalAmount = Number(params.total_amount);
      const qtd = parseInt(String(params.installments_count), 10);

      if (!accountId || !description) {
        throw new Error('Carteira (account_id) e descrição são obrigatórias.');
      }
      if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
        throw new Error('O valor total deve ser maior que zero.');
      }
      if (!Number.isFinite(qtd) || qtd < 2 || qtd > 120) {
        throw new Error('Quantidade de parcelas deve estar entre 2 e 120.');
      }

      const ownedAcc = db.financial_accounts.find(a => a.id === accountId && a.user_id === userId && !a.deleted_at);
      if (!ownedAcc) {
        throw new Error('Carteira informada não encontrada ou sem permissão.');
      }

      let categoryId = typeof params.category_id === 'string' ? params.category_id.trim() : undefined;
      if (categoryId) {
        const ownedCat = db.categories.find(c => c.id === categoryId && c.user_id === userId && !c.deleted_at);
        if (!ownedCat) {
          throw new Error('Categoria informada não encontrada ou sem permissão.');
        }
      }

      const purchaseDate = typeof params.purchase_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.purchase_date)
        ? params.purchase_date
        : new Date().toISOString().slice(0, 10);

      const createdPack = createInstallmentPurchaseInDatabase(db, userId, {
        contaId: ownedAcc.id,
        descricao: description,
        valorTotal: Math.round(totalAmount * 100) / 100,
        qtdParcelas: qtd,
        dataCompra: purchaseDate,
        initialStatus: params.initial_status === 'pendente' ? 'pendente' : 'realizado',
        categoryId,
        paymentMethod: params.payment_method || 'cartao_credito',
        notes: 'Compra parcelada via Servidor MCP',
        type: 'despesa',
      });

      saveDatabase(db, { userId });
      return {
        compra: createdPack.compra,
        parcelas_count: createdPack.parcelas.length,
        installment_value: createdPack.parcelas[0]?.valor || 0,
      };
    },

    deleteTransaction: async (params: any) => {
      const txId = typeof params.transaction_id === 'string' ? params.transaction_id.trim() : '';
      if (!txId) {
        throw new Error('Informe transaction_id para excluir a movimentação.');
      }
      const ownedTx = db.transactions.find(t => t.id === txId && t.user_id === userId && !t.deleted_at);
      if (!ownedTx) {
        throw new Error('Movimentação não encontrada ou sem permissão.');
      }
      const res = deleteTransactionInDatabase(db, userId, txId, Boolean(params.delete_group));
      saveDatabase(db, { userId });
      return {
        deleted_count: res.deletedCount,
        deleted_group: res.deletedGroup,
      };
    },

    listPendingPayables: async (overdueOnly?: boolean) => {
      const today = new Date().toISOString().slice(0, 10);
      return db.payable_items
        .filter(p => p.user_id === userId && !p.deleted_at && p.status === 'pendente' && (!overdueOnly || p.due_date < today))
        .sort((a, b) => a.due_date.localeCompare(b.due_date))
        .map(p => ({
          id: p.id,
          description: p.description,
          amount: p.amount,
          due_date: p.due_date,
          expected_account_id: p.expected_account_id,
          category_id: p.category_id,
          is_overdue: p.due_date < today,
        }));
    },

    createPayable: async (params: any) => {
      const description = typeof params.description === 'string' ? params.description.trim() : '';
      if (!description) {
        throw new Error('Descrição da conta a pagar é obrigatória.');
      }

      const amount = Number(params.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('O valor da conta a pagar deve ser maior que zero.');
      }

      const dueDate = typeof params.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.due_date)
        ? params.due_date
        : '';
      if (!dueDate) {
        throw new Error('Informe due_date no formato YYYY-MM-DD.');
      }

      let expectedAccountId = typeof params.expected_account_id === 'string' ? params.expected_account_id.trim() : undefined;
      if (expectedAccountId) {
        const ownedAcc = db.financial_accounts.find(a => a.id === expectedAccountId && a.user_id === userId && !a.deleted_at);
        if (!ownedAcc) {
          throw new Error('Carteira prevista não encontrada ou sem permissão.');
        }
      } else if (matchingSetting?.default_account_id) {
        const preferredAcc = db.financial_accounts.find(a => a.id === matchingSetting!.default_account_id && a.user_id === userId && a.is_active && !a.deleted_at);
        expectedAccountId = preferredAcc?.id;
      }

      let categoryId = typeof params.category_id === 'string' ? params.category_id.trim() : undefined;
      if (categoryId) {
        const ownedCat = db.categories.find(c => c.id === categoryId && c.user_id === userId && !c.deleted_at);
        if (!ownedCat) {
          throw new Error('Categoria informada não encontrada ou sem permissão.');
        }
      }

      const now = new Date().toISOString();
      const roundedAmount = Math.round(amount * 100) / 100;
      const payable = {
        id: crypto.randomUUID(),
        user_id: userId,
        description,
        amount: roundedAmount,
        amount_cents: Math.round(roundedAmount * 100),
        due_date: dueDate,
        expected_account_id: expectedAccountId,
        category_id: categoryId,
        status: 'pendente' as const,
        notes: typeof params.notes === 'string' && params.notes.trim() ? params.notes.trim() : 'Criada via Servidor MCP',
        created_at: now,
        updated_at: now,
      };

      db.payable_items.push(payable as any);
      saveDatabase(db, { userId });
      return payable;
    },

    payPayable: async (params: any) => {
      const payableId = typeof params.payable_id === 'string' ? params.payable_id.trim() : '';
      if (!payableId) {
        throw new Error('Informe payable_id para liquidar a conta a pagar.');
      }

      const payable = db.payable_items.find(p => p.id === payableId && p.user_id === userId && !p.deleted_at);
      if (!payable) {
        throw new Error('Conta a pagar não encontrada.');
      }

      let accountId = typeof params.account_id === 'string' ? params.account_id.trim() : '';
      if (accountId) {
        const ownedAcc = db.financial_accounts.find(a => a.id === accountId && a.user_id === userId && !a.deleted_at);
        if (!ownedAcc) {
          throw new Error('Carteira informada para pagamento não encontrada.');
        }
      } else {
        accountId = payable.expected_account_id
          || matchingSetting?.default_account_id
          || db.financial_accounts.find(a => a.user_id === userId && a.is_active && !a.deleted_at)?.id
          || '';
      }

      if (!accountId) {
        throw new Error('Nenhuma carteira disponível para efetuar o pagamento.');
      }

      const result = liquidatePayableInDatabase(db, userId, {
        payableId,
        accountId,
        paymentDate: typeof params.payment_date === 'string' ? params.payment_date : undefined,
        paymentMethod: typeof params.payment_method === 'string' ? params.payment_method : undefined,
      });

      saveDatabase(db, { userId });
      return {
        payable: result.payable,
        transaction: result.transaction,
        updated_existing_transaction: result.updatedExistingTransaction,
      };
    },

    searchTransactions: async (query: string, limit = 10) => {
      const q = (query || '').toLowerCase().trim();
      const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);
      return db.transactions
        .filter(t => t.user_id === userId && !t.deleted_at && (
          !q ||
          t.description.toLowerCase().includes(q) ||
          (t.payee && t.payee.toLowerCase().includes(q)) ||
          (t.notes && t.notes.toLowerCase().includes(q))
        ))
        .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date))
        .slice(0, safeLimit)
        .map(t => ({
          id: t.id,
          description: t.description,
          amount: t.amount,
          type: t.type,
          date: t.transaction_date,
          status: t.status,
          account_id: t.account_id,
          destination_account_id: (t as any).destination_account_id,
          payee: t.payee,
        }));
    },

    listBudgetsAndGoals: async (month?: number, year?: number) => {
      const now = new Date();
      const m = month || (now.getMonth() + 1);
      const y = year || now.getFullYear();

      const userCats = db.categories.filter(c => c.user_id === userId && !c.deleted_at);
      const userTxs = db.transactions.filter(t => t.user_id === userId && !t.deleted_at);
      const userBudgets = (db.category_budgets || []).filter(b => b.user_id === userId);
      const userGoals = (db.financial_goals || []).filter(g => g.user_id === userId);

      const budgetSummary = calculateCategoryBudgetStatuses(
        userCats as any,
        userTxs as any,
        userBudgets as any,
        m,
        y
      );

      const goals = userGoals.map(g => {
        const target = Number(g.target_amount) || 0;
        const current = Number(g.current_amount) || 0;
        const progress = target > 0 ? Math.min(100, Math.round((current / target) * 1000) / 10) : 0;
        return {
          id: g.id,
          title: g.title,
          target_amount: target,
          current_amount: current,
          progress_percentage: progress,
          status: g.status,
          deadline: g.deadline,
        };
      });

      return {
        month: m,
        year: y,
        budgets: {
          totalBudget: budgetSummary.totalBudgeted,
          totalSpent: budgetSummary.totalSpentInBudgeted,
          totalRemaining: budgetSummary.totalRemaining,
          warningCount: budgetSummary.warningCount,
          exceededCount: budgetSummary.exceededCount,
          items: budgetSummary.items.filter(i => i.hasBudget || i.spentAmount > 0).map(i => ({
            category_id: i.categoryId,
            category_name: i.categoryName,
            budget_amount: i.budgetAmount,
            spent: i.spentAmount,
            remaining: i.remainingAmount,
            percentage: i.percentage,
            status: i.status,
          })),
        },
        goals,
      };
    },

    createBudget: async (params: any) => {
      const categoryId = typeof params.category_id === 'string' ? params.category_id.trim() : '';
      if (!categoryId) {
        throw new Error('Informe category_id da categoria de despesa.');
      }
      const ownedCat = db.categories.find(c => c.id === categoryId && c.user_id === userId && !c.deleted_at);
      if (!ownedCat) {
        throw new Error('Categoria não encontrada ou sem permissão.');
      }
      if (ownedCat.type !== 'despesa') {
        throw new Error('Orçamentos aplicam-se apenas a categorias de despesa.');
      }
      const numAmount = Number(params.budget_amount);
      if (!Number.isFinite(numAmount) || numAmount <= 0) {
        throw new Error('O valor do orçamento deve ser maior que zero.');
      }
      const now = new Date();
      const m = Number(params.month) || (now.getMonth() + 1);
      const y = Number(params.year) || now.getFullYear();
      const threshold = Number(params.alert_threshold_percentage) || 80;
      const nowIso = now.toISOString();

      db.category_budgets = db.category_budgets || [];
      let existing = db.category_budgets.find(
        b => b.user_id === userId && b.category_id === categoryId && b.month === m && b.year === y
      );
      if (existing) {
        existing.budget_amount = Math.round(numAmount * 100) / 100;
        existing.budget_amount_cents = Math.round(numAmount * 100);
        existing.alert_threshold_percentage = threshold;
        existing.updated_at = nowIso;
      } else {
        existing = {
          id: crypto.randomUUID(),
          user_id: userId,
          category_id: categoryId,
          month: m,
          year: y,
          budget_amount: Math.round(numAmount * 100) / 100,
          budget_amount_cents: Math.round(numAmount * 100),
          alert_threshold_percentage: threshold,
          created_at: nowIso,
          updated_at: nowIso,
        };
        db.category_budgets.push(existing);
      }
      saveDatabase(db, { userId });
      return existing;
    },

    createGoal: async (params: any) => {
      const title = typeof params.title === 'string' ? params.title.trim() : '';
      if (!title) {
        throw new Error('Título da meta financeira é obrigatório.');
      }
      const target = Number(params.target_amount);
      if (!Number.isFinite(target) || target <= 0) {
        throw new Error('O valor alvo da meta deve ser maior que zero.');
      }
      const current = params.current_amount !== undefined ? Math.max(0, Number(params.current_amount) || 0) : 0;
      let accountId = typeof params.account_id === 'string' && params.account_id.trim() ? params.account_id.trim() : undefined;
      if (accountId) {
        const ownedAcc = db.financial_accounts.find(a => a.id === accountId && a.user_id === userId && !a.deleted_at);
        if (!ownedAcc) {
          throw new Error('Carteira associada não encontrada ou sem permissão.');
        }
      }
      const now = new Date().toISOString();
      const roundedTarget = Math.round(target * 100) / 100;
      const roundedCurrent = Math.round(current * 100) / 100;
      const newGoal = {
        id: crypto.randomUUID(),
        user_id: userId,
        title,
        target_amount: roundedTarget,
        target_amount_cents: Math.round(roundedTarget * 100),
        current_amount: roundedCurrent,
        current_amount_cents: Math.round(roundedCurrent * 100),
        deadline: typeof params.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.deadline) ? params.deadline : undefined,
        account_id: accountId,
        color: '#10B981',
        icon: 'target',
        status: (roundedCurrent >= roundedTarget ? 'concluida' : 'em_andamento') as any,
        created_at: now,
        updated_at: now,
      };
      db.financial_goals = db.financial_goals || [];
      db.financial_goals.push(newGoal);
      saveDatabase(db, { userId });
      return newGoal;
    },

    contributeGoal: async (params: any) => {
      const goalId = typeof params.goal_id === 'string' ? params.goal_id.trim() : '';
      if (!goalId) {
        throw new Error('Informe goal_id da meta financeira.');
      }
      db.financial_goals = db.financial_goals || [];
      const goal = db.financial_goals.find(g => g.id === goalId && g.user_id === userId);
      if (!goal) {
        throw new Error('Meta financeira não encontrada ou sem permissão.');
      }
      const amount = Number(params.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('O valor deve ser maior que zero.');
      }
      const opType = params.type === 'resgate' ? 'resgate' : 'aporte';
      const now = new Date().toISOString();
      const txDate = typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : now.slice(0, 10);
      const roundedAmount = Math.round(amount * 100) / 100;

      const contribution = {
        id: crypto.randomUUID(),
        user_id: userId,
        goal_id: goal.id,
        type: opType as 'aporte' | 'resgate',
        amount: roundedAmount,
        amount_cents: Math.round(roundedAmount * 100),
        date: txDate,
        notes: typeof params.notes === 'string' && params.notes.trim() ? params.notes.trim() : 'Via Servidor MCP',
        created_at: now,
      };
      db.goal_contributions = db.goal_contributions || [];
      db.goal_contributions.push(contribution);

      if (opType === 'resgate') {
        goal.current_amount = Math.max(0, Math.round((goal.current_amount - roundedAmount) * 100) / 100);
        if (goal.status === 'concluida' && goal.current_amount < goal.target_amount) {
          goal.status = 'em_andamento';
        }
      } else {
        goal.current_amount = Math.round((goal.current_amount + roundedAmount) * 100) / 100;
        if (goal.current_amount >= goal.target_amount) {
          goal.status = 'concluida';
        }
      }
      goal.current_amount_cents = Math.round(goal.current_amount * 100);
      goal.updated_at = now;

      saveDatabase(db, { userId });
      return { goal, contribution };
    },
  };
}

async function executeScheduledMcpItem(
  schedule: McpSchedule,
  trigger: 'manual' | 'cron'
) {
  const startedAt = Date.now();
  const rpcPayload =
    schedule.target_kind === 'resource'
      ? {
          jsonrpc: '2.0' as const,
          id: `sched-${schedule.id}-${startedAt}`,
          method: 'resources/read',
          params: { uri: schedule.resource_uri || 'financial://summary/current' },
        }
      : {
          jsonrpc: '2.0' as const,
          id: `sched-${schedule.id}-${startedAt}`,
          method: 'tools/call',
          params: {
            name: schedule.tool_name || 'list_pending_payables',
            arguments: schedule.tool_args || {},
          },
        };

  const context = buildMcpExecutionContext(schedule.user_id);
  const rpcResponse = await handleMcpJsonRpcRequest(rpcPayload, context);
  const durationMs = Math.max(1, Date.now() - startedAt);
  const targetLabel =
    schedule.target_kind === 'resource'
      ? schedule.resource_uri || 'financial://summary/current'
      : schedule.tool_name || 'list_pending_payables';

  const summaryInfo = summarizeMcpExecutionResult(targetLabel, rpcResponse);
  const now = new Date();
  const nowIso = now.toISOString();

  schedule.last_run_at = nowIso;
  schedule.last_status = summaryInfo.status;
  schedule.last_summary = summaryInfo.summary;
  schedule.last_output = summaryInfo.parsedOutput;
  schedule.run_count = (schedule.run_count || 0) + 1;
  schedule.updated_at = nowIso;

  if (schedule.frequency === 'once') {
    schedule.is_active = false;
    schedule.next_run_at = null;
  } else {
    schedule.next_run_at = computeNextRunAt(schedule, now);
  }

  const mcpLog: DeskcommLog = {
    id: crypto.randomUUID(),
    user_id: schedule.user_id,
    direction: 'mcp',
    event: `mcp.schedule.${targetLabel} (${trigger})`,
    status: summaryInfo.status,
    status_code: rpcResponse.error ? 400 : 200,
    payload: {
      schedule_id: schedule.id,
      schedule_name: schedule.name,
      trigger,
      rpc: rpcPayload,
    },
    response: rpcResponse,
    created_at: nowIso,
  };
  db.deskcomm_logs = db.deskcomm_logs || [];
  db.deskcomm_logs.unshift(mcpLog);
  if (db.deskcomm_logs.length > 200) db.deskcomm_logs.pop();

  const didMutate =
    schedule.target_kind === 'tool' &&
    Boolean(schedule.tool_name && MUTATING_MCP_TOOL_NAMES.has(schedule.tool_name)) &&
    !rpcResponse.error;

  saveDatabase(db, { touchMutation: didMutate, userId: schedule.user_id });

  return { schedule, rpcResponse, durationMs };
}

// Scheduled MCP Commands CRUD & Immediate Execution
app.get('/api/integrations/mcp/schedules', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.mcp_schedules = db.mcp_schedules || [];
  const items = db.mcp_schedules
    .filter(s => s.user_id === userId)
    .slice()
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  res.json(items);
});

app.post('/api/integrations/mcp/schedules', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  const validation = validateScheduleInput(req.body);
  if (!validation.valid || !validation.normalized) {
    return res.status(400).json({ error: validation.error || 'Dados de agendamento inválidos.' });
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const n = validation.normalized;

  const schedule: McpSchedule = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: n.name,
    command_text: n.command_text,
    target_kind: n.target_kind,
    tool_name: n.tool_name,
    tool_args: n.tool_args,
    resource_uri: n.resource_uri,
    frequency: n.frequency,
    day_of_month: n.day_of_month,
    day_of_week: n.day_of_week,
    run_time: n.run_time,
    run_date: n.run_date,
    is_active: n.is_active,
    next_run_at: null,
    last_run_at: null,
    last_status: null,
    last_summary: null,
    last_output: null,
    run_count: 0,
    created_at: nowIso,
    updated_at: nowIso,
  };
  schedule.next_run_at = computeNextRunAt(schedule, now);

  db.mcp_schedules = db.mcp_schedules || [];
  db.mcp_schedules.unshift(schedule);
  saveDatabase(db, { touchMutation: false, userId });

  return res.status(201).json(schedule);
});

app.put('/api/integrations/mcp/schedules/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.mcp_schedules = db.mcp_schedules || [];
  const schedule = db.mcp_schedules.find(s => s.id === req.params.id && s.user_id === userId);
  if (!schedule) {
    return res.status(404).json({ error: 'Agendamento MCP não encontrado.' });
  }

  const merged = {
    ...schedule,
    ...req.body,
  };
  const validation = validateScheduleInput(merged);
  if (!validation.valid || !validation.normalized) {
    return res.status(400).json({ error: validation.error || 'Dados de agendamento inválidos.' });
  }

  const n = validation.normalized;
  const now = new Date();
  schedule.name = n.name;
  schedule.command_text = n.command_text;
  schedule.target_kind = n.target_kind;
  schedule.tool_name = n.tool_name;
  schedule.tool_args = n.tool_args;
  schedule.resource_uri = n.resource_uri;
  schedule.frequency = n.frequency;
  schedule.day_of_month = n.day_of_month;
  schedule.day_of_week = n.day_of_week;
  schedule.run_time = n.run_time;
  schedule.run_date = n.run_date;
  schedule.is_active = n.is_active;
  schedule.next_run_at = computeNextRunAt(schedule, now);
  schedule.updated_at = now.toISOString();

  saveDatabase(db, { touchMutation: false, userId });
  return res.json(schedule);
});

app.delete('/api/integrations/mcp/schedules/:id', authMiddleware, (req, res) => {
  const userId = (req as any).user.id;
  db.mcp_schedules = db.mcp_schedules || [];
  const idx = db.mcp_schedules.findIndex(s => s.id === req.params.id && s.user_id === userId);
  if (idx === -1) {
    return res.status(404).json({ error: 'Agendamento MCP não encontrado.' });
  }
  db.mcp_schedules.splice(idx, 1);
  saveDatabase(db, { touchMutation: false, userId });
  return res.json({ success: true });
});

app.post('/api/integrations/mcp/schedules/:id/run', authMiddleware, async (req, res) => {
  const userId = (req as any).user.id;
  db.mcp_schedules = db.mcp_schedules || [];
  const schedule = db.mcp_schedules.find(s => s.id === req.params.id && s.user_id === userId);
  if (!schedule) {
    return res.status(404).json({ error: 'Agendamento MCP não encontrado.' });
  }

  const setting = (db.deskcomm_settings || []).find(s => s.user_id === userId);
  if (setting && setting.mcp_enabled === false) {
    return res.status(403).json({ error: 'Servidor MCP está desativado nas configurações.' });
  }

  const result = await executeScheduledMcpItem(schedule, 'manual');
  return res.json(result);
});

const handleMcpRoute = async (req: express.Request, res: express.Response) => {
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.replace(/^Bearer\s+/i, '').trim()
    : '';
  const token = bearerToken || queryToken;

  db.deskcomm_settings = db.deskcomm_settings || [];

  let user = undefined as (typeof db.users)[number] | undefined;
  let matchingSetting = undefined as (typeof db.deskcomm_settings)[number] | undefined;

  if (token) {
    matchingSetting = db.deskcomm_settings.find(s => s.mcp_api_key && s.mcp_api_key === token);
    if (matchingSetting) {
      user = db.users.find(u => u.id === matchingSetting!.user_id);
    } else {
      user = db.users.find(u => u.id === token);
      if (user) {
        matchingSetting = db.deskcomm_settings.find(s => s.user_id === user!.id);
      }
    }
  } else if ((req as any).user) {
    user = (req as any).user;
    matchingSetting = db.deskcomm_settings.find(s => s.user_id === user!.id);
  }

  if (!user) {
    return res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: {
        code: -32001,
        message: 'Acesso MCP não autorizado. Forneça um token válido via Authorization: Bearer <mcp_api_key>.',
      },
    });
  }

  if (matchingSetting && matchingSetting.mcp_enabled === false) {
    return res.status(403).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: {
        code: -32003,
        message: 'Servidor MCP desativado nas configurações. Ative-o para processar requisições.',
      },
    });
  }

  const userId = user.id;
  const context = buildMcpExecutionContext(userId);

  const mcpReq = req.method === 'GET' || !req.body || Object.keys(req.body).length === 0
    ? { jsonrpc: '2.0' as const, method: 'initialize', id: 1 }
    : req.body;
  const response = await handleMcpJsonRpcRequest(mcpReq, context);

  // Log MCP executions (tools/call & resources/read)
  if (mcpReq.method === 'tools/call' || mcpReq.method === 'resources/read') {
    const eventLabel = mcpReq.method === 'tools/call'
      ? `mcp.tool.${mcpReq.params?.name || 'unknown'}`
      : `mcp.resource.${mcpReq.params?.uri || 'unknown'}`;
    const mcpLog: DeskcommLog = {
      id: crypto.randomUUID(),
      user_id: userId,
      direction: 'mcp',
      event: eventLabel,
      status: response.error ? 'error' : 'success',
      status_code: response.error ? 400 : 200,
      payload: mcpReq,
      response,
      created_at: new Date().toISOString(),
    };
    db.deskcomm_logs = db.deskcomm_logs || [];
    db.deskcomm_logs.unshift(mcpLog);
    if (db.deskcomm_logs.length > 200) db.deskcomm_logs.pop();
    saveDatabase(db, { touchMutation: false, userId });
  }

  res.setHeader('Content-Type', 'application/json');
  return res.json(response);
};

app.post('/api/mcp', handleMcpRoute);
app.get('/api/mcp', handleMcpRoute);

// ============================================================================
// MOUNT VITE IN DEV / STATIC IN PROD
// ============================================================================

// Rota /api/* desconhecida responde 404 em JSON e para aqui. Sem isto a
// requisicao caia no middleware do SPA: na function do Netlify isso significava
// importar 'vite' (devDependency, que nao vai no bundle) e responder 500
// ERR_MODULE_NOT_FOUND para qualquer caminho inventado - foi o 500 do
// GET /api/financial/summary.
app.use('/api', (_req, res) => {
  res.status(404).json({
    error: 'Rota da API não encontrada.',
    rota: `${_req.method} ${_req.originalUrl}`,
  });
});

// Dentro da function serverless o vite (dev server) nunca deve ser montado:
// ele so existe no PC do desenvolvedor. (isServerlessFunction e declarado no
// topo do arquivo, junto com fsWritable.)

async function startServer() {
  const httpServer = http.createServer(app);
  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
  });

  if (process.env.NODE_ENV !== 'production' && !isServerlessFunction) {
    const viteInitPromise = (async () => {
      const viteSpecifier = 'vite';
      const { createServer: createViteServer } = await import(viteSpecifier);
      return createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          watch: null,
        },
        plugins: [
          {
            name: 'disable-vite-client-ws',
            enforce: 'post',
            transform(code: string, id: string) {
              const cleanId = id.split('?')[0].replace(/\\/g, '/');
              if (!cleanId.endsWith('/vite/dist/client/client.mjs')) return null;
              const replaced = code.replace(
                /let\s+wsTransport\s*=\s*createWebSocketModuleRunnerTransport\s*\(\s*\{[\s\S]*?pingInterval:\s*hmrTimeout\s*\}\s*\);/,
                'const wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
              );
              if (replaced === code) return null;
              return { code: replaced, map: null };
            },
          },
        ],
        appType: 'spa',
      });
    })();

    viteInitPromise.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await viteInitPromise;
        return vite.middlewares(req, res, next);
      } catch (err) {
        return next(err);
      }
    });
  } else if (isServerlessFunction) {
    // Na function serverless o Netlify serve o site como arquivo estatico;
    // aqui so existem as rotas /api/*. Qualquer outro caminho responde 404 sem
    // tentar ler um dist que nao esta no bundle da function.
    app.use((_req, res) => {
      res.status(404).json({ error: 'Rota não encontrada.' });
    });
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Background MCP Scheduler Tick (every 30s)
  let isRunningMcpSchedulerTick = false;
  const runDueMcpSchedules = async () => {
    if (isRunningMcpSchedulerTick) return;
    isRunningMcpSchedulerTick = true;
    try {
      const now = new Date();
      const schedules = db.mcp_schedules || [];
      for (const sched of schedules) {
        if (!isScheduleDue(sched, now)) continue;
        const setting = (db.deskcomm_settings || []).find(s => s.user_id === sched.user_id);
        if (setting && setting.mcp_enabled === false) continue;
        try {
          await executeScheduledMcpItem(sched, 'cron');
        } catch (err) {
          console.error(`Erro ao executar agendamento MCP ${sched.id}:`, err);
        }
      }
    } finally {
      isRunningMcpSchedulerTick = false;
    }
  };
  const mcpSchedulerTimer = setInterval(runDueMcpSchedules, 30000);
  if (typeof mcpSchedulerTimer.unref === 'function') {
    mcpSchedulerTimer.unref();
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Financial Manager server running on http://${HOST}:${PORT}`);
  });
}

if (process.env.NETLIFY || process.env.APP_PLATFORM === 'netlify') {
  console.log('Netlify detectado: API em modo serverless (startServer pulado).');
} else {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
