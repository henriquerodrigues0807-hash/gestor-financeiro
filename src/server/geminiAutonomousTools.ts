import crypto from 'crypto';
import { FunctionDeclaration, Type } from '@google/genai';
import {
  calculateCategoryBreakdown,
  formatCurrencyBRL
} from '../utils/financialCalculations';
import {
  createInstallmentPurchaseInDatabase,
  liquidatePayableInDatabase,
  settleInstallmentsInDatabase,
  reconcileInstallmentsInDatabase,
} from './installmentEngine';

export interface ActionExecuted {
  type: string;
  title: string;
  description: string;
  details?: any;
}

// -----------------------------------------------------------------------------
// HELPER: Match account by name or id
// -----------------------------------------------------------------------------
export function resolveAccount(
  db: any,
  userId: string,
  query?: string
): any {
  const accounts = db.financial_accounts.filter((a: any) => a.user_id === userId && a.is_active && !a.deleted_at);
  if (accounts.length === 0) {
    // Auto-create default account if none exists
    const now = new Date().toISOString();
    const newAcc = {
      id: crypto.randomUUID(),
      user_id: userId,
      name: 'Conta Corrente Principal',
      account_type: 'banco',
      initial_balance: 0,
      initial_balance_cents: 0,
      initial_balance_date: `${now.slice(0, 7)}-01`,
      color: '#10B981',
      icon: 'wallet',
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    db.financial_accounts.push(newAcc);
    return newAcc;
  }

  if (!query) {
    return accounts[0];
  }

  const q = query.toLowerCase().trim();
  const direct = accounts.find((a: any) => a.id === query || a.name.toLowerCase() === q);
  if (direct) return direct;

  const partial = accounts.find((a: any) => a.name.toLowerCase().includes(q) || q.includes(a.name.toLowerCase()));
  return partial || accounts[0];
}

// -----------------------------------------------------------------------------
// HELPER: Match or create category
// -----------------------------------------------------------------------------
export function resolveOrCreateCategory(
  db: any,
  userId: string,
  query?: string,
  type: 'despesa' | 'receita' = 'despesa'
): any {
  if (!query) return null;
  const q = query.toLowerCase().trim();
  const userCats = db.categories.filter((c: any) => (c.user_id === userId || c.is_system) && !c.deleted_at);

  const matched = userCats.find(
    (c: any) => c.id === query || c.name.toLowerCase() === q || c.name.toLowerCase().includes(q)
  );
  if (matched) return matched;

  // Auto-create new category if not found
  const now = new Date().toISOString();
  const newCat = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: query.trim(),
    type,
    color: type === 'receita' ? '#10B981' : '#EF4444',
    icon: type === 'receita' ? 'trending-up' : 'tag',
    is_system: false,
    created_at: now,
    updated_at: now,
  };
  db.categories.push(newCat);
  return newCat;
}

// -----------------------------------------------------------------------------
// ACTION IMPLEMENTATIONS (Server-Authoritative)
// -----------------------------------------------------------------------------

export function execCriarTransacao(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const {
    tipo,
    descricao,
    valor,
    conta,
    categoria,
    data,
    metodo_pagamento,
    status,
    total_parcelas,
    conta_destino,
    observacoes,
    favorecido
  } = args;

  const numAmount = Math.abs(Number(valor) || 0);
  if (numAmount <= 0) {
    throw new Error('O valor da movimentação deve ser maior que zero.');
  }

  const txType: 'receita' | 'despesa' | 'transferencia' =
    tipo === 'receita' || tipo === 'transferencia' ? tipo : 'despesa';

  const targetAccount = resolveAccount(db, userId, conta);
  const now = new Date().toISOString();
  const txDate = data ? String(data).split('T')[0] : now.split('T')[0];
  const txStatus: 'realizado' | 'pendente' = status === 'pendente' ? 'pendente' : 'realizado';

  // Handle transfer
  if (txType === 'transferencia') {
    const destAccount = resolveAccount(db, userId, conta_destino);
    if (destAccount.id === targetAccount.id) {
      throw new Error('A conta de destino não pode ser igual à conta de origem.');
    }

    const txId = crypto.randomUUID();
    const newTx = {
      id: txId,
      user_id: userId,
      account_id: targetAccount.id,
      destination_account_id: destAccount.id,
      description: descricao || `Transferência para ${destAccount.name}`,
      amount: Math.round(numAmount * 100) / 100,
      amount_cents: Math.round(numAmount * 100),
      type: 'transferencia' as const,
      transaction_date: txDate,
      payment_method: metodo_pagamento || 'transferencia',
      status: txStatus,
      notes: observacoes || undefined,
      created_at: now,
      updated_at: now,
    };
    db.transactions.push(newTx);
    saveDatabase(db);

    return {
      result: `Transferência de ${formatCurrencyBRL(numAmount)} realizada de "${targetAccount.name}" para "${destAccount.name}".`,
      action: {
        type: 'transferencia_criada',
        title: 'Transferência Realizada',
        description: `${formatCurrencyBRL(numAmount)} de "${targetAccount.name}" para "${destAccount.name}"`,
        details: newTx,
      },
    };
  }

  const catObj = resolveOrCreateCategory(db, userId, categoria, txType);
  const numInstallments = total_parcelas ? Math.max(1, parseInt(total_parcelas, 10)) : 1;

  // Handle installment group (e.g. 4x de R$ 50)
  if (numInstallments > 1 && (txType === 'despesa' || txType === 'receita')) {
    const createdPack = createInstallmentPurchaseInDatabase(db, userId, {
      contaId: targetAccount.id,
      descricao: descricao.trim(),
      valorTotal: numAmount,
      qtdParcelas: numInstallments,
      dataCompra: txDate,
      initialStatus: txStatus,
      categoryId: catObj ? catObj.id : undefined,
      paymentMethod: metodo_pagamento || 'cartao_credito',
      notes: observacoes || undefined,
      payee: favorecido || undefined,
      type: txType as 'receita' | 'despesa',
    });

    saveDatabase(db);
    const parcela1 = createdPack.parcelas[0]?.valor || (numAmount / numInstallments);
    return {
      result: `Compra parcelada "${descricao}" registrada em ${numInstallments}x de ${formatCurrencyBRL(parcela1)} (Total: ${formatCurrencyBRL(numAmount)}) na conta "${targetAccount.name}". 1ª parcela efetivada e as demais agendadas como pendentes em Movimentações e Contas a Pagar.`,
      action: {
        type: 'compra_parcelada_criada',
        title: 'Compra Parcelada Criada',
        description: `${descricao} em ${numInstallments}x de ${formatCurrencyBRL(parcela1)} (Total ${formatCurrencyBRL(numAmount)}) na conta "${targetAccount.name}"`,
      },
    };
  }

  // Single transaction
  const txId = crypto.randomUUID();
  let payableId: string | undefined = undefined;

  if (txStatus === 'pendente' && txType === 'despesa') {
    payableId = crypto.randomUUID();
    db.payable_items = db.payable_items || [];
    db.payable_items.push({
      id: payableId,
      user_id: userId,
      description: descricao.trim(),
      amount: Math.round(numAmount * 100) / 100,
      amount_cents: Math.round(numAmount * 100),
      category_id: catObj ? catObj.id : undefined,
      due_date: txDate,
      expected_account_id: targetAccount.id,
      status: 'pendente',
      notes: observacoes || undefined,
      transaction_id: txId,
      created_at: now,
      updated_at: now,
    });
  }

  const singleTx = {
    id: txId,
    user_id: userId,
    account_id: targetAccount.id,
    category_id: catObj ? catObj.id : undefined,
    description: descricao.trim(),
    amount: Math.round(numAmount * 100) / 100,
    amount_cents: Math.round(numAmount * 100),
    type: txType,
    transaction_date: txDate,
    payment_method: metodo_pagamento || 'outro',
    status: txStatus,
    notes: observacoes || undefined,
    payee: favorecido || undefined,
    payable_item_id: payableId,
    created_at: now,
    updated_at: now,
  };

  db.transactions.push(singleTx);
  reconcileInstallmentsInDatabase(db, userId);
  saveDatabase(db);

  const sign = txType === 'receita' ? '+' : '-';
  return {
    result: `Movimentação registrada com sucesso: ${txType.toUpperCase()} "${descricao}" de ${sign} ${formatCurrencyBRL(numAmount)} na conta "${targetAccount.name}" (${txStatus}).`,
    action: {
      type: 'transacao_criada',
      title: `${txType === 'receita' ? 'Receita' : 'Despesa'} Lançada`,
      description: `"${descricao}": ${sign} ${formatCurrencyBRL(numAmount)} na conta "${targetAccount.name}"`,
      details: singleTx,
    },
  };
}

