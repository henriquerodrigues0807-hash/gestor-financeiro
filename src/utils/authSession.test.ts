import test from 'node:test';
import assert from 'node:assert/strict';
import { deveRemoverToken, deveIgnorarTokenSalvo, LEGACY_DEFAULT_TOKEN } from './authSession';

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
