import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deveRemoverToken,
  deveIgnorarTokenSalvo,
  LEGACY_DEFAULT_TOKEN,
  gravarTokenSessao,
  lerTokenSalvo,
  apagarTokenSessao,
  lerLembrarMe,
  salvarLembrarMe,
  CHAVE_TOKEN_PERMANENTE,
  CHAVE_TOKEN_ABA,
  CHAVE_LEMBRAR_ME,
  StorageLike,
} from './authSession';

function storageFake(): StorageLike & { dados: Record<string, string> } {
  const dados: Record<string, string> = {};
  return {
    dados,
    getItem: (chave: string) => (chave in dados ? dados[chave] : null),
    setItem: (chave: string, valor: string) => {
      dados[chave] = valor;
    },
    removeItem: (chave: string) => {
      delete dados[chave];
    },
  };
}

test('authSession: só um 401 definitivo apaga a sessão salva', () => {
  assert.equal(deveRemoverToken(401), true, '401 = sessão realmente inválida, apaga');

  // Transitórios: apagar aqui derrubava o usuário logado no meio do uso
  // (foi o bug do reload caindo na tela de login).
  assert.equal(deveRemoverToken(null), false, 'falha de rede não apaga');
  assert.equal(deveRemoverToken(500), false, '500 não apaga');
  assert.equal(deveRemoverToken(502), false, '502 não apaga');
  assert.equal(deveRemoverToken(503), false, '503 (instância sem banco) não apaga');
  assert.equal(deveRemoverToken(404), false, '404 não apaga');
  assert.equal(deveRemoverToken(403), false, '403 não apaga');
  assert.equal(deveRemoverToken(200), false, '200 não apaga');
});

test('authSession: o guard do token legado não derruba mais a sessão de quem entrou de verdade', () => {
  // Caso real do dono: na produção a conta dele É o id da semente, e esse id
  // é o que o vínculo do Supabase devolve. O guard antigo descartava esse id
  // antes de falar com o servidor, então todo reload dele caía no login.
  assert.equal(
    deveIgnorarTokenSalvo({ token: LEGACY_DEFAULT_TOKEN }),
    false,
    'token com o id legado passa a ser validado pelo servidor, não rejeitado pelo cliente'
  );

  // Tokens comuns seguem o mesmo caminho: quem decide é /api/auth/me.
  assert.equal(deveIgnorarTokenSalvo({ token: 'outro-id-qualquer' }), false);

  // Sem token salvo não há o que restaurar.
  assert.equal(deveIgnorarTokenSalvo({ token: null }), true);
});

test('authSession: Lembrar-me guarda a sessão no navegador; sem ele, só nesta aba', () => {
  const permanente = storageFake();
  const aba = storageFake();

  // Marcado (padrão): token no localStorage e a aba fica limpa
  gravarTokenSessao(permanente, aba, 'token-1', true);
  assert.equal(permanente.getItem(CHAVE_TOKEN_PERMANENTE), 'token-1');
  assert.equal(aba.getItem(CHAVE_TOKEN_ABA), null);

  // Desmarcado: token no sessionStorage e o permanente é limpo
  gravarTokenSessao(permanente, aba, 'token-2', false);
  assert.equal(aba.getItem(CHAVE_TOKEN_ABA), 'token-2');
  assert.equal(permanente.getItem(CHAVE_TOKEN_PERMANENTE), null);

  // A leitura acha nos dois lugares (permanente primeiro)
  assert.equal(lerTokenSalvo(permanente, aba), 'token-2');
  gravarTokenSessao(permanente, aba, 'token-3', true);
  assert.equal(lerTokenSalvo(permanente, aba), 'token-3');

  // Sair da conta limpa os dois lugares
  apagarTokenSessao(permanente, aba);
  assert.equal(lerTokenSalvo(permanente, aba), null);
});

test('authSession: preferência do Lembrar-me fica guardada e vem marcada por padrão', () => {
  const permanente = storageFake();

  assert.equal(lerLembrarMe(permanente), true, 'sem preferência salva, vem marcado');
  assert.equal(permanente.getItem(CHAVE_LEMBRAR_ME), null);

  salvarLembrarMe(permanente, false);
  assert.equal(lerLembrarMe(permanente), false);
  assert.equal(permanente.getItem(CHAVE_LEMBRAR_ME), '0');

  salvarLembrarMe(permanente, true);
  assert.equal(lerLembrarMe(permanente), true);
  assert.equal(permanente.getItem(CHAVE_LEMBRAR_ME), '1');
});