export function execEditarTransacao(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { id_ou_descricao, nova_descricao, novo_valor, nova_categoria, nova_conta, nova_data, novo_status } = args;

  const userTxs = db.transactions.filter((t: any) => t.user_id === userId && !t.deleted_at);
  const q = String(id_ou_descricao).toLowerCase().trim();

  const tx = userTxs.find((t: any) => t.id === id_ou_descricao) ||
    userTxs.find((t: any) => t.description.toLowerCase().includes(q) || q.includes(t.description.toLowerCase()));

  if (!tx) {
    throw new Error(`Nenhuma movimentação encontrada correspondente a "${id_ou_descricao}".`);
  }

  if (nova_descricao) tx.description = nova_descricao.trim();
  if (novo_valor !== undefined) {
    const num = Math.abs(Number(novo_valor));
    tx.amount = num;
    tx.amount_cents = Math.round(num * 100);
  }
  if (nova_categoria) {
    const cat = resolveOrCreateCategory(db, userId, nova_categoria, tx.type);
    tx.category_id = cat ? cat.id : undefined;
  }
  if (nova_conta) {
    const acc = resolveAccount(db, userId, nova_conta);
    tx.account_id = acc.id;
  }
  if (nova_data) tx.transaction_date = String(nova_data).split('T')[0];
  if (novo_status) tx.status = novo_status;
  tx.updated_at = new Date().toISOString();

  // Sync linked payable item if any
  if (tx.payable_item_id) {
    const p = db.payable_items?.find((pi: any) => pi.id === tx.payable_item_id);
    if (p) {
      p.description = tx.description;
      p.amount = tx.amount;
      p.amount_cents = tx.amount_cents;
      p.category_id = tx.category_id;
      p.updated_at = tx.updated_at;
    }
  }

  saveDatabase(db);
  return {
    result: `Movimentação "${tx.description}" atualizada: ${formatCurrencyBRL(tx.amount)} em ${tx.transaction_date}.`,
    action: {
      type: 'transacao_editada',
      title: 'Movimentação Editada',
      description: `"${tx.description}" atualizada para ${formatCurrencyBRL(tx.amount)}`,
      details: tx,
    },
  };
}

export function execExcluirTransacao(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { id_ou_descricao, excluir_todas_parcelas } = args;
  const userTxs = db.transactions.filter((t: any) => t.user_id === userId && !t.deleted_at);
  const q = String(id_ou_descricao).toLowerCase().trim();

  const tx = userTxs.find((t: any) => t.id === id_ou_descricao) ||
    userTxs.find((t: any) => t.description.toLowerCase().includes(q) || q.includes(t.description.toLowerCase()));

  if (!tx) {
    throw new Error(`Nenhuma movimentação encontrada para excluir com "${id_ou_descricao}".`);
  }

  const deleteGroup = Boolean(excluir_todas_parcelas && tx.installment_group_id);
  const targetIds = deleteGroup
    ? userTxs.filter((t: any) => t.installment_group_id === tx.installment_group_id).map((t: any) => t.id)
    : [tx.id];

  db.transactions = db.transactions.filter((t: any) => !(targetIds.includes(t.id) && t.user_id === userId));

  // Clean linked payables
  if (db.payable_items) {
    db.payable_items = db.payable_items.filter((p: any) => !(targetIds.includes(p.transaction_id) && p.user_id === userId));
  }

  // Clean compras parceladas
  if (deleteGroup && tx.installment_group_id) {
    if (db.compras_parceladas) {
      db.compras_parceladas = db.compras_parceladas.filter((c: any) => !(c.id === tx.installment_group_id && c.user_id === userId));
    }
    if (db.parcelas) {
      db.parcelas = db.parcelas.filter((p: any) => !(p.compra_id === tx.installment_group_id && p.user_id === userId));
    }
  }

  saveDatabase(db);
  return {
    result: deleteGroup
      ? `${targetIds.length} parcelas vinculadas a "${tx.description}" foram excluídas.`
      : `Movimentação "${tx.description}" de ${formatCurrencyBRL(tx.amount)} foi excluída.`,
    action: {
      type: 'transacao_excluida',
      title: 'Movimentação Excluída',
      description: deleteGroup ? `${targetIds.length} parcelas de "${tx.description}" removidas` : `"${tx.description}" (${formatCurrencyBRL(tx.amount)}) removida`,
    },
  };
}

