import { FinancialAccount, Category, Transaction, PayableItem, CategoryBudget, FinancialGoal, CompraParcelada, Parcela } from '../types/financial';

const STORAGE_KEYS = {
  ACCOUNTS: 'fin_persisted_accounts',
  CATEGORIES: 'fin_persisted_categories',
  TRANSACTIONS: 'fin_persisted_transactions',
  PAYABLES: 'fin_persisted_payables',
  BUDGETS: 'fin_persisted_budgets',
  GOALS: 'fin_persisted_goals',
  COMPRAS_PARCELADAS: 'fin_persisted_compras_parceladas',
  PARCELAS: 'fin_persisted_parcelas',
  LAST_SYNC: 'fin_last_sync_timestamp',
};

const IDB_NAME = 'GestorFinanceiroLocalDB';
const IDB_VERSION = 1;
const IDB_STORE = 'keyval';

export interface LocalFinancialStore {
  accounts: FinancialAccount[];
  categories: Category[];
  transactions: Transaction[];
  payables: PayableItem[];
  budgets?: CategoryBudget[];
  goals?: FinancialGoal[];
  compras_parceladas?: CompraParcelada[];
  parcelas?: Parcela[];
}

/**
 * Open or upgrade browser IndexedDB for permanent local storage.
 */
function openIDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return resolve(null);
    }
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists data asynchronously to IndexedDB in the background.
 */
async function setIDBValue(key: string, value: any): Promise<void> {
  try {
    const db = await openIDB();
    if (!db) return;
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
  } catch (err) {
    console.warn('[IndexedDB] Erro ao salvar dados:', err);
  }
}

/**
 * Reads data asynchronously from IndexedDB.
 */
export async function getIDBValue<T>(key: string): Promise<T | null> {
  try {
    const db = await openIDB();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Retrieves all locally cached data from the browser's persistent storage.
 * This data survives browser restarts, PC shutdowns, and server container reboots.
 */
export function getLocalData(): LocalFinancialStore {
  if (typeof window === 'undefined') {
    return { accounts: [], categories: [], transactions: [], payables: [], budgets: [], goals: [] };
  }

  try {
    const accounts = JSON.parse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS) || '[]');
    const categories = JSON.parse(localStorage.getItem(STORAGE_KEYS.CATEGORIES) || '[]');
    const transactions = JSON.parse(localStorage.getItem(STORAGE_KEYS.TRANSACTIONS) || '[]');
    const payables = JSON.parse(localStorage.getItem(STORAGE_KEYS.PAYABLES) || '[]');
    const budgets = JSON.parse(localStorage.getItem(STORAGE_KEYS.BUDGETS) || '[]');
    const goals = JSON.parse(localStorage.getItem(STORAGE_KEYS.GOALS) || '[]');
    const compras_parceladas = JSON.parse(localStorage.getItem(STORAGE_KEYS.COMPRAS_PARCELADAS) || '[]');
    const parcelas = JSON.parse(localStorage.getItem(STORAGE_KEYS.PARCELAS) || '[]');

    return {
      accounts: Array.isArray(accounts) ? accounts : [],
      categories: Array.isArray(categories) ? categories : [],
      transactions: Array.isArray(transactions) ? transactions : [],
      payables: Array.isArray(payables) ? payables : [],
      budgets: Array.isArray(budgets) ? budgets : [],
      goals: Array.isArray(goals) ? goals : [],
      compras_parceladas: Array.isArray(compras_parceladas) ? compras_parceladas : [],
      parcelas: Array.isArray(parcelas) ? parcelas : [],
    };
  } catch (err) {
    console.error('Falha ao ler dados locais persistidos:', err);
    return { accounts: [], categories: [], transactions: [], payables: [], budgets: [], goals: [], compras_parceladas: [], parcelas: [] };
  }
}

/**
 * Persists financial data directly to the user's local browser storage (both localStorage and IndexedDB).
 */
