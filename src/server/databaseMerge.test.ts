import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectionIdentity,
  dedupeCollection,
  compactDatabaseSnapshot,
  mergeDatabaseSnapshot,
} from './databaseMerge';

function dbBase() {
  return {
    users: [{ id: 'u1', email: 'a@x.com' }],
    transactions: [
      { id: 'tx1', user_id: 'u1', amount: 10, updated_at: '2026-12-01T00:00:00Z' },
      { id: 'tx2', user_id: 'u1', amount: 20, updated_at: '2026-12-01T00:00:00Z' },
    ],
    payable_items: [] as any[],
    wa_settings: [{ user_id: 'u1', allow_write_actions: false, daily_message_limit: 100, updated_at: '2026-12-01T00:00:00Z' }],
    deskcomm_settings: [{ user_id: 'u1', enabled: false, updated_at: '2026-12-01T00:00:00Z' }],
  };
}

test('collectionIdentity: usa id quando existe, senão a chave composta da coleção', () => {
  assert.equal(collectionIdentity('transactions', { id: 'tx1' }), 'id:tx1');
  assert.equal(collectionIdentity('wa_settings', { user_id: 'u1' }), 'key:user_id=u1');
  assert.equal(collectionIdentity('deskcomm_settings', { user_id: 'u1' }), 'key:user_id=u1');
  // wa_settings sem user_id e deskcomm_settings de outra coleção não ganham identidade
  assert.equal(collectionIdentity('wa_settings', { allow_write_actions: true }), null);
  assert.equal(collectionIdentity('transacoes_avulsas', { user_id: 'u1' }), null);
  assert.equal(collectionIdentity('t', null), null);
});

test('mergeDatabaseSnapshot: conflito de gravacao nao duplica configuracao sem id (causa do blob de 130 MB)', () => {
  let remoto: any = dbBase();

  // Dez conflitos de compare-and-swap seguidos (duas instancias gravando).
  for (let rodada = 0; rodada < 10; rodada++) {
    const local: any = JSON.parse(JSON.stringify(remoto));
    local.wa_settings[0].daily_message_limit = 100 + rodada;
    local.wa_settings[0].updated_at = `2026-12-02T00:00:0${rodada}Z`;
    local.deskcomm_settings[0].enabled = rodada % 2 === 0;
    local.deskcomm_settings[0].updated_at = `2026-12-02T00:00:0${rodada}Z`;
    remoto = mergeDatabaseSnapshot(remoto, local);
  }

  assert.equal(remoto.wa_settings.length, 1, 'wa_settings continua com uma linha por usuario');
  assert.equal(remoto.deskcomm_settings.length, 1, 'deskcomm_settings continua com uma linha por usuario');
  assert.equal(remoto.transactions.length, 2, 'movimentacoes nao mudam de tamanho');
  assert.equal(remoto.wa_settings[0].daily_message_limit, 109, 'a ultima alteracao local permanece');
  assert.equal(remoto.deskcomm_settings[0].enabled, false, 'ultimo valor (rodada 9, impar) permanece');
});

test('mergeDatabaseSnapshot: itens com id continuam unidos por id e a copia local vence', () => {
  const remoto: any = dbBase();
  const local: any = JSON.parse(JSON.stringify(remoto));
  local.transactions[0].amount = 999;
  local.transactions[0].updated_at = '2026-12-05T00:00:00Z';
  local.transactions.push({ id: 'tx3', user_id: 'u1', amount: 5, updated_at: '2026-12-05T00:00:00Z' });

  const merged = mergeDatabaseSnapshot(remoto, local);

  assert.equal(merged.transactions.length, 3);
  assert.equal(merged.transactions.find((t: any) => t.id === 'tx1').amount, 999);
  assert.ok(merged.transactions.some((t: any) => t.id === 'tx3'));
});

test('mergeDatabaseSnapshot: o mais recentemente atualizado vence na configuracao duplicada', () => {
  const remoto: any = dbBase();
  remoto.wa_settings.push({ user_id: 'u1', daily_message_limit: 7, updated_at: '2026-12-09T00:00:00Z' });

  const merged = mergeDatabaseSnapshot(remoto, remoto);

  assert.equal(merged.wa_settings.length, 1);
  assert.equal(merged.wa_settings[0].daily_message_limit, 7);
});

test('mergeDatabaseSnapshot: itens sem identidade nenhuma continuam os dois lados', () => {
  const remoto: any = { users: [{ id: 'u1' }], tags: ['a', 'b'] };
  const local: any = { users: [{ id: 'u1' }], tags: ['b', 'c'] };
  const merged = mergeDatabaseSnapshot(remoto, local);
  assert.deepEqual(merged.tags, ['a', 'b', 'b', 'c']);
});

test('dedupeCollection: mantem todos os itens quando cada um tem identidade propria', () => {
  const itens = [
    { id: 'a', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'b', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'c', updated_at: '2026-12-01T00:00:00Z' },
  ];
  const { kept, removed } = dedupeCollection('transactions', itens);
  assert.equal(kept.length, 3);
  assert.equal(removed, 0);
});

test('compactDatabaseSnapshot: compacta configuracao multiplicada e nao toca em dado financeiro', () => {
  const db: any = dbBase();
  // Estado do blob doente: a mesma configuracao repetida milhares de vezes.
  for (let i = 0; i < 5000; i++) {
    db.wa_settings.push({ ...db.wa_settings[0] });
    db.deskcomm_settings.push({ ...db.deskcomm_settings[0] });
  }
  assert.equal(db.wa_settings.length, 5001);

  const resultado = compactDatabaseSnapshot(db);

  assert.equal(db.wa_settings.length, 1);
  assert.equal(db.deskcomm_settings.length, 1);
  assert.equal(resultado.removidos, 10000);
  assert.equal(resultado.colecoes.wa_settings, 5000);
  assert.equal(db.transactions.length, 2, 'movimentacoes intocadas');
  assert.ok('users' in db && db.users.length === 1);
});
