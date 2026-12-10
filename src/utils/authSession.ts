// Regra de persistência da sessão no navegador.
//
// Só uma recusa definitiva do servidor (401) apaga o token salvo. Erro de
// rede, 5xx ou uma instância da function sem banco (503) são transitórios:
// apagar a sessão por causa deles derrubava o usuário logado no meio do uso —
// foi exatamente o bug do reload caindo na tela de login.
//
// `null` representa falha de rede (não recebemos status nenhum).
export function deveRemoverToken(status: number | null): boolean {
  return status === 401;
}

// Id da conta criada na primeira execução (a semente). Na produção esse id é
// a conta REAL do dono, porque o vínculo do Supabase devolve o usuário do
// e-mail dele — e é esse id que aparece no bundle do site.
//
// O guard antigo descartava qualquer sessão com esse id antes de falar com o
// servidor ("sem silent sign-in do usuário demo"), mas como a conta do dono é
// esse id, todo reload dele caía na tela de login. Quem passa a validar a
// sessão é o servidor (/api/auth/me): o cliente não rejeita mais por id.
export const LEGACY_DEFAULT_TOKEN = 'f3c8913a-68e5-40be-bfd9-f4d5da9c482f';

// true = não há nada para restaurar. Um token presente sempre vem de um login
// autenticado (login, cadastro ou sessão Supabase gravam o token que o
// servidor devolveu) e é confirmado por /api/auth/me antes de a tela abrir.
export function deveIgnorarTokenSalvo(opcoes: { token: string | null }): boolean {
  return !opcoes.token;
}

// ---------------------------------------------------------------------------
// "Lembrar-me" na tela de login
// ---------------------------------------------------------------------------
// Marcado (padrão): o token fica no localStorage e a sessão sobrevive a
// recarregar a página e a fechar o navegador.
// Desmarcado: o token fica no sessionStorage — vale só para esta aba e some
// quando a aba é fechada.
// A preferência do checkbox fica guardada para a próxima vez.

export const CHAVE_TOKEN_PERMANENTE = 'fin_token';
export const CHAVE_TOKEN_ABA = 'fin_token_aba';
export const CHAVE_LEMBRAR_ME = 'fin_lembrar_me';

export interface StorageLike {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export function gravarTokenSessao(
  permanente: StorageLike,
  aba: StorageLike,
  token: string,
  lembrar: boolean
): void {
  if (lembrar) {
    permanente.setItem(CHAVE_TOKEN_PERMANENTE, token);
    aba.removeItem(CHAVE_TOKEN_ABA);
  } else {
    aba.setItem(CHAVE_TOKEN_ABA, token);
    permanente.removeItem(CHAVE_TOKEN_PERMANENTE);
  }
}

export function lerTokenSalvo(permanente: StorageLike, aba: StorageLike): string | null {
  return permanente.getItem(CHAVE_TOKEN_PERMANENTE) || aba.getItem(CHAVE_TOKEN_ABA) || null;
}

export function apagarTokenSessao(permanente: StorageLike, aba: StorageLike): void {
  permanente.removeItem(CHAVE_TOKEN_PERMANENTE);
  aba.removeItem(CHAVE_TOKEN_ABA);
}

// Preferência do checkbox: guardada no localStorage (por usuário do navegador),
// sempre presente por padrão para não mudar o comportamento de quem já entra.
export function lerLembrarMe(permanente: StorageLike): boolean {
  return permanente.getItem(CHAVE_LEMBRAR_ME) !== '0';
}

export function salvarLembrarMe(permanente: StorageLike, lembrar: boolean): void {
  permanente.setItem(CHAVE_LEMBRAR_ME, lembrar ? '1' : '0');
}

// Acesso aos dois armazenamentos do navegador (nulo fora do browser, em teste).
export function storagesDoNavegador(): { permanente: StorageLike; aba: StorageLike } | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!window.localStorage || !window.sessionStorage) return null;
    return { permanente: window.localStorage, aba: window.sessionStorage };
  } catch {
    // modo privado com armazenamento bloqueado
    return null;
  }
}

// Atalhos para o resto do app: leem/gravam a sessão no lugar certo sem cada
// chamada precisar conhecer as duas chaves.
export function lerTokenSalvoDoNavegador(): string | null {
  const s = storagesDoNavegador();
  return s ? lerTokenSalvo(s.permanente, s.aba) : null;
}

export function gravarTokenDoNavegador(token: string, lembrar?: boolean): void {
  const s = storagesDoNavegador();
  if (!s) return;
  const prefereLembrar = lembrar ?? lerLembrarMe(s.permanente);
  gravarTokenSessao(s.permanente, s.aba, token, prefereLembrar);
}

export function apagarTokenDoNavegador(): void {
  const s = storagesDoNavegador();
  if (!s) return;
  apagarTokenSessao(s.permanente, s.aba);
}