export function saveLocalData(data: Partial<LocalFinancialStore>): void {
  if (typeof window === 'undefined') return;

  try {
    if (data.accounts) {
      localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(data.accounts));
      setIDBValue('accounts', data.accounts);
    }
    if (data.categories) {
      localStorage.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(data.categories));
      setIDBValue('categories', data.categories);
    }
    if (data.transactions) {
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(data.transactions));
      setIDBValue('transactions', data.transactions);
    }
    if (data.payables) {
      localStorage.setItem(STORAGE_KEYS.PAYABLES, JSON.stringify(data.payables));
      setIDBValue('payables', data.payables);
    }
    if (data.budgets) {
      localStorage.setItem(STORAGE_KEYS.BUDGETS, JSON.stringify(data.budgets));
      setIDBValue('budgets', data.budgets);
    }
    if (data.goals) {
      localStorage.setItem(STORAGE_KEYS.GOALS, JSON.stringify(data.goals));
      setIDBValue('goals', data.goals);
    }
    if (data.compras_parceladas) {
      localStorage.setItem(STORAGE_KEYS.COMPRAS_PARCELADAS, JSON.stringify(data.compras_parceladas));
      setIDBValue('compras_parceladas', data.compras_parceladas);
    }
    if (data.parcelas) {
      localStorage.setItem(STORAGE_KEYS.PARCELAS, JSON.stringify(data.parcelas));
      setIDBValue('parcelas', data.parcelas);
    }
    localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toISOString());
  } catch (err) {
    console.error('Falha ao salvar dados no armazenamento local:', err);
  }
}

/**
 * PRD v2.6 Section 6.2: Deterministic conflict resolution for same id:
 * 1. Highest updated_at wins.
 * 2. Highest version wins in tie.
 * 3. Server (remote) wins in persistent tie.
 */
function resolveConflict<T extends { id: string; updated_at?: string; version?: number }>(local: T, remote: T): T {
  const localTime = new Date(local.updated_at || 0).getTime();
  const remoteTime = new Date(remote.updated_at || 0).getTime();

  if (localTime > remoteTime) return local;
  if (remoteTime > localTime) return remote;

  const localVer = local.version || 1;
  const remoteVer = remote.version || 1;
  if (localVer > remoteVer) return local;
  if (remoteVer > localVer) return remote;

  return remote;
}

/**
 * Non-destructive bidirectional merger of two financial stores per PRD v2.6.
 * Guarantees that neither client nor server ever loses records.
 */