export function execCriarContaPagar(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { descricao, valor, data_vencimento, categoria, conta_prevista, recorrente, observacoes } = args;

  const numAmount = Math.abs(Number(valor) || 0);
  if (numAmount <= 0) throw new Error('O valor da conta a pagar deve ser maior que zero.');

  const now = new Date().toISOString();
  const dueDate = data_vencimento ? String(data_vencimento).split('T')[0] : now.split('T')[0];
  const cat = resolveOrCreateCategory(db, userId, categoria, 'despesa');
  const acc = conta_prevista ? resolveAccount(db, userId, conta_prevista) : null;

  const payableId = crypto.randomUUID();
  const newPayable = {
    id: payableId,
    user_id: userId,
    description: descricao.trim(),
    amount: Math.round(numAmount * 100) / 100,
    amount_cents: Math.round(numAmount * 100),
    category_id: cat ? cat.id : undefined,
    due_date: dueDate,
    expected_account_id: acc ? acc.id : undefined,
    status: 'pendente' as const,
    is_recurring: Boolean(recorrente),
    notes: observacoes || undefined,
    created_at: now,
    updated_at: now,
  };

  db.payable_items = db.payable_items || [];
  db.payable_items.push(newPayable);
  saveDatabase(db);

  return {
    result: `Conta a pagar "${descricao}" no valor de ${formatCurrencyBRL(numAmount)} agendada para vencimento em ${dueDate}.`,
    action: {
      type: 'conta_pagar_criada',
      title: 'Conta a Pagar Agendada',
      description: `"${descricao}": ${formatCurrencyBRL(numAmount)} (Vence em ${dueDate})`,
      details: newPayable,
    },
  };
}

export function execLiquidarContaPagar(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { id_ou_descricao, conta_pagamento, data_pagamento, metodo_pagamento } = args;

  const userPayables = (db.payable_items || []).filter((p: any) => p.user_id === userId && !p.deleted_at);
  const q = String(id_ou_descricao).toLowerCase().trim();

  // Find pending payable matching id or description
  const payable = userPayables.find((p: any) => p.status === 'pendente' && p.id === id_ou_descricao) ||
    userPayables.find((p: any) => p.status === 'pendente' && (p.description.toLowerCase().includes(q) || q.includes(p.description.toLowerCase()))) ||
    userPayables.find((p: any) => p.id === id_ou_descricao || p.description.toLowerCase().includes(q));

  if (!payable) {
    throw new Error(`Nenhuma conta a pagar encontrada correspondente a "${id_ou_descricao}".`);
  }

  const account = resolveAccount(db, userId, conta_pagamento || payable.expected_account_id);
  const payDate = data_pagamento ? String(data_pagamento).split('T')[0] : new Date().toISOString().split('T')[0];

  const liqResult = liquidatePayableInDatabase(db, userId, {
    payableId: payable.id,
    accountId: account.id,
    paymentDate: payDate,
    paymentMethod: metodo_pagamento || 'pix',
    notesFallback: 'Liquidado pelo Consultor Gemini IA',
  });

  saveDatabase(db);
  return {
    result: liqResult.updatedExistingTransaction
      ? `Parcela/obrigação "${payable.description}" marcada como efetivada! Valor de ${formatCurrencyBRL(payable.amount)} debitado da conta "${account.name}".`
      : `Conta "${payable.description}" liquidada com sucesso! Valor de ${formatCurrencyBRL(payable.amount)} debitado da conta "${account.name}".`,
    action: {
      type: 'conta_liquidada',
      title: 'Conta Liquidada / Paga',
      description: `"${payable.description}" paga com ${formatCurrencyBRL(payable.amount)} via "${account.name}"`,
      details: { payable: liqResult.payable, transaction: liqResult.transaction },
    },
  };
}

export function execCancelarOuExcluirContaPagar(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { id_ou_descricao, acao } = args;
  const userPayables = (db.payable_items || []).filter((p: any) => p.user_id === userId && !p.deleted_at);
  const q = String(id_ou_descricao).toLowerCase().trim();

  const payable = userPayables.find((p: any) => p.id === id_ou_descricao) ||
    userPayables.find((p: any) => p.description.toLowerCase().includes(q) || q.includes(p.description.toLowerCase()));

  if (!payable) {
    throw new Error(`Conta a pagar não encontrada para "${id_ou_descricao}".`);
  }

  if (acao === 'excluir') {
    db.payable_items = db.payable_items.filter((p: any) => !(p.id === payable.id && p.user_id === userId));
    saveDatabase(db);
    return {
      result: `Conta a pagar "${payable.description}" excluída com sucesso.`,
      action: {
        type: 'conta_pagar_excluida',
        title: 'Conta a Pagar Excluída',
        description: `"${payable.description}" removida`,
      },
    };
  }

  payable.status = 'cancelada';
  payable.updated_at = new Date().toISOString();
  saveDatabase(db);
  return {
    result: `Conta a pagar "${payable.description}" marcada como cancelada.`,
    action: {
      type: 'conta_pagar_cancelada',
      title: 'Conta a Pagar Cancelada',
      description: `"${payable.description}" cancelada`,
    },
  };
}

