import crypto from 'crypto';
import { addMonthsToDate, generateInstallmentSchedule } from '../utils/financialCalculations';

export function addMonthsYMServer(yearMonth: string, monthsToAdd: number): string {
  const [yStr, mStr] = String(yearMonth || '').split('-');
  let y = parseInt(yStr, 10);
  let m = parseInt(mStr, 10);
  if (isNaN(y) || isNaN(m)) return yearMonth;
  m += monthsToAdd;
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  while (m < 1) {
    m += 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function parseInstallmentMarkerServer(desc?: string): { number?: number; total?: number; base: string } {
  const raw = String(desc || '').trim();
  const parenMatch = raw.match(/\((?:parcela\s*)?(\d+)\s*\/\s*(\d+)x?\)/i);
  if (parenMatch) {
    return {
      number: parseInt(parenMatch[1], 10),
      total: parseInt(parenMatch[2], 10),
      base: raw.replace(parenMatch[0], '').replace(/\s+/g, ' ').trim(),
    };
  }
  const inlineMatch = raw.match(/parcela\s+(\d+)\s*\/\s*(\d+)x?/i);
  if (inlineMatch) {
    return {
      number: parseInt(inlineMatch[1], 10),
      total: parseInt(inlineMatch[2], 10),
      base: raw.replace(inlineMatch[0], '').replace(/\s+/g, ' ').trim(),
    };
  }
  const bareMatch = raw.match(/\b(\d+)\s*\/\s*(\d+)x\b/i);
  if (bareMatch) {
    return {
      number: parseInt(bareMatch[1], 10),
      total: parseInt(bareMatch[2], 10),
      base: raw.replace(bareMatch[0], '').replace(/\s+/g, ' ').trim(),
    };
  }
  return { base: raw };
}

function clampDateInMonth(yearMonth: string, preferredDay: number): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(y) || isNaN(m)) return `${yearMonth}-01`;
  const maxDay = new Date(y, m, 0).getDate();
  const day = Math.max(1, Math.min(preferredDay || 1, maxDay));
  return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Reconciles `compras_parceladas`, `parcelas`, `transactions`, and `payable_items` idempotently:
 * - Synthesizes missing `compras_parceladas` and `parcelas` (1..N) for any installment transaction.
 * - Synthesizes missing sibling `transactions` (1ª realized, 2..N pending) whenever a purchase has incomplete transactions
 *   (e.g., standalone `1/4x`, legacy unsplit `total_installments`, or purchases created only in `compras_parceladas`).
 * - Ensures every pending installment `despesa` transaction is mirrored in `payable_items` (Contas a Pagar)
 *   with bidirectional linkage (`transaction_id` <-> `payable_item_id`, `compra_id`, `installment_number`).
 * - Respects `deleted_installment_numbers` and `quitada` / `quitacao` records so settled or deleted parcels never resurrect.
 */
export function reconcileInstallmentsInDatabase(database: any, targetUserId?: string): boolean {
  let changed = false;
  database.transactions = database.transactions || [];
  database.payable_items = database.payable_items || [];
  database.compras_parceladas = database.compras_parceladas || [];
  database.parcelas = database.parcelas || [];
  database.financial_accounts = database.financial_accounts || [];

  const userIds = targetUserId
    ? [targetUserId]
    : Array.from(
        new Set([
          ...database.transactions.map((t: any) => t.user_id),
          ...database.compras_parceladas.map((c: any) => c.user_id),
          ...database.parcelas.map((p: any) => p.user_id),
        ].filter(Boolean))
      );

  const nowIso = new Date().toISOString();

  for (const userId of userIds) {
    const activeAccIds = new Set<string>(
      database.financial_accounts
        .filter((a: any) => a.user_id === userId && !a.deleted_at)
        .map((a: any) => a.id)
    );

    const settledCompraIds = new Set<string>();
    for (const tx of database.transactions) {
      if (tx.user_id !== userId || tx.deleted_at) continue;
      if (tx.origem === 'quitacao' && tx.compra_id) {
        settledCompraIds.add(String(tx.compra_id));
      }
    }

    // Group active despesa transactions that represent installments
    const grouped = new Map<string, any[]>();
    for (const tx of database.transactions) {
      if (tx.user_id !== userId || tx.deleted_at || tx.type !== 'despesa' || tx.origem === 'quitacao') continue;
      const parsed = parseInstallmentMarkerServer(tx.description);
      const totalInst = Number(tx.total_installments) || parsed.total || 1;
      if (totalInst <= 1) continue;

      const gid = tx.compra_id || tx.installment_group_id || tx.id;
      if (!grouped.has(gid)) grouped.set(gid, []);
      grouped.get(gid)!.push(tx);
    }

    // Include active compras_parceladas even if they have 0 transactions yet
    for (const compra of database.compras_parceladas) {
      if (compra.user_id !== userId || compra.deleted_at) continue;
      if (Number(compra.qtd_parcelas) <= 1) continue;
      if (!grouped.has(compra.id)) {
        grouped.set(compra.id, []);
      }
    }

    for (const [gid, txs] of grouped.entries()) {
      let compraObj = database.compras_parceladas.find(
        (c: any) => c.user_id === userId && !c.deleted_at && c.id === gid
      );

      // Clean any lingering pending items if the whole purchase was early-settled
      if (settledCompraIds.has(gid)) {
        for (const p of database.parcelas) {
          if (p.user_id === userId && !p.deleted_at && p.compra_id === gid && p.status === 'pendente') {
            p.status = 'quitada';
            p.updated_at = nowIso;
            changed = true;
          }
        }
        const pendingSiblingTxIds = new Set(
          txs.filter((t: any) => t.status === 'pendente').map((t: any) => t.id)
        );
        if (pendingSiblingTxIds.size > 0) {
          database.transactions = database.transactions.filter(
            (t: any) => !(t.user_id === userId && pendingSiblingTxIds.has(t.id))
          );
          changed = true;
        }
        for (const pay of database.payable_items) {
          if (
            pay.user_id === userId &&
            !pay.deleted_at &&
            pay.status === 'pendente' &&
            ((pay.compra_id && pay.compra_id === gid) || (pay.transaction_id && pendingSiblingTxIds.has(pay.transaction_id)))
          ) {
            pay.status = 'cancelada';
            pay.transaction_id = undefined;
            pay.updated_at = nowIso;
            changed = true;
          }
        }
        continue;
      }

      const sorted = txs
        .slice()
        .sort((a: any, b: any) => {
          const na = Number(a.installment_number) || parseInstallmentMarkerServer(a.description).number || 999;
          const nb = Number(b.installment_number) || parseInstallmentMarkerServer(b.description).number || 999;
          return na - nb;
        });

      const primaryTx = sorted[0];
      const parsedPrimary = parseInstallmentMarkerServer(primaryTx?.description);
      const totalInst = Number(compraObj?.qtd_parcelas || primaryTx?.total_installments || parsedPrimary.total || 1);
      if (totalInst <= 1) continue;

      // Determine authoritative account
      const accCounts = new Map<string, number>();
      for (const t of sorted) {
        if (t.account_id && (activeAccIds.size === 0 || activeAccIds.has(t.account_id))) {
          accCounts.set(t.account_id, (accCounts.get(t.account_id) || 0) + 1);
        }
      }
      let targetAccountId: string | undefined = primaryTx?.account_id || compraObj?.conta_id;
      let bestCnt = -1;
      for (const [aid, cnt] of accCounts.entries()) {
        if (cnt > bestCnt) {
          bestCnt = cnt;
          targetAccountId = aid;
        }
      }
      if (!targetAccountId) continue;
      if (sorted.length === 0 && !activeAccIds.has(targetAccountId)) continue;
      if (
        compraObj &&
        Array.isArray(compraObj.deleted_installment_numbers) &&
        new Set(compraObj.deleted_installment_numbers.map((x: any) => Number(x))).size >= totalInst &&
        sorted.length === 0
      ) {
        continue;
      }

      // Ensure transactions in group carry canonical linkage fields
      for (const t of sorted) {
        if (!t.compra_id) {
          t.compra_id = gid;
          changed = true;
        }
        if (!t.installment_group_id) {
          t.installment_group_id = gid;
          changed = true;
        }
        if (!t.total_installments) {
          t.total_installments = totalInst;
          changed = true;
        }
        if (!t.installment_number) {
          const p = parseInstallmentMarkerServer(t.description);
          t.installment_number = p.number || 1;
          changed = true;
        }
      }

      // Realign existing compra_parcelada account
      if (
        compraObj &&
        targetAccountId &&
        compraObj.conta_id !== targetAccountId &&
        sorted.length > 0 &&
        (sorted.every((t: any) => t.account_id === targetAccountId) || !activeAccIds.has(compraObj.conta_id))
      ) {
        compraObj.conta_id = targetAccountId;
        compraObj.updated_at = nowIso;
        changed = true;
      }

      let existingParcelasForCompra = database.parcelas.filter(
        (p: any) => p.user_id === userId && !p.deleted_at && p.compra_id === gid
      );

      for (const p of existingParcelasForCompra) {
        if (p.status === 'quitada') continue;
        const matchTx = sorted.find((t: any) => Number(t.installment_number) === Number(p.numero));
        const desiredAcc = matchTx?.account_id || targetAccountId;
        if (
          desiredAcc &&
          p.conta_id !== desiredAcc &&
          (!activeAccIds.has(p.conta_id) || Boolean(matchTx) || (sorted.length > 0 && sorted.every((t: any) => t.account_id === desiredAcc)))
        ) {
          p.conta_id = desiredAcc;
          p.updated_at = nowIso;
          changed = true;
        }
      }

      const primaryInstNum = Number(primaryTx?.installment_number) || parsedPrimary.number || 1;
      const primaryDate = (
        primaryTx?.transaction_date ||
        primaryTx?.effective_date ||
        compraObj?.data_compra ||
        nowIso.slice(0, 10)
      ).slice(0, 10);
      const anchorDate = primaryTx && primaryInstNum > 1
        ? addMonthsToDate(primaryDate, -(primaryInstNum - 1))
        : (compraObj?.data_compra ? String(compraObj.data_compra).slice(0, 10) : primaryDate);
      const anchorDay = parseInt(anchorDate.split('-')[2] || '1', 10) || 1;

      const hasExplicitMarker = primaryTx
        ? /\(\d+\/\d+x?\)|parcela\s+\d+\/\d+|\b\d+\/\d+x\b/i.test(primaryTx.description || '')
        : true;

      const isAlreadySingle = !primaryTx
        ? true
        : sorted.length > 1 ||
          existingParcelasForCompra.length > 0 ||
          Boolean(compraObj) ||
          primaryTx.origem === 'parcela' ||
          Boolean(primaryTx.total_amount && Number(primaryTx.total_amount) > Number(primaryTx.amount)) ||
          hasExplicitMarker ||
          Number(primaryTx.installment_number) > 1;

      const primaryCents = primaryTx
        ? primaryTx.amount_cents !== undefined
          ? Math.round(Number(primaryTx.amount_cents) || 0)
          : Math.round((Number(primaryTx.amount) || 0) * 100)
        : Math.round(((Number(compraObj?.valor_total) || 0) / totalInst) * 100);

      let singleCents = isAlreadySingle ? primaryCents : Math.floor(primaryCents / totalInst);
      let firstCents = singleCents;
      if (!isAlreadySingle) {
        const remCents = primaryCents - singleCents * totalInst;
        firstCents = singleCents + remCents;
      } else if (compraObj && Number(compraObj.valor_total) > 0 && !primaryTx) {
        const totalCents = Math.round(Number(compraObj.valor_total) * 100);
        singleCents = Math.floor(totalCents / totalInst);
        firstCents = singleCents + (totalCents - singleCents * totalInst);
      }

      const totalValue = compraObj
        ? Math.round(Number(compraObj.valor_total) * 100) / 100
        : isAlreadySingle
          ? Math.round((Number(primaryTx?.total_amount) || (singleCents * totalInst) / 100) * 100) / 100
          : Math.round(primaryCents) / 100;

      const rawDisplayDesc = compraObj?.descricao || parsedPrimary.base || primaryTx?.description || 'Compra Parcelada';
      const displayDesc = parseInstallmentMarkerServer(rawDisplayDesc).base || rawDisplayDesc.trim() || 'Compra Parcelada';

      // If primaryTx came in unsplit (`!isAlreadySingle`) without sibling transactions/parcelas yet,
      // convert primaryTx into installment 1's individual share so sibling generation never multiplies total debt!
      if (primaryTx && !isAlreadySingle) {
        const origTotal = Math.round(primaryCents) / 100;
        const firstVal = Math.round(firstCents) / 100;
        primaryTx.total_amount = origTotal;
        primaryTx.amount = firstVal;
        primaryTx.amount_cents = firstCents;
        primaryTx.installment_number = primaryInstNum;
        primaryTx.total_installments = totalInst;
        primaryTx.origem = 'parcela';
        if (!/\(\d+\/\d+x?\)|\b\d+\/\d+x\b/i.test(primaryTx.description || '')) {
          primaryTx.description = `${displayDesc} (${primaryInstNum}/${totalInst})`;
        }
        primaryTx.updated_at = nowIso;
        changed = true;
      }

      if (!compraObj && targetAccountId) {
        compraObj = {
          id: gid,
          user_id: userId,
          conta_id: targetAccountId,
          descricao: displayDesc,
          valor_total: totalValue,
          qtd_parcelas: totalInst,
          data_compra: anchorDate,
          category_id: primaryTx?.category_id || undefined,
          payment_method: primaryTx?.payment_method || 'cartao_credito',
          created_at: primaryTx?.created_at || nowIso,
          updated_at: nowIso,
        };
        database.compras_parceladas.push(compraObj);
        changed = true;
      }

      const deletedNums = new Set<number>(
        Array.isArray(compraObj?.deleted_installment_numbers)
          ? compraObj.deleted_installment_numbers.map((x: any) => Number(x))
          : []
      );

      const txByNum = new Map<number, any>();
      for (const t of sorted) {
        const p = parseInstallmentMarkerServer(t.description);
        txByNum.set(Number(t.installment_number) || p.number || 1, t);
      }

      for (let n = 1; n <= totalInst; n++) {
        if (deletedNums.has(n)) continue;

        let existingParc = existingParcelasForCompra.find((p: any) => Number(p.numero) === n);
        if (existingParc?.status === 'quitada') {
          // Ensure quitada installment has no lingering pending tx or pending payable
          const leftoverTx = txByNum.get(n);
          if (leftoverTx && leftoverTx.status === 'pendente') {
            database.transactions = database.transactions.filter((t: any) => t.id !== leftoverTx.id);
            changed = true;
          }
          for (const pay of database.payable_items) {
            if (
              pay.user_id === userId &&
              !pay.deleted_at &&
              pay.status === 'pendente' &&
              ((leftoverTx && pay.transaction_id === leftoverTx.id) ||
                (pay.compra_id === gid && Number(pay.installment_number) === n))
            ) {
              pay.status = 'cancelada';
              pay.transaction_id = undefined;
              pay.updated_at = nowIso;
              changed = true;
            }
          }
          continue;
        }

        let matchingTx = txByNum.get(n);
        const computedDate = existingParc?.mes_competencia
          ? clampDateInMonth(String(existingParc.mes_competencia).slice(0, 7), anchorDay)
          : addMonthsToDate(anchorDate, n - 1);
        const targetDate = matchingTx?.transaction_date
          ? String(matchingTx.transaction_date).slice(0, 10)
          : computedDate;
        const mesComp = existingParc?.mes_competencia
          ? String(existingParc.mes_competencia).slice(0, 7)
          : targetDate.slice(0, 7);

        const defaultCentsForN = n === 1 ? firstCents : singleCents;
        const parcCents = matchingTx
          ? (matchingTx.amount_cents !== undefined
              ? Math.round(Number(matchingTx.amount_cents) || 0)
              : Math.round((Number(matchingTx.amount) || 0) * 100))
          : existingParc && Number(existingParc.valor) > 0
            ? Math.round(Number(existingParc.valor) * 100)
            : defaultCentsForN;
        const parcAmount = Math.round(parcCents) / 100;

        // Status rule: 1st realized, 2..N pending (unless existing tx/parc states otherwise)
        const txStatus: 'realizado' | 'pendente' = matchingTx
          ? matchingTx.status
          : existingParc
            ? (existingParc.status === 'paga' ? 'realizado' : 'pendente')
            : (n === 1 ? 'realizado' : 'pendente');

        const parcStatus: 'paga' | 'pendente' = txStatus === 'realizado' ? 'paga' : 'pendente';

        // Ensure Parcela record exists and is aligned
        if (!existingParc) {
          const newParcId = database.parcelas.some((p: any) => p.id === `parc-${gid}-${n}`)
            ? crypto.randomUUID()
            : `parc-${gid}-${n}`;
          existingParc = {
            id: newParcId,
            user_id: userId,
            compra_id: gid,
            conta_id: matchingTx?.account_id || targetAccountId,
            numero: n,
            valor: parcAmount,
            mes_competencia: mesComp,
            status: parcStatus,
            data_pagamento: parcStatus === 'paga' ? targetDate : undefined,
            descricao: `${displayDesc} (${n}/${totalInst}x)`,
            created_at: matchingTx?.created_at || nowIso,
            updated_at: nowIso,
          };
          database.parcelas.push(existingParc);
          existingParcelasForCompra.push(existingParc);
          changed = true;
        } else {
          if (existingParc.status !== parcStatus && matchingTx) {
            existingParc.status = parcStatus;
            existingParc.data_pagamento = parcStatus === 'paga' ? targetDate : undefined;
            existingParc.updated_at = nowIso;
            changed = true;
          }
          if (n === 1 && !matchingTx && existingParc.status === 'pendente' && txStatus === 'realizado') {
            existingParc.status = 'paga';
            existingParc.data_pagamento = targetDate;
            existingParc.updated_at = nowIso;
            changed = true;
          }
        }

        // Ensure Transaction record exists for installment n
        if (!matchingTx) {
          const newTxId = database.transactions.some((t: any) => t.id === `tx-parc-${gid}-${n}`)
            ? crypto.randomUUID()
            : `tx-parc-${gid}-${n}`;
          matchingTx = {
            id: newTxId,
            user_id: userId,
            account_id: existingParc.conta_id || targetAccountId,
            category_id: primaryTx?.category_id || compraObj?.category_id || undefined,
            description: `${displayDesc} (${n}/${totalInst})`,
            amount: parcAmount,
            amount_cents: parcCents,
            total_amount: totalValue,
            type: 'despesa',
            transaction_date: targetDate,
            effective_date: txStatus === 'realizado' ? targetDate : undefined,
            payment_method: primaryTx?.payment_method || compraObj?.payment_method || 'cartao_credito',
            status: txStatus,
            notes: primaryTx?.notes || undefined,
            payee: primaryTx?.payee || undefined,
            tags: Array.isArray(primaryTx?.tags) ? primaryTx.tags : undefined,
            is_recurring: false,
            installment_number: n,
            total_installments: totalInst,
            installment_group_id: gid,
            compra_id: gid,
            origem: 'parcela',
            created_at: nowIso,
            updated_at: nowIso,
          };
          database.transactions.push(matchingTx);
          txByNum.set(n, matchingTx);
          changed = true;
        } else {
          if (!matchingTx.compra_id) {
            matchingTx.compra_id = gid;
            changed = true;
          }
          if (!matchingTx.installment_group_id) {
            matchingTx.installment_group_id = gid;
            changed = true;
          }
          if (!matchingTx.installment_number) {
            matchingTx.installment_number = n;
            changed = true;
          }
          if (!matchingTx.total_installments) {
            matchingTx.total_installments = totalInst;
            changed = true;
          }
        }

        // Ensure Payable mirror exists whenever installment transaction is pending despesa
        let linkedPayable = database.payable_items.find(
          (pay: any) =>
            pay.user_id === userId &&
            !pay.deleted_at &&
            ((matchingTx.payable_item_id && pay.id === matchingTx.payable_item_id) ||
              pay.transaction_id === matchingTx.id ||
              (pay.compra_id === gid && Number(pay.installment_number) === n))
        );

        if (matchingTx.status === 'pendente' && matchingTx.type === 'despesa') {
          if (!linkedPayable) {
            const newPayId = database.payable_items.some((pay: any) => pay.id === `pay-parc-${gid}-${n}`)
              ? crypto.randomUUID()
              : `pay-parc-${gid}-${n}`;
            linkedPayable = {
              id: newPayId,
              user_id: userId,
              description: matchingTx.description,
              amount: matchingTx.amount,
              amount_cents: matchingTx.amount_cents ?? parcCents,
              category_id: matchingTx.category_id,
              due_date: String(matchingTx.transaction_date).slice(0, 10),
              expected_account_id: matchingTx.account_id,
              status: 'pendente',
              notes: matchingTx.notes,
              transaction_id: matchingTx.id,
              compra_id: gid,
              installment_number: n,
              total_installments: totalInst,
              created_at: nowIso,
              updated_at: nowIso,
            };
            database.payable_items.push(linkedPayable);
            matchingTx.payable_item_id = linkedPayable.id;
            changed = true;
          } else {
            if (matchingTx.payable_item_id !== linkedPayable.id) {
              matchingTx.payable_item_id = linkedPayable.id;
              changed = true;
            }
            if (linkedPayable.transaction_id !== matchingTx.id) {
              linkedPayable.transaction_id = matchingTx.id;
              changed = true;
            }
            if (linkedPayable.compra_id !== gid) {
              linkedPayable.compra_id = gid;
              linkedPayable.installment_number = n;
              linkedPayable.total_installments = totalInst;
              changed = true;
            }
            if (linkedPayable.expected_account_id !== matchingTx.account_id) {
              linkedPayable.expected_account_id = matchingTx.account_id;
              changed = true;
            }
          }
        } else if (matchingTx.status === 'realizado' && linkedPayable && linkedPayable.status === 'pendente') {
          linkedPayable.status = 'paga';
          linkedPayable.paid_at = matchingTx.effective_date || matchingTx.transaction_date;
          linkedPayable.updated_at = nowIso;
          changed = true;
        }
      }
    }
  }

  return changed;
}

export interface LiquidatePayableResult {
  payable: any;
  transaction: any;
  parcela: any | null;
  updatedExistingTransaction: boolean;
}

/**
 * Pays a `payable_item` atomically:
 * - If the payable mirrors an existing pending transaction (e.g. installment `2/4`), promotes THAT transaction
 *   in-place to `realizado` (updating account, date, payment method) and marks the linked `parcela` as `paga` — zero duplicates.
 * - Otherwise creates a new realized transaction for standalone payables.
 */
export function liquidatePayableInDatabase(
  database: any,
  userId: string,
  params: {
    payableId: string;
    accountId?: string;
    paymentDate?: string;
    paymentMethod?: string;
    notesFallback?: string;
  }
): LiquidatePayableResult {
  database.payable_items = database.payable_items || [];
  database.transactions = database.transactions || [];
  database.parcelas = database.parcelas || [];
  database.financial_accounts = database.financial_accounts || [];

  const payable = database.payable_items.find(
    (p: any) => p.id === params.payableId && p.user_id === userId && !p.deleted_at
  );
  if (!payable) {
    const err: any = new Error('Conta a pagar não encontrada.');
    err.statusCode = 404;
    throw err;
  }

  if (payable.status === 'paga') {
    const err: any = new Error('Esta obrigação já foi liquidada anteriormente.');
    err.statusCode = 409;
    throw err;
  }

  const chosenAccountId = params.accountId || payable.expected_account_id;
  if (!chosenAccountId) {
    const err: any = new Error('Selecione a conta bancária para efetuar o pagamento.');
    err.statusCode = 400;
    throw err;
  }

  const account = database.financial_accounts.find(
    (a: any) => a.id === chosenAccountId && a.user_id === userId && !a.deleted_at
  );
  if (!account) {
    const err: any = new Error('Conta bancária informada não é válida.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const chosenPayDate = params.paymentDate ? String(params.paymentDate).slice(0, 10) : now.slice(0, 10);
  const chosenMethod = params.paymentMethod || 'pix';

  // Look for an already-mirrored transaction (via transaction_id or payable_item_id)
  const existingLinkedTx = database.transactions.find(
    (t: any) =>
      t.user_id === userId &&
      !t.deleted_at &&
      ((payable.transaction_id && t.id === payable.transaction_id) || t.payable_item_id === payable.id)
  );

  let finalTx: any;
  let updatedExisting = false;

  if (existingLinkedTx) {
    existingLinkedTx.status = 'realizado';
    existingLinkedTx.account_id = chosenAccountId;
    existingLinkedTx.payment_method = chosenMethod || existingLinkedTx.payment_method || 'pix';
    existingLinkedTx.transaction_date = chosenPayDate;
    existingLinkedTx.effective_date = chosenPayDate;
    existingLinkedTx.payable_item_id = payable.id;
    existingLinkedTx.updated_at = now;
    finalTx = existingLinkedTx;
    updatedExisting = true;
  } else {
    const txId = crypto.randomUUID();
    finalTx = {
      id: txId,
      user_id: userId,
      account_id: chosenAccountId,
      category_id: payable.category_id,
      description: `Pagamento: ${payable.description}`,
      amount: payable.amount,
      amount_cents: payable.amount_cents ?? Math.round((Number(payable.amount) || 0) * 100),
      type: 'despesa' as const,
      transaction_date: chosenPayDate,
      effective_date: chosenPayDate,
      payment_method: chosenMethod,
      status: 'realizado' as const,
      notes: `${payable.notes || ''} ${params.notesFallback || `(Liquidação da obrigação: ${payable.description})`}`.trim(),
      payable_item_id: payable.id,
      created_at: now,
      updated_at: now,
    };
    database.transactions.push(finalTx);
  }

  payable.status = 'paga';
  payable.transaction_id = finalTx.id;
  payable.expected_account_id = chosenAccountId;
  payable.paid_at = now;
  payable.updated_at = now;

  // Sync linked parcela if part of an installment purchase
  let linkedParcela: any = null;
  const compraKey = finalTx.compra_id || finalTx.installment_group_id || payable.compra_id;
  const instNum = Number(finalTx.installment_number || payable.installment_number) || 0;
  if (compraKey && instNum > 0) {
    linkedParcela = database.parcelas.find(
      (p: any) => p.user_id === userId && !p.deleted_at && p.compra_id === compraKey && Number(p.numero) === instNum
    ) || null;
    if (linkedParcela && linkedParcela.status !== 'quitada') {
      linkedParcela.status = 'paga';
      linkedParcela.data_pagamento = chosenPayDate;
      linkedParcela.conta_id = chosenAccountId;
      linkedParcela.mes_competencia = chosenPayDate.slice(0, 7);
      linkedParcela.updated_at = now;
    }
  }

  return {
    payable,
    transaction: finalTx,
    parcela: linkedParcela,
    updatedExistingTransaction: updatedExisting,
  };
}

export interface SettleInstallmentsResult {
  valorTotalQuitado: number;
  parcelasQuitadasCount: number;
  parcelasQuitadasIds: string[];
  removedPendingTxIds: string[];
  cancelledPayableIds: string[];
  transaction: any;
}

/**
 * Early settlement (`quitar`) for pending installments of an account (or specific purchase):
 * 1. Marks eligible pending `parcelas` (`mes_competencia >= currentMonth`) as `quitada`.
 * 2. Creates ONE realized `despesa` transaction (`origem: 'quitacao'`) for the exact sum.
 * 3. Removes the mirrored unpaid `pendente` future transactions and marks their mirrored `payable_items`
 *    as `cancelada` so future months stay clean without double-debit or stale obligations.
 */
export function settleInstallmentsInDatabase(
  database: any,
  userId: string,
  params: {
    contaId: string;
    compraId?: string;
    dataPagamento?: string;
  }
): SettleInstallmentsResult {
  database.financial_accounts = database.financial_accounts || [];
  database.parcelas = database.parcelas || [];
  database.transactions = database.transactions || [];
  database.payable_items = database.payable_items || [];
  database.compras_parceladas = database.compras_parceladas || [];

  const account = database.financial_accounts.find(
    (a: any) => a.id === params.contaId && a.user_id === userId && !a.deleted_at
  );
  if (!account) {
    const err: any = new Error('Conta não encontrada.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const today = params.dataPagamento ? String(params.dataPagamento).slice(0, 10) : now.slice(0, 10);
  const currentMonth = today.slice(0, 7);

  reconcileInstallmentsInDatabase(database, userId);

  const normalizedCompraId = params.compraId
    ? String(params.compraId).replace(/^synth-parc-/, '').replace(/^synth-/, '')
    : undefined;

  const parcelasAlvo = database.parcelas.filter((p: any) => {
    if (p.user_id !== userId || p.deleted_at) return false;
    if (p.conta_id !== params.contaId) return false;
    if (p.status !== 'pendente') return false;
    if (normalizedCompraId && p.compra_id !== normalizedCompraId) return false;
    return String(p.mes_competencia || '') >= currentMonth;
  });

  if (parcelasAlvo.length === 0) {
    const err: any = new Error('Nenhuma parcela pendente encontrada para quitação nesta conta.');
    err.statusCode = 400;
    throw err;
  }

  const valorTotalQuitado =
    Math.round(parcelasAlvo.reduce((sum: number, p: any) => sum + (Number(p.valor) || 0), 0) * 100) / 100;

  const targetParcelKeys = new Set<string>();
  const targetParcelaIds = new Set<string>();
  const targetSourceTxIds = new Set<string>();

  for (const p of parcelasAlvo) {
    targetParcelaIds.add(p.id);
    if (p.compra_id && p.numero !== undefined) {
      targetParcelKeys.add(`${p.compra_id}::${Number(p.numero)}`);
    }
    if (p.source_tx_id) targetSourceTxIds.add(p.source_tx_id);
  }

  for (const p of database.parcelas) {
    if (targetParcelaIds.has(p.id)) {
      p.status = 'quitada';
      p.data_pagamento = today;
      p.updated_at = now;
    }
  }

  // Remove mirrored pending transactions corresponding to settled future installments
  const removedPendingTxIds: string[] = [];
  database.transactions = database.transactions.filter((tx: any) => {
    if (tx.user_id !== userId || tx.deleted_at || tx.status !== 'pendente' || tx.type !== 'despesa') {
      return true;
    }
    const gid = tx.compra_id || tx.installment_group_id;
    const instNum = Number(tx.installment_number) || parseInstallmentMarkerServer(tx.description).number || 0;
    const matchesTarget =
      targetSourceTxIds.has(tx.id) ||
      (gid && instNum > 0 && targetParcelKeys.has(`${gid}::${instNum}`));
    if (matchesTarget) {
      removedPendingTxIds.push(tx.id);
      return false;
    }
    return true;
  });

  // Cancel mirrored pending payable_items so Contas a Pagar and Projections stay clean
  const removedTxIdSet = new Set(removedPendingTxIds);
  const cancelledPayableIds: string[] = [];
  for (const pay of database.payable_items) {
    if (pay.user_id !== userId || pay.deleted_at || pay.status !== 'pendente') continue;
    const matchesTx = pay.transaction_id && removedTxIdSet.has(pay.transaction_id);
    const matchesCompraNum =
      pay.compra_id &&
      pay.installment_number !== undefined &&
      targetParcelKeys.has(`${pay.compra_id}::${Number(pay.installment_number)}`);
    if (matchesTx || matchesCompraNum) {
      pay.status = 'cancelada';
      pay.transaction_id = undefined;
      pay.notes = pay.notes
        ? `${pay.notes} · Encerrada por quitação antecipada (${today})`
        : `Encerrada por quitação antecipada (${today})`;
      pay.updated_at = now;
      cancelledPayableIds.push(pay.id);
    }
  }

  let descricaoQuitacao = 'Quitação antecipada de dívidas da conta';
  if (normalizedCompraId) {
    const compra = database.compras_parceladas.find((c: any) => c.id === normalizedCompraId);
    if (compra) {
      descricaoQuitacao = `Quitação antecipada: ${compra.descricao}`;
    }
  }

  const txQuitacao = {
    id: crypto.randomUUID(),
    user_id: userId,
    account_id: params.contaId,
    description: descricaoQuitacao,
    amount: valorTotalQuitado,
    amount_cents: Math.round(valorTotalQuitado * 100),
    type: 'despesa' as const,
    transaction_date: today,
    effective_date: today,
    payment_method: 'pix',
    status: 'realizado' as const,
    origem: 'quitacao' as const,
    compra_id: normalizedCompraId || undefined,
    notes: `Quitação antecipada de ${parcelasAlvo.length} parcela(s) pendente(s).`,
    created_at: now,
    updated_at: now,
  };

  database.transactions.push(txQuitacao);

  return {
    valorTotalQuitado,
    parcelasQuitadasCount: parcelasAlvo.length,
    parcelasQuitadasIds: Array.from(targetParcelaIds),
    removedPendingTxIds,
    cancelledPayableIds,
    transaction: txQuitacao,
  };
}

/**
 * Helper to create a complete installment purchase (`compras_parceladas` + `parcelas` + `transactions` + `payable_items`)
 * where installment 1 defaults to `realizado` (`paga`) and installments 2..N are `pendente` across all views.
 */
export function createInstallmentPurchaseInDatabase(
  database: any,
  userId: string,
  params: {
    contaId: string;
    descricao: string;
    valorTotal: number;
    qtdParcelas: number;
    dataCompra: string;
    initialStatus?: 'realizado' | 'pendente';
    categoryId?: string;
    paymentMethod?: string;
    notes?: string;
    payee?: string;
    tags?: string[];
    documentNumber?: string;
    effectiveDate?: string;
    type?: 'receita' | 'despesa';
  }
) {
  const now = new Date().toISOString();
  const txDate = params.dataCompra ? String(params.dataCompra).slice(0, 10) : now.slice(0, 10);
  const initialStatus = params.initialStatus || 'realizado';
  const txType = params.type || 'despesa';
  const schedule = generateInstallmentSchedule(
    params.valorTotal,
    params.qtdParcelas,
    txDate,
    params.descricao.trim(),
    initialStatus
  );

  database.compras_parceladas = database.compras_parceladas || [];
  database.parcelas = database.parcelas || [];
  database.transactions = database.transactions || [];
  database.payable_items = database.payable_items || [];

  const compraId = crypto.randomUUID();
  const novaCompra = {
    id: compraId,
    user_id: userId,
    conta_id: params.contaId,
    descricao: parseInstallmentMarkerServer(params.descricao.trim()).base || params.descricao.trim(),
    valor_total: Math.round(params.valorTotal * 100) / 100,
    qtd_parcelas: params.qtdParcelas,
    data_compra: txDate,
    category_id: params.categoryId || undefined,
    payment_method: params.paymentMethod || 'cartao_credito',
    created_at: now,
    updated_at: now,
  };
  database.compras_parceladas.push(novaCompra);

  const createdParcelas: any[] = [];
  const createdTransactions: any[] = [];
  const createdPayables: any[] = [];

  for (const item of schedule) {
    const txId = crypto.randomUUID();
    const mesComp = item.date.slice(0, 7);
    const parcStatus: 'paga' | 'pendente' = item.status === 'realizado' ? 'paga' : 'pendente';

    const parcela = {
      id: crypto.randomUUID(),
      user_id: userId,
      compra_id: compraId,
      conta_id: params.contaId,
      numero: item.installmentNumber,
      valor: item.amount,
      mes_competencia: mesComp,
      status: parcStatus,
      data_pagamento: item.status === 'realizado' ? item.date : undefined,
      descricao: `${novaCompra.descricao} (${item.installmentNumber}/${params.qtdParcelas}x)`,
      created_at: now,
      updated_at: now,
    };
    database.parcelas.push(parcela);
    createdParcelas.push(parcela);

    let payableId: string | undefined = undefined;
    if (item.status === 'pendente' && txType === 'despesa') {
      payableId = crypto.randomUUID();
      const payable = {
        id: payableId,
        user_id: userId,
        description: item.description,
        amount: item.amount,
        amount_cents: item.amountCents,
        category_id: params.categoryId || undefined,
        due_date: item.date,
        expected_account_id: params.contaId,
        status: 'pendente' as const,
        notes: params.notes ? params.notes.trim() : undefined,
        transaction_id: txId,
        compra_id: compraId,
        installment_number: item.installmentNumber,
        total_installments: item.totalInstallments,
        created_at: now,
        updated_at: now,
      };
      database.payable_items.push(payable);
      createdPayables.push(payable);
    }

    const txItem = {
      id: txId,
      user_id: userId,
      account_id: params.contaId,
      category_id: params.categoryId || undefined,
      description: item.description,
      amount: item.amount,
      amount_cents: item.amountCents,
      total_amount: Math.round(params.valorTotal * 100) / 100,
      type: txType,
      transaction_date: item.date,
      effective_date: item.installmentNumber === 1 ? (params.effectiveDate || (item.status === 'realizado' ? item.date : undefined)) : undefined,
      payment_method: params.paymentMethod || 'outro',
      status: item.status,
      notes: params.notes ? params.notes.trim() : undefined,
      payee: params.payee ? params.payee.trim() : undefined,
      tags: Array.isArray(params.tags) ? params.tags : undefined,
      document_number: params.documentNumber ? params.documentNumber.trim() : undefined,
      is_recurring: false,
      installment_number: item.installmentNumber,
      total_installments: item.totalInstallments,
      installment_group_id: compraId,
      compra_id: compraId,
      origem: 'parcela',
      payable_item_id: payableId,
      created_at: now,
      updated_at: now,
    };
    database.transactions.push(txItem);
    createdTransactions.push(txItem);
  }

  return {
    compra: novaCompra,
    parcelas: createdParcelas,
    transactions: createdTransactions,
    payables: createdPayables,
  };
}

/**
 * Deletes a single transaction or an entire installment group cleanly,
 * removing mirrored payables/parcelas, recording `deleted_installment_numbers`,
 * and cleaning up empty `compras_parceladas` so deleted entries never resurrect.
 */
export function deleteTransactionInDatabase(
  database: any,
  userId: string,
  txId: string,
  deleteGroup = false
): { deletedCount: number; deletedGroup: boolean } {
  database.transactions = database.transactions || [];
  database.payable_items = database.payable_items || [];
  database.compras_parceladas = database.compras_parceladas || [];
  database.parcelas = database.parcelas || [];

  const tx = database.transactions.find((t: any) => t.id === txId && t.user_id === userId);
  if (!tx) {
    const err: any = new Error('Movimentação não encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const groupKey = tx.compra_id || tx.installment_group_id;
  const shouldDeleteGroup = Boolean(deleteGroup && groupKey);
  const targetIds: string[] = shouldDeleteGroup
    ? database.transactions
        .filter((t: any) => t.user_id === userId && (t.installment_group_id === groupKey || t.compra_id === groupKey))
        .map((t: any) => t.id)
    : [tx.id];

  const targetIdSet = new Set(targetIds);

  for (const id of targetIds) {
    const item = database.transactions.find((t: any) => t.id === id && t.user_id === userId);
    if (!item) continue;
    const itemInstNum =
      Number(item.installment_number) ||
      parseInstallmentMarkerServer(item.description).number ||
      0;
    const itemGroup = item.compra_id || item.installment_group_id;

    const matchingPayables = database.payable_items.filter(
      (p: any) =>
        p.user_id === userId &&
        (p.id === item.payable_item_id ||
          p.transaction_id === item.id ||
          (itemGroup && itemInstNum > 0 && p.compra_id === itemGroup && Number(p.installment_number) === itemInstNum))
    );

    const removePayIds = new Set<string>();
    for (const payable of matchingPayables) {
      if (
        payable.transaction_id === item.id ||
        item.payable_item_id === payable.id ||
        (itemGroup && payable.compra_id === itemGroup)
      ) {
        removePayIds.add(payable.id);
      } else {
        payable.status = 'pendente';
        payable.transaction_id = undefined;
        payable.paid_at = undefined;
        payable.updated_at = new Date().toISOString();
      }
    }
    if (removePayIds.size > 0) {
      database.payable_items = database.payable_items.filter(
        (p: any) => !(p.user_id === userId && removePayIds.has(p.id))
      );
    }
  }

  database.transactions = database.transactions.filter(
    (t: any) => !(targetIdSet.has(t.id) && t.user_id === userId)
  );

  if (shouldDeleteGroup && groupKey) {
    database.compras_parceladas = database.compras_parceladas.filter(
      (c: any) => !(c.id === groupKey && c.user_id === userId)
    );
    database.parcelas = database.parcelas.filter(
      (p: any) => !(p.compra_id === groupKey && p.user_id === userId)
    );
    database.payable_items = database.payable_items.filter(
      (p: any) => !(p.compra_id === groupKey && p.user_id === userId)
    );
  } else if (!shouldDeleteGroup && groupKey) {
    const instNum =
      Number(tx.installment_number) ||
      parseInstallmentMarkerServer(tx.description).number ||
      0;

    if (instNum > 0) {
      database.parcelas = database.parcelas.filter(
        (p: any) => !(p.user_id === userId && p.compra_id === groupKey && Number(p.numero) === instNum)
      );
      const compraObj = database.compras_parceladas.find(
        (c: any) => c.id === groupKey && c.user_id === userId
      );
      if (compraObj) {
        compraObj.deleted_installment_numbers = Array.from(
          new Set([...(compraObj.deleted_installment_numbers || []), instNum])
        );
        compraObj.updated_at = new Date().toISOString();
      }
    }

    // If no active transactions and no active payables remain for this group, remove zombie compra & parcelas
    const hasRemainingTx = database.transactions.some(
      (t: any) => t.user_id === userId && !t.deleted_at && (t.compra_id === groupKey || t.installment_group_id === groupKey)
    );
    const hasRemainingPayable = database.payable_items.some(
      (p: any) => p.user_id === userId && !p.deleted_at && p.compra_id === groupKey
    );
    if (!hasRemainingTx && !hasRemainingPayable) {
      database.compras_parceladas = database.compras_parceladas.filter(
        (c: any) => !(c.id === groupKey && c.user_id === userId)
      );
      database.parcelas = database.parcelas.filter(
        (p: any) => !(p.compra_id === groupKey && p.user_id === userId)
      );
    }
  }

  return {
    deletedCount: targetIds.length,
    deletedGroup: shouldDeleteGroup,
  };
}

/**
 * Deletes a `payable_item` cleanly along with any linked pending/paid transaction and `parcela`,
 * preventing `reconcileInstallmentsInDatabase` from recreating it.
 */
export function deletePayableInDatabase(
  database: any,
  userId: string,
  payableId: string
): { success: boolean } {
  database.payable_items = database.payable_items || [];
  database.transactions = database.transactions || [];
  database.compras_parceladas = database.compras_parceladas || [];
  database.parcelas = database.parcelas || [];

  const payable = database.payable_items.find(
    (p: any) => p.id === payableId && p.user_id === userId
  );
  if (!payable) {
    const err: any = new Error('Conta a pagar não encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const pCompraId = payable.compra_id;
  const pInstNum =
    Number(payable.installment_number) ||
    parseInstallmentMarkerServer(payable.description).number ||
    0;

  const linkedTxs = database.transactions.filter(
    (t: any) =>
      t.user_id === userId &&
      (t.id === payable.transaction_id ||
        t.payable_item_id === payable.id ||
        (pCompraId &&
          pInstNum > 0 &&
          (t.compra_id === pCompraId || t.installment_group_id === pCompraId) &&
          Number(t.installment_number) === pInstNum))
  );

  const primaryLinkedTx = linkedTxs[0];
  const cKey = pCompraId || primaryLinkedTx?.compra_id || primaryLinkedTx?.installment_group_id;
  const iNum =
    pInstNum ||
    Number(primaryLinkedTx?.installment_number) ||
    parseInstallmentMarkerServer(primaryLinkedTx?.description).number ||
    0;

  if (linkedTxs.length > 0) {
    const linkedIds = new Set(linkedTxs.map((t: any) => t.id));
    database.transactions = database.transactions.filter(
      (t: any) => !(t.user_id === userId && linkedIds.has(t.id))
    );
  }

  database.payable_items = database.payable_items.filter(
    (p: any) => !(p.id === payableId && p.user_id === userId)
  );

  if (cKey) {
    if (iNum > 0) {
      database.parcelas = database.parcelas.filter(
        (p: any) => !(p.user_id === userId && p.compra_id === cKey && Number(p.numero) === iNum)
      );
      const compraObj = database.compras_parceladas.find(
        (c: any) => c.id === cKey && c.user_id === userId
      );
      if (compraObj) {
        compraObj.deleted_installment_numbers = Array.from(
          new Set([...(compraObj.deleted_installment_numbers || []), iNum])
        );
        compraObj.updated_at = new Date().toISOString();
      }
    }

    const hasRemainingTx = database.transactions.some(
      (t: any) => t.user_id === userId && !t.deleted_at && (t.compra_id === cKey || t.installment_group_id === cKey)
    );
    const hasRemainingPayable = database.payable_items.some(
      (p: any) => p.user_id === userId && !p.deleted_at && p.compra_id === cKey
    );
    if (!hasRemainingTx && !hasRemainingPayable) {
      database.compras_parceladas = database.compras_parceladas.filter(
        (c: any) => !(c.id === cKey && c.user_id === userId)
      );
      database.parcelas = database.parcelas.filter(
        (p: any) => !(p.compra_id === cKey && p.user_id === userId)
      );
    }
  }

  return { success: true };
}

