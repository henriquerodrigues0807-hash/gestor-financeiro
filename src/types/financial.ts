export type AccountType = 'dinheiro' | 'banco' | 'digital' | 'poupanca' | 'investimento' | 'outro';
export type TransactionType = 'receita' | 'despesa' | 'transferencia';
export type TransactionStatus = 'realizado' | 'pendente';
export type PaymentMethod = 'pix' | 'cartao_credito' | 'cartao_debito' | 'dinheiro' | 'transferencia' | 'boleto' | 'outro';
export type PayableStatus = 'pendente' | 'paga' | 'cancelada';

export interface BaseEntity {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  version?: number;
}

export interface UserProfile extends BaseEntity {
  full_name: string;
  email: string;
  currency: string;
  avatar_url?: string;
}

export interface FinancialAccount extends BaseEntity {
  name: string;
  account_type: AccountType;
  initial_balance: number;
  initial_balance_cents?: number;
  initial_balance_date: string;
  color: string;
  icon: string;
  is_active: boolean;
  // Computed fields
  current_balance?: number;
  current_balance_cents?: number;
}

export interface Category extends BaseEntity {
  name: string;
  type: TransactionType;
  color: string;
  icon: string;
  is_system: boolean;
}

export interface Transaction extends BaseEntity {
  account_id: string;
  destination_account_id?: string; // Obrigatório para type === 'transferencia'
  category_id?: string;
  description: string;
  amount: number;
  amount_cents?: number;
  type: TransactionType;
  transaction_date: string; // YYYY-MM-DD (Competência)
  effective_date?: string; // YYYY-MM-DD (Compensação)
  payment_method: PaymentMethod;
  status: TransactionStatus;
  notes?: string;
  payable_item_id?: string;
  payee?: string; // Estabelecimento / Beneficiário / Pagador
  tags?: string[]; // Tags para categorização avançada
  document_number?: string; // Número do comprovante ou NF
  is_recurring?: boolean; // Se é uma despesa/receita recorrente
  recurrence_period?: 'mensal' | 'quinzenal' | 'semanal' | 'anual';
  recurrence_day?: number; // Dia fixo de recorrência no mês
  recurrence_group_id?: string;
  recurrence_end_date?: string;
  import_fingerprint?: string; // Hash anti-duplicata de importação
  installment_number?: number; // Parcela atual
  total_installments?: number; // Total de parcelas
  installment_group_id?: string; // Vínculo entre parcelas irmãs
  origem?: 'avulsa' | 'quitacao' | 'parcela'; // Origem da movimentação (PRD Compras Parceladas)
  compra_id?: string; // Vínculo à compra parcelada
}

export type ParcelaStatus = 'pendente' | 'paga' | 'quitada';

export interface CompraParcelada extends BaseEntity {
  conta_id: string;
  descricao: string;
  valor_total: number;
  qtd_parcelas: number;
  data_compra: string; // YYYY-MM-DD
  parcelas?: Parcela[];
}

export interface Parcela extends BaseEntity {
  compra_id: string;
  conta_id: string;
  numero: number;
  valor: number;
  mes_competencia: string; // "AAAA-MM"
  status: ParcelaStatus;
  data_pagamento?: string; // YYYY-MM-DD
  descricao?: string;
}

export interface PayableItem extends BaseEntity {
  description: string;
  amount: number;
  amount_cents?: number;
  category_id?: string;
  due_date: string; // YYYY-MM-DD
  expected_account_id?: string;
  status: PayableStatus;
  notes?: string;
  transaction_id?: string;
  paid_at?: string;
  is_recurring?: boolean; // Conta fixa/recorrente mensal
  recurrence_period?: 'mensal' | 'quinzenal' | 'semanal' | 'anual';
  recurrence_day?: number; // Dia fixo de vencimento
  recurrence_group_id?: string;
  recurrence_end_date?: string;
}

export interface WalletBalanceSummaryItem {
  account: FinancialAccount;
  balance: number;
  balanceCents: number;
  classification: 'positive' | 'negative' | 'zero';
}