export function execCriarContaBancaria(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { nome, tipo_conta, saldo_inicial, cor, icone } = args;
  if (!nome) throw new Error('Nome da conta é obrigatório.');

  const now = new Date().toISOString();
  const initNum = Math.abs(Number(saldo_inicial) || 0);
  const newAccount = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: nome.trim(),
    account_type: tipo_conta || 'banco',
    initial_balance: initNum,
    initial_balance_cents: Math.round(initNum * 100),
    initial_balance_date: `${now.slice(0, 7)}-01`,
    color: cor || '#10B981',
    icon: icone || 'wallet',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  db.financial_accounts = db.financial_accounts || [];
  db.financial_accounts.push(newAccount);
  saveDatabase(db);

  return {
    result: `Nova conta/carteira "${nome}" criada com sucesso (Tipo: ${newAccount.account_type}, Saldo Inicial: ${formatCurrencyBRL(initNum)}).`,
    action: {
      type: 'conta_bancaria_criada',
      title: 'Nova Conta Cadastrada',
      description: `"${nome}" (${newAccount.account_type}) com saldo inicial de ${formatCurrencyBRL(initNum)}`,
      details: newAccount,
    },
  };
}

export function execCriarCategoria(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { nome, tipo, cor, icone } = args;
  if (!nome) throw new Error('Nome da categoria é obrigatório.');

  const catType: 'despesa' | 'receita' = tipo === 'receita' ? 'receita' : 'despesa';
  const now = new Date().toISOString();

  const newCat = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: nome.trim(),
    type: catType,
    color: cor || (catType === 'receita' ? '#10B981' : '#EF4444'),
    icon: icone || 'tag',
    is_system: false,
    created_at: now,
    updated_at: now,
  };

  db.categories = db.categories || [];
  db.categories.push(newCat);
  saveDatabase(db);

  return {
    result: `Categoria "${nome}" de ${catType} criada com sucesso.`,
    action: {
      type: 'categoria_criada',
      title: 'Categoria Criada',
      description: `"${nome}" (${catType})`,
      details: newCat,
    },
  };
}

export function execDefinirOrcamento(
  db: any,
  userId: string,
  args: any,
  currentPeriod: { month: number; year: number },
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { categoria, limite_valor, mes, ano, porcentagem_alerta } = args;
  const numLimit = Math.abs(Number(limite_valor) || 0);
  if (numLimit <= 0) throw new Error('O valor do orçamento deve ser maior que zero.');

  const targetMonth = mes ? parseInt(mes, 10) : currentPeriod.month;
  const targetYear = ano ? parseInt(ano, 10) : currentPeriod.year;
  const cat = resolveOrCreateCategory(db, userId, categoria, 'despesa');

  if (!cat) throw new Error(`Categoria "${categoria}" não encontrada.`);

  db.category_budgets = db.category_budgets || [];
  let budget = db.category_budgets.find(
    (b: any) => b.user_id === userId && b.category_id === cat.id && b.month === targetMonth && b.year === targetYear
  );

  const now = new Date().toISOString();
  if (budget) {
    budget.budget_amount = numLimit;
    budget.budget_amount_cents = Math.round(numLimit * 100);
    if (porcentagem_alerta) budget.alert_threshold_percentage = parseInt(porcentagem_alerta, 10);
    budget.updated_at = now;
  } else {
    budget = {
      id: crypto.randomUUID(),
      user_id: userId,
      category_id: cat.id,
      month: targetMonth,
      year: targetYear,
      budget_amount: numLimit,
      budget_amount_cents: Math.round(numLimit * 100),
      alert_threshold_percentage: porcentagem_alerta ? parseInt(porcentagem_alerta, 10) : 80,
      created_at: now,
      updated_at: now,
    };
    db.category_budgets.push(budget);
  }

  saveDatabase(db);
  return {
    result: `Orçamento da categoria "${cat.name}" definido para ${formatCurrencyBRL(numLimit)} em ${String(targetMonth).padStart(2, '0')}/${targetYear} (Alerta em ${budget.alert_threshold_percentage}%).`,
    action: {
      type: 'orcamento_definido',
      title: 'Orçamento Estabelecido',
      description: `"${cat.name}": Limite de ${formatCurrencyBRL(numLimit)} (${targetMonth}/${targetYear})`,
      details: budget,
    },
  };
}

export function execCriarMetaFinanceira(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { titulo, valor_alvo, valor_inicial, prazo, descricao, cor, icone } = args;
  if (!titulo) throw new Error('Título da meta é obrigatório.');
  const targetNum = Math.abs(Number(valor_alvo) || 0);
  if (targetNum <= 0) throw new Error('O valor alvo da meta deve ser maior que zero.');

  const currentNum = Math.abs(Number(valor_inicial) || 0);
  const now = new Date().toISOString();

  const newGoal = {
    id: crypto.randomUUID(),
    user_id: userId,
    title: titulo.trim(),
    description: descricao ? descricao.trim() : undefined,
    target_amount: targetNum,
    target_amount_cents: Math.round(targetNum * 100),
    current_amount: currentNum,
    current_amount_cents: Math.round(currentNum * 100),
    deadline: prazo ? String(prazo).split('T')[0] : undefined,
    color: cor || '#10B981',
    icon: icone || 'target',
    status: currentNum >= targetNum ? ('concluida' as const) : ('em_andamento' as const),
    created_at: now,
    updated_at: now,
  };

  db.financial_goals = db.financial_goals || [];
  db.financial_goals.push(newGoal);

  if (currentNum > 0) {
    db.goal_contributions = db.goal_contributions || [];
    db.goal_contributions.push({
      id: crypto.randomUUID(),
      user_id: userId,
      goal_id: newGoal.id,
      type: 'aporte',
      amount: currentNum,
      amount_cents: Math.round(currentNum * 100),
      date: now.split('T')[0],
      notes: 'Saldo inicial da meta',
      created_at: now,
    });
  }

  saveDatabase(db);
  return {
    result: `Meta financeira "${titulo}" criada com sucesso! Alvo de ${formatCurrencyBRL(targetNum)} (Atual: ${formatCurrencyBRL(currentNum)}).`,
    action: {
      type: 'meta_criada',
      title: 'Meta Financeira Criada',
      description: `"${titulo}": Alvo de ${formatCurrencyBRL(targetNum)}`,
      details: newGoal,
    },
  };
}

