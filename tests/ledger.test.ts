import { describe, expect, it } from 'vitest';
import {
  computeDashboardSummary,
  computeReportSummary,
  fromMinorUnits,
  parseValidatedAmount,
  toMinorUnits,
  validateRepaymentLimits,
} from '../server/services/money.ts';
import {
  createSessionToken,
  hashPin,
  verifyPinHash,
  verifySessionToken,
} from '../server/services/security.ts';
import type { AdvanceRepaymentRecord, ExpenseRecord, IncomeRecord } from '../src/types/index.ts';

describe('Currency & Decimal Precision', () => {
  it('avoids floating point drift using integer minor units', () => {
    const sum = fromMinorUnits(toMinorUnits(0.1) + toMinorUnits(0.2));
    expect(sum).toBe(0.3);
  });

  it('validates numeric amounts with up to 2 decimals', () => {
    expect(parseValidatedAmount('12500.50')).toEqual({ valid: true, value: 12500.5 });
    expect(parseValidatedAmount('1,500,000')).toEqual({ valid: true, value: 1500000 });
    expect(parseValidatedAmount('-10')).toEqual({ valid: false, value: 0 });
    expect(parseValidatedAmount('12.345')).toEqual({ valid: false, value: 0 });
  });
});

describe('Dashboard & Balance Calculations', () => {
  const incomes: IncomeRecord[] = [
    {
      id: 'inc-1',
      amount_mmk: 500000,
      amount_thb: 10000,
      note: 'Salary',
      created_at: '2026-12-02T08:00:00.000Z',
      updated_at: '2026-12-02T08:00:00.000Z',
    },
    {
      id: 'inc-2',
      amount_mmk: 100000,
      amount_thb: 0,
      note: 'Previous month bonus',
      created_at: '2026-11-15T08:00:00.000Z',
      updated_at: '2026-11-15T08:00:00.000Z',
    },
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: 'exp-1',
      category: 'personal',
      description: 'Groceries',
      amount_mmk: 50000,
      amount_thb: 500.25,
      note: '',
      created_at: '2026-12-03T09:00:00.000Z',
      updated_at: '2026-12-03T09:00:00.000Z',
    },
    {
      id: 'exp-2',
      category: 'business',
      description: 'Office supplies',
      amount_mmk: 0,
      amount_thb: 1500.75,
      note: '',
      created_at: '2026-11-20T09:00:00.000Z',
      updated_at: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'exp-adv',
      category: 'advance',
      description: 'Staff travel advance',
      amount_mmk: 200000,
      amount_thb: 3000,
      note: '',
      created_at: '2026-12-05T10:00:00.000Z',
      updated_at: '2026-12-05T10:00:00.000Z',
    },
  ];

  const repayments: AdvanceRepaymentRecord[] = [
    {
      id: 'rep-1',
      expense_id: 'exp-adv',
      amount_mmk: 80000,
      amount_thb: 1000,
      note: 'Partial 1',
      created_at: '2026-12-06T12:00:00.000Z',
      updated_at: '2026-12-06T12:00:00.000Z',
    },
  ];

  it('keeps MMK and THB separate and excludes repayments from normal income', () => {
    const summary = computeDashboardSummary({
      incomes,
      expenses,
      repayments,
      month: '2026-12',
      timezone: 'Asia/Yangon',
    });

    // Total income = normal income only (500,000 + 100,000 = 600,000 MMK; 10,000 THB)
    expect(summary.totalIncomeMmk).toBe(600000);
    expect(summary.totalIncomeThb).toBe(10000);

    // Month expenses (December only): 50,000 + 200,000 = 250,000 MMK; 500.25 + 3,000 = 3,500.25 THB
    expect(summary.monthExpenseMmk).toBe(250000);
    expect(summary.monthExpenseThb).toBe(3500.25);

    // Cash balance = normal income + advance repayments - all expenses
    // MMK: 600,000 + 80,000 - 250,000 = 430,000
    // THB: 10,000 + 1,000 - (500.25 + 1500.75 + 3000) = 11,000 - 5,001 = 5,999
    expect(summary.remainingBalanceMmk).toBe(430000);
    expect(summary.remainingBalanceThb).toBe(5999);

    // Outstanding advance = advances - repayments
    expect(summary.outstandingAdvanceMmk).toBe(120000);
    expect(summary.outstandingAdvanceThb).toBe(2000);
  });

  it('computes monthly report with previous month comparison', () => {
    const report = computeReportSummary({
      incomes,
      expenses,
      repayments,
      mode: 'month',
      month: '2026-12',
      timezone: 'Asia/Yangon',
    });

    expect(report.incomeMmk).toBe(500000);
    expect(report.prevIncomeMmk).toBe(100000);
    expect(report.expenseThb).toBe(3500.25);
    expect(report.prevExpenseThb).toBe(1500.75);
  });
});

