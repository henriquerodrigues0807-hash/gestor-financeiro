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