export function execAportarOuResgatarMeta(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { meta, tipo, valor, data, observacao } = args;
  const numAmount = Math.abs(Number(valor) || 0);
  if (numAmount <= 0) throw new Error('O valor deve ser maior que zero.');

  const userGoals = (db.financial_goals || []).filter((g: any) => g.user_id === userId);
  const q = String(meta).toLowerCase().trim();
  const goal = userGoals.find((g: any) => g.id === meta) ||
    userGoals.find((g: any) => g.title.toLowerCase().includes(q) || q.includes(g.title.toLowerCase()));

  if (!goal) {
    throw new Error(`Meta financeira correspondente a "${meta}" não encontrada.`);
  }

  const isResgate = tipo === 'resgate';
  const now = new Date().toISOString();
  const opDate = data ? String(data).split('T')[0] : now.split('T')[0];

  if (isResgate) {
    goal.current_amount = Math.max(0, Math.round((goal.current_amount - numAmount) * 100) / 100);
    if (goal.status === 'concluida' && goal.current_amount < goal.target_amount) {
      goal.status = 'em_andamento';
    }
  } else {
    goal.current_amount = Math.round((goal.current_amount + numAmount) * 100) / 100;
    if (goal.current_amount >= goal.target_amount) {
      goal.status = 'concluida';
    }
  }
  goal.current_amount_cents = Math.round(goal.current_amount * 100);
  goal.updated_at = now;

  db.goal_contributions = db.goal_contributions || [];
  const contribution = {
    id: crypto.randomUUID(),
    user_id: userId,
    goal_id: goal.id,
    type: isResgate ? ('resgate' as const) : ('aporte' as const),
    amount: numAmount,
    amount_cents: Math.round(numAmount * 100),
    date: opDate,
    notes: observacao || undefined,
    created_at: now,
  };
  db.goal_contributions.push(contribution);

  saveDatabase(db);
  const pct = Math.round((goal.current_amount / goal.target_amount) * 100);
  return {
    result: `${isResgate ? 'Resgate' : 'Aporte'} de ${formatCurrencyBRL(numAmount)} realizado na meta "${goal.title}". Saldo atual da meta: ${formatCurrencyBRL(goal.current_amount)} de ${formatCurrencyBRL(goal.target_amount)} (${pct}% concluído).`,
    action: {
      type: isResgate ? 'meta_resgate' : 'meta_aporte',
      title: isResgate ? 'Resgate de Meta Realizado' : 'Aporte em Meta Realizado',
      description: `${isResgate ? '-' : '+'} ${formatCurrencyBRL(numAmount)} na meta "${goal.title}" (${pct}%)`,
      details: { goal, contribution },
    },
  };
}

export function execQuitarDividaParcelada(
  db: any,
  userId: string,
  args: any,
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  const { conta, compra_ou_descricao } = args;
  const targetAcc = resolveAccount(db, userId, conta);

  reconcileInstallmentsInDatabase(db, userId);

  let resolvedCompraId: string | undefined = undefined;
  if (compra_ou_descricao) {
    const q = String(compra_ou_descricao).toLowerCase().trim();
    const matchCompra = (db.compras_parceladas || []).find(
      (c: any) =>
        c.user_id === userId &&
        !c.deleted_at &&
        c.conta_id === targetAcc.id &&
        (c.id === compra_ou_descricao || (c.descricao && c.descricao.toLowerCase().includes(q)))
    );
    if (matchCompra) resolvedCompraId = matchCompra.id;
  }

  try {
    const result = settleInstallmentsInDatabase(db, userId, {
      contaId: targetAcc.id,
      compraId: resolvedCompraId,
    });
    saveDatabase(db);
    return {
      result: `Quitação antecipada realizada com sucesso! ${result.parcelasQuitadasCount} parcelas quitadas somando ${formatCurrencyBRL(result.valorTotalQuitado)} na conta "${targetAcc.name}".`,
      action: {
        type: 'parcelas_quitadas',
        title: 'Quitação Antecipada Realizada',
        description: `${result.parcelasQuitadasCount} parcelas quitadas (${formatCurrencyBRL(result.valorTotalQuitado)}) na conta "${targetAcc.name}"`,
      },
    };
  } catch {
    return {
      result: `Não foram encontradas parcelas pendentes para quitação na conta "${targetAcc.name}".`,
      action: {
        type: 'quitacao_aviso',
        title: 'Nenhuma Parcela Pendente',
        description: `Conta "${targetAcc.name}" não possui parcelas em aberto.`,
      },
    };
  }
}

// -----------------------------------------------------------------------------
// FUNCTION DECLARATIONS FOR GEMINI SDK
// -----------------------------------------------------------------------------

