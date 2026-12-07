import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFinancialBackupData } from './localPersistence';

test('rejects an Ecclesia CRM backup without producing empty financial data', () => {
  assert.throws(
    () => parseFinancialBackupData({
      sistema: 'Ecclesia CRM',
      localStorage: { ecclesia_members_data: [{ id: 'member-1' }] },
    }),
    /backup do Ecclesia CRM.*Nenhum dado foi alterado/,
  );
});

test('accepts a valid empty financial backup', () => {
  const restored = parseFinancialBackupData({
    system: 'Gestor Financeiro Pessoal',
    data: {
      accounts: [],
      categories: [],
      transactions: [],
      payables: [],
      compras_parceladas: [],
      parcelas: [],
    },
  });

  assert.deepEqual(restored, {
    accounts: [],
    categories: [],
    transactions: [],
    payables: [],
    compras_parceladas: [],
    parcelas: [],
  });
});