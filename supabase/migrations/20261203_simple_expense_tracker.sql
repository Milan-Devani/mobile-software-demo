-- ============================================================================
-- MIGRATION: Simple Expense & Cash Tracker (Got Money / Give Money)
-- Date: 2026-12-03 | Idempotent & Non-Destructive
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.expense_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    transaction_id VARCHAR(60),
    entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('GOT', 'GIVE')),
    category VARCHAR(120) NOT NULL DEFAULT 'Other',
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    payment_mode VARCHAR(30) NOT NULL DEFAULT 'CASH',
    description TEXT DEFAULT '',
    reference_no VARCHAR(100) DEFAULT '',
    entry_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_by_name VARCHAR(120) DEFAULT 'Staff',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.expense_entries ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(60);

CREATE INDEX IF NOT EXISTS idx_expense_entries_shop_date ON public.expense_entries(shop_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_expense_entries_shop_type ON public.expense_entries(shop_id, entry_type);
CREATE INDEX IF NOT EXISTS idx_expense_entries_category ON public.expense_entries(shop_id, category);
CREATE INDEX IF NOT EXISTS idx_expense_entries_txn_id ON public.expense_entries(shop_id, transaction_id);

ALTER TABLE public.expense_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expense_entries FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'expense_entries'
      AND policyname = 'Service role full access on expense_entries'
  ) THEN
    CREATE POLICY "Service role full access on expense_entries"
      ON public.expense_entries FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
