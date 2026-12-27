export type LanguageCode = 'my' | 'en';

export type CurrencyCode = 'MMK' | 'THB';

export type ExpenseCategory = 'personal' | 'business' | 'advance';

export type CurrencyFilter = 'all' | 'MMK' | 'THB';

export type SortDirection = 'asc' | 'desc';

export type DecimalDisplayMode = 'auto' | 'always' | 'whole';

export type TimeFormatMode = '24h' | '12h';

export type PageRoute =
  | 'dashboard'
  | 'income'
  | 'expenses'
  | 'repayments'
  | 'reports'
  | 'audit'
  | 'settings';

export interface IncomeRecord {
  id: string;
  amount_mmk: number;
  amount_thb: number;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface ExpenseRecord {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount_mmk: number;
  amount_thb: number;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface AdvanceRepaymentRecord {
  id: string;
  expense_id: string;
  amount_mmk: number;
  amount_thb: number;
  note: string;
  created_at: string;
  updated_at: string;
  expense_description?: string;
  expense_created_at?: string;
}

export interface AdvanceSummaryItem {
  id: string;
  description: string;
  note: string;
  created_at: string;
  updated_at: string;
  original_mmk: number;
  original_thb: number;
  repaid_mmk: number;
  repaid_thb: number;
  remaining_mmk: number;
  remaining_thb: number;
  repayment_count: number;
  status: 'open' | 'partial' | 'settled';
}

export interface AuditLogRecord {
  id: number;
  table_name: 'incomes' | 'expenses' | 'advance_repayments';
  record_id: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  created_at: string;
}

export interface DashboardSummary {
  month: string;
  totalIncomeMmk: number;
  totalIncomeThb: number;
  monthExpenseMmk: number;
  monthExpenseThb: number;
  remainingBalanceMmk: number;
  remainingBalanceThb: number;
  totalExpensesMmk: number;
  totalExpensesThb: number;
  totalAdvancesMmk: number;
  totalAdvancesThb: number;
  totalRepaymentsMmk: number;
  totalRepaymentsThb: number;
  outstandingAdvanceMmk: number;
  outstandingAdvanceThb: number;
  recentTransactions: RecentTransactionItem[];
  monthlySeries: MonthlyChartPoint[];
  categoryBreakdown: CategoryBreakdownItem[];
}

export interface RecentTransactionItem {
  id: string;
  kind: 'income' | 'expense' | 'repayment';
  category?: ExpenseCategory;
  title: string;
  note: string;
  amount_mmk: number;
  amount_thb: number;
  created_at: string;
}

export interface MonthlyChartPoint {
  month: string;
  label: string;
  income_mmk: number;
  income_thb: number;
  expense_mmk: number;
  expense_thb: number;
  repayment_mmk: number;
  repayment_thb: number;
}

export interface CategoryBreakdownItem {
  category: ExpenseCategory;
  amount_mmk: number;
  amount_thb: number;
  percent_mmk: number;
  percent_thb: number;
  prev_amount_mmk: number;
  prev_amount_thb: number;
}

export interface ReportSummary {
  periodLabel: string;
  startDate: string;
  endDate: string;
  incomeMmk: number;
  incomeThb: number;
  expenseMmk: number;
  expenseThb: number;
  repaymentMmk: number;
  repaymentThb: number;
  balanceMovementMmk: number;
  balanceMovementThb: number;
  outstandingAdvanceMmk: number;
  outstandingAdvanceThb: number;
  prevIncomeMmk: number;
  prevIncomeThb: number;
  prevExpenseMmk: number;
  prevExpenseThb: number;
  prevBalanceMovementMmk: number;
  prevBalanceMovementThb: number;
  monthlySeries: MonthlyChartPoint[];
  categoryBreakdown: CategoryBreakdownItem[];
}

export interface UserPreferences {
  language: LanguageCode;
  decimalMode: DecimalDisplayMode;
  showCurrencySymbol: boolean;
  timezone: string;
  timeFormat: TimeFormatMode;
  defaultPageSize: 20 | 50 | 100;
  autoLockMinutes: 5 | 15 | 30 | 60;
  pinLength?: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuthStatusResponse {
  pinConfigured: boolean;
  envPinActive: boolean;
  pinLength?: number;
  authenticated: boolean;
  dbMode?: 'supabase' | 'local';
  expiresAt?: number;
}

export interface BackupPayload {
  version: string;
  exportedAt: string;
  source: 'supabase' | 'local';
  data: {
    incomes: IncomeRecord[];
    expenses: ExpenseRecord[];
    advance_repayments: AdvanceRepaymentRecord[];
    audit_logs: AuditLogRecord[];
  };
}
