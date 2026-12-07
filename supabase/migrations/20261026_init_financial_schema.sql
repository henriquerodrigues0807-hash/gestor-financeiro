-- ==============================================================================
-- GESTOR FINANCEIRO PESSOAL — SUPABASE POSTGRESQL SCHEMA MIGRATION
-- Migration: 20261026_init_financial_schema.sql
-- ==============================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. PROFILES TABLE
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'BRL',
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. FINANCIAL ACCOUNTS TABLE (Contas e Carteiras)
CREATE TABLE IF NOT EXISTS public.financial_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL CHECK (account_type IN ('dinheiro', 'banco', 'digital', 'poupanca', 'investimento', 'outro')),
    initial_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
    initial_balance_date DATE NOT NULL DEFAULT CURRENT_DATE,
    color TEXT NOT NULL DEFAULT '#10B981',
    icon TEXT NOT NULL DEFAULT 'wallet',
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. CATEGORIES TABLE (Categorias de Receitas e Despesas)
CREATE TABLE IF NOT EXISTS public.categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('receita', 'despesa')),
    color TEXT NOT NULL DEFAULT '#64748B',
    icon TEXT NOT NULL DEFAULT 'tag',
    is_system BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_user_category_name_type UNIQUE (user_id, name, type)
);

-- 4. PAYABLE ITEMS TABLE (Contas a Pagar / Obrigações Futuras)
CREATE TABLE IF NOT EXISTS public.payable_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    due_date DATE NOT NULL,
    expected_account_id UUID REFERENCES public.financial_accounts(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'paga', 'cancelada')),
    notes TEXT,
    transaction_id UUID, -- References transactions(id) once paid
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 5. TRANSACTIONS TABLE (Movimentações Financeiras Realizadas / Pendentes)
CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    description TEXT NOT NULL,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    type TEXT NOT NULL CHECK (type IN ('receita', 'despesa')),
    transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
    payment_method TEXT NOT NULL DEFAULT 'outro' CHECK (payment_method IN ('pix', 'cartao_credito', 'cartao_debito', 'dinheiro', 'transferencia', 'boleto', 'outro')),
    status TEXT NOT NULL DEFAULT 'realizado' CHECK (status IN ('realizado', 'pendente')),
    notes TEXT,
    payable_item_id UUID REFERENCES public.payable_items(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Add foreign key constraint back from payable_items to transactions
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_payable_items_transaction'
    ) THEN
        ALTER TABLE public.payable_items 
        ADD CONSTRAINT fk_payable_items_transaction 
        FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
    END IF;
END $$;

-- ==============================================================================
-- INDEXES FOR OPTIMAL QUERY PERFORMANCE
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON public.financial_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_categories_user_id ON public.categories(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON public.transactions(user_id, transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_account ON public.transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON public.transactions(status);
CREATE INDEX IF NOT EXISTS idx_payables_user_status_due ON public.payable_items(user_id, status, due_date ASC);

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES — STRICT ISOLATION BY AUTH.UID()
-- ==============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payable_items ENABLE ROW LEVEL SECURITY;

-- Profiles Policies
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
CREATE POLICY "Users can read own profile" ON public.profiles
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
    FOR UPDATE USING (auth.uid() = user_id);

-- Accounts Policies
DROP POLICY IF EXISTS "Users can manage own accounts" ON public.financial_accounts;
CREATE POLICY "Users can manage own accounts" ON public.financial_accounts
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Categories Policies
DROP POLICY IF EXISTS "Users can manage own categories" ON public.categories;
CREATE POLICY "Users can manage own categories" ON public.categories
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Transactions Policies
DROP POLICY IF EXISTS "Users can manage own transactions" ON public.transactions;
CREATE POLICY "Users can manage own transactions" ON public.transactions
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Payable Items Policies
DROP POLICY IF EXISTS "Users can manage own payables" ON public.payable_items;
CREATE POLICY "Users can manage own payables" ON public.payable_items
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ==============================================================================
-- ATOMIC FUNCTION TO PAY A PAYABLE ITEM SAFELY (IDEMPOTENT & ANTI-DUPLICATE)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.pay_payable_item_atomic(
    p_payable_id UUID,
    p_account_id UUID,
    p_payment_date DATE DEFAULT CURRENT_DATE,
    p_payment_method TEXT DEFAULT 'pix'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_payable RECORD;
    v_new_transaction_id UUID;
    v_user_id UUID;
BEGIN
    v_user_id := auth.uid();

    -- Lock the payable row to avoid race condition/double click
    SELECT * INTO v_payable 
    FROM public.payable_items 
    WHERE id = p_payable_id AND user_id = v_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Conta a pagar não encontrada ou não autorizada';
    END IF;

    IF v_payable.status = 'paga' THEN
        RAISE EXCEPTION 'Esta conta a pagar já foi liquidada anteriormente.';
    END IF;

    -- Insert corresponding realized transaction
    INSERT INTO public.transactions (
        user_id,
        account_id,
        category_id,
        description,
        amount,
        type,
        transaction_date,
        payment_method,
        status,
        notes,
        payable_item_id
    ) VALUES (
        v_user_id,
        p_account_id,
        v_payable.category_id,
        'Pagamento: ' || v_payable.description,
        v_payable.amount,
        'despesa',
        p_payment_date,
        p_payment_method,
        'realizado',
        COALESCE(v_payable.notes, '') || ' (Liquidação de conta a pagar)',
        p_payable_id
    )
    RETURNING id INTO v_new_transaction_id;

    -- Update the payable item status
    UPDATE public.payable_items
    SET 
        status = 'paga',
        transaction_id = v_new_transaction_id,
        paid_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_payable_id;

    RETURN jsonb_build_object(
        'success', true,
        'payable_id', p_payable_id,
        'transaction_id', v_new_transaction_id
    );
END;
$$;