export function mergeFinancialStores(
  local: LocalFinancialStore,
  remote: LocalFinancialStore
): { merged: LocalFinancialStore; hasLocalNewItems: boolean } {
  let hasLocalNewItems = false;

  // Accounts
  const accMap = new Map<string, FinancialAccount>();
  for (const a of remote.accounts || []) if (a && a.id) accMap.set(a.id, a);
  for (const a of local.accounts || []) {
    if (a && a.id) {
      if (!accMap.has(a.id)) {
        accMap.set(a.id, a);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(a, accMap.get(a.id)!);
        accMap.set(a.id, winner);
        if (winner === a) hasLocalNewItems = true;
      }
    }
  }

  // Categories
  const catMap = new Map<string, Category>();
  for (const c of remote.categories || []) if (c && c.id) catMap.set(c.id, c);
  for (const c of local.categories || []) {
    if (c && c.id) {
      if (!catMap.has(c.id)) {
        catMap.set(c.id, c);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(c, catMap.get(c.id)!);
        catMap.set(c.id, winner);
        if (winner === c) hasLocalNewItems = true;
      }
    }
  }

  // Transactions
  const txMap = new Map<string, Transaction>();
  for (const t of remote.transactions || []) if (t && t.id) txMap.set(t.id, t);
  for (const t of local.transactions || []) {
    if (t && t.id) {
      if (!txMap.has(t.id)) {
        txMap.set(t.id, t);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(t, txMap.get(t.id)!);
        txMap.set(t.id, winner);
        if (winner === t) hasLocalNewItems = true;
      }
    }
  }

  // Payables
  const payMap = new Map<string, PayableItem>();
  for (const p of remote.payables || []) if (p && p.id) payMap.set(p.id, p);
  for (const p of local.payables || []) {
    if (p && p.id) {
      if (!payMap.has(p.id)) {
        payMap.set(p.id, p);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(p, payMap.get(p.id)!);
        payMap.set(p.id, winner);
        if (winner === p) hasLocalNewItems = true;
      }
    }
  }

  // Budgets
  const budgetMap = new Map<string, CategoryBudget>();
  for (const b of remote.budgets || []) if (b && b.id) budgetMap.set(b.id, b);
  for (const b of local.budgets || []) {
    if (b && b.id) {
      if (!budgetMap.has(b.id)) {
        budgetMap.set(b.id, b);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(b, budgetMap.get(b.id)!);
        budgetMap.set(b.id, winner);
        if (winner === b) hasLocalNewItems = true;
      }
    }
  }

  // Goals
  const goalMap = new Map<string, FinancialGoal>();
  for (const g of remote.goals || []) if (g && g.id) goalMap.set(g.id, g);
  for (const g of local.goals || []) {
    if (g && g.id) {
      if (!goalMap.has(g.id)) {
        goalMap.set(g.id, g);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(g, goalMap.get(g.id)!);
        goalMap.set(g.id, winner);
        if (winner === g) hasLocalNewItems = true;
      }
    }
  }

  // Compras Parceladas
  const compraMap = new Map<string, CompraParcelada>();
  for (const c of remote.compras_parceladas || []) if (c && c.id) compraMap.set(c.id, c);
  for (const c of local.compras_parceladas || []) {
    if (c && c.id) {
      if (!compraMap.has(c.id)) {
        compraMap.set(c.id, c);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(c, compraMap.get(c.id)!);
        compraMap.set(c.id, winner);
        if (winner === c) hasLocalNewItems = true;
      }
    }
  }

  // Parcelas
  const parcelaMap = new Map<string, Parcela>();
  for (const p of remote.parcelas || []) if (p && p.id) parcelaMap.set(p.id, p);
  for (const p of local.parcelas || []) {
    if (p && p.id) {
      if (!parcelaMap.has(p.id)) {
        parcelaMap.set(p.id, p);
        hasLocalNewItems = true;
      } else {
        const winner = resolveConflict(p, parcelaMap.get(p.id)!);
        parcelaMap.set(p.id, winner);
        if (winner === p) hasLocalNewItems = true;
      }
    }
  }

  return {
    merged: {
      accounts: Array.from(accMap.values()),
      categories: Array.from(catMap.values()),
      transactions: Array.from(txMap.values()),
      payables: Array.from(payMap.values()),
      budgets: Array.from(budgetMap.values()),
      goals: Array.from(goalMap.values()),
      compras_parceladas: Array.from(compraMap.values()),
      parcelas: Array.from(parcelaMap.values()),
    },
    hasLocalNewItems,
  };
}

/**
 * Generates and downloads a complete .json backup file to the user's computer.
 */
