import {
  FinancialAccount,
  Transaction,
  PayableItem,
  Category,
  CategoryBudget,
  FinancialGoal,
  CompraParcelada,
  Parcela
} from '../types/financial';
import {
  calculateAccountBalance,
  calculateMonthlyKPIs,
  calculateCategoryBreakdown,
  formatCurrencyBRL
} from './financialCalculations';

export interface DynamicAiContext {
  userId: string;
  userName: string;
  month: number;
  year: number;
  accounts: FinancialAccount[];
  transactions: Transaction[];
  payables: PayableItem[];
  categories: Category[];
  budgets: CategoryBudget[];
  goals: FinancialGoal[];
  comprasParceladas: CompraParcelada[];
  parcelas: Parcela[];
}

export interface DynamicAiResult {
  reply: string;
  modelUsed: string;
  actionToExecute?: {
    type: 'create_transaction' | 'pay_payable' | 'create_transfer';
    params: any;
    description: string;
  };
  requiresClarification?: boolean;
}

/**
 * Extracts monetary amount from text (supports R$ 1.500,50, 45,90, 1500, etc.)
 */
export function extractMonetaryValue(text: string): number | null {
  // Pattern 1: R$ 1.500,50 or R$ 1500,50 or R$ 45.90
  const brlMatch = text.match(/R\$\s*([\d\.,]+)/i);
  if (brlMatch) {
    const raw = brlMatch[1].replace(/\./g, '').replace(',', '.');
    const val = parseFloat(raw);
    if (!isNaN(val) && val > 0) return val;
  }

  // Pattern 2: numbers with decimal comma: 45,90 or 1500,00
  const commaMatch = text.match(/(\d+),(\d{2})\b/);
  if (commaMatch) {
    const val = parseFloat(`${commaMatch[1]}.${commaMatch[2]}`);
    if (!isNaN(val) && val > 0) return val;
  }

  // Pattern 3: explicit "XX reais"
  const reaisMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:reais|real)\b/i);
  if (reaisMatch) {
    const val = parseFloat(reaisMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  // Pattern 4: standalone number followed by description
  const numMatch = text.match(/\b(\d+(?:\.\d{2})?)\b/);
  if (numMatch) {
    const val = parseFloat(numMatch[1]);
    if (!isNaN(val) && val > 0 && val < 1000000) return val;
  }

  return null;
}

/**
 * Normalizes text for intent detection
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Pure dynamic financial semantic engine:
 * Evaluates the user's natural language question, calculates exact numbers from live data,
 * and formulates a unique, contextual response. Never returns static template text.
 */
export function resolveDynamicFinancialQuery(
  prompt: string,
  context: DynamicAiContext
): DynamicAiResult {
  const norm = normalizeText(prompt);
  const { month, year, accounts, transactions, payables, categories, budgets, goals, comprasParceladas, parcelas } = context;

  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];
  const currentMonthName = monthNames[month - 1] || 'Mês Atual';

  // 1. SALDO DE CONTA ESPECÍFICA OU TOTAL
  if (
    norm.includes('saldo') ||
    norm.includes('quanto tenho') ||
    norm.includes('meu dinheiro') ||
    norm.includes('minha conta') ||
    norm.includes('carteira')
  ) {
    // Check if user named a specific account
    let matchedAccount: FinancialAccount | undefined;
    for (const acc of accounts) {
      const accNorm = normalizeText(acc.name);
      if (norm.includes(accNorm)) {
        matchedAccount = acc;
        break;
      }
    }

    const targetMonthRef = `${year}-${String(month).padStart(2, '0')}`;

    if (matchedAccount) {
      const bal = calculateAccountBalance(matchedAccount, transactions, targetMonthRef, parcelas);
      const isNeg = bal < 0;
      return {
        reply: `### 💳 Saldo da Conta: ${matchedAccount.name}\n\n• **Saldo Atual:** **${formatCurrencyBRL(bal)}**\n• **Tipo de Conta:** ${matchedAccount.account_type}\n• **Status:** ${matchedAccount.is_active ? '🟢 Ativa' : '⚪ Inativa'}\n\n${
          isNeg
            ? '⚠️ **Atenção:** Esta conta está com saldo negativo devido a obrigações ou parcelas lançadas. Verifique seus lançamentos para regularizar.'
            : '✅ Esta conta está com saldo positivo disponível.'
        }`,
        modelUsed: 'motor-dinamico-contas',
      };
    }

    // Consolidated balances
    let totalBalCents = 0;
    const accountLines = accounts.filter(a => a.is_active && !a.deleted_at).map(acc => {
      const bal = calculateAccountBalance(acc, transactions, targetMonthRef, parcelas);
      totalBalCents += Math.round(bal * 100);
      const statusIcon = bal < 0 ? '🔴' : '🟢';
      return `• ${statusIcon} **${acc.name}** (${acc.account_type}): **${formatCurrencyBRL(bal)}**`;
    });
    const totalBal = Math.round(totalBalCents) / 100;

    return {
      reply: `### 🏦 Resumo Consolidado de Contas & Carteiras\n\n**Saldo Total Disponível:** **${formatCurrencyBRL(totalBal)}**\n\n${accountLines.join('\n')}\n\n💡 *Você pode me perguntar o saldo de uma conta individualizada dizendo, por exemplo: "Qual o saldo da Vitória?" ou "Quanto tenho na Conta Corrente?"*`,
      modelUsed: 'motor-dinamico-saldos',
    };
  }

  // 1. COMANDOS DE AÇÃO (Lançar despesa/receita ou liquidar contas)
  const isPayIntent = norm.includes('pagar conta') || norm.includes('pague a conta') || norm.includes('liquidar') || norm.includes('quitar');
  const hasQuestionWord = norm.includes('quanto') || norm.includes('qual') || norm.includes('quais') || norm.includes('como') || norm.includes('total');
  const isCreateIntent = (
    norm.includes('lancar') ||
    norm.includes('lance') ||
    norm.includes('adicionar') ||
    norm.includes('adiciona') ||
    norm.includes('registrar') ||
    norm.includes('registre') ||
    ((norm.includes('gastei') || norm.includes('recebi') || norm.includes('comprei')) && !hasQuestionWord)
  );

  if (isCreateIntent) {
    const val = extractMonetaryValue(prompt);
    const isRevenue = norm.includes('receita') || norm.includes('recebi') || norm.includes('ganhei') || norm.includes('entrada') || norm.includes('salario');
    const type: 'receita' | 'despesa' = isRevenue ? 'receita' : 'despesa';

    // If user didn't inform amount, ask the necessary question (Zero fictional data)
    if (!val) {
      const activeAccountNames = accounts.filter(a => a.is_active).map(a => `"${a.name}"`).join(', ');
      return {
        reply: `Para registrar essa ${type === 'receita' ? 'receita' : 'despesa'} com precisão, por favor me informe:\n\n1. **Qual foi o valor exato em Reais (R$)?**\n2. **Qual conta bancária ou carteira foi utilizada?**\n\n*Suas contas disponíveis:* ${activeAccountNames || 'Nenhuma conta cadastrada'}.`,
        modelUsed: 'motor-dinamico-esclarecimento',
        requiresClarification: true,
      };
    }

    // Try to match account
    let matchedAcc = accounts.find(a => norm.includes(normalizeText(a.name)));
    if (!matchedAcc) {
      matchedAcc = accounts.find(a => a.is_active);
    }

    // Try to match category
    let matchedCat = categories.find(c => c.type === type && norm.includes(normalizeText(c.name)));
    if (!matchedCat) {
      matchedCat = categories.find(c => c.type === type);
    }

    // Clean description
    let description = prompt
      .replace(/lancar|lance|adicionar|adiciona|registrar|registre|despesa|receita|de|r\$|\d+[\.,]?\d*|no|na|via|pix|cartao|dinheiro/gi, '')
      .trim();
    if (!description || description.length < 2) {
      description = type === 'receita' ? 'Receita lançada via IA' : 'Despesa lançada via IA';
    }

    return {
      reply: `✅ **Lançamento preparado com sucesso!**\n\n• **Tipo:** ${type === 'receita' ? '🟢 Receita' : '🔴 Despesa'}\n• **Descrição:** ${description}\n• **Valor:** **${formatCurrencyBRL(val)}**\n• **Conta:** ${matchedAcc?.name || 'Conta Principal'}\n• **Categoria:** ${matchedCat?.name || 'Geral'}\n\n*A movimentação foi inserida e o saldo atualizado.*`,
      modelUsed: 'motor-dinamico-acao',
      actionToExecute: {
        type: 'create_transaction',
        description: `Lançar ${type}: ${description} (${formatCurrencyBRL(val)})`,
        params: {
          description,
          amount: val,
          type,
          account_id: matchedAcc?.id,
          category_id: matchedCat?.id,
          status: 'realizado',
          payment_method: norm.includes('cartao') ? 'cartao_credito' : (norm.includes('dinheiro') ? 'dinheiro' : 'pix'),
          transaction_date: new Date().toISOString().slice(0, 10),
        },
      },
    };
  }

  if (isPayIntent) {
    const pending = payables.filter(p => !p.deleted_at && p.status === 'pendente');
    if (pending.length === 0) {
      return {
        reply: `Você não tem contas pendentes para pagar no momento! Tudo está em dia.`,
        modelUsed: 'motor-dinamico-esclarecimento',
      };
    }

    // Check which payable matches
    let matchedPayable: PayableItem | undefined;
    for (const p of pending) {
      if (norm.includes(normalizeText(p.description))) {
        matchedPayable = p;
        break;
      }
    }

    if (!matchedPayable) {
      const pendingList = pending.map(p => `• **${p.description}**: ${formatCurrencyBRL(p.amount)} (vence ${p.due_date})`).join('\n');
      return {
        reply: `Qual das seguintes contas você gostaria de liquidar?\n\n${pendingList}\n\nPor favor, me responda com o nome da conta e a carteira de pagamento.`,
        modelUsed: 'motor-dinamico-esclarecimento',
        requiresClarification: true,
      };
    }

    let payAcc = accounts.find(a => norm.includes(normalizeText(a.name))) || accounts.find(a => a.is_active);

    return {
      reply: `✅ **Conta liquidada com sucesso!**\n\n• **Conta Paga:** ${matchedPayable.description}\n• **Valor:** **${formatCurrencyBRL(matchedPayable.amount)}**\n• **Débito efetuado em:** ${payAcc?.name || 'Conta Corrente'}\n\nA despesa foi debitada e a obrigação marcada como liquidada.`,
      modelUsed: 'motor-dinamico-acao',
      actionToExecute: {
        type: 'pay_payable',
        description: `Liquidar conta: ${matchedPayable.description} (${formatCurrencyBRL(matchedPayable.amount)})`,
        params: {
          payable_id: matchedPayable.id,
          account_id: payAcc?.id,
        },
      },
    };
  }

  // 2. GASTOS DE UMA CATEGORIA ESPECÍFICA (ex: "quanto gastei com saúde?", "supermercado", "transporte")
  const breakdown = calculateCategoryBreakdown(transactions, categories, 'despesa', month, year);
  for (const cat of categories) {
    const catNorm = normalizeText(cat.name);
    if (norm.includes(catNorm)) {
      const catItem = breakdown.find(b => b.categoryId === cat.id);
      const spent = catItem ? catItem.totalAmount : 0;
      const pct = catItem ? catItem.percentage : 0;
      const count = catItem ? catItem.count : 0;

      // Find transactions of this category
      const catTxs = transactions.filter(t => {
        if (t.deleted_at || t.status !== 'realizado' || t.type !== 'despesa') return false;
        if (t.category_id !== cat.id) return false;
        const d = t.effective_date || t.transaction_date;
        return d && d.startsWith(`${year}-${String(month).padStart(2, '0')}`);
      });

      const txLines = catTxs.slice(0, 5).map(t => `  - ${t.transaction_date.slice(8, 10)}/${t.transaction_date.slice(5, 7)}: **${t.description}** (${formatCurrencyBRL(t.amount)})`).join('\n');

      return {
        reply: `### 📊 Gastos com ${cat.name} (${currentMonthName}/${year})\n\n• **Total Gasto no Mês:** **${formatCurrencyBRL(spent)}**\n• **Percentual do Total de Despesas:** **${pct}%**\n• **Quantidade de Movimentações:** ${count}\n\n${
          catTxs.length > 0 ? `**Principais Lançamentos:**\n${txLines}` : 'Nenhum lançamento registrado nesta categoria no período selecionado.'
        }`,
        modelUsed: 'motor-dinamico-categoria',
      };
    }
  }

  // 3. MAIORES GASTOS OU ONDE MAIS GASTEI
  if (norm.includes('onde mais gastei') || norm.includes('maiores gastos') || norm.includes('maior despesa') || norm.includes('ranking')) {
    if (breakdown.length === 0) {
      return {
        reply: `### 💸 Maiores Gastos (${currentMonthName}/${year})\n\nNenhuma despesa foi realizada ainda no mês de **${currentMonthName} de ${year}**.`,
        modelUsed: 'motor-dinamico-ranking',
      };
    }

    const top3 = breakdown.slice(0, 5);
    const topLines = top3.map((item, idx) => `${idx + 1}º **${item.categoryName}**: **${formatCurrencyBRL(item.totalAmount)}** (${item.percentage}%)`);

    return {
      reply: `### 💸 Ranking das Maiores Despesas (${currentMonthName}/${year})\n\n${topLines.join('\n')}\n\n💡 **Dica de Economia:** A categoria **${top3[0].categoryName}** representa a maior fatia das suas despesas (${top3[0].percentage}%). Acompanhe o teto de gastos dessa categoria na aba de Orçamentos!`,
      modelUsed: 'motor-dinamico-ranking',
    };
  }

  // 4. CONTAS A PAGAR / VENCIMENTOS (ex: "o que vence hoje?", "quais contas a pagar?", "boletos atrasados")
  if (
    norm.includes('conta a pagar') ||
    norm.includes('contas a pagar') ||
    norm.includes('vence') ||
    norm.includes('vencendo') ||
    norm.includes('boleto') ||
    norm.includes('o que pagar') ||
    norm.includes('pendente')
  ) {
    const today = new Date().toISOString().slice(0, 10);
    const pending = payables.filter(p => !p.deleted_at && p.status === 'pendente');

    if (pending.length === 0) {
      return {
        reply: `### 🧾 Contas a Pagar\n\n🎉 **Tudo em dia!** Você não tem nenhuma conta a pagar pendente no momento.`,
        modelUsed: 'motor-dinamico-contas-pagar',
      };
    }

    const overdue = pending.filter(p => p.due_date < today);
    const dueToday = pending.filter(p => p.due_date === today);
    const upcoming = pending.filter(p => p.due_date > today);

    let lines: string[] = [];
    if (overdue.length > 0) {
      lines.push(`🚨 **VENCIDAS (${overdue.length}):**`);
      overdue.forEach(p => {
        lines.push(`• **${p.description}**: **${formatCurrencyBRL(p.amount)}** (Venceu em ${p.due_date.split('-').reverse().join('/')})`);
      });
      lines.push('');
    }

    if (dueToday.length > 0) {
      lines.push(`⚠️ **VENCEM HOJE (${dueToday.length}):**`);
      dueToday.forEach(p => {
        lines.push(`• **${p.description}**: **${formatCurrencyBRL(p.amount)}**`);
      });
      lines.push('');
    }

    if (upcoming.length > 0) {
      lines.push(`📅 **Próximos Vencimentos:**`);
      upcoming.slice(0, 5).forEach(p => {
        lines.push(`• **${p.description}**: **${formatCurrencyBRL(p.amount)}** (Vence em ${p.due_date.split('-').reverse().join('/')})`);
      });
    }

    const totalPending = pending.reduce((sum, p) => sum + p.amount, 0);

    return {
      reply: `### 🧾 Contas a Pagar Pendentes\n\n**Total Pendente:** **${formatCurrencyBRL(totalPending)}** (${pending.length} conta${pending.length > 1 ? 's' : ''})\n\n${lines.join('\n')}\n\n💡 *Para liquidar uma conta, basta me pedir: "Pagar conta [Nome da conta] na [Conta Bancária]"*`,
      modelUsed: 'motor-dinamico-contas-pagar',
    };
  }

  // 5. ORÇAMENTOS & TETOS DE GASTOS
  if (norm.includes('orcamento') || norm.includes('limite') || norm.includes('teto')) {
    if (budgets.length === 0) {
      return {
        reply: `### 🎯 Orçamentos de Gastos (${currentMonthName}/${year})\n\nVocê ainda não cadastrou tetos de gastos para este mês.\n\n💡 *Defina limites na aba **Orçamentos & Metas** para receber alertas preventivos aos 80% e 100% de consumo!*`,
        modelUsed: 'motor-dinamico-orcamentos',
      };
    }

    const lines = budgets.map(b => {
      const cat = categories.find(c => c.id === b.category_id);
      const catName = cat ? cat.name : 'Categoria';
      const spentItem = breakdown.find(item => item.categoryId === b.category_id);
      const spent = spentItem ? spentItem.totalAmount : 0;
      const pct = b.budget_amount > 0 ? Math.round((spent / b.budget_amount) * 100) : 0;
      const statusIcon = pct >= 100 ? '🚨 Estourado' : pct >= 80 ? '⚠️ Alerta' : '✅ No Limite';
      return `• **${catName}**: Limite **${formatCurrencyBRL(b.budget_amount)}** | Gasto **${formatCurrencyBRL(spent)}** (${pct}%) — ${statusIcon}`;
    });

    return {
      reply: `### 🎯 Acompanhamento de Orçamentos (${currentMonthName}/${year})\n\n${lines.join('\n')}`,
      modelUsed: 'motor-dinamico-orcamentos',
    };
  }

  // 6. METAS FINANCEIRAS / COFRINHOS
  if (norm.includes('meta') || norm.includes('cofrinho') || norm.includes('reserva') || norm.includes('objetivo')) {
    if (goals.length === 0) {
      return {
        reply: `### 🎯 Metas Financeiras\n\nNenhuma meta financeira cadastrada no momento.\n\n💡 *Você pode criar metas como "Reserva de Emergência", "Viagem" ou "Carro Novo" na aba **Orçamentos & Metas**!*`,
        modelUsed: 'motor-dinamico-metas',
      };
    }

    const lines = goals.map(g => {
      const pct = g.target_amount > 0 ? Math.round((g.current_amount / g.target_amount) * 100) : 0;
      return `• **${g.title}**: **${formatCurrencyBRL(g.current_amount)}** de **${formatCurrencyBRL(g.target_amount)}** (${pct}% concluído) [Status: ${g.status}]`;
    });

    return {
      reply: `### 🎯 Suas Metas Financeiras\n\n${lines.join('\n')}`,
      modelUsed: 'motor-dinamico-metas',
    };
  }

  // 7. COMPRAS PARCELADAS (ex: "quanto falta do óculos?", "parcelas")
  if (norm.includes('parcela') || norm.includes('parcelado') || norm.includes('compras parceladas') || norm.includes('oculos') || norm.includes('exame')) {
    if (comprasParceladas.length === 0) {
      return {
        reply: `### 📦 Compras Parceladas\n\nNenhuma compra parcelada registrada no sistema.`,
        modelUsed: 'motor-dinamico-parcelas',
      };
    }

    const lines = comprasParceladas.map(c => {
      const pList = parcelas.filter(p => p.compra_id === c.id);
      const paid = pList.filter(p => p.status === 'paga' || p.status === 'quitada').length;
      const pending = pList.filter(p => p.status === 'pendente').length;
      const nextParc = pList.find(p => p.status === 'pendente');
      return `• **${c.descricao}**: Total **${formatCurrencyBRL(c.valor_total)}** em **${c.qtd_parcelas}x** (${paid} pagas, ${pending} pendentes)${
        nextParc ? ` | Próxima: **${formatCurrencyBRL(nextParc.valor)}** em ${nextParc.mes_competencia}` : ''
      }`;
    });

    return {
      reply: `### 📦 Compras Parceladas Ativas\n\n${lines.join('\n')}`,
      modelUsed: 'motor-dinamico-parcelas',
    };
  }

  // 9. RESUMO DO MÊS DINÂMICO CONTEXTUALIZADO (quando pede resumo ou pergunta geral)
  const kpis = calculateMonthlyKPIs(accounts, transactions, payables, month, year, undefined, parcelas);
  const totalConsolidated = kpis.currentTotalBalance;

  return {
    reply: `### 📊 Diagnóstico Financeiro Dinâmico (${currentMonthName} de ${year})\n\nOlá, **${context.userName || 'Henrique'}**! Aqui está o panorama calculado das suas finanças em tempo real:\n\n• **Saldo Total Consolidado:** **${formatCurrencyBRL(totalConsolidated)}** (Positivas: **${formatCurrencyBRL(kpis.positiveWalletsTotal)}** | Negativas: **${formatCurrencyBRL(kpis.negativeWalletsSignedTotal)}**)\n• **Receitas Realizadas no Mês:** + **${formatCurrencyBRL(kpis.monthlyRevenue)}**\n• **Despesas Realizadas no Mês:** - **${formatCurrencyBRL(kpis.monthlyExpense)}**\n• **Resultado do Período:** ${
      kpis.monthlyResult >= 0 ? '🟢 **Superávit de ' : '🔴 **Déficit de '
    }${formatCurrencyBRL(Math.abs(kpis.monthlyResult))}**\n• **Saldo Projetado ao Fim do Mês:** **${formatCurrencyBRL(kpis.projectedBalance)}**\n• **Contas a Pagar Pendentes:** ${kpis.pendingPayablesCount} (${formatCurrencyBRL(kpis.pendingPayablesTotal)})\n\n💡 **Dica de Gestão:** ${
      kpis.monthlyResult < 0
        ? 'Suas despesas superaram as receitas neste mês. Fique atento aos tetos orçamentários das categorias com maior consumo.'
        : 'Seu saldo mensal está positivo! Uma boa estratégia é destinar ao menos 20% do superávit para a sua reserva de emergência ou cofrinhos de metas.'
    }`,
    modelUsed: 'motor-dinamico-contextual',
  };
}
