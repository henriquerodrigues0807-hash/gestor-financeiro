import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { Sidebar, NavTab } from './components/Sidebar';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { TransactionsView } from './components/TransactionsView';
import { AccountsView } from './components/AccountsView';
import { PayablesView } from './components/PayablesView';
import { CategoriesView } from './components/CategoriesView';
import { ReportsView } from './components/ReportsView';
import { BudgetsAndGoalsView } from './components/BudgetsAndGoalsView';
import { McpView } from './components/McpView';
import { AuthView } from './components/AuthView';
import {
  AccountModal,
  PayableModal,
  PayPayableModal,
  CategoryModal,
  SupabaseModal
} from './components/Modals';
import { BudgetModal } from './components/BudgetModal';
import { GoalModal } from './components/GoalModal';
import { GoalContributionModal } from './components/GoalContributionModal';
import { TransferModal } from './components/TransferModal';
import { DetailedTransactionModal } from './components/DetailedTransactionModal';
import { ImportSpreadsheetModal } from './components/ImportSpreadsheetModal';
import { WhatsAppModal } from './components/WhatsAppModal';
import { DeskcommModal } from './components/DeskcommModal';
import { GeminiChatModal } from './components/GeminiChatModal';
import { ResetAllModal } from './components/ResetAllModal';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import { SystemCenterModal } from './components/SystemCenterModal';
import {
  FinancialAccount,
  Transaction,
  PayableItem,
  Category,
  CategoryBudget,
  FinancialGoal,
  GoalContribution,
  CompraParcelada,
  Parcela
} from './types/financial';
import { financialService } from './services/financialService';
import {
  getLocalData,
  saveLocalData,
  exportBackupJSON,
  parseBackupJSON,
  mergeFinancialStores
} from './services/localPersistence';
import { calculateMonthlyKPIs } from './utils/financialCalculations';
import { reconcileEffectiveParcelas } from './utils/installmentPurchases';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import { OfflineIndicator } from './components/OfflineIndicator';