export function exportBackupJSON(
  accounts: FinancialAccount[],
  categories: Category[],
  transactions: Transaction[],
  payables: PayableItem[],
  compras_parceladas: CompraParcelada[] = [],
  parcelas: Parcela[] = []
): void {
  const exportData = {
    version: '2.1',
    export_date: new Date().toISOString(),
    system: 'Gestor Financeiro Pessoal',
    user_email: 'henriquerodrigues0807@gmail.com',
    data: {
      accounts,
      categories,
      transactions,
      payables,
      compras_parceladas,
      parcelas,
    },
    counts: {
      accounts: accounts.length,
      categories: categories.length,
      transactions: transactions.length,
      payables: payables.length,
      compras_parceladas: compras_parceladas.length,
      parcelas: parcelas.length,
    },
  };

  const jsonStr = JSON.stringify(exportData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  const now = new Date();
  const dateTag = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  link.setAttribute('href', url);
  link.setAttribute('download', `backup_gestor_financeiro_${dateTag}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Reads and parses an uploaded .json backup file.
 */
export function parseFinancialBackupData(parsed: unknown): LocalFinancialStore {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Formato de backup inválido. Selecione um backup exportado pelo Gesto Financeiro.');
  }

  const backup = parsed as Record<string, any>;
  const data = backup.data && typeof backup.data === 'object' && !Array.isArray(backup.data)
    ? backup.data
    : backup;
  const financialCollections = [
    'accounts',
    'financial_accounts',
    'categories',
    'transactions',
    'payables',
    'payable_items',
    'compras_parceladas',
    'parcelas',
  ];

  if (!financialCollections.some((key) => Array.isArray(data[key]))) {
    const ecclesiaStorage = backup.localStorage;
    if (
      backup.sistema === 'Ecclesia CRM' ||
      (ecclesiaStorage && typeof ecclesiaStorage === 'object' && 'ecclesia_members_data' in ecclesiaStorage)
    ) {
      throw new Error('Este arquivo é um backup do Ecclesia CRM e não pode ser restaurado no Gesto Financeiro. Nenhum dado foi alterado.');
    }
    throw new Error('Formato de backup incompatível. Selecione um backup exportado pelo Gesto Financeiro.');
  }

  const accounts = Array.isArray(data.accounts) ? data.accounts : (Array.isArray(data.financial_accounts) ? data.financial_accounts : []);
  const categories = Array.isArray(data.categories) ? data.categories : [];
  const transactions = Array.isArray(data.transactions) ? data.transactions : [];
  const payables = Array.isArray(data.payables) ? data.payables : (Array.isArray(data.payable_items) ? data.payable_items : []);
  const compras_parceladas = Array.isArray(data.compras_parceladas) ? data.compras_parceladas : [];
  const parcelas = Array.isArray(data.parcelas) ? data.parcelas : [];

  return { accounts, categories, transactions, payables, compras_parceladas, parcelas };
}

export function parseBackupJSON(file: File): Promise<LocalFinancialStore> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      let parsed: unknown;
      try {
        const text = e.target?.result as string;
        parsed = JSON.parse(text);
      } catch (err: any) {
        reject(new Error('Arquivo de backup inválido ou corrompido: ' + err.message));
        return;
      }

      try {
        resolve(parseFinancialBackupData(parsed));
      } catch (err: any) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo de backup selecionado.'));
    reader.readAsText(file);
  });
}

/**
 * Completely clears all local storage (localStorage and IndexedDB)
 * to ensure no cached records are restored after a hard reset.
 */
export function clearLocalData(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEYS.ACCOUNTS);
    localStorage.removeItem(STORAGE_KEYS.CATEGORIES);
    localStorage.removeItem(STORAGE_KEYS.TRANSACTIONS);
    localStorage.removeItem(STORAGE_KEYS.PAYABLES);
    localStorage.removeItem(STORAGE_KEYS.BUDGETS);
    localStorage.removeItem(STORAGE_KEYS.GOALS);
    localStorage.removeItem(STORAGE_KEYS.COMPRAS_PARCELADAS);
    localStorage.removeItem(STORAGE_KEYS.PARCELAS);
    localStorage.removeItem(STORAGE_KEYS.LAST_SYNC);
    setIDBValue('accounts', []);
    setIDBValue('categories', []);
    setIDBValue('transactions', []);
    setIDBValue('payables', []);
    setIDBValue('budgets', []);
    setIDBValue('goals', []);
    setIDBValue('compras_parceladas', []);
    setIDBValue('parcelas', []);
  } catch (err) {
    console.error('Falha ao limpar dados locais:', err);
  }
}
