-- Daily Expense Management System - Initial PostgreSQL / Supabase Migration
-- Run this migration in your Supabase SQL Editor or via Supabase CLI (`supabase db push`).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Single-user application configuration & PIN security state
CREATE TABLE IF NOT EXISTS public.app_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pin_hash TEXT,
  pin_salt TEXT,
  token_version INTEGER NOT NULL DEFAULT 1,
  preferences JSONB NOT NULL DEFAULT '{
    "language": "my",
    "decimalMode": "auto",
    "showCurrencySymbol": true,
    "timezone": "Asia/Yangon",
    "timeFormat": "24h",
    "defaultPageSize": 20,
    "autoLockMinutes": 15
  }'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 2. Incomes table (normal income only; advance repayments are tracked separately)
CREATE TABLE IF NOT EXISTS public.incomes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  amount_mmk NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
  amount_thb NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT incomes_positive_amount CHECK (amount_mmk > 0 OR amount_thb > 0)
);

-- 3. Expenses table (personal, business, advance)
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN ('personal', 'business', 'advance')),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  amount_mmk NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
  amount_thb NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expenses_positive_amount CHECK (amount_mmk > 0 OR amount_thb > 0)
);

-- 4. Advance Repayments table (linked to advance expenses)
CREATE TABLE IF NOT EXISTS public.advance_repayments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL REFERENCES public.expenses(id) ON DELETE RESTRICT,
  amount_mmk NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
  amount_thb NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT repayments_positive_amount CHECK (amount_mmk > 0 OR amount_thb > 0)
);

-- 5. Immutable Audit Logs table
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name TEXT NOT NULL CHECK (table_name IN ('incomes', 'expenses', 'advance_repayments')),
  record_id UUID NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  old_data JSONB,
  new_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast filtering, sorting, and joins
