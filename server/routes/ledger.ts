import { Router, type Response } from 'express';
import { db, DomainError, type AppSecurityRow } from '../services/db.ts';
import {
  computeDashboardSummary,
  computeReportSummary,
  getYearMonthInTimezone,
  parseValidatedAmount,
} from '../services/money.ts';
import { isUuid, sanitizeText } from '../services/security.ts';
import { requireAuth } from '../middleware/auth.ts';
import type {
  BackupPayload,
  CurrencyFilter,
  ExpenseCategory,
  SortDirection,
  UserPreferences,
} from '../../src/types/index.ts';

export const ledgerRouter = Router();

ledgerRouter.use(requireAuth);

function parseQueryCurrency(val: unknown): CurrencyFilter {
  return val === 'MMK' || val === 'THB' ? val : 'all';
}

function parseQuerySortDir(val: unknown): SortDirection {
  return val === 'asc' ? 'asc' : 'desc';
}

async function getSecurityFromRes(res: Response): Promise<AppSecurityRow> {
  return (res.locals.appSecurity as AppSecurityRow | undefined) ?? db.getAppSecurity();
}

// Dashboard
ledgerRouter.get('/dashboard', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const timezone = String(req.query.timezone || security.preferences.timezone || 'Asia/Yangon');
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : getYearMonthInTimezone(new Date().toISOString(), timezone);

    const [incomes, expenses, repayments] = await Promise.all([
      db.getAllIncomes(),
      db.getAllExpenses(),
      db.getAllRepayments(),
    ]);

    const summary = computeDashboardSummary({
      incomes,
      expenses,
      repayments,
      month,
      timezone,
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

// Incomes CRUD
ledgerRouter.get('/incomes', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const result = await db.listIncomes({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/incomes/export', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const result = await db.listIncomes({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      page: 1,
      pageSize: 100000,
      timezone: security.preferences.timezone,
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/incomes', async (req, res, next) => {
  try {
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const note = sanitizeText(req.body?.note, 500);
    const created = await db.createIncome({
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.put('/incomes/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid income ID.', 400, 'INVALID_ID');
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const note = sanitizeText(req.body?.note, 500);
    const updated = await db.updateIncome(req.params.id, {
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.delete('/incomes/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid income ID.', 400, 'INVALID_ID');
    }
    await db.deleteIncome(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Expenses CRUD
ledgerRouter.get('/expenses', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const cat = req.query.category;
    const category: ExpenseCategory | 'all' =
      cat === 'personal' || cat === 'business' || cat === 'advance' ? cat : 'all';

    const result = await db.listExpenses({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      category,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/expenses/export', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const cat = req.query.category;
    const category: ExpenseCategory | 'all' =
      cat === 'personal' || cat === 'business' || cat === 'advance' ? cat : 'all';

    const result = await db.listExpenses({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      category,
      page: 1,
      pageSize: 100000,
      timezone: security.preferences.timezone,
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/expenses', async (req, res, next) => {
  try {
    const category = req.body?.category as ExpenseCategory;
    const description = sanitizeText(req.body?.description, 300);
    const note = sanitizeText(req.body?.note, 500);
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const created = await db.createExpense({
      category,
      description,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.put('/expenses/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid expense ID.', 400, 'INVALID_ID');
    }
    const category = req.body?.category as ExpenseCategory;
    const description = sanitizeText(req.body?.description, 300);
    const note = sanitizeText(req.body?.note, 500);
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const updated = await db.updateExpense(req.params.id, {
      category,
      description,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.delete('/expenses/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid expense ID.', 400, 'INVALID_ID');
    }
    await db.deleteExpense(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Advances & Repayments
ledgerRouter.get('/advances', async (_req, res, next) => {
  try {
    const advances = await db.getAdvancesSummary();
    res.json(advances);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/repayments', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const result = await db.listRepayments({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/repayments/export', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const result = await db.listRepayments({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : 'created_at',
      sortDir: parseQuerySortDir(req.query.sortDir),
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      currency: parseQueryCurrency(req.query.currency),
      page: 1,
      pageSize: 100000,
      timezone: security.preferences.timezone,
    });
    res.json(result.items);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/repayments', async (req, res, next) => {
  try {
    const expenseId = req.body?.expense_id;
    if (!isUuid(expenseId)) {
      throw new DomainError('Please select a valid advance record.', 400, 'INVALID_ID');
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const note = sanitizeText(req.body?.note, 500);
    const created = await db.createRepayment({
      expense_id: expenseId,
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.put('/repayments/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid repayment ID.', 400, 'INVALID_ID');
    }
    const mmk = parseValidatedAmount(req.body?.amount_mmk);
    const thb = parseValidatedAmount(req.body?.amount_thb);
    if (!mmk.valid || !thb.valid) {
      throw new DomainError('Invalid numeric amount format.', 400, 'INVALID_AMOUNT');
    }
    const note = sanitizeText(req.body?.note, 500);
    const updated = await db.updateRepayment(req.params.id, {
      amount_mmk: mmk.value,
      amount_thb: thb.value,
      note,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.delete('/repayments/:id', async (req, res, next) => {
  try {
    if (!isUuid(req.params.id)) {
      throw new DomainError('Invalid repayment ID.', 400, 'INVALID_ID');
    }
    await db.deleteRepayment(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Reports
ledgerRouter.get('/reports', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const timezone = String(req.query.timezone || security.preferences.timezone || 'Asia/Yangon');
    const mode = req.query.mode === 'range' ? 'range' : 'month';
    const month =
      typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : getYearMonthInTimezone(new Date().toISOString(), timezone);
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const [incomes, expenses, repayments] = await Promise.all([
      db.getAllIncomes(),
      db.getAllExpenses(),
      db.getAllRepayments(),
    ]);

    const report = computeReportSummary({
      incomes,
      expenses,
      repayments,
      mode,
      month,
      startDate,
      endDate,
      timezone,
    });
    res.json(report);
  } catch (err) {
    next(err);
  }
});

// Audit Logs (Read-only)
ledgerRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    const t = req.query.tableName;
    const tableName = t === 'incomes' || t === 'expenses' || t === 'advance_repayments' ? t : 'all';
    const a = req.query.action;
    const action = a === 'INSERT' || a === 'UPDATE' || a === 'DELETE' ? a : 'all';

    const result = await db.listAuditLogs({
      search: typeof req.query.search === 'string' ? req.query.search : '',
      tableName,
      action,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || security.preferences.defaultPageSize,
      timezone: security.preferences.timezone,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Settings
ledgerRouter.get('/settings', async (_req, res, next) => {
  try {
    const security = await getSecurityFromRes(res);
    res.json({
      preferences: security.preferences,
      dbMode: db.dbMode,
      envPinActive: Boolean(process.env.APP_PIN?.trim()),
    });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.put('/settings', async (req, res, next) => {
  try {
    const partial = (req.body ?? {}) as Partial<UserPreferences>;
    const updated = await db.updatePreferences(partial);
    res.json({ preferences: updated });
  } catch (err) {
    next(err);
  }
});

// Backup & Restore
ledgerRouter.get('/backup', async (_req, res, next) => {
  try {
    const backup = await db.exportBackup();
    res.json(backup);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/restore', async (req, res, next) => {
  try {
    const payload = req.body as BackupPayload;
    const result = await db.restoreBackup(payload);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
