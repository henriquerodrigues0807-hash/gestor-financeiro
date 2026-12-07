BEGIN;

CREATE TABLE IF NOT EXISTS public.category_budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    category_id UUID NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
    month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
    year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2200),
    budget_amount NUMERIC(14, 2) NOT NULL CHECK (budget_amount >= 0),
    budget_amount_cents BIGINT,
    alert_threshold_percentage NUMERIC(5, 2),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT category_budgets_user_category_period_key UNIQUE (user_id, category_id, month, year)
);

CREATE TABLE IF NOT EXISTS public.financial_goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    target_amount NUMERIC(14, 2) NOT NULL CHECK (target_amount >= 0),
    target_amount_cents BIGINT,
    current_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
    current_amount_cents BIGINT,
    deadline DATE,
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    account_id UUID REFERENCES public.financial_accounts(id) ON DELETE SET NULL,
    color TEXT NOT NULL DEFAULT '#84CC16',
    icon TEXT NOT NULL DEFAULT 'target',
    status TEXT NOT NULL DEFAULT 'em_andamento'
        CHECK (status IN ('em_andamento', 'concluida', 'pausada')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.goal_contributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    goal_id UUID NOT NULL REFERENCES public.financial_goals(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('aporte', 'resgate')),
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    amount_cents BIGINT,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    notes TEXT,
    account_id UUID REFERENCES public.financial_accounts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.compras_parceladas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    conta_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
    descricao TEXT NOT NULL,
    valor_total NUMERIC(14, 2) NOT NULL CHECK (valor_total > 0),
    qtd_parcelas INTEGER NOT NULL CHECK (qtd_parcelas > 0),
    data_compra DATE NOT NULL,
    deleted_at TIMESTAMPTZ,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.parcelas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    compra_id UUID NOT NULL REFERENCES public.compras_parceladas(id) ON DELETE CASCADE,
    conta_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
    numero INTEGER NOT NULL CHECK (numero > 0),
    valor NUMERIC(14, 2) NOT NULL CHECK (valor > 0),
    mes_competencia CHAR(7) NOT NULL CHECK (mes_competencia ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'paga', 'quitada')),
    data_pagamento DATE,
    descricao TEXT,
    deleted_at TIMESTAMPTZ,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT parcelas_compra_numero_key UNIQUE (compra_id, numero)
);