export const AUTONOMOUS_TOOLS: FunctionDeclaration[] = [
  {
    name: 'criar_transacao',
    description: "Cria uma movimentação financeira (despesa, receita ou transferência) no extrato. ATENÇÃO: O valor numérico DEVE ser fornecido explicitamente pelo usuário. NUNCA invente valores fictícios. Se o usuário não informou o valor, NÃO chame esta ferramenta e pergunte o valor ao usuário primeiro.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        tipo: {
          type: Type.STRING,
          description: "Tipo da movimentação: 'receita', 'despesa' ou 'transferencia'."
        },
        descricao: {
          type: Type.STRING,
          description: "Descrição real da transação informada pelo usuário (ex: 'Almoço', 'Supermercado Semanal', 'Salário')."
        },
        valor: {
          type: Type.NUMBER,
          description: "Valor numérico real informado pelo usuário (positivo em Reais, ex: 45.00). Proibido inventar números aleatórios."
        },
        conta: {
          type: Type.STRING,
          description: "Nome ou ID da conta bancária de origem real informada pelo usuário (ex: 'Conta Corrente Principal', 'Carteira / Dinheiro')."
        },
        categoria: {
          type: Type.STRING,
          description: "Nome da categoria correspondente (ex: 'Alimentação', 'Moradia', 'Transporte', 'Salário')."
        },
        data: {
          type: Type.STRING,
          description: "Data da movimentação YYYY-MM-DD. Se o usuário disser 'hoje', use a data atual. Não invente datas aleatórias."
        },
        metodo_pagamento: {
          type: Type.STRING,
          description: "Forma de pagamento informada: 'pix', 'cartao_credito', 'cartao_debito', 'dinheiro', 'boleto', 'transferencia', 'outro'."
        },
        status: {
          type: Type.STRING,
          description: "'realizado' (já pago/recebido) ou 'pendente' (agendado para o futuro)."
        },
        total_parcelas: {
          type: Type.INTEGER,
          description: "Quantidade total de parcelas se for uma compra parcelada (ex: 3, 4, 12). Divide o valor e agenda os meses seguintes."
        },
        conta_destino: {
          type: Type.STRING,
          description: "Obrigatório se tipo for 'transferencia': nome da conta bancária de destino."
        },
        observacoes: {
          type: Type.STRING,
          description: "Notas e observações adicionais opcionais."
        }
      },
      required: ['tipo', 'descricao', 'valor']
    }
  },
  {
    name: 'editar_transacao',
    description: 'Edita qualquer campo de uma movimentação financeira existente.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id_ou_descricao: {
          type: Type.STRING,
          description: "ID da transação ou termo para buscar no texto da descrição."
        },
        nova_descricao: { type: Type.STRING, description: "Novo texto descritivo." },
        novo_valor: { type: Type.NUMBER, description: "Novo valor em Reais." },
        nova_categoria: { type: Type.STRING, description: "Novo nome de categoria." },
        nova_conta: { type: Type.STRING, description: "Novo nome da conta bancária." },
        nova_data: { type: Type.STRING, description: "Nova data YYYY-MM-DD." },
        novo_status: { type: Type.STRING, description: "'realizado' ou 'pendente'." }
      },
      required: ['id_ou_descricao']
    }
  },
  {
    name: 'excluir_transacao',
    description: 'Exclui uma movimentação financeira do extrato.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id_ou_descricao: {
          type: Type.STRING,
          description: "ID da transação ou descrição para localizar e remover."
        },
        excluir_todas_parcelas: {
          type: Type.BOOLEAN,
          description: "Se true e a transação fizer parte de uma compra parcelada, exclui todas as parcelas do grupo."
        }
      },
      required: ['id_ou_descricao']
    }
  },
  {
    name: 'criar_conta_pagar',
    description: 'Cadastra uma nova conta a pagar, boleto ou obrigação futura com data de vencimento.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        descricao: { type: Type.STRING, description: "Descrição (ex: 'Aluguel', 'Conta de Luz Enel', 'Fatura Cartão')." },
        valor: { type: Type.NUMBER, description: "Valor em Reais da conta a pagar." },
        data_vencimento: { type: Type.STRING, description: "Data de vencimento YYYY-MM-DD." },
        categoria: { type: Type.STRING, description: "Categoria da despesa." },
        conta_prevista: { type: Type.STRING, description: "Conta bancária prevista para pagamento." },
        recorrente: { type: Type.BOOLEAN, description: "Indica se repete todo mês." },
        observacoes: { type: Type.STRING, description: "Notas adicionais, código de barras ou chave pix." }
      },
      required: ['descricao', 'valor', 'data_vencimento']
    }
  },
  {
    name: 'liquidar_conta_pagar',
    description: 'Liquida (paga) uma conta a pagar de forma atômica: marca como paga e debita imediatamente da conta bancária.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id_ou_descricao: {
          type: Type.STRING,
          description: "ID ou termo de busca da conta a pagar (ex: 'Aluguel', 'Energia Elétrica', 'Internet')."
        },
        conta_pagamento: {
          type: Type.STRING,
          description: "Conta de onde o dinheiro saiu (ex: 'Conta Corrente Principal'). Se omitido, usa a conta prevista."
        },
        data_pagamento: {
          type: Type.STRING,
          description: "Data em que o pagamento foi realizado (YYYY-MM-DD). Padrão hoje."
        },
        metodo_pagamento: {
          type: Type.STRING,
          description: "Método: 'pix', 'cartao_debito', 'boleto', 'transferencia', 'dinheiro'."
        }
      },
      required: ['id_ou_descricao']
    }
  },
  {
    name: 'cancelar_ou_excluir_conta_pagar',
    description: 'Cancela ou remove definitivamente uma obrigação de conta a pagar.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id_ou_descricao: { type: Type.STRING, description: "ID ou descrição da conta a pagar." },
        acao: { type: Type.STRING, description: "'cancelar' para manter registro como cancelado, ou 'excluir' para apagar." }
      },
      required: ['id_ou_descricao', 'acao']
    }
  },
  {
    name: 'criar_conta_bancaria',
    description: 'Cadastra uma nova conta bancária, carteira física ou conta de investimento no sistema.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        nome: { type: Type.STRING, description: "Nome da conta (ex: 'Nubank', 'Itaú', 'Carteira Dinheiro')." },
        tipo_conta: { type: Type.STRING, description: "Tipo: 'banco', 'carteira', 'poupanca', 'investimento', 'dinheiro', 'outro'." },
        saldo_inicial: { type: Type.NUMBER, description: "Saldo inicial na data base." },
        cor: { type: Type.STRING, description: "Cor hexadecimal (ex: '#10B981', '#8B5CF6')." }
      },
      required: ['nome', 'tipo_conta']
    }
  },
  {
    name: 'criar_categoria',
    description: 'Cria uma nova categoria financeira personalizada.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        nome: { type: Type.STRING, description: "Nome da categoria (ex: 'Assinaturas', 'Pet Shop', 'Cursos')." },
        tipo: { type: Type.STRING, description: "'despesa' ou 'receita'." },
        cor: { type: Type.STRING, description: "Cor em hexadecimal (ex: '#EF4444')." }
      },
      required: ['nome', 'tipo']
    }
  },
  {
    name: 'definir_orcamento_categoria',
    description: 'Define ou atualiza o limite de gastos para uma categoria em um mês com alerta visual (ex: 80% e 100%).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        categoria: { type: Type.STRING, description: "Nome da categoria (ex: 'Alimentação', 'Supermercado', 'Lazer')." },
        limite_valor: { type: Type.NUMBER, description: "Valor teto em Reais (ex: 800.00)." },
        mes: { type: Type.INTEGER, description: "Mês (1 a 12). Padrão é o mês atual." },
        ano: { type: Type.INTEGER, description: "Ano (ex: 2026). Padrão é o ano atual." },
        porcentagem_alerta: { type: Type.INTEGER, description: "Porcentagem de alerta (padrão 80)." }
      },
      required: ['categoria', 'limite_valor']
    }
  },
  {
    name: 'criar_meta_financeira',
    description: 'Cria uma nova meta financeira ou cofrinho de economia com objetivo de valor e prazo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        titulo: { type: Type.STRING, description: "Título da meta (ex: 'Reserva de Emergência', 'Troca de Carro')." },
        valor_alvo: { type: Type.NUMBER, description: "Valor total pretendido (ex: 10000.00)." },
        valor_inicial: { type: Type.NUMBER, description: "Valor já acumulado (opcional)." },
        prazo: { type: Type.STRING, description: "Data limite YYYY-MM-DD (opcional)." },
        descricao: { type: Type.STRING, description: "Detalhes do objetivo." }
      },
      required: ['titulo', 'valor_alvo']
    }
  },
  {
    name: 'aportar_ou_resgatar_meta',
    description: 'Registra um aporte (depósito) ou resgate em uma meta financeira / cofrinho existente.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        meta: { type: Type.STRING, description: "Título ou ID da meta financeira." },
        tipo: { type: Type.STRING, description: "'aporte' para guardar dinheiro ou 'resgate' para retirar." },
        valor: { type: Type.NUMBER, description: "Valor em Reais a aportar ou resgatar." },
        data: { type: Type.STRING, description: "Data da operação YYYY-MM-DD." },
        observacao: { type: Type.STRING, description: "Nota explicativa." }
      },
      required: ['meta', 'tipo', 'valor']
    }
  },
  {
    name: 'quitar_divida_parcelada',
    description: 'Realiza a quitação antecipada de todas as parcelas pendentes de uma conta ou compra.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        conta: { type: Type.STRING, description: "Nome da conta onde as parcelas estão alocadas." },
        compra_ou_descricao: { type: Type.STRING, description: "Termo de busca da compra (ex: 'Óculos')." }
      },
      required: ['conta']
    }
  }
];

