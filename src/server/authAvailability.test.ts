import test from 'node:test';
import assert from 'node:assert/strict';
import { bancoIndisponivelNaFunction } from './authAvailability';

test('authAvailability: function sem banco responde indisponível, não 401', () => {
  assert.equal(
    bancoIndisponivelNaFunction({ isServerless: true, temBanco: false }),
    true,
    'instância da function que falhou ao hidratar deve recusar como 503'
  );
});

test('authAvailability: com banco hidratado a autenticação segue normal', () => {
  assert.equal(
    bancoIndisponivelNaFunction({ isServerless: true, temBanco: true }),
    false,
    'instância saudável autentica normalmente'
  );
});

test('authAvailability: em dev local (arquivo em disco) nada muda', () => {
  assert.equal(
    bancoIndisponivelNaFunction({ isServerless: false, temBanco: false }),
    false,
    'fora da function o banco local é a fonte da verdade'
  );
});
