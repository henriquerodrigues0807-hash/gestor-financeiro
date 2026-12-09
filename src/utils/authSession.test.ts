import test from 'node:test';
import assert from 'node:assert/strict';
import { deveRemoverToken } from './authSession';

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