CREATE INDEX IF NOT EXISTS idx_incomes_created_at ON public.incomes (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_created_at ON public.expenses (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON public.expenses (category);
CREATE INDEX IF NOT EXISTS idx_expenses_category_created ON public.expenses (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_repayments_expense_id ON public.advance_repayments (expense_id);
CREATE INDEX IF NOT EXISTS idx_repayments_created_at ON public.advance_repayments (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_created ON public.audit_logs (table_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_record_id ON public.audit_logs (record_id);

-- Automatic updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trg_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_incomes_updated_at ON public.incomes;
CREATE TRIGGER trg_incomes_updated_at
  BEFORE UPDATE ON public.incomes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_repayments_updated_at ON public.advance_repayments;
CREATE TRIGGER trg_repayments_updated_at
  BEFORE UPDATE ON public.advance_repayments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Transaction-safe Advance Repayment validation trigger (locks parent expense row FOR UPDATE)
CREATE OR REPLACE FUNCTION public.validate_advance_repayment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_expense public.expenses%ROWTYPE;
  v_repaid_mmk NUMERIC(18, 2);
  v_repaid_thb NUMERIC(18, 2);
BEGIN
  SELECT * INTO v_expense
  FROM public.expenses
  WHERE id = NEW.expense_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Advance expense record (%) not found.', NEW.expense_id;
  END IF;

  IF v_expense.category <> 'advance' THEN
    RAISE EXCEPTION 'Repayments can only be linked to advance expenses.';
  END IF;

  SELECT
    COALESCE(SUM(amount_mmk), 0),
    COALESCE(SUM(amount_thb), 0)
  INTO v_repaid_mmk, v_repaid_thb
  FROM public.advance_repayments
  WHERE expense_id = NEW.expense_id
    AND (TG_OP = 'INSERT' OR id <> NEW.id);

  IF (v_repaid_mmk + NEW.amount_mmk) > v_expense.amount_mmk THEN
    RAISE EXCEPTION 'MMK repayment exceeds outstanding advance amount.';
  END IF;

  IF (v_repaid_thb + NEW.amount_thb) > v_expense.amount_thb THEN
    RAISE EXCEPTION 'THB repayment exceeds outstanding advance amount.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_advance_repayment ON public.advance_repayments;
CREATE TRIGGER trg_validate_advance_repayment
  BEFORE INSERT OR UPDATE ON public.advance_repayments
  FOR EACH ROW EXECUTE FUNCTION public.validate_advance_repayment();

-- Protect advance expenses with existing repayments from unsafe edits/deletion
CREATE OR REPLACE FUNCTION public.validate_expense_with_repayments()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
  v_repaid_mmk NUMERIC(18, 2);
  v_repaid_thb NUMERIC(18, 2);
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT COUNT(*) INTO v_count
    FROM public.advance_repayments
    WHERE expense_id = OLD.id;

    IF v_count > 0 THEN
      RAISE EXCEPTION 'Cannot delete an advance expense that has repayment history.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT
      COUNT(*),
      COALESCE(SUM(amount_mmk), 0),
      COALESCE(SUM(amount_thb), 0)
    INTO v_count, v_repaid_mmk, v_repaid_thb
    FROM public.advance_repayments
    WHERE expense_id = OLD.id;

    IF v_count > 0 THEN
      IF NEW.category <> 'advance' THEN
        RAISE EXCEPTION 'Cannot change category of an advance expense that has repayments.';
      END IF;
      IF NEW.amount_mmk < v_repaid_mmk THEN
        RAISE EXCEPTION 'Cannot reduce MMK advance amount below already repaid total.';
      END IF;
      IF NEW.amount_thb < v_repaid_thb THEN
        RAISE EXCEPTION 'Cannot reduce THB advance amount below already repaid total.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_expense_with_repayments ON public.expenses;
CREATE TRIGGER trg_validate_expense_with_repayments
  BEFORE UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.validate_expense_with_repayments();

-- Automatic Audit Log Trigger
CREATE OR REPLACE FUNCTION public.log_audit_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data)
    VALUES (TG_TABLE_NAME, NEW.id, 'INSERT', NULL, to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data)
    VALUES (TG_TABLE_NAME, NEW.id, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data)
    VALUES (TG_TABLE_NAME, OLD.id, 'DELETE', to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_incomes ON public.incomes;
CREATE TRIGGER trg_audit_incomes
  AFTER INSERT OR UPDATE OR DELETE ON public.incomes
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_event();

DROP TRIGGER IF EXISTS trg_audit_expenses ON public.expenses;
CREATE TRIGGER trg_audit_expenses
  AFTER INSERT OR UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_event();

DROP TRIGGER IF EXISTS trg_audit_repayments ON public.advance_repayments;
CREATE TRIGGER trg_audit_repayments
  AFTER INSERT OR UPDATE OR DELETE ON public.advance_repayments
  FOR EACH ROW EXECUTE FUNCTION public.log_audit_event();

-- Enable Row Level Security on all tables
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advance_repayments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Restrictive RLS policies: deny all direct anon/authenticated browser access.
-- Backend Express server connects using SUPABASE_SERVICE_ROLE_KEY which bypasses RLS safely on the server.
DROP POLICY IF EXISTS deny_all_app_settings ON public.app_settings;
CREATE POLICY deny_all_app_settings ON public.app_settings FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_all_incomes ON public.incomes;
CREATE POLICY deny_all_incomes ON public.incomes FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_all_expenses ON public.expenses;
CREATE POLICY deny_all_expenses ON public.expenses FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_all_advance_repayments ON public.advance_repayments;
CREATE POLICY deny_all_advance_repayments ON public.advance_repayments FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_all_audit_logs ON public.audit_logs;
CREATE POLICY deny_all_audit_logs ON public.audit_logs FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- Transactional backup restore function (prevents duplicate IDs)
CREATE OR REPLACE FUNCTION public.restore_ledger_backup(
  p_incomes JSONB,
  p_expenses JSONB,
  p_repayments JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_incomes_added INTEGER := 0;
  v_expenses_added INTEGER := 0;
  v_repayments_added INTEGER := 0;
  v_item JSONB;
  v_row_count INTEGER;
BEGIN
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_incomes, '[]'::jsonb))
  LOOP
    INSERT INTO public.incomes (id, amount_mmk, amount_thb, note, created_at, updated_at)
    VALUES (
      (v_item->>'id')::UUID,
      COALESCE((v_item->>'amount_mmk')::NUMERIC(18,2), 0),
      COALESCE((v_item->>'amount_thb')::NUMERIC(18,2), 0),
      COALESCE(v_item->>'note', ''),
      COALESCE((v_item->>'created_at')::TIMESTAMPTZ, NOW()),
      COALESCE((v_item->>'updated_at')::TIMESTAMPTZ, NOW())
    )
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_incomes_added := v_incomes_added + v_row_count;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_expenses, '[]'::jsonb))
  LOOP
    INSERT INTO public.expenses (id, category, description, amount_mmk, amount_thb, note, created_at, updated_at)
    VALUES (
      (v_item->>'id')::UUID,
      v_item->>'category',
      v_item->>'description',
      COALESCE((v_item->>'amount_mmk')::NUMERIC(18,2), 0),
      COALESCE((v_item->>'amount_thb')::NUMERIC(18,2), 0),
      COALESCE(v_item->>'note', ''),
      COALESCE((v_item->>'created_at')::TIMESTAMPTZ, NOW()),
      COALESCE((v_item->>'updated_at')::TIMESTAMPTZ, NOW())
    )
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_expenses_added := v_expenses_added + v_row_count;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_repayments, '[]'::jsonb))
  LOOP
    INSERT INTO public.advance_repayments (id, expense_id, amount_mmk, amount_thb, note, created_at, updated_at)
    VALUES (
      (v_item->>'id')::UUID,
      (v_item->>'expense_id')::UUID,
      COALESCE((v_item->>'amount_mmk')::NUMERIC(18,2), 0),
      COALESCE((v_item->>'amount_thb')::NUMERIC(18,2), 0),
      COALESCE(v_item->>'note', ''),
      COALESCE((v_item->>'created_at')::TIMESTAMPTZ, NOW()),
      COALESCE((v_item->>'updated_at')::TIMESTAMPTZ, NOW())
    )
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_repayments_added := v_repayments_added + v_row_count;
  END LOOP;

  RETURN jsonb_build_object(
    'incomesAdded', v_incomes_added,
    'expensesAdded', v_expenses_added,
    'repaymentsAdded', v_repayments_added
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.restore_ledger_backup(JSONB, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_ledger_backup(JSONB, JSONB, JSONB) TO service_role;
