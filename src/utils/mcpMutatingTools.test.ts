import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_MUTATING_TOOLS,
  mcpToolGrava,
  ferramentasGravadorasForaDoRegistry,
} from './mcpMutatingTools';
import { getMcpToolDefinitions } from './deskcommIntegration';

test('mcpMutatingTools: lista unica existe, tem 11 nomes e todos estao no registry do MCP', () => {
  assert.equal(MCP_MUTATING_TOOLS.size, 11, 'lista gravadora mudou: confira servidor e interface');

  const fora = ferramentasGravadorasForaDoRegistry();
  assert.deepEqual(fora, [], 'ferramenta marcada como gravadora que nao existe no registry MCP');
});

test('mcpMutatingTools: só as ferramentas que gravam sao reconhecidas como gravadoras', () => {
  const nomes = getMcpToolDefinitions().map(t => t.name);

  for (const nome of nomes) {
    const esperado = MCP_MUTATING_TOOLS.has(nome);
    assert.equal(mcpToolGrava(nome), esperado, `ferramenta ${nome} classificada de forma errada`);
  }

  assert.equal(mcpToolGrava('get_financial_summary'), false, 'resumo nao grava');
  assert.equal(mcpToolGrava('list_accounts'), false, 'listagem nao grava');
  assert.equal(mcpToolGrava('search_transactions'), false, 'busca nao grava');
  assert.equal(mcpToolGrava(undefined), false);
  assert.equal(mcpToolGrava(null), false);
  assert.equal(mcpToolGrava('ferramenta_inexistente'), false);
});

test('mcpMutatingTools: os nomes esperados estao todos na lista', () => {
  for (const nome of [
    'create_account',
    'create_category',
    'create_transaction',
    'transfer_between_accounts',
    'create_installment_purchase',
    'delete_transaction',
    'create_payable',
    'pay_payable',
    'create_budget',
    'create_goal',
    'contribute_goal',
  ]) {
    assert.ok(MCP_MUTATING_TOOLS.has(nome), `${nome} deve exigir confirmação`);
  }
});