// -----------------------------------------------------------------------------
// CENTRAL TOOL EXECUTOR
// -----------------------------------------------------------------------------
export function dispatchAutonomousTool(
  toolName: string,
  args: any,
  db: any,
  userId: string,
  currentPeriod: { month: number; year: number },
  saveDatabase: (db: any) => void
): { result: string; action: ActionExecuted } {
  switch (toolName) {
    case 'criar_transacao':
      return execCriarTransacao(db, userId, args, saveDatabase);

    case 'editar_transacao':
      return execEditarTransacao(db, userId, args, saveDatabase);

    case 'excluir_transacao':
      return execExcluirTransacao(db, userId, args, saveDatabase);

    case 'criar_conta_pagar':
      return execCriarContaPagar(db, userId, args, saveDatabase);

    case 'liquidar_conta_pagar':
      return execLiquidarContaPagar(db, userId, args, saveDatabase);

    case 'cancelar_ou_excluir_conta_pagar':
      return execCancelarOuExcluirContaPagar(db, userId, args, saveDatabase);

    case 'criar_conta_bancaria':
      return execCriarContaBancaria(db, userId, args, saveDatabase);

    case 'criar_categoria':
      return execCriarCategoria(db, userId, args, saveDatabase);

    case 'definir_orcamento_categoria':
      return execDefinirOrcamento(db, userId, args, currentPeriod, saveDatabase);

    case 'criar_meta_financeira':
      return execCriarMetaFinanceira(db, userId, args, saveDatabase);

    case 'aportar_ou_resgatar_meta':
      return execAportarOuResgatarMeta(db, userId, args, saveDatabase);

    case 'quitar_divida_parcelada':
      return execQuitarDividaParcelada(db, userId, args, saveDatabase);

    default:
      throw new Error(`Ação desconhecida: ${toolName}`);
  }
}

// -----------------------------------------------------------------------------
// CONFIRMAÇÃO OBRIGATÓRIA DO USUÁRIO (nenhuma gravação sem aprovação na tela)
// -----------------------------------------------------------------------------

export interface GeminiPendingAction {
  id: string;
  name: string;
  args: Record<string, any>;
  title: string;
  description: string;
}

const TOOL_TITLES: Record<string, string> = {
  criar_transacao: 'Lançar movimentação',
  editar_transacao: 'Editar movimentação',
  excluir_transacao: 'Excluir movimentação',
  criar_conta_pagar: 'Criar conta a pagar',
  liquidar_conta_pagar: 'Pagar conta a pagar',
  cancelar_ou_excluir_conta_pagar: 'Cancelar conta a pagar',
  criar_conta_bancaria: 'Criar conta/carteira',
  criar_categoria: 'Criar categoria',
  definir_orcamento_categoria: 'Definir orçamento',
  criar_meta_financeira: 'Criar meta financeira',
  aportar_ou_resgatar_meta: 'Aportar/resgatar meta',
  quitar_divida_parcelada: 'Quitar dívida parcelada',
};

