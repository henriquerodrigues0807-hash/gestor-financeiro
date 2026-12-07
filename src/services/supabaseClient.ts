// Supabase Client — vinculado ao projeto Supabase via .env
// (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) ou por override manual em
// localStorage (fin_supabase_url / fin_supabase_key).
import { createClient, SupabaseClient } from '@supabase/supabase-js';

const LS_URL = 'fin_supabase_url';
const LS_KEY = 'fin_supabase_key';

let cached: SupabaseClient | null = null;
let cachedSig = '';

export interface SupabaseConfig {
  url: string;
  key: string;
  origin: 'env' | 'override';
}

function resolveConfig(): SupabaseConfig {
  let url = '';
  let key = '';
  let origin: 'env' | 'override' = 'env';
  if (typeof window !== 'undefined') {
    try {
      url = localStorage.getItem(LS_URL) || '';
      key = localStorage.getItem(LS_KEY) || '';
      if (url && key) origin = 'override';
    } catch {
      // localStorage indisponível (modo privado) — segue com .env
    }
  }
  if (!url || !key) {
    const env = ((import.meta as any).env || {}) as Record<string, string>;
    url = url || env.VITE_SUPABASE_URL || '';
    key = key || env.VITE_SUPABASE_ANON_KEY || '';
    origin = 'env';
  }
  return { url: String(url).trim(), key: String(key).trim(), origin };
}

export function getSupabaseUrl(): string {
  return resolveConfig().url;
}

export function getSupabaseOrigin(): 'env' | 'override' {
  return resolveConfig().origin;
}

export function getSupabase(): SupabaseClient | null {
  const { url, key } = resolveConfig();
  if (!url || !key) return null;
  const sig = `${url}|${key}`;
  if (cached && cachedSig === sig) return cached;
  try {
    cached = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    cachedSig = sig;
    return cached;
  } catch {
    cached = null;
    cachedSig = '';
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  const { url, key } = resolveConfig();
  return Boolean(url && key && /^https?:\/\/.+/.test(url));
}

export function disconnectSupabase(): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(LS_URL);
      localStorage.removeItem(LS_KEY);
    } catch {
      // ignorar
    }
  }
  cached = null;
  cachedSig = '';
}

export function configureCustomSupabase(
  url: string,
  key: string
): { success: boolean; error?: string } {
  const u = String(url || '').trim();
  const k = String(key || '').trim();
  if (!/^https?:\/\/.+/.test(u)) {
    return { success: false, error: 'URL inválida. Use o formato https://xxx.supabase.co' };
  }
  if (k.length < 20) {
    return { success: false, error: 'Chave muito curta (mínimo 20 caracteres).' };
  }
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LS_URL, u);
      localStorage.setItem(LS_KEY, k);
    } catch {
      return { success: false, error: 'Não foi possível salvar no navegador.' };
    }
  }
  cached = null;
  cachedSig = '';
  return { success: true };
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  const sb = getSupabase();
  if (!sb) {
    return {
      ok: false,
      message: 'Supabase não configurado: falta VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY no .env.',
    };
  }
  const { url, key } = resolveConfig();
  try {
    const health = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: key },
    });
    if (!health.ok) {
      return { ok: false, message: `Autenticação respondeu HTTP ${health.status}.` };
    }
    const { error } = await sb.from('profiles').select('id', { head: true, count: 'exact' });
    if (error) {
      if (String((error as any).code) === 'PGRST205') {
        return {
          ok: false,
          message: 'Conectado, mas as tabelas ainda não existem no banco (rode a migration supabase/migrations).',
        };
      }
      return { ok: false, message: error.message };
    }
    const host = new URL(url).host;
    return { ok: true, message: `Conectado ao Supabase (${host}) — autenticação e tabelas acessíveis.` };
  } catch (e: any) {
    return { ok: false, message: `Falha de rede: ${e?.message || e}` };
  }
}
