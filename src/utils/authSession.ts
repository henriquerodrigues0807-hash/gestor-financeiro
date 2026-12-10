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