CREATE TABLE IF NOT EXISTS public.deskcomm_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT false,
    webhook_secret TEXT NOT NULL DEFAULT '',
    default_account_id UUID REFERENCES public.financial_accounts(id) ON DELETE SET NULL,
    default_category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    auto_confirm_transactions BOOLEAN NOT NULL DEFAULT false,
    mcp_enabled BOOLEAN NOT NULL DEFAULT false,
    mcp_api_key TEXT NOT NULL DEFAULT '',
    outbound_webhook_url TEXT,
    outbound_token TEXT,
    outbound_events JSONB NOT NULL DEFAULT '{"on_income":false,"on_expense":false,"on_payable_due":false,"on_goal_achieved":false}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.deskcomm_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'mcp')),
    event TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('success', 'error', 'ignored')),
    status_code INTEGER NOT NULL DEFAULT 0,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    response JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.mcp_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    command_text TEXT,
    target_kind TEXT NOT NULL CHECK (target_kind IN ('tool', 'resource')),
    tool_name TEXT,
    tool_args JSONB,
    resource_uri TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'once')),
    day_of_month SMALLINT CHECK (day_of_month BETWEEN 1 AND 31),
    day_of_week SMALLINT CHECK (day_of_week BETWEEN 0 AND 6),
    run_time TIME NOT NULL,
    run_date DATE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    next_run_at TIMESTAMPTZ,
    last_run_at TIMESTAMPTZ,
    last_status TEXT CHECK (last_status IN ('success', 'error')),
    last_summary TEXT,
    last_output JSONB,
    run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.financial_accounts
    ADD COLUMN IF NOT EXISTS initial_balance_cents BIGINT,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.categories
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.transactions
    ADD COLUMN IF NOT EXISTS amount_cents BIGINT,
    ADD COLUMN IF NOT EXISTS effective_date DATE,
    ADD COLUMN IF NOT EXISTS payee TEXT,
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS document_number TEXT,
    ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS recurrence_period TEXT,
    ADD COLUMN IF NOT EXISTS recurrence_day SMALLINT,
    ADD COLUMN IF NOT EXISTS recurrence_group_id TEXT,
    ADD COLUMN IF NOT EXISTS recurrence_end_date DATE,
    ADD COLUMN IF NOT EXISTS import_fingerprint TEXT,
    ADD COLUMN IF NOT EXISTS installment_number INTEGER,
    ADD COLUMN IF NOT EXISTS total_installments INTEGER,
    ADD COLUMN IF NOT EXISTS installment_group_id TEXT,
    ADD COLUMN IF NOT EXISTS destination_account_id UUID,
    ADD COLUMN IF NOT EXISTS origem TEXT,
    ADD COLUMN IF NOT EXISTS compra_id UUID,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.payable_items
    ADD COLUMN IF NOT EXISTS amount_cents BIGINT,
    ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS recurrence_period TEXT,
    ADD COLUMN IF NOT EXISTS recurrence_day SMALLINT,
    ADD COLUMN IF NOT EXISTS recurrence_group_id TEXT,
    ADD COLUMN IF NOT EXISTS recurrence_end_date DATE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_type_check CHECK (type IN ('receita', 'despesa', 'transferencia'));

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_destination_account_id_fkey' AND conrelid = 'public.transactions'::regclass) THEN
        ALTER TABLE public.transactions
            ADD CONSTRAINT transactions_destination_account_id_fkey
            FOREIGN KEY (destination_account_id) REFERENCES public.financial_accounts(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_compra_id_fkey' AND conrelid = 'public.transactions'::regclass) THEN
        ALTER TABLE public.transactions
            ADD CONSTRAINT transactions_compra_id_fkey
            FOREIGN KEY (compra_id) REFERENCES public.compras_parceladas(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_origem_check' AND conrelid = 'public.transactions'::regclass) THEN
        ALTER TABLE public.transactions
            ADD CONSTRAINT transactions_origem_check CHECK (origem IS NULL OR origem IN ('avulsa', 'quitacao', 'parcela'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_category_budgets_user_period ON public.category_budgets(user_id, year, month);
CREATE INDEX IF NOT EXISTS idx_goals_user_status ON public.financial_goals(user_id, status);
CREATE INDEX IF NOT EXISTS idx_goal_contributions_goal_date ON public.goal_contributions(user_id, goal_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_compras_parceladas_user ON public.compras_parceladas(user_id, conta_id);
CREATE INDEX IF NOT EXISTS idx_parcelas_user_month_status ON public.parcelas(user_id, mes_competencia, status);
CREATE INDEX IF NOT EXISTS idx_deskcomm_logs_user_created ON public.deskcomm_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_schedules_due ON public.mcp_schedules(is_active, next_run_at);

ALTER TABLE public.category_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goal_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compras_parceladas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deskcomm_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deskcomm_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own category budgets" ON public.category_budgets;
CREATE POLICY "Users manage own category budgets" ON public.category_budgets
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own financial goals" ON public.financial_goals;
CREATE POLICY "Users manage own financial goals" ON public.financial_goals
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own goal contributions" ON public.goal_contributions;
CREATE POLICY "Users manage own goal contributions" ON public.goal_contributions
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own installment purchases" ON public.compras_parceladas;
CREATE POLICY "Users manage own installment purchases" ON public.compras_parceladas
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own installments" ON public.parcelas;
CREATE POLICY "Users manage own installments" ON public.parcelas
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own Deskcomm settings" ON public.deskcomm_settings;
CREATE POLICY "Users manage own Deskcomm settings" ON public.deskcomm_settings
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own Deskcomm logs" ON public.deskcomm_logs;
CREATE POLICY "Users manage own Deskcomm logs" ON public.deskcomm_logs
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own MCP schedules" ON public.mcp_schedules;
CREATE POLICY "Users manage own MCP schedules" ON public.mcp_schedules
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.category_budgets,
    public.financial_goals,
    public.goal_contributions,
    public.compras_parceladas,
    public.parcelas,
    public.deskcomm_settings,
    public.deskcomm_logs,
    public.mcp_schedules
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.category_budgets,
    public.financial_goals,
    public.goal_contributions,
    public.compras_parceladas,
    public.parcelas,
    public.deskcomm_settings,
    public.deskcomm_logs,
    public.mcp_schedules
TO service_role;

COMMIT;