// União de snapshots do banco em Netlify Blobs (compare-and-swap).
//
// Por que este módulo existe separado do server.ts: o merge roda em toda
// gravação conflituosa e precisava de teste. O bug real: itens **sem campo
// `id`** (wa_settings e deskcomm_settings são configuracoes keyed por
// user_id) eram empurrados dos dois lados a cada conflito. Com duas
// instâncias gravando, cada conflito dobrava essas listas — o blob `db`
// chegou a 130 MB e as funções estouravam 1 GB (502 Runtime.OutOfMemory em
// PUT/DELETE e até em GET).

// Coleções de configuração sem `id`: a identidade é a chave indicada.
const KEYLESS_ID_FIELDS: Record<string, string[]> = {
  wa_settings: ['user_id'],
  deskcomm_settings: ['user_id'],
};

/** Identidade estável de um item: `id`, senão a chave composta da coleção. */
export function collectionIdentity(collection: string, item: any): string | null {
  if (!item || typeof item !== 'object') return null;
  if (item.id !== undefined && item.id !== null && String(item.id).length > 0) {
    return `id:${String(item.id)}`;
  }
  const fields = KEYLESS_ID_FIELDS[collection];
  if (!fields) return null;
  const parts: string[] = [];
  for (const field of fields) {
    const value = item[field];
    if (value === undefined || value === null || String(value).length === 0) return null;
    parts.push(`${field}=${String(value)}`);
  }
  return `key:${parts.join('&')}`;
}

function updatedMillis(item: any): number {
  const raw = String(item?.updated_at || item?.created_at || '');
  const t = Date.parse(raw);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Remove duplicados de uma coleção. Para itens com a mesma identidade fica o
 * mais recentemente atualizado (em conflito de conteúdo, o mais novo vence).
 * Retorna a lista limpa e quantos itens caíram.
 */
export function dedupeCollection(collection: string, items: any[]): { kept: any[]; removed: number } {
  if (!Array.isArray(items)) return { kept: items as any, removed: 0 };

  const byIdentity = new Map<string, any>();
  const ordem: string[] = [];
  const semIdentidade: any[] = [];

  for (const item of items) {
    const identity = collectionIdentity(collection, item);
    if (identity === null) {
      semIdentidade.push(item);
      continue;
    }
    const anterior = byIdentity.get(identity);
    if (!anterior) {
      byIdentity.set(identity, item);
      ordem.push(identity);
      continue;
    }
    if (anterior === item) continue; // mesma referência, nada a fazer
    byIdentity.set(identity, updatedMillis(item) >= updatedMillis(anterior) ? item : anterior);
  }

  const deduplicados = ordem.map(identity => byIdentity.get(identity));
  return { kept: [...deduplicados, ...semIdentidade], removed: items.length - (deduplicados.length + semIdentidade.length) };
}

/**
 * Compacta todas as coleções known-duplicáveis do snapshot, no lugar.
 * Usado depois de hidratar o banco: as cópias duplicadas de configuração não
 * significam nada e eram elas que estouravam a memória da function.
 * Nenhum dado financeiro (transações, contas a pagar, parcelas) é tocado:
 * esses itens têm `id` e continuam todos aqui.
 */
export function compactDatabaseSnapshot(database: any): { removidos: number; colecoes: Record<string, number> } {
  const colecoes: Record<string, number> = {};
  let removidos = 0;
  if (!database || typeof database !== 'object') return { removidos, colecoes };

  for (const key of Object.keys(database)) {
    const valor = database[key];
    if (!Array.isArray(valor)) continue;
    const { kept, removed } = dedupeCollection(key, valor);
    if (removed > 0) {
      database[key] = kept;
      colecoes[key] = removed;
      removidos += removed;
    }
  }
  return { removidos, colecoes };
}

/**
 * Une a copia remota (gravada por outra instancia) com a local (que tem a
 * mutacao desta requisicao). Itens com a mesma identidade viram um so,
 * valendo o mais recentemente atualizado — na pratica a mutacao desta
 * requisicao, porque ela mexe em updated_at. Itens que so existem em um lado
 * sao mantidos; itens sem identidade nenhuma (strings, registros historicos)
 * seguem os dois.
 */
export function mergeDatabaseSnapshot(remote: any, local: any): any {
  if (!remote || typeof remote !== 'object' || !Array.isArray(remote.users)) return local;
  if (!local || typeof local !== 'object' || !Array.isArray(local.users)) return remote;

  const merged: any = { ...remote, ...local };

  for (const key of Object.keys(local)) {
    const l = local[key];
    const r = remote[key];
    if (!Array.isArray(l) || !Array.isArray(r)) continue;
    merged[key] = dedupeCollection(key, [...r, ...l]).kept; // local vence
  }

  for (const key of Object.keys(remote)) {
    if (!(key in local)) merged[key] = remote[key];
  }

  return merged;
}