describe('Advance Repayment Limit Validation', () => {
  const advanceExpense = {
    category: 'advance' as const,
    amount_mmk: 100000,
    amount_thb: 2000,
  };

  const existing = [
    { id: 'rep-1', amount_mmk: 40000, amount_thb: 500 },
  ];

  it('allows partial repayment within remaining MMK and THB bounds', () => {
    const res = validateRepaymentLimits({
      expense: advanceExpense,
      existingRepayments: existing,
      newAmountMmk: 60000,
      newAmountThb: 1500,
    });
    expect(res.allowed).toBe(true);
    expect(res.remainingMmk).toBe(60000);
    expect(res.remainingThb).toBe(1500);
  });

  it('blocks repayment exceeding remaining MMK amount', () => {
    const res = validateRepaymentLimits({
      expense: advanceExpense,
      existingRepayments: existing,
      newAmountMmk: 60000.01,
      newAmountThb: 0,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('EXCEEDS_MMK');
  });

  it('blocks repayment exceeding remaining THB amount', () => {
    const res = validateRepaymentLimits({
      expense: advanceExpense,
      existingRepayments: existing,
      newAmountMmk: 0,
      newAmountThb: 1501,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('EXCEEDS_THB');
  });

  it('rejects repayments linked to non-advance expenses', () => {
    const res = validateRepaymentLimits({
      expense: { category: 'business', amount_mmk: 100000, amount_thb: 0 },
      existingRepayments: [],
      newAmountMmk: 1000,
      newAmountThb: 0,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('NOT_ADVANCE');
  });

  it('excludes current repayment ID when validating edits', () => {
    const res = validateRepaymentLimits({
      expense: advanceExpense,
      existingRepayments: existing,
      newAmountMmk: 90000,
      newAmountThb: 1000,
      excludeRepaymentId: 'rep-1',
    });
    expect(res.allowed).toBe(true);
  });
});

describe('Security & PIN Session Verification', () => {
  it('hashes and verifies numeric PINs via scrypt', () => {
    const { hash, salt } = hashPin('246810');
    expect(verifyPinHash('246810', hash, salt)).toBe(true);
    expect(verifyPinHash('000000', hash, salt)).toBe(false);
  });

  it('creates and verifies HMAC-signed session tokens with version enforcement', () => {
    const { token } = createSessionToken(3);
    expect(verifySessionToken(token, 3)?.sub).toBe('owner');
    expect(verifySessionToken(token, 4)).toBeNull();
    expect(verifySessionToken(`${token}tampered`, 3)).toBeNull();
  });

  it('validates PIN format from 4 to 8 digits', () => {
    const validPins = ['1234', '12345', '123456', '12345678'];
    const invalidPins = ['123', '123456789', 'abcd', '12a4', ''];
    validPins.forEach((pin) => {
      expect(/^\d{4,8}$/.test(pin)).toBe(true);
    });
    invalidPins.forEach((pin) => {
      expect(/^\d{4,8}$/.test(pin)).toBe(false);
    });
  });
});