const ARG_LABELS: Record<string, string> = {
  descricao: 'Descrição',
  description: 'Descrição',
  valor: 'Valor',
  amount: 'Valor',
  tipo: 'Tipo',
  type: 'Tipo',
  conta: 'Conta',
  conta_destino: 'Conta destino',
  conta_pagamento: 'Conta de pagamento',
  categoria: 'Categoria',
  category_id: 'Categoria',
  account_id: 'Conta',
  data: 'Data',
  transaction_date: 'Data',
  due_date: 'Vencimento',
  status: 'Status',
  metodo_pagamento: 'Pagamento',
  payment_method: 'Pagamento',
  total_parcelas: 'Parcelas',
  qtd_parcelas: 'Parcelas',
  observacoes: 'Observações',
  notes: 'Observações',
  favorecido: 'Favorecido',
  id_ou_descricao: 'Movimentação',
  valor_ou_descricao: 'Compra',
  payable_id: 'Conta a pagar',
  nova_descricao: 'Nova descrição',
  novo_valor: 'Novo valor',
  nova_categoria: 'Nova categoria',
  nova_conta: 'Nova conta',
  nova_data: 'Nova data',
  novo_status: 'Novo status',
  categoria_ou_nome: 'Categoria',
  limite: 'Limite',
  budget_amount: 'Limite',
  alert_threshold_percentage: 'Alerta em (%)',
  title: 'Título',
  target_amount: 'Alvo',
  current_amount: 'Atual',
  tipo_operacao: 'Operação',
};

const MONEY_ARG = /valor|amount|limite|budget|saldo|alvo|target|current/i;

export interface PendingActionContext {
  accounts?: any[];
  categories?: any[];
  payables?: any[];
}

// Troca ids por nomes legiveis na descricao da proposta (conta, categoria, conta a pagar)
function resolverValorLegivel(key: string, value: string, contexto?: PendingActionContext): string {
  if (!contexto) return value;
  if (['account_id', 'conta', 'conta_destino', 'conta_pagamento'].includes(key)) {
    const acc = (contexto.accounts || []).find(a => a && a.id === value);
    if (acc) return acc.name;
  }
  if (['category_id', 'categoria', 'categoria_ou_nome'].includes(key)) {
    const cat = (contexto.categories || []).find(c => c && c.id === value);
    if (cat) return cat.name;
  }
  if (['payable_id', 'id_ou_descricao'].includes(key)) {
    const pay = (contexto.payables || []).find(p => p && p.id === value);
    if (pay) return pay.description;
  }
  return value;
}

function formatArgValue(key: string, value: any, contexto?: PendingActionContext): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (typeof value === 'number' && MONEY_ARG.test(key)) return formatCurrencyBRL(value);
  if (typeof value === 'string') return resolverValorLegivel(key, value, contexto);
  return String(value);
}

/**
 * Monta a proposta de ação que será exibida ao usuário para confirmação.
 * Não grava nada: apenas valida a ferramenta e descreve o que seria gravado.
 */
export function buildPendingAction(
  toolName: any,
  args: any,
  contexto?: PendingActionContext
): GeminiPendingAction {
  const known = AUTONOMOUS_TOOLS.some(t => t.name === toolName);
  if (!known) {
    throw new Error(`Ação desconhecida: ${String(toolName)}`);
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Parâmetros da ação inválidos.');
  }

  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    const text = formatArgValue(key, value, contexto);
    if (!text) continue;
    parts.push(`${ARG_LABELS[key] || key}: ${text}`);
  }

  return {
    id: crypto.randomUUID(),
    name: toolName,
    args,
    title: TOOL_TITLES[toolName] || toolName,
    description: parts.length ? parts.join(' · ') : 'Sem detalhes informados',
  };
}

/** Texto da proposta: deixa claro que nada foi gravado até a confirmação. */
export function formatConfirmationRequest(actions: GeminiPendingAction[]): string {
  const list = actions.map(a => `• **${a.title}** — ${a.description}`).join('\n');
  return `⚠️ **Confirmação necessária — nada foi gravado.**\n\n${list}\n\nClique em **Confirmar** para gravar ou em **Cancelar** para descartar. Enquanto você não confirmar, nenhum dado é alterado.`;
}

/**
 * O motor dinâmico (src/utils/dynamicFinancialAi) devolve os params no formato
 * do banco (amount/description/...), enquanto o executor espera os nomes das
 * declarações de ferramenta (valor/descricao/...). Sem este ajuste a confirmação
 * falhava com "o valor deve ser maior que zero" / "nenhuma conta a pagar".
 */
export function dynamicActionArgsParaTool(actionType: string, params: any): any {
  if (actionType === 'pay_payable') {
    return {
      id_ou_descricao: params.payable_id,
      conta_pagamento: params.account_id,
      data_pagamento: params.transaction_date || params.data,
      metodo_pagamento: params.payment_method,
    };
  }
  return {
    descricao: params.description,
    valor: params.amount,
    tipo: params.type,
    conta: params.account_id,
    categoria: params.category_id,
    data: params.transaction_date,
    metodo_pagamento: params.payment_method,
    status: params.status,
    observacoes: params.notes,
  };
}

/**
 * Executa as ações já confirmadas pelo usuário. É o único caminho que grava.
 * Uma falha em uma ação não impede as demais: o erro volta em `errors`.
 */
export function executeConfirmedActions(
  actions: GeminiPendingAction[],
  db: any,
  userId: string,
  currentPeriod: { month: number; year: number },
  saveDatabase: (db: any) => void
): {
  executed: Array<{ name: string; args: any; action: ActionExecuted }>;
  errors: string[];
} {
  const executed: Array<{ name: string; args: any; action: ActionExecuted }> = [];
  const errors: string[] = [];

  for (const action of actions) {
    try {
      const outcome = dispatchAutonomousTool(action.name, action.args, db, userId, currentPeriod, saveDatabase);
      executed.push({ name: action.name, args: action.args, action: outcome.action });
    } catch (err: any) {
      errors.push(`${action.title}: ${err.message || 'falha ao gravar'}`);
    }
  }

  return { executed, errors };
}
