// server/app.ts
import express from "express";

// server/routes/auth.ts
import { Router } from "express";

// server/services/db.ts
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";

// server/services/money.ts
function toMinorUnits(value) {
  if (value === null || value === void 0 || value === "") return 0;
  const num = typeof value === "string" ? Number(value.replace(/,/g, "").trim()) : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}
function fromMinorUnits(minor) {
  return Number((minor / 100).toFixed(2));
}
function parseValidatedAmount(raw) {
  if (raw === void 0 || raw === null || raw === "") {
    return { valid: true, value: 0 };
  }
  const str = String(raw).replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    return { valid: false, value: 0 };
  }
  const parsed = Number(str);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 99999999999999) {
    return { valid: false, value: 0 };
  }
  return { valid: true, value: fromMinorUnits(toMinorUnits(parsed)) };
}
function sumAmounts(items, selector) {
  let totalMinor = 0;
  for (const item of items) {
    totalMinor += toMinorUnits(selector(item));
  }
  return fromMinorUnits(totalMinor);
}
function subtractAmounts(a, b) {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}
function validateRepaymentLimits(params) {
  const { expense, existingRepayments, newAmountMmk, newAmountThb, excludeRepaymentId } = params;
  if (!expense) {
    return { allowed: false, reason: "NOT_FOUND", remainingMmk: 0, remainingThb: 0 };
  }
  if (expense.category !== "advance") {
    return { allowed: false, reason: "NOT_ADVANCE", remainingMmk: 0, remainingThb: 0 };
  }
  const newMmkMinor = toMinorUnits(newAmountMmk);
  const newThbMinor = toMinorUnits(newAmountThb);
  if (newMmkMinor <= 0 && newThbMinor <= 0) {
    return { allowed: false, reason: "ZERO_AMOUNT", remainingMmk: 0, remainingThb: 0 };
  }
  let alreadyMmkMinor = 0;
  let alreadyThbMinor = 0;
  for (const rep of existingRepayments) {
    if (excludeRepaymentId && rep.id === excludeRepaymentId) continue;
    alreadyMmkMinor += toMinorUnits(rep.amount_mmk);
    alreadyThbMinor += toMinorUnits(rep.amount_thb);
  }
  const remainingMmkMinor = Math.max(0, toMinorUnits(expense.amount_mmk) - alreadyMmkMinor);
  const remainingThbMinor = Math.max(0, toMinorUnits(expense.amount_thb) - alreadyThbMinor);
  if (newMmkMinor > remainingMmkMinor) {
    return {
      allowed: false,
      reason: "EXCEEDS_MMK",
      remainingMmk: fromMinorUnits(remainingMmkMinor),
      remainingThb: fromMinorUnits(remainingThbMinor)
    };
  }
  if (newThbMinor > remainingThbMinor) {
    return {
      allowed: false,
      reason: "EXCEEDS_THB",
      remainingMmk: fromMinorUnits(remainingMmkMinor),
      remainingThb: fromMinorUnits(remainingThbMinor)
    };
  }
  return {
    allowed: true,
    remainingMmk: fromMinorUnits(remainingMmkMinor),
    remainingThb: fromMinorUnits(remainingThbMinor)
  };
}
function getYearMonthInTimezone(isoDate, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit"
    }).formatToParts(new Date(isoDate));
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    return `${y}-${m}`;
  } catch {
    return isoDate.slice(0, 7);
  }
}
function getDateStringInTimezone(isoDate, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(isoDate));
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return isoDate.slice(0, 10);
  }
}
function getPreviousMonth(yearMonth) {
  const [yStr, mStr] = yearMonth.split("-");
  let y = Number(yStr);
  let m = Number(mStr) - 1;
  if (m <= 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}
function getLastNMonths(baseMonth, count) {
  const result = [];
  let cursor = baseMonth;
  for (let i = 0; i < count; i++) {
    result.unshift(cursor);
    cursor = getPreviousMonth(cursor);
  }
  return result;
}
function computeDashboardSummary(params) {
  const { incomes, expenses, repayments, month, timezone } = params;
  const totalIncomeMmk = sumAmounts(incomes, (i) => i.amount_mmk);
  const totalIncomeThb = sumAmounts(incomes, (i) => i.amount_thb);
  const totalExpensesMmk = sumAmounts(expenses, (e) => e.amount_mmk);
  const totalExpensesThb = sumAmounts(expenses, (e) => e.amount_thb);
  const advanceExpenses = expenses.filter((e) => e.category === "advance");
  const totalAdvancesMmk = sumAmounts(advanceExpenses, (e) => e.amount_mmk);
  const totalAdvancesThb = sumAmounts(advanceExpenses, (e) => e.amount_thb);
  const totalRepaymentsMmk = sumAmounts(repayments, (r) => r.amount_mmk);
  const totalRepaymentsThb = sumAmounts(repayments, (r) => r.amount_thb);
  const remainingBalanceMmk = fromMinorUnits(
    toMinorUnits(totalIncomeMmk) + toMinorUnits(totalRepaymentsMmk) - toMinorUnits(totalExpensesMmk)
  );
  const remainingBalanceThb = fromMinorUnits(
    toMinorUnits(totalIncomeThb) + toMinorUnits(totalRepaymentsThb) - toMinorUnits(totalExpensesThb)
  );
  const outstandingAdvanceMmk = Math.max(0, subtractAmounts(totalAdvancesMmk, totalRepaymentsMmk));
  const outstandingAdvanceThb = Math.max(0, subtractAmounts(totalAdvancesThb, totalRepaymentsThb));
  const monthExpenses = expenses.filter(
    (e) => getYearMonthInTimezone(e.created_at, timezone) === month
  );
  const monthExpenseMmk = sumAmounts(monthExpenses, (e) => e.amount_mmk);
  const monthExpenseThb = sumAmounts(monthExpenses, (e) => e.amount_thb);
  const months = getLastNMonths(month, 6);
  const monthlySeries = months.map((ym) => {
    const mIncomes = incomes.filter((i) => getYearMonthInTimezone(i.created_at, timezone) === ym);
    const mExpenses = expenses.filter((e) => getYearMonthInTimezone(e.created_at, timezone) === ym);
    const mReps = repayments.filter((r) => getYearMonthInTimezone(r.created_at, timezone) === ym);
    return {
      month: ym,
      label: ym,
      income_mmk: sumAmounts(mIncomes, (i) => i.amount_mmk),
      income_thb: sumAmounts(mIncomes, (i) => i.amount_thb),
      expense_mmk: sumAmounts(mExpenses, (e) => e.amount_mmk),
      expense_thb: sumAmounts(mExpenses, (e) => e.amount_thb),
      repayment_mmk: sumAmounts(mReps, (r) => r.amount_mmk),
      repayment_thb: sumAmounts(mReps, (r) => r.amount_thb)
    };
  });
  const prevMonth = getPreviousMonth(month);
  const prevMonthExpenses = expenses.filter(
    (e) => getYearMonthInTimezone(e.created_at, timezone) === prevMonth
  );
  const categories = ["personal", "business", "advance"];
  const categoryBreakdown = categories.map((cat) => {
    const curCat = monthExpenses.filter((e) => e.category === cat);
    const prevCat = prevMonthExpenses.filter((e) => e.category === cat);
    const amountMmk = sumAmounts(curCat, (e) => e.amount_mmk);
    const amountThb = sumAmounts(curCat, (e) => e.amount_thb);
    const prevMmk = sumAmounts(prevCat, (e) => e.amount_mmk);
    const prevThb = sumAmounts(prevCat, (e) => e.amount_thb);
    return {
      category: cat,
      amount_mmk: amountMmk,
      amount_thb: amountThb,
      percent_mmk: monthExpenseMmk > 0 ? Number((amountMmk / monthExpenseMmk * 100).toFixed(1)) : 0,
      percent_thb: monthExpenseThb > 0 ? Number((amountThb / monthExpenseThb * 100).toFixed(1)) : 0,
      prev_amount_mmk: prevMmk,
      prev_amount_thb: prevThb
    };
  });
  const expenseMap = new Map(expenses.map((e) => [e.id, e]));
  const combined = [
    ...incomes.map((i) => ({
      id: i.id,
      kind: "income",
      title: i.note || "",
      note: i.note,
      amount_mmk: Number(i.amount_mmk),
      amount_thb: Number(i.amount_thb),
      created_at: i.created_at
    })),
    ...expenses.map((e) => ({
      id: e.id,
      kind: "expense",
      category: e.category,
      title: e.description,
      note: e.note,
      amount_mmk: Number(e.amount_mmk),
      amount_thb: Number(e.amount_thb),
      created_at: e.created_at
    })),
    ...repayments.map((r) => ({
      id: r.id,
      kind: "repayment",
      title: expenseMap.get(r.expense_id)?.description ?? r.note ?? "",
      note: r.note,
      amount_mmk: Number(r.amount_mmk),
      amount_thb: Number(r.amount_thb),
      created_at: r.created_at
    }))
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 10);
  return {
    month,
    totalIncomeMmk,
    totalIncomeThb,
    monthExpenseMmk,
    monthExpenseThb,
    remainingBalanceMmk,
    remainingBalanceThb,
    totalExpensesMmk,
    totalExpensesThb,
    totalAdvancesMmk,
    totalAdvancesThb,
    totalRepaymentsMmk,
    totalRepaymentsThb,
    outstandingAdvanceMmk,
    outstandingAdvanceThb,
    recentTransactions: combined,
    monthlySeries,
    categoryBreakdown
  };
}
function computeReportSummary(params) {
  const { incomes, expenses, repayments, mode, month, startDate, endDate, timezone } = params;
  const filterByRange = (rows, s, e) => rows.filter((r) => {
    const d = getDateStringInTimezone(r.created_at, timezone);
    return (!s || d >= s) && (!e || d <= e);
  });
  let periodIncomes = [];
  let periodExpenses = [];
  let periodRepayments = [];
  let prevIncomes = [];
  let prevExpenses = [];
  let prevRepayments = [];
  let resolvedStart = startDate ?? `${month}-01`;
  let resolvedEnd = endDate ?? `${month}-31`;
  let periodLabel = month;
  const baseMonthForSeries = mode === "month" ? month : resolvedEnd.slice(0, 7) || month;
  if (mode === "month") {
    const prevMonth = getPreviousMonth(month);
    periodLabel = month;
    resolvedStart = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    resolvedEnd = `${month}-${String(lastDay).padStart(2, "0")}`;
    periodIncomes = incomes.filter((i) => getYearMonthInTimezone(i.created_at, timezone) === month);
    periodExpenses = expenses.filter((e) => getYearMonthInTimezone(e.created_at, timezone) === month);
    periodRepayments = repayments.filter((r) => getYearMonthInTimezone(r.created_at, timezone) === month);
    prevIncomes = incomes.filter((i) => getYearMonthInTimezone(i.created_at, timezone) === prevMonth);
    prevExpenses = expenses.filter((e) => getYearMonthInTimezone(e.created_at, timezone) === prevMonth);
    prevRepayments = repayments.filter((r) => getYearMonthInTimezone(r.created_at, timezone) === prevMonth);
  } else {
    periodLabel = `${resolvedStart} ~ ${resolvedEnd}`;
    periodIncomes = filterByRange(incomes, resolvedStart, resolvedEnd);
    periodExpenses = filterByRange(expenses, resolvedStart, resolvedEnd);
    periodRepayments = filterByRange(repayments, resolvedStart, resolvedEnd);
  }
  const incomeMmk = sumAmounts(periodIncomes, (i) => i.amount_mmk);
  const incomeThb = sumAmounts(periodIncomes, (i) => i.amount_thb);
  const expenseMmk = sumAmounts(periodExpenses, (e) => e.amount_mmk);
  const expenseThb = sumAmounts(periodExpenses, (e) => e.amount_thb);
  const repaymentMmk = sumAmounts(periodRepayments, (r) => r.amount_mmk);
  const repaymentThb = sumAmounts(periodRepayments, (r) => r.amount_thb);
  const balanceMovementMmk = fromMinorUnits(
    toMinorUnits(incomeMmk) + toMinorUnits(repaymentMmk) - toMinorUnits(expenseMmk)
  );
  const balanceMovementThb = fromMinorUnits(
    toMinorUnits(incomeThb) + toMinorUnits(repaymentThb) - toMinorUnits(expenseThb)
  );
  const periodAdvances = periodExpenses.filter((e) => e.category === "advance");
  const periodAdvanceMmk = sumAmounts(periodAdvances, (e) => e.amount_mmk);
  const periodAdvanceThb = sumAmounts(periodAdvances, (e) => e.amount_thb);
  const outstandingAdvanceMmk = Math.max(0, subtractAmounts(periodAdvanceMmk, repaymentMmk));
  const outstandingAdvanceThb = Math.max(0, subtractAmounts(periodAdvanceThb, repaymentThb));
  const prevIncomeMmk = sumAmounts(prevIncomes, (i) => i.amount_mmk);
  const prevIncomeThb = sumAmounts(prevIncomes, (i) => i.amount_thb);
  const prevExpenseMmk = sumAmounts(prevExpenses, (e) => e.amount_mmk);
  const prevExpenseThb = sumAmounts(prevExpenses, (e) => e.amount_thb);
  const prevRepaymentMmk = sumAmounts(prevRepayments, (r) => r.amount_mmk);
  const prevRepaymentThb = sumAmounts(prevRepayments, (r) => r.amount_thb);
  const prevBalanceMovementMmk = fromMinorUnits(
    toMinorUnits(prevIncomeMmk) + toMinorUnits(prevRepaymentMmk) - toMinorUnits(prevExpenseMmk)
  );
  const prevBalanceMovementThb = fromMinorUnits(
    toMinorUnits(prevIncomeThb) + toMinorUnits(prevRepaymentThb) - toMinorUnits(prevExpenseThb)
  );
  const months = getLastNMonths(baseMonthForSeries, 6);
  const monthlySeries = months.map((ym) => {
    const mIncomes = incomes.filter((i) => getYearMonthInTimezone(i.created_at, timezone) === ym);
    const mExpenses = expenses.filter((e) => getYearMonthInTimezone(e.created_at, timezone) === ym);
    const mReps = repayments.filter((r) => getYearMonthInTimezone(r.created_at, timezone) === ym);
    return {
      month: ym,
      label: ym,
      income_mmk: sumAmounts(mIncomes, (i) => i.amount_mmk),
      income_thb: sumAmounts(mIncomes, (i) => i.amount_thb),
      expense_mmk: sumAmounts(mExpenses, (e) => e.amount_mmk),
      expense_thb: sumAmounts(mExpenses, (e) => e.amount_thb),
      repayment_mmk: sumAmounts(mReps, (r) => r.amount_mmk),
      repayment_thb: sumAmounts(mReps, (r) => r.amount_thb)
    };
  });
  const categories = ["personal", "business", "advance"];
  const categoryBreakdown = categories.map((cat) => {
    const curCat = periodExpenses.filter((e) => e.category === cat);
    const prevCat = prevExpenses.filter((e) => e.category === cat);
    const amountMmk = sumAmounts(curCat, (e) => e.amount_mmk);
    const amountThb = sumAmounts(curCat, (e) => e.amount_thb);
    return {
      category: cat,
      amount_mmk: amountMmk,
      amount_thb: amountThb,
      percent_mmk: expenseMmk > 0 ? Number((amountMmk / expenseMmk * 100).toFixed(1)) : 0,
      percent_thb: expenseThb > 0 ? Number((amountThb / expenseThb * 100).toFixed(1)) : 0,
      prev_amount_mmk: sumAmounts(prevCat, (e) => e.amount_mmk),
      prev_amount_thb: sumAmounts(prevCat, (e) => e.amount_thb)
    };
  });
  return {
    periodLabel,
    startDate: resolvedStart,
    endDate: resolvedEnd,
    incomeMmk,
    incomeThb,
    expenseMmk,
    expenseThb,
    repaymentMmk,
    repaymentThb,
    balanceMovementMmk,
    balanceMovementThb,
    outstandingAdvanceMmk,
    outstandingAdvanceThb,
    prevIncomeMmk,
    prevIncomeThb,
    prevExpenseMmk,
    prevExpenseThb,
    prevBalanceMovementMmk,
    prevBalanceMovementThb,
    monthlySeries,
    categoryBreakdown
  };
}

// server/services/db.ts
var DEFAULT_PREFERENCES = {
  language: "my",
  decimalMode: "auto",
  showCurrencySymbol: true,
  timezone: "Asia/Yangon",
  timeFormat: "24h",
  defaultPageSize: 20,
  autoLockMinutes: 15
};
var DomainError = class extends Error {
  constructor(message, status = 400, code = "VALIDATION_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var LedgerDatabaseService = class {
  constructor() {
    this.supabase = null;
    this.sqlite = null;
    this.initError = null;
    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (supabaseUrl && serviceKey) {
      this.supabase = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      this.dbMode = "supabase";
    } else if (process.env.VERCEL) {
      this.dbMode = "local";
      this.initError = "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required on Vercel.";
    } else {
      this.dbMode = "local";
      this.initSqlite();
    }
  }
  ensureReady() {
    if (this.initError) {
      throw new DomainError(this.initError, 503, "SUPABASE_NOT_CONFIGURED");
    }
  }
  initSqlite() {
    const require2 = createRequire(import.meta.url);
    const Database = require2("better-sqlite3");
    const dataDir = path.resolve(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const dbPath = path.join(dataDir, "local_ledger.db");
    this.sqlite = new Database(dbPath);
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.pragma("foreign_keys = ON");
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pin_hash TEXT,
        pin_salt TEXT,
        token_version INTEGER NOT NULL DEFAULT 1,
        preferences TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incomes (
        id TEXT PRIMARY KEY,
        amount_mmk REAL NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
        amount_thb REAL NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (amount_mmk > 0 OR amount_thb > 0)
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('personal', 'business', 'advance')),
        description TEXT NOT NULL CHECK (length(trim(description)) > 0),
        amount_mmk REAL NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
        amount_thb REAL NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (amount_mmk > 0 OR amount_thb > 0)
      );

      CREATE TABLE IF NOT EXISTS advance_repayments (
        id TEXT PRIMARY KEY,
        expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE RESTRICT,
        amount_mmk REAL NOT NULL DEFAULT 0 CHECK (amount_mmk >= 0),
        amount_thb REAL NOT NULL DEFAULT 0 CHECK (amount_thb >= 0),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (amount_mmk > 0 OR amount_thb > 0)
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL CHECK (table_name IN ('incomes', 'expenses', 'advance_repayments')),
        record_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
        old_data TEXT,
        new_data TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_incomes_created ON incomes(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_expenses_created ON expenses(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
      CREATE INDEX IF NOT EXISTS idx_repayments_expense ON advance_repayments(expense_id);
      CREATE INDEX IF NOT EXISTS idx_repayments_created ON advance_repayments(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

      CREATE TRIGGER IF NOT EXISTS trg_audit_incomes_insert AFTER INSERT ON incomes
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('incomes', NEW.id, 'INSERT', NULL, json_object('id', NEW.id, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_incomes_update AFTER UPDATE ON incomes
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('incomes', NEW.id, 'UPDATE', json_object('id', OLD.id, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), json_object('id', NEW.id, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_incomes_delete AFTER DELETE ON incomes
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('incomes', OLD.id, 'DELETE', json_object('id', OLD.id, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_expenses_insert AFTER INSERT ON expenses
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('expenses', NEW.id, 'INSERT', NULL, json_object('id', NEW.id, 'category', NEW.category, 'description', NEW.description, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_expenses_update AFTER UPDATE ON expenses
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('expenses', NEW.id, 'UPDATE', json_object('id', OLD.id, 'category', OLD.category, 'description', OLD.description, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), json_object('id', NEW.id, 'category', NEW.category, 'description', NEW.description, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_expenses_delete AFTER DELETE ON expenses
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('expenses', OLD.id, 'DELETE', json_object('id', OLD.id, 'category', OLD.category, 'description', OLD.description, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_repayments_insert AFTER INSERT ON advance_repayments
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('advance_repayments', NEW.id, 'INSERT', NULL, json_object('id', NEW.id, 'expense_id', NEW.expense_id, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_repayments_update AFTER UPDATE ON advance_repayments
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('advance_repayments', NEW.id, 'UPDATE', json_object('id', OLD.id, 'expense_id', OLD.expense_id, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), json_object('id', NEW.id, 'expense_id', NEW.expense_id, 'amount_mmk', NEW.amount_mmk, 'amount_thb', NEW.amount_thb, 'note', NEW.note, 'created_at', NEW.created_at, 'updated_at', NEW.updated_at), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_repayments_delete AFTER DELETE ON advance_repayments
      BEGIN
        INSERT INTO audit_logs (table_name, record_id, action, old_data, new_data, created_at)
        VALUES ('advance_repayments', OLD.id, 'DELETE', json_object('id', OLD.id, 'expense_id', OLD.expense_id, 'amount_mmk', OLD.amount_mmk, 'amount_thb', OLD.amount_thb, 'note', OLD.note, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at), NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      END;
    `);
    const existing = this.sqlite.prepare("SELECT id FROM app_settings WHERE id = 1").get();
    if (!existing) {
      this.sqlite.prepare(
        "INSERT INTO app_settings (id, pin_hash, pin_salt, token_version, preferences, updated_at) VALUES (1, NULL, NULL, 1, ?, ?)"
      ).run(JSON.stringify(DEFAULT_PREFERENCES), (/* @__PURE__ */ new Date()).toISOString());
    }
  }
  normalizePreferences(raw) {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw || {};
    return {
      language: parsed.language === "en" ? "en" : "my",
      decimalMode: parsed.decimalMode === "always" || parsed.decimalMode === "whole" ? parsed.decimalMode : "auto",
      showCurrencySymbol: typeof parsed.showCurrencySymbol === "boolean" ? parsed.showCurrencySymbol : true,
      timezone: typeof parsed.timezone === "string" && parsed.timezone ? parsed.timezone : "Asia/Yangon",
      timeFormat: parsed.timeFormat === "12h" ? "12h" : "24h",
      defaultPageSize: parsed.defaultPageSize === 50 || parsed.defaultPageSize === 100 ? parsed.defaultPageSize : 20,
      autoLockMinutes: parsed.autoLockMinutes === 5 || parsed.autoLockMinutes === 30 || parsed.autoLockMinutes === 60 ? parsed.autoLockMinutes : 15,
      pinLength: typeof parsed.pinLength === "number" && parsed.pinLength >= 4 && parsed.pinLength <= 8 ? parsed.pinLength : void 0
    };
  }
  async getAppSecurity() {
    this.ensureReady();
    if (this.supabase) {
      const { data, error } = await this.supabase.from("app_settings").select("pin_hash, pin_salt, token_version, preferences").eq("id", 1).single();
      if (error) {
        if (error.code === "PGRST116") {
          const { data: inserted, error: insErr } = await this.supabase.from("app_settings").insert({ id: 1, preferences: DEFAULT_PREFERENCES }).select("pin_hash, pin_salt, token_version, preferences").single();
          if (insErr) throw new DomainError(insErr.message, 500, "DB_ERROR");
          return {
            pin_hash: inserted.pin_hash,
            pin_salt: inserted.pin_salt,
            token_version: inserted.token_version,
            preferences: this.normalizePreferences(inserted.preferences)
          };
        }
        throw new DomainError(error.message, 500, "DB_ERROR");
      }
      return {
        pin_hash: data.pin_hash,
        pin_salt: data.pin_salt,
        token_version: data.token_version,
        preferences: this.normalizePreferences(data.preferences)
      };
    }
    const row = this.sqlite.prepare("SELECT pin_hash, pin_salt, token_version, preferences FROM app_settings WHERE id = 1").get();
    return {
      pin_hash: row.pin_hash,
      pin_salt: row.pin_salt,
      token_version: row.token_version,
      preferences: this.normalizePreferences(row.preferences)
    };
  }
  async setInitialPinIfUnset(pinHash, pinSalt, pinLength) {
    this.ensureReady();
    const current = await this.getAppSecurity();
    if (current.pin_hash) {
      throw new DomainError("PIN is already configured.", 409, "PIN_ALREADY_SET");
    }
    const nextVer = current.token_version + 1;
    const nextPrefs = pinLength ? { ...current.preferences, pinLength } : current.preferences;
    if (this.supabase) {
      const { error } = await this.supabase.from("app_settings").update({ pin_hash: pinHash, pin_salt: pinSalt, token_version: nextVer, preferences: nextPrefs }).eq("id", 1).is("pin_hash", null);
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return nextVer;
    }
    const tx = this.sqlite.transaction(() => {
      const row = this.sqlite.prepare("SELECT pin_hash, token_version FROM app_settings WHERE id = 1").get();
      if (row.pin_hash) {
        throw new DomainError("PIN is already configured.", 409, "PIN_ALREADY_SET");
      }
      this.sqlite.prepare("UPDATE app_settings SET pin_hash = ?, pin_salt = ?, token_version = ?, preferences = ?, updated_at = ? WHERE id = 1").run(pinHash, pinSalt, nextVer, JSON.stringify(nextPrefs), (/* @__PURE__ */ new Date()).toISOString());
      return nextVer;
    });
    return tx();
  }
  async updatePinAndBumpVersion(pinHash, pinSalt, pinLength) {
    const current = await this.getAppSecurity();
    const nextVer = current.token_version + 1;
    const nextPrefs = pinLength ? { ...current.preferences, pinLength } : current.preferences;
    if (this.supabase) {
      const { error } = await this.supabase.from("app_settings").update({ pin_hash: pinHash, pin_salt: pinSalt, token_version: nextVer, preferences: nextPrefs }).eq("id", 1);
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return nextVer;
    }
    this.sqlite.prepare("UPDATE app_settings SET pin_hash = ?, pin_salt = ?, token_version = ?, preferences = ?, updated_at = ? WHERE id = 1").run(pinHash, pinSalt, nextVer, JSON.stringify(nextPrefs), (/* @__PURE__ */ new Date()).toISOString());
    return nextVer;
  }
  async bumpTokenVersion() {
    const current = await this.getAppSecurity();
    const nextVer = current.token_version + 1;
    if (this.supabase) {
      const { error } = await this.supabase.from("app_settings").update({ token_version: nextVer }).eq("id", 1);
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return nextVer;
    }
    this.sqlite.prepare("UPDATE app_settings SET token_version = ?, updated_at = ? WHERE id = 1").run(nextVer, (/* @__PURE__ */ new Date()).toISOString());
    return nextVer;
  }
  async updatePreferences(partial) {
    const current = await this.getAppSecurity();
    const merged = this.normalizePreferences({ ...current.preferences, ...partial });
    if (this.supabase) {
      const { error } = await this.supabase.from("app_settings").update({ preferences: merged }).eq("id", 1);
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return merged;
    }
    this.sqlite.prepare("UPDATE app_settings SET preferences = ?, updated_at = ? WHERE id = 1").run(JSON.stringify(merged), (/* @__PURE__ */ new Date()).toISOString());
    return merged;
  }
  // Raw full-table fetchers for dashboard, reports, and exports
  async getAllIncomes() {
    if (this.supabase) {
      const { data, error } = await this.supabase.from("incomes").select("*").order("created_at", { ascending: false });
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb)
      }));
    }
    return this.sqlite.prepare("SELECT * FROM incomes ORDER BY created_at DESC").all();
  }
  async getAllExpenses() {
    if (this.supabase) {
      const { data, error } = await this.supabase.from("expenses").select("*").order("created_at", { ascending: false });
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb)
      }));
    }
    return this.sqlite.prepare("SELECT * FROM expenses ORDER BY created_at DESC").all();
  }
  async getAllRepayments() {
    if (this.supabase) {
      const { data, error } = await this.supabase.from("advance_repayments").select("*").order("created_at", { ascending: false });
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb)
      }));
    }
    return this.sqlite.prepare("SELECT * FROM advance_repayments ORDER BY created_at DESC").all();
  }
  async getAllAuditLogs() {
    if (this.supabase) {
      const { data, error } = await this.supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(1e3);
      if (error) throw new DomainError(error.message, 500, "DB_ERROR");
      return data ?? [];
    }
    const rows = this.sqlite.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 1000").all();
    return rows.map((r) => ({
      ...r,
      old_data: r.old_data ? JSON.parse(r.old_data) : null,
      new_data: r.new_data ? JSON.parse(r.new_data) : null
    }));
  }
  // Paginated, filtered, sorted queries
  async listIncomes(opts) {
    const timezone = opts.timezone || "Asia/Yangon";
    const all = await this.getAllIncomes();
    const searchLower = (opts.search ?? "").trim().toLowerCase();
    let filtered = all.filter((row) => {
      if (opts.currency === "MMK" && row.amount_mmk <= 0) return false;
      if (opts.currency === "THB" && row.amount_thb <= 0) return false;
      const d = getDateStringInTimezone(row.created_at, timezone);
      if (opts.startDate && d < opts.startDate) return false;
      if (opts.endDate && d > opts.endDate) return false;
      if (searchLower) {
        const hay = `${row.note} ${row.amount_mmk} ${row.amount_thb} ${row.created_at}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
    const sortDir = opts.sortDir === "asc" ? 1 : -1;
    const sortBy = opts.sortBy ?? "created_at";
    filtered = filtered.sort((a, b) => {
      if (sortBy === "amount_mmk") return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === "amount_thb") return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === "note") return a.note.localeCompare(b.note) * sortDir;
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });
    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages };
  }
  async createIncome(input) {
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError("Amount must be greater than zero.", 400, "INVALID_AMOUNT");
    }
    if (this.supabase) {
      const { data, error } = await this.supabase.from("incomes").insert({
        amount_mmk: input.amount_mmk,
        amount_thb: input.amount_thb,
        note: input.note
      }).select("*").single();
      if (error) throw new DomainError(error.message, 400, "DB_ERROR");
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = crypto.randomUUID();
    this.sqlite.prepare("INSERT INTO incomes (id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, input.amount_mmk, input.amount_thb, input.note, now, now);
    return this.sqlite.prepare("SELECT * FROM incomes WHERE id = ?").get(id);
  }
  async updateIncome(id, input) {
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError("Amount must be greater than zero.", 400, "INVALID_AMOUNT");
    }
    if (this.supabase) {
      const { data, error } = await this.supabase.from("incomes").update({
        amount_mmk: input.amount_mmk,
        amount_thb: input.amount_thb,
        note: input.note
      }).eq("id", id).select("*").single();
      if (error) throw new DomainError(error.message, error.code === "PGRST116" ? 404 : 400, "DB_ERROR");
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const res = this.sqlite.prepare("UPDATE incomes SET amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?").run(input.amount_mmk, input.amount_thb, input.note, (/* @__PURE__ */ new Date()).toISOString(), id);
    if (res.changes === 0) throw new DomainError("Income record not found.", 404, "NOT_FOUND");
    return this.sqlite.prepare("SELECT * FROM incomes WHERE id = ?").get(id);
  }
  async deleteIncome(id) {
    if (this.supabase) {
      const { error, count } = await this.supabase.from("incomes").delete({ count: "exact" }).eq("id", id);
      if (error) throw new DomainError(error.message, 400, "DB_ERROR");
      if (!count) throw new DomainError("Income record not found.", 404, "NOT_FOUND");
      return;
    }
    const res = this.sqlite.prepare("DELETE FROM incomes WHERE id = ?").run(id);
    if (res.changes === 0) throw new DomainError("Income record not found.", 404, "NOT_FOUND");
  }
  async listExpenses(opts) {
    const timezone = opts.timezone || "Asia/Yangon";
    const all = await this.getAllExpenses();
    const searchLower = (opts.search ?? "").trim().toLowerCase();
    let filtered = all.filter((row) => {
      if (opts.category && opts.category !== "all" && row.category !== opts.category) return false;
      if (opts.currency === "MMK" && row.amount_mmk <= 0) return false;
      if (opts.currency === "THB" && row.amount_thb <= 0) return false;
      const d = getDateStringInTimezone(row.created_at, timezone);
      if (opts.startDate && d < opts.startDate) return false;
      if (opts.endDate && d > opts.endDate) return false;
      if (searchLower) {
        const hay = `${row.category} ${row.description} ${row.note} ${row.amount_mmk} ${row.amount_thb}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
    const sortDir = opts.sortDir === "asc" ? 1 : -1;
    const sortBy = opts.sortBy ?? "created_at";
    filtered = filtered.sort((a, b) => {
      if (sortBy === "category") return a.category.localeCompare(b.category) * sortDir;
      if (sortBy === "description") return a.description.localeCompare(b.description) * sortDir;
      if (sortBy === "amount_mmk") return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === "amount_thb") return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === "note") return a.note.localeCompare(b.note) * sortDir;
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });
    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages };
  }
  async createExpense(input) {
    if (!["personal", "business", "advance"].includes(input.category)) {
      throw new DomainError("Invalid expense category.", 400, "INVALID_CATEGORY");
    }
    if (!input.description.trim()) {
      throw new DomainError("Description is required.", 400, "MISSING_DESCRIPTION");
    }
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError("At least one currency amount must be greater than zero.", 400, "INVALID_AMOUNT");
    }
    if (this.supabase) {
      const { data, error } = await this.supabase.from("expenses").insert({
        category: input.category,
        description: input.description.trim(),
        amount_mmk: input.amount_mmk,
        amount_thb: input.amount_thb,
        note: input.note
      }).select("*").single();
      if (error) throw new DomainError(error.message, 400, "DB_ERROR");
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = crypto.randomUUID();
    this.sqlite.prepare(
      "INSERT INTO expenses (id, category, description, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, input.category, input.description.trim(), input.amount_mmk, input.amount_thb, input.note, now, now);
    return this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
  }
  async updateExpense(id, input) {
    if (!["personal", "business", "advance"].includes(input.category)) {
      throw new DomainError("Invalid expense category.", 400, "INVALID_CATEGORY");
    }
    if (!input.description.trim()) {
      throw new DomainError("Description is required.", 400, "MISSING_DESCRIPTION");
    }
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError("At least one currency amount must be greater than zero.", 400, "INVALID_AMOUNT");
    }
    if (this.supabase) {
      const { data, error } = await this.supabase.from("expenses").update({
        category: input.category,
        description: input.description.trim(),
        amount_mmk: input.amount_mmk,
        amount_thb: input.amount_thb,
        note: input.note
      }).eq("id", id).select("*").single();
      if (error) {
        const status = error.code === "PGRST116" ? 404 : 400;
        throw new DomainError(error.message, status, "EXPENSE_UPDATE_REJECTED");
      }
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const tx = this.sqlite.transaction(() => {
      const existing = this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
      if (!existing) throw new DomainError("Expense record not found.", 404, "NOT_FOUND");
      const reps = this.sqlite.prepare("SELECT * FROM advance_repayments WHERE expense_id = ?").all(id);
      if (reps.length > 0) {
        if (input.category !== "advance") {
          throw new DomainError(
            "Cannot change category of an advance expense that already has repayments.",
            409,
            "HAS_REPAYMENTS"
          );
        }
        const repaidMmk = sumAmounts(reps, (r) => r.amount_mmk);
        const repaidThb = sumAmounts(reps, (r) => r.amount_thb);
        if (toMinorUnits(input.amount_mmk) < toMinorUnits(repaidMmk)) {
          throw new DomainError(
            "Cannot reduce MMK advance amount below already repaid total.",
            409,
            "BELOW_REPAID_MMK"
          );
        }
        if (toMinorUnits(input.amount_thb) < toMinorUnits(repaidThb)) {
          throw new DomainError(
            "Cannot reduce THB advance amount below already repaid total.",
            409,
            "BELOW_REPAID_THB"
          );
        }
      }
      this.sqlite.prepare(
        "UPDATE expenses SET category = ?, description = ?, amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?"
      ).run(
        input.category,
        input.description.trim(),
        input.amount_mmk,
        input.amount_thb,
        input.note,
        (/* @__PURE__ */ new Date()).toISOString(),
        id
      );
      return this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
    });
    return tx();
  }
  async deleteExpense(id) {
    if (this.supabase) {
      const { data: reps } = await this.supabase.from("advance_repayments").select("id").eq("expense_id", id).limit(1);
      if (reps && reps.length > 0) {
        throw new DomainError(
          "Cannot delete an advance expense that has repayment history.",
          409,
          "ADVANCE_HAS_REPAYMENTS"
        );
      }
      const { error, count } = await this.supabase.from("expenses").delete({ count: "exact" }).eq("id", id);
      if (error) throw new DomainError(error.message, 409, "DB_ERROR");
      if (!count) throw new DomainError("Expense record not found.", 404, "NOT_FOUND");
      return;
    }
    const tx = this.sqlite.transaction(() => {
      const repCount = this.sqlite.prepare("SELECT COUNT(*) as cnt FROM advance_repayments WHERE expense_id = ?").get(id).cnt;
      if (repCount > 0) {
        throw new DomainError(
          "Cannot delete an advance expense that has repayment history.",
          409,
          "ADVANCE_HAS_REPAYMENTS"
        );
      }
      const res = this.sqlite.prepare("DELETE FROM expenses WHERE id = ?").run(id);
      if (res.changes === 0) throw new DomainError("Expense record not found.", 404, "NOT_FOUND");
    });
    tx();
  }
  async getAdvancesSummary() {
    const [expenses, repayments] = await Promise.all([this.getAllExpenses(), this.getAllRepayments()]);
    const advances = expenses.filter((e) => e.category === "advance");
    return advances.map((adv) => {
      const linked = repayments.filter((r) => r.expense_id === adv.id);
      const repaidMmk = sumAmounts(linked, (r) => r.amount_mmk);
      const repaidThb = sumAmounts(linked, (r) => r.amount_thb);
      const remainingMmk = Math.max(0, subtractAmounts(adv.amount_mmk, repaidMmk));
      const remainingThb = Math.max(0, subtractAmounts(adv.amount_thb, repaidThb));
      let status = "open";
      if (toMinorUnits(remainingMmk) === 0 && toMinorUnits(remainingThb) === 0) {
        status = "settled";
      } else if (toMinorUnits(repaidMmk) > 0 || toMinorUnits(repaidThb) > 0) {
        status = "partial";
      }
      return {
        id: adv.id,
        description: adv.description,
        note: adv.note,
        created_at: adv.created_at,
        updated_at: adv.updated_at,
        original_mmk: Number(adv.amount_mmk),
        original_thb: Number(adv.amount_thb),
        repaid_mmk: repaidMmk,
        repaid_thb: repaidThb,
        remaining_mmk: remainingMmk,
        remaining_thb: remainingThb,
        repayment_count: linked.length,
        status
      };
    });
  }
  async listRepayments(opts) {
    const timezone = opts.timezone || "Asia/Yangon";
    const [repayments, expenses] = await Promise.all([this.getAllRepayments(), this.getAllExpenses()]);
    const expMap = new Map(expenses.map((e) => [e.id, e]));
    const searchLower = (opts.search ?? "").trim().toLowerCase();
    let enriched = repayments.map((r) => {
      const exp = expMap.get(r.expense_id);
      return {
        ...r,
        expense_description: exp?.description ?? "",
        expense_created_at: exp?.created_at ?? ""
      };
    });
    enriched = enriched.filter((row) => {
      if (opts.currency === "MMK" && row.amount_mmk <= 0) return false;
      if (opts.currency === "THB" && row.amount_thb <= 0) return false;
      const d = getDateStringInTimezone(row.created_at, timezone);
      if (opts.startDate && d < opts.startDate) return false;
      if (opts.endDate && d > opts.endDate) return false;
      if (searchLower) {
        const hay = `${row.expense_description} ${row.note} ${row.amount_mmk} ${row.amount_thb}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
    const sortDir = opts.sortDir === "asc" ? 1 : -1;
    const sortBy = opts.sortBy ?? "created_at";
    enriched = enriched.sort((a, b) => {
      if (sortBy === "amount_mmk") return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === "amount_thb") return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === "expense_description") {
        return (a.expense_description ?? "").localeCompare(b.expense_description ?? "") * sortDir;
      }
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });
    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = enriched.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages };
  }
  async createRepayment(input) {
    if (this.supabase) {
      const { data: exp } = await this.supabase.from("expenses").select("*").eq("id", input.expense_id).single();
      const { data: existingReps } = await this.supabase.from("advance_repayments").select("id, amount_mmk, amount_thb").eq("expense_id", input.expense_id);
      const check = validateRepaymentLimits({
        expense: exp ? { ...exp, amount_mmk: Number(exp.amount_mmk), amount_thb: Number(exp.amount_thb) } : null,
        existingRepayments: (existingReps ?? []).map((r) => ({
          id: r.id,
          amount_mmk: Number(r.amount_mmk),
          amount_thb: Number(r.amount_thb)
        })),
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === "EXCEEDS_MMK" ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).` : check.reason === "EXCEEDS_THB" ? `THB repayment exceeds outstanding amount (${check.remainingThb}).` : "Invalid repayment request.",
          400,
          check.reason ?? "REPAYMENT_INVALID"
        );
      }
      const { data, error } = await this.supabase.from("advance_repayments").insert({
        expense_id: input.expense_id,
        amount_mmk: input.amount_mmk,
        amount_thb: input.amount_thb,
        note: input.note
      }).select("*").single();
      if (error) throw new DomainError(error.message, 400, "REPAYMENT_REJECTED");
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const tx = this.sqlite.transaction(() => {
      const exp = this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(input.expense_id);
      const existingReps = this.sqlite.prepare("SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?").all(input.expense_id);
      const check = validateRepaymentLimits({
        expense: exp ?? null,
        existingRepayments: existingReps,
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === "EXCEEDS_MMK" ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).` : check.reason === "EXCEEDS_THB" ? `THB repayment exceeds outstanding amount (${check.remainingThb}).` : "Invalid repayment request.",
          check.reason === "NOT_FOUND" ? 404 : 400,
          check.reason ?? "REPAYMENT_INVALID"
        );
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const id = crypto.randomUUID();
      this.sqlite.prepare(
        "INSERT INTO advance_repayments (id, expense_id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).run(id, input.expense_id, input.amount_mmk, input.amount_thb, input.note, now, now);
      return this.sqlite.prepare("SELECT * FROM advance_repayments WHERE id = ?").get(id);
    });
    return tx();
  }
  async updateRepayment(id, input) {
    if (this.supabase) {
      const { data: current } = await this.supabase.from("advance_repayments").select("*").eq("id", id).single();
      if (!current) throw new DomainError("Repayment record not found.", 404, "NOT_FOUND");
      const { data: exp } = await this.supabase.from("expenses").select("*").eq("id", current.expense_id).single();
      const { data: existingReps } = await this.supabase.from("advance_repayments").select("id, amount_mmk, amount_thb").eq("expense_id", current.expense_id);
      const check = validateRepaymentLimits({
        expense: exp ? { ...exp, amount_mmk: Number(exp.amount_mmk), amount_thb: Number(exp.amount_thb) } : null,
        existingRepayments: (existingReps ?? []).map((r) => ({
          id: r.id,
          amount_mmk: Number(r.amount_mmk),
          amount_thb: Number(r.amount_thb)
        })),
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
        excludeRepaymentId: id
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === "EXCEEDS_MMK" ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).` : check.reason === "EXCEEDS_THB" ? `THB repayment exceeds outstanding amount (${check.remainingThb}).` : "Invalid repayment update.",
          400,
          check.reason ?? "REPAYMENT_INVALID"
        );
      }
      const { data, error } = await this.supabase.from("advance_repayments").update({ amount_mmk: input.amount_mmk, amount_thb: input.amount_thb, note: input.note }).eq("id", id).select("*").single();
      if (error) throw new DomainError(error.message, 400, "DB_ERROR");
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }
    const tx = this.sqlite.transaction(() => {
      const current = this.sqlite.prepare("SELECT * FROM advance_repayments WHERE id = ?").get(id);
      if (!current) throw new DomainError("Repayment record not found.", 404, "NOT_FOUND");
      const exp = this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(current.expense_id);
      const existingReps = this.sqlite.prepare("SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?").all(current.expense_id);
      const check = validateRepaymentLimits({
        expense: exp ?? null,
        existingRepayments: existingReps,
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
        excludeRepaymentId: id
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === "EXCEEDS_MMK" ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).` : check.reason === "EXCEEDS_THB" ? `THB repayment exceeds outstanding amount (${check.remainingThb}).` : "Invalid repayment update.",
          400,
          check.reason ?? "REPAYMENT_INVALID"
        );
      }
      this.sqlite.prepare("UPDATE advance_repayments SET amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?").run(input.amount_mmk, input.amount_thb, input.note, (/* @__PURE__ */ new Date()).toISOString(), id);
      return this.sqlite.prepare("SELECT * FROM advance_repayments WHERE id = ?").get(id);
    });
    return tx();
  }
  async deleteRepayment(id) {
    if (this.supabase) {
      const { error, count } = await this.supabase.from("advance_repayments").delete({ count: "exact" }).eq("id", id);
      if (error) throw new DomainError(error.message, 400, "DB_ERROR");
      if (!count) throw new DomainError("Repayment record not found.", 404, "NOT_FOUND");
      return;
    }
    const res = this.sqlite.prepare("DELETE FROM advance_repayments WHERE id = ?").run(id);
    if (res.changes === 0) throw new DomainError("Repayment record not found.", 404, "NOT_FOUND");
  }
  async listAuditLogs(opts) {
    const timezone = opts.timezone || "Asia/Yangon";
    const all = await this.getAllAuditLogs();
    const searchLower = (opts.search ?? "").trim().toLowerCase();
    const filtered = all.filter((row) => {
      if (opts.tableName && opts.tableName !== "all" && row.table_name !== opts.tableName) return false;
      if (opts.action && opts.action !== "all" && row.action !== opts.action) return false;
      const d = getDateStringInTimezone(row.created_at, timezone);
      if (opts.startDate && d < opts.startDate) return false;
      if (opts.endDate && d > opts.endDate) return false;
      if (searchLower) {
        const hay = `${row.table_name} ${row.action} ${row.record_id} ${JSON.stringify(row.old_data)} ${JSON.stringify(row.new_data)}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages };
  }
  async exportBackup() {
    const [incomes, expenses, advance_repayments, audit_logs] = await Promise.all([
      this.getAllIncomes(),
      this.getAllExpenses(),
      this.getAllRepayments(),
      this.getAllAuditLogs()
    ]);
    return {
      version: "1.0.0",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      source: this.dbMode,
      data: {
        incomes,
        expenses,
        advance_repayments,
        audit_logs
      }
    };
  }
  async restoreBackup(payload) {
    if (!payload || !payload.data || !Array.isArray(payload.data.incomes) || !Array.isArray(payload.data.expenses) || !Array.isArray(payload.data.advance_repayments)) {
      throw new DomainError("Invalid backup file format.", 400, "INVALID_BACKUP");
    }
    for (const inc of payload.data.incomes) {
      if (!inc.id || toMinorUnits(inc.amount_mmk) <= 0 && toMinorUnits(inc.amount_thb) <= 0) {
        throw new DomainError("Backup contains invalid income record.", 400, "INVALID_BACKUP_INCOME");
      }
    }
    for (const exp of payload.data.expenses) {
      if (!exp.id || !["personal", "business", "advance"].includes(exp.category) || !String(exp.description ?? "").trim() || toMinorUnits(exp.amount_mmk) <= 0 && toMinorUnits(exp.amount_thb) <= 0) {
        throw new DomainError("Backup contains invalid expense record.", 400, "INVALID_BACKUP_EXPENSE");
      }
    }
    for (const rep of payload.data.advance_repayments) {
      if (!rep.id || !rep.expense_id || toMinorUnits(rep.amount_mmk) <= 0 && toMinorUnits(rep.amount_thb) <= 0) {
        throw new DomainError("Backup contains invalid repayment record.", 400, "INVALID_BACKUP_REPAYMENT");
      }
    }
    const totalAttempted = payload.data.incomes.length + payload.data.expenses.length + payload.data.advance_repayments.length;
    if (this.supabase) {
      const { data, error } = await this.supabase.rpc("restore_ledger_backup", {
        p_incomes: payload.data.incomes,
        p_expenses: payload.data.expenses,
        p_repayments: payload.data.advance_repayments
      });
      if (error) throw new DomainError(error.message, 400, "RESTORE_FAILED");
      const incomesAdded = Number(data?.incomesAdded ?? 0);
      const expensesAdded = Number(data?.expensesAdded ?? 0);
      const repaymentsAdded = Number(data?.repaymentsAdded ?? 0);
      return {
        incomesAdded,
        expensesAdded,
        repaymentsAdded,
        skippedDuplicates: Math.max(0, totalAttempted - (incomesAdded + expensesAdded + repaymentsAdded))
      };
    }
    const tx = this.sqlite.transaction(() => {
      let incomesAdded = 0;
      let expensesAdded = 0;
      let repaymentsAdded = 0;
      const insIncome = this.sqlite.prepare(
        "INSERT OR IGNORE INTO incomes (id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const inc of payload.data.incomes) {
        const res = insIncome.run(
          inc.id,
          fromMinorUnits(toMinorUnits(inc.amount_mmk)),
          fromMinorUnits(toMinorUnits(inc.amount_thb)),
          String(inc.note ?? ""),
          inc.created_at || (/* @__PURE__ */ new Date()).toISOString(),
          inc.updated_at || inc.created_at || (/* @__PURE__ */ new Date()).toISOString()
        );
        incomesAdded += res.changes;
      }
      const insExpense = this.sqlite.prepare(
        "INSERT OR IGNORE INTO expenses (id, category, description, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const exp of payload.data.expenses) {
        const res = insExpense.run(
          exp.id,
          exp.category,
          String(exp.description).trim(),
          fromMinorUnits(toMinorUnits(exp.amount_mmk)),
          fromMinorUnits(toMinorUnits(exp.amount_thb)),
          String(exp.note ?? ""),
          exp.created_at || (/* @__PURE__ */ new Date()).toISOString(),
          exp.updated_at || exp.created_at || (/* @__PURE__ */ new Date()).toISOString()
        );
        expensesAdded += res.changes;
      }
      const insRep = this.sqlite.prepare(
        "INSERT OR IGNORE INTO advance_repayments (id, expense_id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      );
      for (const rep of payload.data.advance_repayments) {
        const existingRep = this.sqlite.prepare("SELECT id FROM advance_repayments WHERE id = ?").get(rep.id);
        if (existingRep) continue;
        const exp = this.sqlite.prepare("SELECT * FROM expenses WHERE id = ?").get(rep.expense_id);
        const currentReps = this.sqlite.prepare("SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?").all(rep.expense_id);
        const check = validateRepaymentLimits({
          expense: exp ?? null,
          existingRepayments: currentReps,
          newAmountMmk: Number(rep.amount_mmk),
          newAmountThb: Number(rep.amount_thb)
        });
        if (!check.allowed) {
          throw new DomainError("Backup repayment violates advance limit.", 400, "INVALID_BACKUP_REPAYMENT");
        }
        const res = insRep.run(
          rep.id,
          rep.expense_id,
          fromMinorUnits(toMinorUnits(rep.amount_mmk)),
          fromMinorUnits(toMinorUnits(rep.amount_thb)),
          String(rep.note ?? ""),
          rep.created_at || (/* @__PURE__ */ new Date()).toISOString(),
          rep.updated_at || rep.created_at || (/* @__PURE__ */ new Date()).toISOString()
        );
        repaymentsAdded += res.changes;
      }
      return {
        incomesAdded,
        expensesAdded,
        repaymentsAdded,
        skippedDuplicates: Math.max(0, totalAttempted - (incomesAdded + expensesAdded + repaymentsAdded))
      };
    });
    return tx();
  }
};
var db = new LedgerDatabaseService();

// server/services/security.ts
import crypto2 from "node:crypto";
var EPHEMERAL_SESSION_SECRET = crypto2.randomBytes(32).toString("hex");
var TOKEN_TTL_MS = 8 * 60 * 60 * 1e3;
function getSessionSecret() {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return crypto2.createHash("sha256").update(`daily-expense-session:${serviceKey}`).digest("hex");
  }
  return EPHEMERAL_SESSION_SECRET;
}
function isValidPinFormat(pin) {
  return typeof pin === "string" && /^\d{4,8}$/.test(pin);
}
function hashPin(pin, existingSalt) {
  const salt = existingSalt ?? crypto2.randomBytes(16).toString("hex");
  const derived = crypto2.scryptSync(pin, salt, 64).toString("hex");
  return { hash: derived, salt };
}
function verifyPinHash(pin, storedHash, storedSalt) {
  if (!isValidPinFormat(pin) || !storedHash || !storedSalt) return false;
  try {
    const derivedBuf = crypto2.scryptSync(pin, storedSalt, 64);
    const storedBuf = Buffer.from(storedHash, "hex");
    if (derivedBuf.length !== storedBuf.length) return false;
    return crypto2.timingSafeEqual(derivedBuf, storedBuf);
  } catch {
    return false;
  }
}
function verifyPlainPinConstantTime(inputPin, targetPin) {
  if (!isValidPinFormat(inputPin)) return false;
  const a = Buffer.from(inputPin, "utf8");
  const b = Buffer.from(targetPin, "utf8");
  if (a.length !== b.length) return false;
  return crypto2.timingSafeEqual(a, b);
}
function createSessionToken(tokenVersion) {
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;
  const payload = {
    sub: "owner",
    ver: tokenVersion,
    iat: now,
    exp: expiresAt,
    jti: crypto2.randomUUID()
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto2.createHmac("sha256", getSessionSecret()).update(encodedPayload).digest("base64url");
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt
  };
}
function verifySessionToken(token, expectedVersion) {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encodedPayload, sig] = parts;
    const expectedSig = crypto2.createHmac("sha256", getSessionSecret()).update(encodedPayload).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expBuf.length || !crypto2.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    if (payload.sub !== "owner") return null;
    if (typeof payload.exp !== "number" || Date.now() > payload.exp) return null;
    if (payload.ver !== expectedVersion) return null;
    return payload;
  } catch {
    return null;
  }
}
var MAX_ATTEMPTS = 5;
var WINDOW_MS = 15 * 60 * 1e3;
var LOCKOUT_MS = 15 * 60 * 1e3;
var attemptsByIp = /* @__PURE__ */ new Map();
function checkPinRateLimit(clientKey) {
  const now = Date.now();
  const record = attemptsByIp.get(clientKey);
  if (!record) return { allowed: true, retryAfterSeconds: 0 };
  if (record.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1e3)
    };
  }
  if (now - record.firstAttemptAt > WINDOW_MS) {
    attemptsByIp.delete(clientKey);
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}
function recordPinFailure(clientKey) {
  const now = Date.now();
  let record = attemptsByIp.get(clientKey);
  if (!record || now - record.firstAttemptAt > WINDOW_MS) {
    record = { failures: 1, firstAttemptAt: now, lockedUntil: 0 };
    attemptsByIp.set(clientKey, record);
    return { locked: false, remainingAttempts: MAX_ATTEMPTS - 1, retryAfterSeconds: 0 };
  }
  record.failures += 1;
  if (record.failures >= MAX_ATTEMPTS) {
    record.lockedUntil = now + LOCKOUT_MS;
    attemptsByIp.set(clientKey, record);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(LOCKOUT_MS / 1e3)
    };
  }
  attemptsByIp.set(clientKey, record);
  return {
    locked: false,
    remainingAttempts: MAX_ATTEMPTS - record.failures,
    retryAfterSeconds: 0
  };
}
function clearPinFailures(clientKey) {
  attemptsByIp.delete(clientKey);
}
function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function sanitizeText(value, maxLength = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

// server/middleware/auth.ts
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
      return;
    }
    const token = authHeader.slice("Bearer ".length).trim();
    const security = await db.getAppSecurity();
    const payload = verifySessionToken(token, security.token_version);
    if (!payload) {
      res.status(401).json({ error: "Session expired or invalid.", code: "SESSION_EXPIRED" });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}
function securityHeaders(_req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  next();
}

// server/routes/auth.ts
var authRouter = Router();
function getClientKey(req) {
  const fwd = req.headers["x-forwarded-for"];
  const firstFwd = Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0]?.trim();
  return firstFwd || req.ip || "unknown";
}
function getEnvPin() {
  const raw = process.env.APP_PIN?.trim();
  return raw && raw.length > 0 ? raw : null;
}
authRouter.get("/status", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const envPin = getEnvPin();
    const pinConfigured = Boolean(envPin || security.pin_hash);
    let authenticated = false;
    let expiresAt;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice("Bearer ".length).trim();
      const payload = verifySessionToken(token, security.token_version);
      if (payload) {
        authenticated = true;
        expiresAt = payload.exp;
      }
    }
    const pinLength = envPin ? envPin.length : security.preferences?.pinLength ?? void 0;
    res.json({
      pinConfigured,
      pinLength,
      envPinActive: Boolean(envPin),
      authenticated,
      dbMode: db.dbMode,
      expiresAt,
      language: security.preferences.language
    });
  } catch (err) {
    next(err);
  }
});
authRouter.post("/setup-pin", async (req, res, next) => {
  try {
    const envPin = getEnvPin();
    if (envPin) {
      res.status(409).json({ error: "PIN is managed by server environment configuration.", code: "ENV_PIN_ACTIVE" });
      return;
    }
    const { pin, confirmPin } = req.body ?? {};
    if (!isValidPinFormat(pin)) {
      res.status(400).json({ error: "PIN must be 4 to 8 numeric digits.", code: "INVALID_PIN_FORMAT" });
      return;
    }
    if (pin !== confirmPin) {
      res.status(400).json({ error: "PIN confirmation does not match.", code: "PIN_MISMATCH" });
      return;
    }
    const { hash, salt } = hashPin(pin);
    const tokenVersion = await db.setInitialPinIfUnset(hash, salt, pin.length);
    const session = createSessionToken(tokenVersion);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt
    });
  } catch (err) {
    next(err);
  }
});
authRouter.post("/verify", async (req, res, next) => {
  try {
    const clientKey = getClientKey(req);
    const limit = checkPinRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: "Too many failed attempts. Please wait before trying again.",
        code: "RATE_LIMITED",
        retryAfterSeconds: limit.retryAfterSeconds
      });
      return;
    }
    const { pin } = req.body ?? {};
    if (!isValidPinFormat(pin)) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: "Invalid PIN.",
        code: failure.locked ? "RATE_LIMITED" : "INVALID_PIN",
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds
      });
      return;
    }
    const security = await db.getAppSecurity();
    const envPin = getEnvPin();
    let valid = false;
    if (envPin) {
      valid = verifyPlainPinConstantTime(pin, envPin);
    } else if (security.pin_hash && security.pin_salt) {
      valid = verifyPinHash(pin, security.pin_hash, security.pin_salt);
    } else {
      res.status(400).json({ error: "PIN has not been set up yet.", code: "PIN_NOT_CONFIGURED" });
      return;
    }
    if (!valid) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: failure.locked ? "Too many failed attempts. Account temporarily locked." : "Incorrect PIN.",
        code: failure.locked ? "RATE_LIMITED" : "INVALID_PIN",
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds
      });
      return;
    }
    clearPinFailures(clientKey);
    if (!envPin && !security.preferences?.pinLength) {
      await db.updatePreferences({ pinLength: pin.length }).catch(() => {
      });
    }
    const session = createSessionToken(security.token_version);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt
    });
  } catch (err) {
    next(err);
  }
});
authRouter.post("/logout", requireAuth, async (_req, res, next) => {
  try {
    await db.bumpTokenVersion();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
authRouter.post("/change-pin", requireAuth, async (req, res, next) => {
  try {
    const envPin = getEnvPin();
    if (envPin) {
      res.status(409).json({ error: "PIN is managed by APP_PIN environment variable.", code: "ENV_PIN_ACTIVE" });
      return;
    }
    const clientKey = `change:${getClientKey(req)}`;
    const limit = checkPinRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: "Too many failed attempts. Please wait before trying again.",
        code: "RATE_LIMITED",
        retryAfterSeconds: limit.retryAfterSeconds
      });
      return;
    }
    const { currentPin, newPin, confirmPin } = req.body ?? {};
    if (!isValidPinFormat(currentPin) || !isValidPinFormat(newPin)) {
      res.status(400).json({ error: "PIN must be 4 to 8 numeric digits.", code: "INVALID_PIN_FORMAT" });
      return;
    }
    if (newPin !== confirmPin) {
      res.status(400).json({ error: "New PIN confirmation does not match.", code: "PIN_MISMATCH" });
      return;
    }
    const security = await db.getAppSecurity();
    if (!security.pin_hash || !security.pin_salt) {
      res.status(400).json({ error: "PIN not configured.", code: "PIN_NOT_CONFIGURED" });
      return;
    }
    const matches = verifyPinHash(currentPin, security.pin_hash, security.pin_salt);
    if (!matches) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: "Current PIN is incorrect.",
        code: failure.locked ? "RATE_LIMITED" : "INVALID_PIN",
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds
      });
      return;
    }
    clearPinFailures(clientKey);
    const { hash, salt } = hashPin(newPin);
    const nextVersion = await db.updatePinAndBumpVersion(hash, salt, newPin.length);
    const session = createSessionToken(nextVersion);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt
    });
  } catch (err) {
    next(err);
  }
});

// server/routes/ledger.ts
import { Router as Router2 } from "express";
var ledgerRouter = Router2();
ledgerRouter.use(requireAuth);
function parseQueryCurrency(val) {
  return val === "MMK" || val === "THB" ? val : "all";
}
function parseQuerySortDir(val) {
  return val === "asc" ? "asc" : "desc";
}
ledgerRouter.get("/dashboard", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const timezone = String(req.query.timezone || security.preferences.timezone || "Asia/Yangon");
    const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : getYearMonthInTimezone((/* @__PURE__ */ new Date()).toISOString(), timezone);
    const [incomes, expenses, repayments] = await Promise.all([
      db.getAllIncomes(),
      db.getAllExpenses(),
      db.getAllRepayments()
    ]);
    const summary = computeDashboardSummary({
      incomes,
      expenses,
      repayments,
      month,
      timezone
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/incomes", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const result = await db.listIncomes({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/incomes/export", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const result = await db.listIncomes({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      page: 1,
      pageSize: 1e5,
      timezone: security.preferences.timezone
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.post("/incomes", async (req, res, next) => {
  try {
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const note = sanitizeText(req.body?.note, 500);
    const created = await db.createIncome({
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.put("/incomes/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid income ID.", 400, "INVALID_ID");
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const note = sanitizeText(req.body?.note, 500);
    const updated = await db.updateIncome(req.params.id, {
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.delete("/incomes/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid income ID.", 400, "INVALID_ID");
    }
    await db.deleteIncome(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/expenses", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const cat = req.query.category;
    const category = cat === "personal" || cat === "business" || cat === "advance" ? cat : "all";
    const result = await db.listExpenses({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      category,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/expenses/export", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const cat = req.query.category;
    const category = cat === "personal" || cat === "business" || cat === "advance" ? cat : "all";
    const result = await db.listExpenses({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      category,
      page: 1,
      pageSize: 1e5,
      timezone: security.preferences.timezone
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.post("/expenses", async (req, res, next) => {
  try {
    const category = req.body?.category;
    const description = sanitizeText(req.body?.description, 300);
    const note = sanitizeText(req.body?.note, 500);
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const created = await db.createExpense({
      category,
      description,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.put("/expenses/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid expense ID.", 400, "INVALID_ID");
    }
    const category = req.body?.category;
    const description = sanitizeText(req.body?.description, 300);
    const note = sanitizeText(req.body?.note, 500);
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const updated = await db.updateExpense(req.params.id, {
      category,
      description,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.delete("/expenses/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid expense ID.", 400, "INVALID_ID");
    }
    await db.deleteExpense(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/advances", async (_req, res, next) => {
  try {
    const advances = await db.getAdvancesSummary();
    res.json(advances);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/repayments", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const result = await db.listRepayments({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/repayments/export", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const result = await db.listRepayments({
      search: typeof req.query.search === "string" ? req.query.search : "",
      sortBy: typeof req.query.sortBy === "string" ? req.query.sortBy : "created_at",
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      currency: parseQueryCurrency(req.query.currency),
      page: 1,
      pageSize: 1e5,
      timezone: security.preferences.timezone
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.post("/repayments", async (req, res, next) => {
  try {
    const expenseId = req.body?.expense_id;
    if (!isUuid(expenseId)) {
      throw new DomainError("Please select a valid advance record.", 400, "INVALID_ID");
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const note = sanitizeText(req.body?.note, 500);
    const created = await db.createRepayment({
      expense_id: expenseId,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.put("/repayments/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid repayment ID.", 400, "INVALID_ID");
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError("Invalid numeric amount format.", 400, "INVALID_AMOUNT");
    }
    const note = sanitizeText(req.body?.note, 500);
    const updated = await db.updateRepayment(req.params.id, {
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.delete("/repayments/:id", async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError("Invalid repayment ID.", 400, "INVALID_ID");
    }
    await db.deleteRepayment(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/reports", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const timezone = String(req.query.timezone || security.preferences.timezone || "Asia/Yangon");
    const mode = req.query.mode === "range" ? "range" : "month";
    const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : getYearMonthInTimezone((/* @__PURE__ */ new Date()).toISOString(), timezone);
    const startDate = typeof req.query.startDate === "string" ? req.query.startDate : void 0;
    const endDate = typeof req.query.endDate === "string" ? req.query.endDate : void 0;
    const [incomes, expenses, repayments] = await Promise.all([
      db.getAllIncomes(),
      db.getAllExpenses(),
      db.getAllRepayments()
    ]);
    const report = computeReportSummary({
      incomes,
      expenses,
      repayments,
      mode,
      month,
      startDate,
      endDate,
      timezone
    });
    res.json(report);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/audit-logs", async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const t = req.query.tableName;
    const tableName = t === "incomes" || t === "expenses" || t === "advance_repayments" ? t : "all";
    const a = req.query.action;
    const action = a === "INSERT" || a === "UPDATE" || a === "DELETE" ? a : "all";
    const result = await db.listAuditLogs({
      search: typeof req.query.search === "string" ? req.query.search : "",
      tableName,
      action,
      startDate: typeof req.query.startDate === "string" ? req.query.startDate : void 0,
      endDate: typeof req.query.endDate === "string" ? req.query.endDate : void 0,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/settings", async (_req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    res.json({
      preferences: security.preferences,
      dbMode: db.dbMode,
      envPinActive: Boolean(process.env.APP_PIN?.trim())
    });
  } catch (err) {
    next(err);
  }
});
ledgerRouter.put("/settings", async (req, res, next) => {
  try {
    const partial = req.body ?? {};
    const updated = await db.updatePreferences(partial);
    res.json({ preferences: updated });
  } catch (err) {
    next(err);
  }
});
ledgerRouter.get("/backup", async (_req, res, next) => {
  try {
    const backup = await db.exportBackup();
    res.json(backup);
  } catch (err) {
    next(err);
  }
});
ledgerRouter.post("/restore", async (req, res, next) => {
  try {
    const payload = req.body;
    const result = await db.restoreBackup(payload);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// server/app.ts
function createApiApp(options = {}) {
  const app2 = express();
  app2.set("trust proxy", 1);
  app2.use(options.mountRootApi ? "/" : "/api", securityHeaders);
  app2.use(express.json({ limit: "10mb" }));
  const healthPaths = options.mountRootApi ? ["/api/health", "/health"] : ["/api/health"];
  const authPaths = options.mountRootApi ? ["/api/auth", "/auth"] : ["/api/auth"];
  const ledgerPaths = options.mountRootApi ? ["/api", "/"] : ["/api"];
  app2.get(healthPaths, (_req, res) => {
    res.json({ status: "ok" });
  });
  app2.use(authPaths, authRouter);
  app2.use(ledgerPaths, ledgerRouter);
  app2.use(options.mountRootApi ? "/" : "/api", (err, _req, res, _next) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    const message = err instanceof Error ? err.message : "Internal server error.";
    console.error("[API Error]", err);
    res.status(500).json({ error: message, code: "INTERNAL_ERROR" });
  });
  return app2;
}

// server/vercel-entry.ts
var app = createApiApp({ mountRootApi: true });
function handler(req, res) {
  if (req.url) {
    const parsed = new URL(req.url, "http://localhost");
    const pathParam = parsed.searchParams.get("__path");
    if (pathParam !== null) {
      parsed.searchParams.delete("__path");
      const cleaned = pathParam.replace(/^\/+/, "");
      const qs = parsed.searchParams.toString();
      req.url = `/api/${cleaned}${qs ? `?${qs}` : ""}`;
    }
  }
  return app(req, res);
}
export {
  handler as default
};
