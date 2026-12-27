import type {
  AdvanceRepaymentRecord,
  AdvanceSummaryItem,
  AuditLogRecord,
  AuthStatusResponse,
  BackupPayload,
  CurrencyFilter,
  DashboardSummary,
  ExpenseCategory,
  ExpenseRecord,
  IncomeRecord,
  PaginatedResponse,
  ReportSummary,
  SortDirection,
  UserPreferences,
} from '../types/index.ts';

// Store session token strictly in JS memory (never in localStorage/sessionStorage)
let memoryToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function setUnauthorizedHandler(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  status: number;
  code: string;
  retryAfterSeconds?: number;
  remainingAttempts?: number;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    extras?: { retryAfterSeconds?: number; remainingAttempts?: number }
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = extras?.retryAfterSeconds;
    this.remainingAttempts = extras?.remainingAttempts;
  }
}

async function request<T>(path: string, options: RequestInit = {}, skipAuthHandler = false): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ApiError(
        response.ok
          ? 'Invalid server response format.'
          : `Server error (${response.status}). API route may be unavailable.`,
        response.status || 502,
        'INVALID_JSON_RESPONSE'
      );
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !skipAuthHandler && onUnauthorizedCallback) {
      memoryToken = null;
      onUnauthorizedCallback();
    }
    throw new ApiError(
      typeof data.error === 'string' ? data.error : 'Request failed.',
      response.status,
      typeof data.code === 'string' ? data.code : 'API_ERROR',
      {
        retryAfterSeconds: typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : undefined,
        remainingAttempts: typeof data.remainingAttempts === 'number' ? data.remainingAttempts : undefined,
      }
    );
  }

  return data as T;
}

export const api = {
  // Auth
  getAuthStatus: () => request<AuthStatusResponse & { language?: 'my' | 'en' }>('/auth/status', {}, true),
  setupPin: (pin: string, confirmPin: string) =>
    request<{ token: string; expiresAt: number }>(
      '/auth/setup-pin',
      { method: 'POST', body: JSON.stringify({ pin, confirmPin }) },
      true
    ),
  verifyPin: (pin: string) =>
    request<{ token: string; expiresAt: number }>(
      '/auth/verify',
      { method: 'POST', body: JSON.stringify({ pin }) },
      true
    ),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }, true),
  changePin: (currentPin: string, newPin: string, confirmPin: string) =>
    request<{ token: string; expiresAt: number }>('/auth/change-pin', {
      method: 'POST',
      body: JSON.stringify({ currentPin, newPin, confirmPin }),
    }),

  // Dashboard
  getDashboard: (month: string, timezone: string) =>
    request<DashboardSummary>(
      `/dashboard?month=${encodeURIComponent(month)}&timezone=${encodeURIComponent(timezone)}`
    ),

  // Incomes
  listIncomes: (params: {
    search?: string;
    sortBy?: string;
    sortDir?: SortDirection;
    startDate?: string;
    endDate?: string;
    currency?: CurrencyFilter;
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') q.set(k, String(v));
    });
    return request<PaginatedResponse<IncomeRecord>>(`/incomes?${q.toString()}`);
  },
  exportIncomes: (params: Record<string, string>) => {
    const q = new URLSearchParams(params);
    return request<IncomeRecord[]>(`/incomes/export?${q.toString()}`);
  },
  createIncome: (body: { amount_mmk: number; amount_thb: number; note: string }) =>
    request<IncomeRecord>('/incomes', { method: 'POST', body: JSON.stringify(body) }),
  updateIncome: (id: string, body: { amount_mmk: number; amount_thb: number; note: string }) =>
    request<IncomeRecord>(`/incomes/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteIncome: (id: string) => request<{ ok: boolean }>(`/incomes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Expenses
  listExpenses: (params: {
    search?: string;
    sortBy?: string;
    sortDir?: SortDirection;
    startDate?: string;
    endDate?: string;
    currency?: CurrencyFilter;
    category?: ExpenseCategory | 'all';
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') q.set(k, String(v));
    });
    return request<PaginatedResponse<ExpenseRecord>>(`/expenses?${q.toString()}`);
  },
  exportExpenses: (params: Record<string, string>) => {
    const q = new URLSearchParams(params);
    return request<ExpenseRecord[]>(`/expenses/export?${q.toString()}`);
  },
  createExpense: (body: {
    category: ExpenseCategory;
    description: string;
    amount_mmk: number;
    amount_thb: number;
    note: string;
  }) => request<ExpenseRecord>('/expenses', { method: 'POST', body: JSON.stringify(body) }),
  updateExpense: (
    id: string,
    body: {
      category: ExpenseCategory;
      description: string;
      amount_mmk: number;
      amount_thb: number;
      note: string;
    }
  ) => request<ExpenseRecord>(`/expenses/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteExpense: (id: string) => request<{ ok: boolean }>(`/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Advances & Repayments
  getAdvances: () => request<AdvanceSummaryItem[]>('/advances'),
  listRepayments: (params: {
    search?: string;
    sortBy?: string;
    sortDir?: SortDirection;
    startDate?: string;
    endDate?: string;
    currency?: CurrencyFilter;
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') q.set(k, String(v));
    });
    return request<PaginatedResponse<AdvanceRepaymentRecord>>(`/repayments?${q.toString()}`);
  },
  exportRepayments: (params: Record<string, string>) => {
    const q = new URLSearchParams(params);
    return request<AdvanceRepaymentRecord[]>(`/repayments/export?${q.toString()}`);
  },
  createRepayment: (body: { expense_id: string; amount_mmk: number; amount_thb: number; note: string }) =>
    request<AdvanceRepaymentRecord>('/repayments', { method: 'POST', body: JSON.stringify(body) }),
  updateRepayment: (id: string, body: { amount_mmk: number; amount_thb: number; note: string }) =>
    request<AdvanceRepaymentRecord>(`/repayments/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteRepayment: (id: string) => request<{ ok: boolean }>(`/repayments/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Reports
  getReports: (params: {
    mode: 'month' | 'range';
    month: string;
    startDate?: string;
    endDate?: string;
    timezone: string;
  }) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') q.set(k, String(v));
    });
    return request<ReportSummary>(`/reports?${q.toString()}`);
  },

  // Audit Logs
  listAuditLogs: (params: {
    search?: string;
    tableName?: string;
    action?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') q.set(k, String(v));
    });
    return request<PaginatedResponse<AuditLogRecord>>(`/audit-logs?${q.toString()}`);
  },

  // Settings & Backup
  getSettings: () =>
    request<{ preferences: UserPreferences; dbMode: 'supabase' | 'local'; envPinActive: boolean }>('/settings'),
  updateSettings: (preferences: Partial<UserPreferences>) =>
    request<{ preferences: UserPreferences }>('/settings', {
      method: 'PUT',
      body: JSON.stringify(preferences),
    }),
  downloadBackup: () => request<BackupPayload>('/backup'),
  restoreBackup: (payload: BackupPayload) =>
    request<{
      incomesAdded: number;
      expensesAdded: number;
      repaymentsAdded: number;
      skippedDuplicates: number;
    }>('/restore', { method: 'POST', body: JSON.stringify(payload) }),
};