const MainApp: React.FC = () => {
  const { user, isLoading: authLoading } = useAuth();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Hidden file input for backup restore
  const backupInputRef = useRef<HTMLInputElement>(null);
  const hasAutoDetectedPeriodRef = useRef(false);
  const lastKnownMutationRef = useRef<number>(0);

  // Selected period persisted across browser refreshes
  const [selectedMonth, setSelectedMonth] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fin_selected_month');
      if (saved) {
        const m = parseInt(saved, 10);
        if (!isNaN(m) && m >= 1 && m <= 12) return m;
      }
    }
    return new Date().getMonth() + 1;
  });

  const [selectedYear, setSelectedYear] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fin_selected_year');
      if (saved) {
        const y = parseInt(saved, 10);
        if (!isNaN(y) && y >= 2020 && y <= 2030) return y;
      }
    }
    return new Date().getFullYear();
  });

  const selectedPeriodRef = useRef({ month: selectedMonth, year: selectedYear });

  // Save selected period to localStorage whenever changed
  useEffect(() => {
    selectedPeriodRef.current = { month: selectedMonth, year: selectedYear };
    if (typeof window !== 'undefined') {
      localStorage.setItem('fin_selected_month', selectedMonth.toString());
      localStorage.setItem('fin_selected_year', selectedYear.toString());
    }
  }, [selectedMonth, selectedYear]);

  // Initial local state hydration to guarantee instant load and zero loss on PC shutdown
  const initialLocal = useMemo(() => getLocalData(), []);

  // Data states initialized directly from local disk/storage
  const [accounts, setAccounts] = useState<FinancialAccount[]>(initialLocal.accounts);
  const [transactions, setTransactions] = useState<Transaction[]>(initialLocal.transactions);
  const [payables, setPayables] = useState<PayableItem[]>(initialLocal.payables);
  const [categories, setCategories] = useState<Category[]>(initialLocal.categories);
  const [budgets, setBudgets] = useState<CategoryBudget[]>(initialLocal.budgets || []);
  const [goals, setGoals] = useState<(FinancialGoal & { contributions?: GoalContribution[] })[]>(initialLocal.goals || []);
  const [comprasParceladas, setComprasParceladas] = useState<CompraParcelada[]>(initialLocal.compras_parceladas || []);
  const [parcelas, setParcelas] = useState<Parcela[]>(initialLocal.parcelas || []);
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Toast notification
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  // Modals state
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  const [isAccModalOpen, setIsAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<FinancialAccount | null>(null);

  const [isPayableModalOpen, setIsPayableModalOpen] = useState(false);
  const [editingPayable, setEditingPayable] = useState<PayableItem | null>(null);

  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [payingPayable, setPayingPayable] = useState<PayableItem | null>(null);

  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);

  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<CategoryBudget | null>(null);

  const [isGoalModalOpen, setIsGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<FinancialGoal | null>(null);

  const [isContributionModalOpen, setIsContributionModalOpen] = useState(false);
  const [contributingGoal, setContributingGoal] = useState<FinancialGoal | null>(null);

  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferSourceAccountId, setTransferSourceAccountId] = useState<string | undefined>(undefined);

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState(false);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [isDeskcommModalOpen, setIsDeskcommModalOpen] = useState(false);
  const [isGeminiChatOpen, setIsGeminiChatOpen] = useState(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isShortcutsModalOpen, setIsShortcutsModalOpen] = useState(false);
  const [isSystemCenterOpen, setIsSystemCenterOpen] = useState(false);

  // Global Keyboard Shortcuts (N = nova movimentação, P = conta a pagar, T = transferir, B = Gemini, ? = atalhos)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setEditingTx(null);
        setIsTxModalOpen(true);
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setEditingPayable(null);
        setIsPayableModalOpen(true);
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setTransferSourceAccountId(undefined);
        setIsTransferModalOpen(true);
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        setIsGeminiChatOpen(prev => !prev);
      } else if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsModalOpen(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const syncMutationMarker = useCallback(async () => {
    if (!user) return;
    try {
      const ts = await financialService.getLastUpdateTimestamp();
      if (ts > 0) lastKnownMutationRef.current = ts;
    } catch {
      // silent
    }
  }, [user]);

  // Fetch all user financial data (global collections + budgets for active period)
  const loadFinancialData = useCallback(async () => {
    if (!user) return;
    setIsLoadingData(true);
    try {
      const localSnapshot = getLocalData();
      const { month: activeMonth, year: activeYear } = selectedPeriodRef.current;
      const [accs, txs, pays, cats, bgs, gls, comps, parcs, latestTs] = await Promise.all([
        financialService.getAccounts(),
        financialService.getTransactions(),
        financialService.getPayables(),
        financialService.getCategories(),
        financialService.getBudgets(activeMonth, activeYear),
        financialService.getGoals(),
        financialService.getComprasParceladas().catch(() => localSnapshot.compras_parceladas || []),
        financialService.getParcelas().catch(() => localSnapshot.parcelas || []),
        financialService.getLastUpdateTimestamp().catch(() => 0),
      ]);
      if (latestTs > 0) {
        lastKnownMutationRef.current = latestTs;
      }

      // Server is authoritative for CRUD/webhooks/cleanups: replace state directly with server data
      // so deleted or deduplicated records are never resurrected by stale browser cache.
      setAccounts(accs || []);
      setTransactions(txs || []);
      setPayables(pays || []);
      setCategories(cats || []);
      setBudgets(bgs || []);
      setGoals(gls || []);
      setComprasParceladas(comps || []);
      setParcelas(parcs || []);

      // Persist latest authoritative snapshot locally for offline fallback
      saveLocalData({
        accounts: accs || [],
        categories: cats || [],
        transactions: txs || [],
        payables: pays || [],
        budgets: bgs || [],
        goals: gls || [],
        compras_parceladas: comps || [],
        parcelas: parcs || [],
      });

      const merged = {
        transactions: txs || [],
      };

      // Smart period detection: only on initial load, never overwrite manual month/year navigation
      if (!hasAutoDetectedPeriodRef.current) {
        hasAutoDetectedPeriodRef.current = true;
        if (merged.transactions.length > 0) {
          const hasCurrentMonthTx = merged.transactions.some(t => {
            const clean = String(t.transaction_date).split('T')[0];
            const parts = clean.split('-');
            return parts.length >= 2 && parseInt(parts[0], 10) === selectedYear && parseInt(parts[1], 10) === selectedMonth;
          });

          if (!hasCurrentMonthTx) {
            const counts = new Map<string, number>();
            for (const t of merged.transactions) {
              const clean = String(t.transaction_date).split('T')[0];
              const parts = clean.split('-');
              if (parts.length >= 2) {
                const k = `${parts[0]}-${parts[1]}`;
                counts.set(k, (counts.get(k) || 0) + 1);
              }
            }
            let bestPeriod = '';
            let maxCount = -1;
            for (const [k, c] of counts.entries()) {
              if (c > maxCount) {
                maxCount = c;
                bestPeriod = k;
              }
            }
            if (bestPeriod) {
              const [yStr, mStr] = bestPeriod.split('-');
              const autoY = parseInt(yStr, 10);
              const autoM = parseInt(mStr, 10);
              if (!isNaN(autoY) && !isNaN(autoM)) {
                setSelectedYear(autoY);
                setSelectedMonth(autoM);
              }
            }
          }
        }
      }
    } catch (err: any) {
      console.error('Erro ao carregar dados financeiros:', err);
      // Fallback to browser persistent storage
      const fallback = getLocalData();
      if (fallback.transactions.length > 0 || fallback.accounts.length > 0) {
        setAccounts(fallback.accounts);
        setTransactions(fallback.transactions);
        setPayables(fallback.payables);
        setCategories(fallback.categories);
        setBudgets(fallback.budgets || []);
        setGoals(fallback.goals || []);
        setComprasParceladas(fallback.compras_parceladas || []);
        setParcelas(fallback.parcelas || []);
        showToast('Trabalhando com dados salvos no seu computador.', 'success');
      } else {
        showToast(err.message || 'Erro ao carregar dados', 'error');
      }
    } finally {
      setIsLoadingData(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadFinancialData();
    }
  }, [user, loadFinancialData]);

  // Lightweight period sync: navigating months only refreshes monthly budgets (all KPIs/charts recalculate in memory)
  const lastBudgetPeriodKeyRef = useRef<string>('');
  useEffect(() => {
    if (!user) return;
    const key = `${selectedYear}-${selectedMonth}`;
    if (!lastBudgetPeriodKeyRef.current) {
      lastBudgetPeriodKeyRef.current = key;
      return;
    }
    if (lastBudgetPeriodKeyRef.current === key) return;
    lastBudgetPeriodKeyRef.current = key;

    let cancelled = false;
    financialService.getBudgets(selectedMonth, selectedYear)
      .then((bgs) => {
        if (cancelled) return;
        setBudgets(bgs || []);
        saveLocalData({ budgets: bgs || [] });
      })
      .catch(() => {
        // Keep current budgets in offline/error fallback
      });

    return () => {
      cancelled = true;
    };
  }, [user, selectedMonth, selectedYear]);

  // Live synchronization: auto-refreshes only when external integrations (WhatsApp, Deskcomm, Gemini, another tab) mutate data
  useEffect(() => {
    if (!user) return;
    const interval = setInterval(async () => {
      try {
        const ts = await financialService.getLastUpdateTimestamp();
        if (ts > 0) {
          if (lastKnownMutationRef.current > 0 && ts > lastKnownMutationRef.current) {
            await loadFinancialData();
          } else if (lastKnownMutationRef.current === 0) {
            lastKnownMutationRef.current = ts;
          }
        }
      } catch {
        // silent
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [user, loadFinancialData]);

  // Reconcile parcelas with installment transactions so UI never drops installment debts
  const effectiveParcelas = useMemo(() => {
    return reconcileEffectiveParcelas(transactions, parcelas, comprasParceladas, accounts);
  }, [transactions, parcelas, comprasParceladas, accounts]);

  // Compute live KPIs for currently selected month/year
  const kpis = useMemo(() => {
    return calculateMonthlyKPIs(accounts, transactions, payables, selectedMonth, selectedYear, undefined, effectiveParcelas);
  }, [accounts, transactions, payables, selectedMonth, selectedYear, effectiveParcelas]);

  // Handler: Save transaction (Add / Edit / Duplicate via forceCreate)
  const handleSaveTransaction = async (data: any, options?: { forceCreate?: boolean }) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      if (editingTx && !options?.forceCreate) {
        const updated = await financialService.updateTransaction(editingTx.id, data);
        setTransactions(prev => {
          const next = prev.map(t => t.id === updated.id ? updated : t);
          saveLocalData({ transactions: next });
          return next;
        });
        // Refresh authoritative state so parcelas, comprasParceladas, sibling transactions & payables stay in sync
        await loadFinancialData();
        showToast('Movimentação atualizada com sucesso!');
      } else {
        const created = await financialService.createTransaction(data);
        const newItems = (created as any).transactions && Array.isArray((created as any).transactions)
          ? (created as any).transactions
          : [created];

        setTransactions(prev => {
          const next = [...newItems, ...prev];
          saveLocalData({ transactions: next });
          return next;
        });

        // If installment group, reconciled installments or pending despesa created payables/parcelas, reload data
        if (
          (created as any).is_installment_group ||
          (created as any).reconciled_installments ||
          data.status === 'pendente' ||
          Number(data.total_installments) > 1 ||
          /\d+\s*\/\s*\d+x?/i.test(String(data.description || ''))
        ) {
          await loadFinancialData();
        } else {
          await syncMutationMarker();
        }

        // If transaction date is in a different month, switch to it automatically so user immediately sees it
        const primaryTx = newItems[0] || created;
        if (primaryTx.transaction_date) {
          const parts = primaryTx.transaction_date.split('T')[0].split('-');
          if (parts.length >= 2) {
            const txY = parseInt(parts[0], 10);
            const txM = parseInt(parts[1], 10);
            if (txY !== selectedYear || txM !== selectedMonth) {
              setSelectedYear(txY);
              setSelectedMonth(txM);
            }
          }
        }

        if ((created as any).is_installment_group) {
          showToast(`${newItems.length} parcelas registradas com sucesso! 1ª parcela lançada na conta e ${newItems.length - 1} agendadas nos meses seguintes.`, 'success');
        } else if (options?.forceCreate) {
          showToast('Cópia registrada como nova movimentação!');
        } else {
          showToast('Movimentação registrada com sucesso!');
        }
      }
      setEditingTx(null);
    } catch (err) {
      await syncMutationMarker();
      throw err;
    }
  };

  // Handler: Replicate recurring payables & transactions to currently selected month
  const handleReplicateRecurring = async () => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const res = await financialService.replicateRecurringItems(selectedMonth, selectedYear);
      await loadFinancialData();
      showToast(res.message || 'Contas recorrentes replicadas com sucesso!');
    } catch (err: any) {
      await syncMutationMarker();
      showToast(err.message || 'Erro ao replicar contas recorrentes', 'error');
    }
  };

  // Handler: Generate demo data for currently selected month
  const handleGenerateDemoData = async () => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const res = await financialService.generateDemoData(selectedMonth, selectedYear);
      await loadFinancialData();
      showToast(res.message || 'Dados de teste gerados com sucesso!');
    } catch (err: any) {
      await syncMutationMarker();
      showToast(err.message || 'Erro ao gerar dados de teste', 'error');
    }
  };

  // Handler: Delete transaction
  const handleDeleteTransaction = async (id: string, deleteGroup = false) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const res = await financialService.deleteTransaction(id, deleteGroup);
      if (deleteGroup || (res as any)?.deleted_group) {
        await loadFinancialData();
        showToast('Todas as parcelas do parcelamento foram excluídas com sucesso.', 'success');
      } else {
        setTransactions(prev => {
          const next = prev.filter(t => t.id !== id);
          saveLocalData({ transactions: next });
          return next;
        });
        await loadFinancialData();
        showToast('Movimentação excluída com sucesso.');
      }
    } catch (err: any) {
      await syncMutationMarker();
      showToast(err.message || 'Erro ao excluir movimentação', 'error');
    }
  };

  // Handler: Save Account
  const handleSaveAccount = async (data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      if (editingAcc) {
        const updated = await financialService.updateAccount(editingAcc.id, data);
        setAccounts(prev => {
          const next = prev.map(a => a.id === updated.id ? updated : a);
          saveLocalData({ accounts: next });
          return next;
        });
        showToast('Conta atualizada com sucesso!');
      } else {
        const created = await financialService.createAccount(data);
        setAccounts(prev => {
          const next = [...prev, created];
          saveLocalData({ accounts: next });
          return next;
        });
        showToast('Nova conta criada com sucesso!');
      }
      setEditingAcc(null);
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Toggle active account
  const handleToggleAccountActive = async (account: FinancialAccount) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const updated = await financialService.updateAccount(account.id, { is_active: !account.is_active });
      setAccounts(prev => {
        const next = prev.map(a => a.id === updated.id ? updated : a);
        saveLocalData({ accounts: next });
        return next;
      });
      showToast(updated.is_active ? 'Conta reativada com sucesso!' : 'Conta desativada.');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Delete Account (with optional force delete of linked transactions)
  const handleDeleteAccount = async (id: string, force = false) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const res = await financialService.deleteAccount(id, force);
      if (res.deactivated && !force) {
        setAccounts(prev => {
          const next = prev.map(a => a.id === id ? { ...a, is_active: false } : a);
          saveLocalData({ accounts: next });
          return next;
        });
        await syncMutationMarker();
        showToast(res.message || 'Conta desativada para preservar histórico.');
      } else {
        setAccounts(prev => {
          const next = prev.filter(a => a.id !== id);
          saveLocalData({ accounts: next });
          return next;
        });
        if (force) {
          setTransactions(prev => {
            const next = prev.filter(t => t.account_id !== id);
            saveLocalData({ transactions: next });
            return next;
          });
        }
        await loadFinancialData();
        showToast('Conta e dados removidos com sucesso.');
      }
      return res;
    } catch (err) {
      await syncMutationMarker();
      throw err;
    }
  };

  // Handler: Quitação antecipada de dívidas parceladas vinculadas à conta
  const handleQuitarDivida = async (contaId: string, compraId?: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const res = await financialService.quitarDivida({ conta_id: contaId, compra_id: compraId });
      await loadFinancialData();
      showToast(res.message || 'Quitação antecipada realizada com sucesso!', 'success');
    } catch (err: any) {
      await syncMutationMarker();
      showToast(err.message || 'Erro ao processar quitação', 'error');
      throw err;
    }
  };

  // Handler: Ajustar data de saldo inicial para incluir movimentações anteriores no saldo da carteira
  const handleIncludePreInitialTransactions = async (account: FinancialAccount, newInitialDate: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const updated = await financialService.updateAccount(account.id, { initial_balance_date: newInitialDate });
      setAccounts(prev => {
        const next = prev.map(a => a.id === updated.id ? updated : a);
        saveLocalData({ accounts: next });
        return next;
      });
      showToast(`Data inicial de "${account.name}" ajustada para incluir todas as movimentações no saldo.`);
    } catch (err: any) {
      showToast(err.message || 'Erro ao atualizar data inicial da conta', 'error');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Hard Reset / Wipe All Data Success
  const handleResetAllSuccess = (counts?: any) => {
    // 1. Immediately wipe local state arrays
    setAccounts([]);
    setTransactions([]);
    setPayables([]);
    setBudgets([]);
    setGoals([]);
    setComprasParceladas([]);
    setParcelas([]);

    // 2. Clear permanent local storage
    saveLocalData({
      accounts: [],
      transactions: [],
      payables: [],
      budgets: [],
      goals: [],
      compras_parceladas: [],
      parcelas: [],
    });

    // 3. Fetch fresh initial categories
    financialService.getCategories().then(cats => {
      setCategories(cats);
    }).catch(() => {
      setCategories([]);
    });

    const details = counts
      ? ` (${counts.transactions} mov., ${counts.accounts} contas, ${counts.payables} a pagar)`
      : '';
    showToast(`Todos os dados foram apagados com sucesso!${details} O sistema está 100% limpo.`, 'success');
  };

  // Handler: Save Payable
  const handleSavePayable = async (data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      if (editingPayable) {
        const updated = await financialService.updatePayable(editingPayable.id, data);
        setPayables(prev => {
          const next = prev.map(p => p.id === updated.id ? updated : p);
          saveLocalData({ payables: next });
          return next;
        });
        if (editingPayable.transaction_id) {
          await loadFinancialData();
        } else {
          await syncMutationMarker();
        }
        showToast('Conta a pagar atualizada com sucesso!');
      } else {
        const created = await financialService.createPayable(data);
        setPayables(prev => {
          const next = [...prev, created];
          saveLocalData({ payables: next });
          return next;
        });
        await syncMutationMarker();
        showToast('Conta a pagar cadastrada com sucesso!');
      }
      setEditingPayable(null);
    } catch (err) {
      await syncMutationMarker();
      throw err;
    }
  };

  // Handler: Delete Payable
  const handleDeletePayable = async (id: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    await financialService.deletePayable(id);
    setPayables(prev => {
      const next = prev.filter(p => p.id !== id);
      saveLocalData({ payables: next });
      return next;
    });
    await loadFinancialData();
    showToast('Conta a pagar excluída.');
  };

  // Handler: Cancel Payable
  const handleCancelPayable = async (payable: PayableItem) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const updated = await financialService.updatePayable(payable.id, { status: 'cancelada' });
      setPayables(prev => {
        const next = prev.map(p => p.id === updated.id ? updated : p);
        saveLocalData({ payables: next });
        return next;
      });
      showToast('Obrigação marcada como cancelada.');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Atomic payment of payable item (promotes mirrored pending tx in-place when linked)
  const handleConfirmPayPayable = async (payableId: string, accountId: string, paymentDate: string, paymentMethod: string) => {
    const res = await financialService.payPayable(payableId, accountId, paymentDate, paymentMethod);
    setPayables(prev => {
      const next = prev.map(p => p.id === payableId ? res.payable : p);
      saveLocalData({ payables: next });
      return next;
    });
    setTransactions(prev => {
      const alreadyExists = prev.some(t => t.id === res.transaction.id);
      const next = alreadyExists
        ? prev.map(t => t.id === res.transaction.id ? res.transaction : t)
        : [res.transaction, ...prev];
      saveLocalData({ transactions: next });
      return next;
    });
    await loadFinancialData();
    showToast(
      (res as any).updated_existing_transaction
        ? 'Parcela liquidada e marcada como efetivada no extrato!'
        : 'Conta liquidada com sucesso! Despesa registrada no extrato.'
    );
  };

  // Handler: Save Category
  const handleSaveCategory = async (data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      if (editingCat) {
        const updated = await financialService.updateCategory(editingCat.id, data);
        setCategories(prev => {
          const next = prev.map(c => c.id === updated.id ? updated : c);
          saveLocalData({ categories: next });
          return next;
        });
        showToast('Categoria atualizada com sucesso!');
      } else {
        const created = await financialService.createCategory(data);
        setCategories(prev => {
          const next = [...prev, created];
          saveLocalData({ categories: next });
          return next;
        });
        showToast('Categoria criada com sucesso!');
      }
      setEditingCat(null);
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Delete Category
  const handleDeleteCategory = async (id: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      await financialService.deleteCategory(id);
      setCategories(prev => {
        const next = prev.filter(c => c.id !== id);
        saveLocalData({ categories: next });
        return next;
      });
      showToast('Categoria removida.');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Save Budget
  const handleSaveBudget = async (data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      const saved = await financialService.saveBudget(data);
      setBudgets(prev => {
        const existingIdx = prev.findIndex(b => b.id === saved.id || (b.category_id === saved.category_id && b.month === saved.month && b.year === saved.year));
        let next: CategoryBudget[];
        if (existingIdx >= 0) {
          next = prev.map((b, idx) => idx === existingIdx ? saved : b);
        } else {
          next = [saved, ...prev];
        }
        saveLocalData({ budgets: next });
        return next;
      });
      showToast('Orçamento salvo com sucesso!');
      // Reload to refresh spent_amount calculations
      const refreshed = await financialService.getBudgets(selectedMonth, selectedYear);
      setBudgets(refreshed);
      saveLocalData({ budgets: refreshed });
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Delete Budget
  const handleDeleteBudget = async (id: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    // 1. Optimistic deletion: immediately remove from React state and browser cache
    setBudgets(prev => {
      const next = prev.filter(b => b.id !== id);
      saveLocalData({ budgets: next });
      return next;
    });

    try {
      await financialService.deleteBudget(id);
      showToast('Orçamento removido com sucesso!');
    } catch (err: any) {
      console.error('Falha ao remover orçamento no backend:', err);
      // Restore state from backend if request failed
      const refreshed = await financialService.getBudgets(selectedMonth, selectedYear).catch(() => []);
      setBudgets(refreshed);
      saveLocalData({ budgets: refreshed });
      showToast(err.message || 'Erro ao sincronizar exclusão do orçamento.', 'error');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Save Goal
  const handleSaveGoal = async (data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      if (editingGoal) {
        const updated = await financialService.updateGoal(editingGoal.id, data);
        setGoals(prev => {
          const next = prev.map(g => g.id === updated.id ? { ...g, ...updated } : g);
          saveLocalData({ goals: next });
          return next;
        });
        showToast('Meta financeira atualizada com sucesso!');
      } else {
        await financialService.createGoal(data);
        const allGoals = await financialService.getGoals();
        setGoals(allGoals);
        saveLocalData({ goals: allGoals });
        showToast('Nova meta financeira criada!');
      }
      setEditingGoal(null);
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Delete Goal
  const handleDeleteGoal = async (id: string) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    // 1. Optimistic deletion: immediately remove from React state and browser cache
    setGoals(prev => {
      const next = prev.filter(g => g.id !== id);
      saveLocalData({ goals: next });
      return next;
    });

    try {
      await financialService.deleteGoal(id);
      showToast('Meta financeira removida com sucesso!');
    } catch (err: any) {
      console.error('Falha ao remover meta no backend:', err);
      // Restore state from backend if request failed
      const allGoals = await financialService.getGoals().catch(() => []);
      setGoals(allGoals);
      saveLocalData({ goals: allGoals });
      showToast(err.message || 'Erro ao sincronizar exclusão da meta.', 'error');
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Contribute to Goal (Aporte / Resgate)
  const handleContributeGoal = async (goalId: string, data: any) => {
    lastKnownMutationRef.current = Date.now() + 10000;
    try {
      await financialService.contributeToGoal(goalId, data);
      const allGoals = await financialService.getGoals();
      setGoals(allGoals);
      saveLocalData({ goals: allGoals });
      showToast(
        data.type === 'aporte'
          ? 'Aporte registrado com sucesso no seu cofrinho!'
          : 'Resgate registrado com sucesso!'
      );
    } finally {
      await syncMutationMarker();
    }
  };

  // Handler: Export Backup JSON to user's computer
  const handleExportBackup = () => {
    try {
      exportBackupJSON(accounts, categories, transactions, payables, comprasParceladas, parcelas);
      showToast('Arquivo de backup (.json) exportado com sucesso!');
    } catch (err: any) {
      showToast('Erro ao exportar backup: ' + err.message, 'error');
    }
  };

  // Handler: Trigger file browser for restore
  const handleTriggerRestoreBackup = () => {
    backupInputRef.current?.click();
  };

  // Handler: Process uploaded backup file
  const handleFileRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsLoadingData(true);
      const restored = await parseBackupJSON(file);

      // Save locally to browser
      saveLocalData(restored);

      // Sync with server
      await financialService.pushSyncData(restored);

      // Reload authoritative repaired state
      await loadFinancialData();

      showToast(`Backup restaurado com sucesso! ${restored.transactions.length} movimentações carregadas.`);
    } catch (err: any) {
      console.error('Erro ao restaurar backup:', err);
      showToast(err.message || 'Falha ao restaurar arquivo de backup.', 'error');
    } finally {
      setIsLoadingData(false);
      if (e.target) e.target.value = '';
    }
  };

  // If user is not authenticated, render Auth screen
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#080C10] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-[#a3e635] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-400 font-semibold tracking-wider uppercase">
            Carregando Gestor Financeiro...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthView />;
  }

  return (
    <div className="min-h-screen bg-[#080C10] text-slate-100 flex">
      {/* Hidden File Input for Backup Restoration */}
      <input
        type="file"
        ref={backupInputRef}
        accept=".json"
        onChange={handleFileRestore}
        className="hidden"
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-5 right-5 z-50 animate-in fade-in slide-in-from-top-3 duration-200">
          <div
            className={`p-3.5 rounded-xl border shadow-xl flex items-center gap-2.5 text-xs font-semibold ${
              toast.type === 'success'
                ? 'bg-[#101721] border-[#a3e635]/40 text-[#a3e635]'
                : 'bg-rose-500/10 border-rose-500/40 text-rose-400'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#a3e635] flex-shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Left Navigation Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        openSystemCenter={() => setIsSystemCenterOpen(true)}
        pendingPayablesCount={kpis.pendingPayablesCount}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 min-h-screen">
        <Header
          activeTab={activeTab}
          selectedMonth={selectedMonth}
          selectedYear={selectedYear}
          setSelectedMonth={setSelectedMonth}
          setSelectedYear={setSelectedYear}
          onOpenNewTransaction={() => {
            setEditingTx(null);
            setIsTxModalOpen(true);
          }}
          onOpenNewPayable={() => {
            setEditingPayable(null);
            setIsPayableModalOpen(true);
          }}
          onOpenGeminiChat={() => setIsGeminiChatOpen(true)}
          setMobileOpen={setMobileOpen}
        />

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              accounts={accounts}
              transactions={transactions}
              payables={payables}
              categories={categories}
              budgets={budgets}
              parcelas={effectiveParcelas}
              kpis={kpis}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              setSelectedMonth={setSelectedMonth}
              setSelectedYear={setSelectedYear}
              setActiveTab={setActiveTab}
              onOpenNewTransaction={() => {
                setEditingTx(null);
                setIsTxModalOpen(true);
              }}
              onQuickPayPayable={(p) => {
                setPayingPayable(p);
                setIsPayModalOpen(true);
              }}
              onEditTransaction={(tx) => {
                setEditingTx(tx);
                setIsTxModalOpen(true);
              }}
              searchQuery={searchQuery}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              transactions={transactions}
              accounts={accounts}
              categories={categories}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              setSelectedMonth={setSelectedMonth}
              setSelectedYear={setSelectedYear}
              onOpenNewTransaction={() => {
                setEditingTx(null);
                setIsTxModalOpen(true);
              }}
              onOpenTransfer={() => {
                setTransferSourceAccountId(undefined);
                setIsTransferModalOpen(true);
              }}
              onEditTransaction={(tx) => {
                setEditingTx(tx);
                setIsTxModalOpen(true);
              }}
              onDeleteTransaction={handleDeleteTransaction}
              onOpenImportModal={() => setIsImportModalOpen(true)}
              onReplicateRecurring={handleReplicateRecurring}
              onGenerateDemoData={handleGenerateDemoData}
              initialSearchQuery={searchQuery}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsView
              accounts={accounts}
              transactions={transactions}
              payables={payables}
              comprasParceladas={comprasParceladas}
              parcelas={effectiveParcelas}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onOpenNewAccount={() => {
                setEditingAcc(null);
                setIsAccModalOpen(true);
              }}
              onOpenTransfer={(sourceId) => {
                setTransferSourceAccountId(sourceId);
                setIsTransferModalOpen(true);
              }}
              onEditAccount={(acc) => {
                setEditingAcc(acc);
                setIsAccModalOpen(true);
              }}
              onToggleActiveAccount={handleToggleAccountActive}
              onDeleteAccount={handleDeleteAccount}
              onQuitarDivida={handleQuitarDivida}
              onIncludePreInitialTransactions={handleIncludePreInitialTransactions}
            />
          )}

          {activeTab === 'payables' && (
            <PayablesView
              payables={payables}
              accounts={accounts}
              categories={categories}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onOpenNewPayable={() => {
                setEditingPayable(null);
                setIsPayableModalOpen(true);
              }}
              onEditPayable={(p) => {
                setEditingPayable(p);
                setIsPayableModalOpen(true);
              }}
              onOpenPayModal={(p) => {
                setPayingPayable(p);
                setIsPayModalOpen(true);
              }}
              onDeletePayable={handleDeletePayable}
              onCancelPayable={handleCancelPayable}
              onReplicateRecurring={handleReplicateRecurring}
            />
          )}

          {activeTab === 'categories' && (
            <CategoriesView
              categories={categories}
              onOpenNewCategory={() => {
                setEditingCat(null);
                setIsCatModalOpen(true);
              }}
              onEditCategory={(c) => {
                setEditingCat(c);
                setIsCatModalOpen(true);
              }}
              onDeleteCategory={handleDeleteCategory}
            />
          )}

          {activeTab === 'budgets' && (
            <BudgetsAndGoalsView
              budgets={budgets}
              goals={goals}
              categories={categories}
              accounts={accounts}
              transactions={transactions}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onOpenNewBudget={() => {
                setEditingBudget(null);
                setIsBudgetModalOpen(true);
              }}
              onEditBudget={(b) => {
                setEditingBudget(b);
                setIsBudgetModalOpen(true);
              }}
              onDeleteBudget={handleDeleteBudget}
              onOpenNewGoal={() => {
                setEditingGoal(null);
                setIsGoalModalOpen(true);
              }}
              onEditGoal={(g) => {
                setEditingGoal(g);
                setIsGoalModalOpen(true);
              }}
              onDeleteGoal={handleDeleteGoal}
              onOpenContribution={(g) => {
                setContributingGoal(g);
                setIsContributionModalOpen(true);
              }}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              transactions={transactions}
              accounts={accounts}
              categories={categories}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              setSelectedMonth={setSelectedMonth}
              setSelectedYear={setSelectedYear}
            />
          )}

          {activeTab === 'mcp' && (
            <McpView
              accounts={accounts}
              categories={categories}
              payables={payables}
              goals={goals}
              transactions={transactions}
              onDataModified={loadFinancialData}
              showToast={showToast}
            />
          )}
        </main>
      </div>

      <DetailedTransactionModal
        isOpen={isTxModalOpen}
        onClose={() => {
          setIsTxModalOpen(false);
          setEditingTx(null);
        }}
        onSave={handleSaveTransaction}
        onDelete={handleDeleteTransaction}
        accounts={accounts}
        categories={categories}
        allTransactions={transactions}
        parcelas={effectiveParcelas}
        initialData={editingTx}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
      />

      <AccountModal
        isOpen={isAccModalOpen}
        onClose={() => {
          setIsAccModalOpen(false);
          setEditingAcc(null);
        }}
        onSave={handleSaveAccount}
        initialData={editingAcc}
      />

      <PayableModal
        isOpen={isPayableModalOpen}
        onClose={() => {
          setIsPayableModalOpen(false);
          setEditingPayable(null);
        }}
        onSave={handleSavePayable}
        categories={categories}
        accounts={accounts}
        initialData={editingPayable}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
      />

      <PayPayableModal
        isOpen={isPayModalOpen}
        onClose={() => {
          setIsPayModalOpen(false);
          setPayingPayable(null);
        }}
        onConfirmPay={handleConfirmPayPayable}
        payable={payingPayable}
        accounts={accounts}
      />

      <CategoryModal
        isOpen={isCatModalOpen}
        onClose={() => {
          setIsCatModalOpen(false);
          setEditingCat(null);
        }}
        onSave={handleSaveCategory}
        initialData={editingCat}
      />

      <SupabaseModal
        isOpen={isSupabaseModalOpen}
        onClose={() => setIsSupabaseModalOpen(false)}
        onRefreshStatus={loadFinancialData}
      />

      <ImportSpreadsheetModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        accounts={accounts}
        categories={categories}
        onSuccess={(count, detectedPeriod) => {
          if (detectedPeriod) {
            setSelectedMonth(detectedPeriod.month);
            setSelectedYear(detectedPeriod.year);
            const monthNames = [
              'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
              'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
            ];
            showToast(`${count} movimentações importadas! Visualizando ${monthNames[detectedPeriod.month - 1]} de ${detectedPeriod.year}.`, 'success');
          } else {
            showToast(`${count} movimentações importadas com sucesso!`, 'success');
          }
          loadFinancialData();
        }}
      />

      <WhatsAppModal
        isOpen={isWhatsAppModalOpen}
        onClose={() => setIsWhatsAppModalOpen(false)}
        onRefreshData={loadFinancialData}
      />

      <DeskcommModal
        isOpen={isDeskcommModalOpen}
        onClose={() => setIsDeskcommModalOpen(false)}
        accounts={accounts}
        categories={categories}
        onTransactionCreated={loadFinancialData}
        showToast={showToast}
      />

      <GeminiChatModal
        isOpen={isGeminiChatOpen}
        onClose={() => setIsGeminiChatOpen(false)}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        kpis={kpis}
        accounts={accounts}
        budgets={budgets}
        onDataModified={loadFinancialData}
      />

      <ResetAllModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        onSuccess={handleResetAllSuccess}
      />

      <BudgetModal
        isOpen={isBudgetModalOpen}
        onClose={() => {
          setIsBudgetModalOpen(false);
          setEditingBudget(null);
        }}
        onSave={handleSaveBudget}
        editingBudget={editingBudget}
        categories={categories}
        currentMonth={selectedMonth}
        currentYear={selectedYear}
      />

      <GoalModal
        isOpen={isGoalModalOpen}
        onClose={() => {
          setIsGoalModalOpen(false);
          setEditingGoal(null);
        }}
        onSave={handleSaveGoal}
        editingGoal={editingGoal}
        accounts={accounts}
      />

      <GoalContributionModal
        isOpen={isContributionModalOpen}
        onClose={() => {
          setIsContributionModalOpen(false);
          setContributingGoal(null);
        }}
        goal={contributingGoal}
        accounts={accounts}
        onContribute={handleContributeGoal}
      />

      <TransferModal
        isOpen={isTransferModalOpen}
        onClose={() => {
          setIsTransferModalOpen(false);
          setTransferSourceAccountId(undefined);
        }}
        onSave={handleSaveTransaction}
        accounts={accounts}
        allTransactions={transactions}
        parcelas={effectiveParcelas}
        initialSourceAccountId={transferSourceAccountId}
      />

      <KeyboardShortcutsModal
        isOpen={isShortcutsModalOpen}
        onClose={() => setIsShortcutsModalOpen(false)}
      />

      <SystemCenterModal
        isOpen={isSystemCenterOpen}
        onClose={() => setIsSystemCenterOpen(false)}
        onOpenGeminiChat={() => setIsGeminiChatOpen(true)}
        onOpenWhatsApp={() => setIsWhatsAppModalOpen(true)}
        onOpenDeskcomm={() => setIsDeskcommModalOpen(true)}
        onOpenStorageStatus={() => setIsSupabaseModalOpen(true)}
        onExportBackup={handleExportBackup}
        onTriggerRestoreBackup={handleTriggerRestoreBackup}
        onOpenShortcuts={() => setIsShortcutsModalOpen(true)}
        onOpenResetAll={() => setIsResetModalOpen(true)}
      />

      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