export interface WalletConsolidatedSummary {
  activeAccountsCount: number;
  inactiveAccountsCount: number;
  positiveWalletsTotal: number;
  positiveWalletsCount: number;
  negativeWalletsTotal: number; // Absolute magnitude (>= 0)
  negativeWalletsSignedTotal: number; // Signed value (<= 0)
  negativeWalletsCount: number;
  zeroWalletsCount: number;
  consolidatedBalance: number;
  /** Parcelas/parcelamentos que o saldo do mês realmente descontou (mesmo critério do cálculo). */
  parcelasMesDeductedTotal: number;
  accountBalances: WalletBalanceSummaryItem[];
}

export interface MonthlyKPIs {
  currentTotalBalance: number;
  positiveWalletsTotal: number;
  positiveWalletsCount: number;
  negativeWalletsTotal: number;
  negativeWalletsSignedTotal: number;
  negativeWalletsCount: number;
  zeroWalletsCount: number;
  activeAccountsCount: number;
  monthlyRevenue: number;
  monthlyExpense: number;
  monthlyResult: number;
  pendingPayablesTotal: number;
  pendingPayablesCount: number;
  obligationsAlreadyInMonthBalance: number;
  obligationsAlreadyInMonthCount: number;
  pendingObligationsForProjection: number;
  pendingObligationsForProjectionCount: number;
  overduePayablesTotal: number;
  overduePayablesCount: number;
  projectedBalance: number;
}

export interface AccountsOverviewSummary {
  walletSummary: WalletConsolidatedSummary;
  kpis: MonthlyKPIs;
  totalSaldoInicial: number;
  parcelasMesAtualTotal: number;
  /** Parcelas do mês efetivamente descontadas no saldo consolidado (mesma fonte do cálculo). */
  parcelasMesDeductedTotal: number;
  parcelasFuturasTotal: number;
  parcelasFuturasCount: number;
  saldoAposParcelasFuturas: number;
  qtdMovsMes: number;
}

export interface CategorySummaryItem {
  categoryId: string;
  categoryName: string;
  color: string;
  icon: string;
  totalAmount: number;
  percentage: number;
  count: number;
}

export interface WhatsAppPhoneLink {
  id: string;
  user_id: string;
  phone_e164: string;
  verified_at: string | null;
  code_expires_at?: string;
  attempts: number;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppPendingAction {
  id: string;
  user_id: string;
  phone_e164: string;
  action: 'criar_transacao' | 'liquidar_conta';
  payload: any;
  status: 'aguardando' | 'confirmada' | 'cancelada' | 'expirada';
  expires_at: string;
  created_at: string;
}

export interface WhatsAppSettings {
  allow_write_actions: boolean;
  daily_message_limit: number;
  monthly_token_limit: number;
  notifications_enabled: boolean;
  active_phone?: string | null;
  is_verified?: boolean;
}

export interface WhatsAppChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  agent?: 'atendente' | 'analista';
  pendingAction?: WhatsAppPendingAction;
}

export interface WhatsAppInstanceStatus {
  instanceName: string;
  state: 'open' | 'connecting' | 'close';
  qrcode: string | null;
  pairingCode?: string | null;
  profileName?: string | null;
  profilePictureUrl?: string | null;
  phone?: string | null;
  battery?: number | null;
  connectedAt?: string | null;
  isLiveEvolution: boolean;
  evolutionUrl?: string;
  updatedAt: string;
}

export interface CategoryBudget {
  id: string;
  user_id: string;
  category_id: string;
  month: number;
  year: number;
  budget_amount: number;
  budget_amount_cents?: number;
  alert_threshold_percentage?: number;
  spent_amount?: number;
  spent_amount_cents?: number;
  created_at: string;
  updated_at: string;
}

export interface FinancialGoal {
  id: string;
  user_id: string;
  title: string;
  description?: string;
  target_amount: number;
  target_amount_cents?: number;
  current_amount: number;
  current_amount_cents?: number;
  deadline?: string;
  category_id?: string;
  account_id?: string;
  color: string;
  icon: string;
  status: 'em_andamento' | 'concluida' | 'pausada';
  created_at: string;
  updated_at: string;
}

export interface GoalContribution {
  id: string;
  user_id: string;
  goal_id: string;
  type: 'aporte' | 'resgate';
  amount: number;
  amount_cents?: number;
  date: string;
  notes?: string;
  account_id?: string;
  created_at: string;
}
