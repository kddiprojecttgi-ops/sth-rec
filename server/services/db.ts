import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type DatabaseType from 'better-sqlite3';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AdvanceRepaymentRecord,
  AdvanceSummaryItem,
  AuditLogRecord,
  BackupPayload,
  CurrencyFilter,
  ExpenseCategory,
  ExpenseRecord,
  IncomeRecord,
  PaginatedResponse,
  SortDirection,
  UserPreferences,
} from '../../src/types/index.ts';
import {
  fromMinorUnits,
  getDateStringInTimezone,
  subtractAmounts,
  sumAmounts,
  toMinorUnits,
  validateRepaymentLimits,
} from './money.ts';
import { isUuid, isValidTimezone, sanitizeText } from './security.ts';

const SECURITY_CACHE_TTL_MS = 3000;
const MAX_EXPORT_ROWS = 50000;
const MAX_RESTORE_ROWS = 50000;
const MAX_AMOUNT = 99999999999999;

function parseSafeTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return fallback;
}

function isValidRestoreAmount(raw: unknown): boolean {
  const num = typeof raw === 'string' ? Number(raw.replace(/,/g, '').trim()) : Number(raw ?? 0);
  return Number.isFinite(num) && num >= 0 && num <= MAX_AMOUNT;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'my',
  decimalMode: 'auto',
  showCurrencySymbol: true,
  timezone: 'Asia/Yangon',
  timeFormat: '24h',
  defaultPageSize: 20,
  autoLockMinutes: 15,
};

export interface AppSecurityRow {
  pin_hash: string | null;
  pin_salt: string | null;
  token_version: number;
  preferences: UserPreferences;
}

export interface ListQueryOptions {
  search?: string;
  sortBy?: string;
  sortDir?: SortDirection;
  startDate?: string;
  endDate?: string;
  currency?: CurrencyFilter;
  category?: ExpenseCategory | 'all';
  tableName?: 'incomes' | 'expenses' | 'advance_repayments' | 'all';
  action?: 'INSERT' | 'UPDATE' | 'DELETE' | 'all';
  page?: number;
  pageSize?: number;
  isExport?: boolean;
  timezone?: string;
}

export class DomainError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'VALIDATION_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

class LedgerDatabaseService {
  private supabase: SupabaseClient | null = null;
  private sqlite: DatabaseType.Database | null = null;
  private initError: string | null = null;
  private securityCache: { row: AppSecurityRow; expiresAt: number } | null = null;
  readonly dbMode: 'supabase' | 'local';

  constructor() {
    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

    if (supabaseUrl && serviceKey) {
      this.supabase = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      this.dbMode = 'supabase';
    } else if (process.env.VERCEL) {
      this.dbMode = 'local';
      this.initError =
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required on Vercel.';
    } else {
      this.dbMode = 'local';
      this.initSqlite();
    }
  }

  private ensureReady(): void {
    if (this.initError) {
      throw new DomainError(this.initError, 503, 'SUPABASE_NOT_CONFIGURED');
    }
  }

  private initSqlite(): void {
    const require = createRequire(import.meta.url);
    const Database = require('better-sqlite3') as typeof DatabaseType;
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const dbPath = path.join(dataDir, 'local_ledger.db');
    this.sqlite = new Database(dbPath);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('foreign_keys = ON');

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

    const existing = this.sqlite.prepare('SELECT id FROM app_settings WHERE id = 1').get();
    if (!existing) {
      this.sqlite
        .prepare(
          'INSERT INTO app_settings (id, pin_hash, pin_salt, token_version, preferences, updated_at) VALUES (1, NULL, NULL, 1, ?, ?)'
        )
        .run(JSON.stringify(DEFAULT_PREFERENCES), new Date().toISOString());
    }
  }

  private normalizePreferences(raw: unknown): UserPreferences {
    const parsed = typeof raw === 'string' ? (JSON.parse(raw) as Partial<UserPreferences>) : (raw as Partial<UserPreferences>) || {};
    return {
      language: parsed.language === 'en' ? 'en' : 'my',
      decimalMode: parsed.decimalMode === 'always' || parsed.decimalMode === 'whole' ? parsed.decimalMode : 'auto',
      showCurrencySymbol: typeof parsed.showCurrencySymbol === 'boolean' ? parsed.showCurrencySymbol : true,
      timezone: isValidTimezone(parsed.timezone) ? parsed.timezone : 'Asia/Yangon',
      timeFormat: parsed.timeFormat === '12h' ? '12h' : '24h',
      defaultPageSize: parsed.defaultPageSize === 50 || parsed.defaultPageSize === 100 ? parsed.defaultPageSize : 20,
      autoLockMinutes:
        parsed.autoLockMinutes === 5 || parsed.autoLockMinutes === 30 || parsed.autoLockMinutes === 60
          ? parsed.autoLockMinutes
          : 15,
      pinLength: typeof parsed.pinLength === 'number' && parsed.pinLength >= 4 && parsed.pinLength <= 8 ? parsed.pinLength : undefined,
    };
  }

  private invalidateSecurityCache(): void {
    this.securityCache = null;
  }

  async getAppSecurity(bypassCache = false): Promise<AppSecurityRow> {
    this.ensureReady();
    if (!bypassCache && this.securityCache && Date.now() < this.securityCache.expiresAt) {
      return this.securityCache.row;
    }

    let result: AppSecurityRow;
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('app_settings')
        .select('pin_hash, pin_salt, token_version, preferences')
        .eq('id', 1)
        .single();
      if (error) {
        if (error.code === 'PGRST116') {
          const { data: inserted, error: insErr } = await this.supabase
            .from('app_settings')
            .insert({ id: 1, preferences: DEFAULT_PREFERENCES })
            .select('pin_hash, pin_salt, token_version, preferences')
            .single();
          if (insErr) throw new DomainError(insErr.message, 500, 'DB_ERROR');
          result = {
            pin_hash: inserted.pin_hash,
            pin_salt: inserted.pin_salt,
            token_version: inserted.token_version,
            preferences: this.normalizePreferences(inserted.preferences),
          };
          this.securityCache = { row: result, expiresAt: Date.now() + SECURITY_CACHE_TTL_MS };
          return result;
        }
        throw new DomainError(error.message, 500, 'DB_ERROR');
      }
      result = {
        pin_hash: data.pin_hash,
        pin_salt: data.pin_salt,
        token_version: data.token_version,
        preferences: this.normalizePreferences(data.preferences),
      };
      this.securityCache = { row: result, expiresAt: Date.now() + SECURITY_CACHE_TTL_MS };
      return result;
    }

    const row = this.sqlite!.prepare('SELECT pin_hash, pin_salt, token_version, preferences FROM app_settings WHERE id = 1').get() as {
      pin_hash: string | null;
      pin_salt: string | null;
      token_version: number;
      preferences: string;
    };
    result = {
      pin_hash: row.pin_hash,
      pin_salt: row.pin_salt,
      token_version: row.token_version,
      preferences: this.normalizePreferences(row.preferences),
    };
    this.securityCache = { row: result, expiresAt: Date.now() + SECURITY_CACHE_TTL_MS };
    return result;
  }

  async setInitialPinIfUnset(pinHash: string, pinSalt: string, pinLength?: number): Promise<number> {
    this.ensureReady();
    const current = await this.getAppSecurity(true);
    if (current.pin_hash) {
      throw new DomainError('PIN is already configured.', 409, 'PIN_ALREADY_SET');
    }
    const nextVer = current.token_version + 1;
    const nextPrefs = pinLength ? { ...current.preferences, pinLength } : current.preferences;
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('app_settings')
        .update({ pin_hash: pinHash, pin_salt: pinSalt, token_version: nextVer, preferences: nextPrefs })
        .eq('id', 1)
        .is('pin_hash', null)
        .select('token_version');
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      if (!data || data.length === 0) {
        throw new DomainError('PIN is already configured.', 409, 'PIN_ALREADY_SET');
      }
      this.invalidateSecurityCache();
      return data[0].token_version;
    }

    const tx = this.sqlite!.transaction(() => {
      const row = this.sqlite!.prepare('SELECT pin_hash, token_version FROM app_settings WHERE id = 1').get() as {
        pin_hash: string | null;
        token_version: number;
      };
      if (row.pin_hash) {
        throw new DomainError('PIN is already configured.', 409, 'PIN_ALREADY_SET');
      }
      this.sqlite!
        .prepare('UPDATE app_settings SET pin_hash = ?, pin_salt = ?, token_version = ?, preferences = ?, updated_at = ? WHERE id = 1')
        .run(pinHash, pinSalt, nextVer, JSON.stringify(nextPrefs), new Date().toISOString());
      return nextVer;
    });
    const resultVer = tx();
    this.invalidateSecurityCache();
    return resultVer;
  }

  async updatePinAndBumpVersion(pinHash: string, pinSalt: string, pinLength?: number): Promise<number> {
    const current = await this.getAppSecurity(true);
    const nextVer = current.token_version + 1;
    const nextPrefs = pinLength ? { ...current.preferences, pinLength } : current.preferences;
    if (this.supabase) {
      const { error } = await this.supabase
        .from('app_settings')
        .update({ pin_hash: pinHash, pin_salt: pinSalt, token_version: nextVer, preferences: nextPrefs })
        .eq('id', 1);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      this.invalidateSecurityCache();
      return nextVer;
    }

    this.sqlite!
      .prepare('UPDATE app_settings SET pin_hash = ?, pin_salt = ?, token_version = ?, preferences = ?, updated_at = ? WHERE id = 1')
      .run(pinHash, pinSalt, nextVer, JSON.stringify(nextPrefs), new Date().toISOString());
    this.invalidateSecurityCache();
    return nextVer;
  }

  async bumpTokenVersion(): Promise<number> {
    const current = await this.getAppSecurity(true);
    const nextVer = current.token_version + 1;
    if (this.supabase) {
      const { error } = await this.supabase.from('app_settings').update({ token_version: nextVer }).eq('id', 1);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      this.invalidateSecurityCache();
      return nextVer;
    }
    this.sqlite!
      .prepare('UPDATE app_settings SET token_version = ?, updated_at = ? WHERE id = 1')
      .run(nextVer, new Date().toISOString());
    this.invalidateSecurityCache();
    return nextVer;
  }

  async updatePreferences(partial: Partial<UserPreferences>): Promise<UserPreferences> {
    const current = await this.getAppSecurity(true);
    const merged = this.normalizePreferences({ ...current.preferences, ...partial });
    if (this.supabase) {
      const { error } = await this.supabase.from('app_settings').update({ preferences: merged }).eq('id', 1);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      this.invalidateSecurityCache();
      return merged;
    }
    this.sqlite!
      .prepare('UPDATE app_settings SET preferences = ?, updated_at = ? WHERE id = 1')
      .run(JSON.stringify(merged), new Date().toISOString());
    this.invalidateSecurityCache();
    return merged;
  }

  // Raw full-table fetchers for dashboard, reports, and exports
  async getAllIncomes(): Promise<IncomeRecord[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('incomes')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
    }
    return this.sqlite!.prepare('SELECT * FROM incomes ORDER BY created_at DESC').all() as IncomeRecord[];
  }

  async getAllExpenses(): Promise<ExpenseRecord[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('expenses')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
    }
    return this.sqlite!.prepare('SELECT * FROM expenses ORDER BY created_at DESC').all() as ExpenseRecord[];
  }

  async getAllRepayments(): Promise<AdvanceRepaymentRecord[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('advance_repayments')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
    }
    return this.sqlite!.prepare('SELECT * FROM advance_repayments ORDER BY created_at DESC').all() as AdvanceRepaymentRecord[];
  }

  async getAllAuditLogs(): Promise<AuditLogRecord[]> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1000);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      return (data ?? []) as AuditLogRecord[];
    }
    const rows = this.sqlite!.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 1000').all() as Array<{
      id: number;
      table_name: 'incomes' | 'expenses' | 'advance_repayments';
      record_id: string;
      action: 'INSERT' | 'UPDATE' | 'DELETE';
      old_data: string | null;
      new_data: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      ...r,
      old_data: r.old_data ? JSON.parse(r.old_data) : null,
      new_data: r.new_data ? JSON.parse(r.new_data) : null,
    }));
  }

  // Paginated, filtered, sorted queries
  async listIncomes(opts: ListQueryOptions): Promise<PaginatedResponse<IncomeRecord>> {
    const timezone = opts.timezone || 'Asia/Yangon';
    const searchLower = (opts.search ?? '').trim().toLowerCase();
    const sortDir = opts.sortDir === 'asc' ? 1 : -1;
    const sortBy = opts.sortBy ?? 'created_at';
    const isExport = Boolean(opts.isExport);

    // Fast path: push filter, sort, and pagination directly to Supabase when no JS-only filters are set
    if (this.supabase && !isExport && !searchLower && !opts.startDate && !opts.endDate) {
      const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
      const reqPage = Math.max(1, Number(opts.page) || 1);
      const col =
        sortBy === 'amount_mmk' || sortBy === 'amount_thb' || sortBy === 'note' ? sortBy : 'created_at';
      let query = this.supabase.from('incomes').select('*', { count: 'exact' });
      if (opts.currency === 'MMK') query = query.gt('amount_mmk', 0);
      if (opts.currency === 'THB') query = query.gt('amount_thb', 0);
      const from = (reqPage - 1) * pageSize;
      const { data, error, count } = await query
        .order(col, { ascending: sortDir === 1 })
        .range(from, from + pageSize - 1);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      const total = count ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const items = (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
      return { items, total, page: Math.min(reqPage, totalPages), pageSize, totalPages };
    }

    const all = await this.getAllIncomes();

    let filtered = all.filter((row) => {
      if (opts.currency === 'MMK' && row.amount_mmk <= 0) return false;
      if (opts.currency === 'THB' && row.amount_thb <= 0) return false;
      if (opts.startDate || opts.endDate) {
        const d = getDateStringInTimezone(row.created_at, timezone);
        if (opts.startDate && d < opts.startDate) return false;
        if (opts.endDate && d > opts.endDate) return false;
      }
      if (searchLower) {
        const hay = `${row.note} ${row.amount_mmk} ${row.amount_thb} ${row.created_at}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    filtered = filtered.sort((a, b) => {
      if (sortBy === 'amount_mmk') return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === 'amount_thb') return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === 'note') return a.note.localeCompare(b.note) * sortDir;
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });

    if (isExport) {
      const items = filtered.slice(0, MAX_EXPORT_ROWS);
      return { items, total: filtered.length, page: 1, pageSize: items.length || 1, totalPages: 1 };
    }

    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    return { items, total, page, pageSize, totalPages };
  }

  async createIncome(input: { amount_mmk: number; amount_thb: number; note: string }): Promise<IncomeRecord> {
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError('Amount must be greater than zero.', 400, 'INVALID_AMOUNT');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('incomes')
        .insert({
          amount_mmk: input.amount_mmk,
          amount_thb: input.amount_thb,
          note: input.note,
        })
        .select('*')
        .single();
      if (error) throw new DomainError(error.message, 400, 'DB_ERROR');
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.sqlite!
      .prepare('INSERT INTO incomes (id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.amount_mmk, input.amount_thb, input.note, now, now);
    return this.sqlite!.prepare('SELECT * FROM incomes WHERE id = ?').get(id) as IncomeRecord;
  }

  async updateIncome(id: string, input: { amount_mmk: number; amount_thb: number; note: string }): Promise<IncomeRecord> {
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError('Amount must be greater than zero.', 400, 'INVALID_AMOUNT');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('incomes')
        .update({
          amount_mmk: input.amount_mmk,
          amount_thb: input.amount_thb,
          note: input.note,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new DomainError(error.message, error.code === 'PGRST116' ? 404 : 400, 'DB_ERROR');
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const res = this.sqlite!
      .prepare('UPDATE incomes SET amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(input.amount_mmk, input.amount_thb, input.note, new Date().toISOString(), id);
    if (res.changes === 0) throw new DomainError('Income record not found.', 404, 'NOT_FOUND');
    return this.sqlite!.prepare('SELECT * FROM incomes WHERE id = ?').get(id) as IncomeRecord;
  }

  async deleteIncome(id: string): Promise<void> {
    if (this.supabase) {
      const { error, count } = await this.supabase.from('incomes').delete({ count: 'exact' }).eq('id', id);
      if (error) throw new DomainError(error.message, 400, 'DB_ERROR');
      if (!count) throw new DomainError('Income record not found.', 404, 'NOT_FOUND');
      return;
    }

    const res = this.sqlite!.prepare('DELETE FROM incomes WHERE id = ?').run(id);
    if (res.changes === 0) throw new DomainError('Income record not found.', 404, 'NOT_FOUND');
  }

  async listExpenses(opts: ListQueryOptions): Promise<PaginatedResponse<ExpenseRecord>> {
    const timezone = opts.timezone || 'Asia/Yangon';
    const searchLower = (opts.search ?? '').trim().toLowerCase();
    const sortDir = opts.sortDir === 'asc' ? 1 : -1;
    const sortBy = opts.sortBy ?? 'created_at';
    const isExport = Boolean(opts.isExport);

    if (this.supabase && !isExport && !searchLower && !opts.startDate && !opts.endDate) {
      const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
      const reqPage = Math.max(1, Number(opts.page) || 1);
      const col =
        sortBy === 'category' ||
        sortBy === 'description' ||
        sortBy === 'amount_mmk' ||
        sortBy === 'amount_thb' ||
        sortBy === 'note'
          ? sortBy
          : 'created_at';
      let query = this.supabase.from('expenses').select('*', { count: 'exact' });
      if (opts.category && opts.category !== 'all') query = query.eq('category', opts.category);
      if (opts.currency === 'MMK') query = query.gt('amount_mmk', 0);
      if (opts.currency === 'THB') query = query.gt('amount_thb', 0);
      const from = (reqPage - 1) * pageSize;
      const { data, error, count } = await query
        .order(col, { ascending: sortDir === 1 })
        .range(from, from + pageSize - 1);
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      const total = count ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const items = (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
      return { items, total, page: Math.min(reqPage, totalPages), pageSize, totalPages };
    }

    const all = await this.getAllExpenses();

    let filtered = all.filter((row) => {
      if (opts.category && opts.category !== 'all' && row.category !== opts.category) return false;
      if (opts.currency === 'MMK' && row.amount_mmk <= 0) return false;
      if (opts.currency === 'THB' && row.amount_thb <= 0) return false;
      if (opts.startDate || opts.endDate) {
        const d = getDateStringInTimezone(row.created_at, timezone);
        if (opts.startDate && d < opts.startDate) return false;
        if (opts.endDate && d > opts.endDate) return false;
      }
      if (searchLower) {
        const hay = `${row.category} ${row.description} ${row.note} ${row.amount_mmk} ${row.amount_thb}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    filtered = filtered.sort((a, b) => {
      if (sortBy === 'category') return a.category.localeCompare(b.category) * sortDir;
      if (sortBy === 'description') return a.description.localeCompare(b.description) * sortDir;
      if (sortBy === 'amount_mmk') return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === 'amount_thb') return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === 'note') return a.note.localeCompare(b.note) * sortDir;
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });

    if (isExport) {
      const items = filtered.slice(0, MAX_EXPORT_ROWS);
      return { items, total: filtered.length, page: 1, pageSize: items.length || 1, totalPages: 1 };
    }

    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    return { items, total, page, pageSize, totalPages };
  }

  async createExpense(input: {
    category: ExpenseCategory;
    description: string;
    amount_mmk: number;
    amount_thb: number;
    note: string;
  }): Promise<ExpenseRecord> {
    if (!['personal', 'business', 'advance'].includes(input.category)) {
      throw new DomainError('Invalid expense category.', 400, 'INVALID_CATEGORY');
    }
    if (!input.description.trim()) {
      throw new DomainError('Description is required.', 400, 'MISSING_DESCRIPTION');
    }
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError('At least one currency amount must be greater than zero.', 400, 'INVALID_AMOUNT');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('expenses')
        .insert({
          category: input.category,
          description: input.description.trim(),
          amount_mmk: input.amount_mmk,
          amount_thb: input.amount_thb,
          note: input.note,
        })
        .select('*')
        .single();
      if (error) throw new DomainError(error.message, 400, 'DB_ERROR');
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.sqlite!
      .prepare(
        'INSERT INTO expenses (id, category, description, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.category, input.description.trim(), input.amount_mmk, input.amount_thb, input.note, now, now);
    return this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as ExpenseRecord;
  }

  async updateExpense(
    id: string,
    input: { category: ExpenseCategory; description: string; amount_mmk: number; amount_thb: number; note: string }
  ): Promise<ExpenseRecord> {
    if (!['personal', 'business', 'advance'].includes(input.category)) {
      throw new DomainError('Invalid expense category.', 400, 'INVALID_CATEGORY');
    }
    if (!input.description.trim()) {
      throw new DomainError('Description is required.', 400, 'MISSING_DESCRIPTION');
    }
    if (toMinorUnits(input.amount_mmk) <= 0 && toMinorUnits(input.amount_thb) <= 0) {
      throw new DomainError('At least one currency amount must be greater than zero.', 400, 'INVALID_AMOUNT');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('expenses')
        .update({
          category: input.category,
          description: input.description.trim(),
          amount_mmk: input.amount_mmk,
          amount_thb: input.amount_thb,
          note: input.note,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        const status = error.code === 'PGRST116' ? 404 : 400;
        throw new DomainError(error.message, status, 'EXPENSE_UPDATE_REJECTED');
      }
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const tx = this.sqlite!.transaction(() => {
      const existing = this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as ExpenseRecord | undefined;
      if (!existing) throw new DomainError('Expense record not found.', 404, 'NOT_FOUND');

      const reps = this.sqlite!
        .prepare('SELECT * FROM advance_repayments WHERE expense_id = ?')
        .all(id) as AdvanceRepaymentRecord[];

      if (reps.length > 0) {
        if (input.category !== 'advance') {
          throw new DomainError(
            'Cannot change category of an advance expense that already has repayments.',
            409,
            'HAS_REPAYMENTS'
          );
        }
        const repaidMmk = sumAmounts(reps, (r) => r.amount_mmk);
        const repaidThb = sumAmounts(reps, (r) => r.amount_thb);
        if (toMinorUnits(input.amount_mmk) < toMinorUnits(repaidMmk)) {
          throw new DomainError(
            'Cannot reduce MMK advance amount below already repaid total.',
            409,
            'BELOW_REPAID_MMK'
          );
        }
        if (toMinorUnits(input.amount_thb) < toMinorUnits(repaidThb)) {
          throw new DomainError(
            'Cannot reduce THB advance amount below already repaid total.',
            409,
            'BELOW_REPAID_THB'
          );
        }
      }

      this.sqlite!
        .prepare(
          'UPDATE expenses SET category = ?, description = ?, amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?'
        )
        .run(
          input.category,
          input.description.trim(),
          input.amount_mmk,
          input.amount_thb,
          input.note,
          new Date().toISOString(),
          id
        );
      return this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as ExpenseRecord;
    });

    return tx();
  }

  async deleteExpense(id: string): Promise<void> {
    if (this.supabase) {
      const { data: reps } = await this.supabase
        .from('advance_repayments')
        .select('id')
        .eq('expense_id', id)
        .limit(1);
      if (reps && reps.length > 0) {
        throw new DomainError(
          'Cannot delete an advance expense that has repayment history.',
          409,
          'ADVANCE_HAS_REPAYMENTS'
        );
      }
      const { error, count } = await this.supabase.from('expenses').delete({ count: 'exact' }).eq('id', id);
      if (error) throw new DomainError(error.message, 409, 'DB_ERROR');
      if (!count) throw new DomainError('Expense record not found.', 404, 'NOT_FOUND');
      return;
    }

    const tx = this.sqlite!.transaction(() => {
      const repCount = (
        this.sqlite!.prepare('SELECT COUNT(*) as cnt FROM advance_repayments WHERE expense_id = ?').get(id) as { cnt: number }
      ).cnt;
      if (repCount > 0) {
        throw new DomainError(
          'Cannot delete an advance expense that has repayment history.',
          409,
          'ADVANCE_HAS_REPAYMENTS'
        );
      }
      const res = this.sqlite!.prepare('DELETE FROM expenses WHERE id = ?').run(id);
      if (res.changes === 0) throw new DomainError('Expense record not found.', 404, 'NOT_FOUND');
    });
    tx();
  }

  private async getAdvanceExpenseMeta(): Promise<Array<Pick<ExpenseRecord, 'id' | 'description' | 'created_at' | 'updated_at' | 'amount_mmk' | 'amount_thb' | 'note'>>> {
    if (this.supabase) {
      const { data, error } = await this.supabase
        .from('expenses')
        .select('id, description, note, amount_mmk, amount_thb, created_at, updated_at')
        .eq('category', 'advance')
        .order('created_at', { ascending: false });
      if (error) throw new DomainError(error.message, 500, 'DB_ERROR');
      return (data ?? []).map((r) => ({
        ...r,
        amount_mmk: Number(r.amount_mmk),
        amount_thb: Number(r.amount_thb),
      }));
    }
    return this.sqlite!
      .prepare("SELECT id, description, note, amount_mmk, amount_thb, created_at, updated_at FROM expenses WHERE category = 'advance' ORDER BY created_at DESC")
      .all() as Array<Pick<ExpenseRecord, 'id' | 'description' | 'created_at' | 'updated_at' | 'amount_mmk' | 'amount_thb' | 'note'>>;
  }

  async getAdvancesSummary(): Promise<AdvanceSummaryItem[]> {
    const [advances, repayments] = await Promise.all([this.getAdvanceExpenseMeta(), this.getAllRepayments()]);
    const repaymentsByExpense = new Map<string, AdvanceRepaymentRecord[]>();
    for (const r of repayments) {
      const list = repaymentsByExpense.get(r.expense_id);
      if (list) list.push(r);
      else repaymentsByExpense.set(r.expense_id, [r]);
    }

    return advances.map((adv) => {
      const linked = repaymentsByExpense.get(adv.id) ?? [];
      const repaidMmk = sumAmounts(linked, (r) => r.amount_mmk);
      const repaidThb = sumAmounts(linked, (r) => r.amount_thb);
      const remainingMmk = Math.max(0, subtractAmounts(adv.amount_mmk, repaidMmk));
      const remainingThb = Math.max(0, subtractAmounts(adv.amount_thb, repaidThb));

      let status: 'open' | 'partial' | 'settled' = 'open';
      if (toMinorUnits(remainingMmk) === 0 && toMinorUnits(remainingThb) === 0) {
        status = 'settled';
      } else if (toMinorUnits(repaidMmk) > 0 || toMinorUnits(repaidThb) > 0) {
        status = 'partial';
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
        status,
      };
    });
  }

  async listRepayments(opts: ListQueryOptions): Promise<PaginatedResponse<AdvanceRepaymentRecord>> {
    const timezone = opts.timezone || 'Asia/Yangon';
    const isExport = Boolean(opts.isExport);
    const [repayments, advances] = await Promise.all([this.getAllRepayments(), this.getAdvanceExpenseMeta()]);
    const expMap = new Map(advances.map((e) => [e.id, e]));
    const searchLower = (opts.search ?? '').trim().toLowerCase();

    let enriched = repayments.map((r) => {
      const exp = expMap.get(r.expense_id);
      return {
        ...r,
        expense_description: exp?.description ?? '',
        expense_created_at: exp?.created_at ?? '',
      };
    });

    enriched = enriched.filter((row) => {
      if (opts.currency === 'MMK' && row.amount_mmk <= 0) return false;
      if (opts.currency === 'THB' && row.amount_thb <= 0) return false;
      if (opts.startDate || opts.endDate) {
        const d = getDateStringInTimezone(row.created_at, timezone);
        if (opts.startDate && d < opts.startDate) return false;
        if (opts.endDate && d > opts.endDate) return false;
      }
      if (searchLower) {
        const hay = `${row.expense_description} ${row.note} ${row.amount_mmk} ${row.amount_thb}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const sortDir = opts.sortDir === 'asc' ? 1 : -1;
    const sortBy = opts.sortBy ?? 'created_at';
    enriched = enriched.sort((a, b) => {
      if (sortBy === 'amount_mmk') return (a.amount_mmk - b.amount_mmk) * sortDir;
      if (sortBy === 'amount_thb') return (a.amount_thb - b.amount_thb) * sortDir;
      if (sortBy === 'expense_description') {
        return (a.expense_description ?? '').localeCompare(b.expense_description ?? '') * sortDir;
      }
      return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sortDir;
    });

    if (isExport) {
      const items = enriched.slice(0, MAX_EXPORT_ROWS);
      return { items, total: enriched.length, page: 1, pageSize: items.length || 1, totalPages: 1 };
    }

    const pageSize = Math.max(1, Math.min(100, Number(opts.pageSize) || 20));
    const total = enriched.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(opts.page) || 1));
    const items = enriched.slice((page - 1) * pageSize, page * pageSize);

    return { items, total, page, pageSize, totalPages };
  }

  async createRepayment(input: {
    expense_id: string;
    amount_mmk: number;
    amount_thb: number;
    note: string;
  }): Promise<AdvanceRepaymentRecord> {
    if (this.supabase) {
      // Pre-validate cleanly, and Supabase trigger validate_advance_repayment() enforces FOR UPDATE atomicity
      const { data: exp } = await this.supabase.from('expenses').select('*').eq('id', input.expense_id).single();
      const { data: existingReps } = await this.supabase
        .from('advance_repayments')
        .select('id, amount_mmk, amount_thb')
        .eq('expense_id', input.expense_id);

      const check = validateRepaymentLimits({
        expense: exp ? { ...exp, amount_mmk: Number(exp.amount_mmk), amount_thb: Number(exp.amount_thb) } : null,
        existingRepayments: (existingReps ?? []).map((r) => ({
          id: r.id,
          amount_mmk: Number(r.amount_mmk),
          amount_thb: Number(r.amount_thb),
        })),
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === 'EXCEEDS_MMK'
            ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).`
            : check.reason === 'EXCEEDS_THB'
              ? `THB repayment exceeds outstanding amount (${check.remainingThb}).`
              : 'Invalid repayment request.',
          400,
          check.reason ?? 'REPAYMENT_INVALID'
        );
      }

      const { data, error } = await this.supabase
        .from('advance_repayments')
        .insert({
          expense_id: input.expense_id,
          amount_mmk: input.amount_mmk,
          amount_thb: input.amount_thb,
          note: input.note,
        })
        .select('*')
        .single();
      if (error) throw new DomainError(error.message, 400, 'REPAYMENT_REJECTED');
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const tx = this.sqlite!.transaction(() => {
      const exp = this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(input.expense_id) as
        | ExpenseRecord
        | undefined;
      const existingReps = this.sqlite!
        .prepare('SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?')
        .all(input.expense_id) as Array<Pick<AdvanceRepaymentRecord, 'id' | 'amount_mmk' | 'amount_thb'>>;

      const check = validateRepaymentLimits({
        expense: exp ?? null,
        existingRepayments: existingReps,
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
      });

      if (!check.allowed) {
        throw new DomainError(
          check.reason === 'EXCEEDS_MMK'
            ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).`
            : check.reason === 'EXCEEDS_THB'
              ? `THB repayment exceeds outstanding amount (${check.remainingThb}).`
              : 'Invalid repayment request.',
          check.reason === 'NOT_FOUND' ? 404 : 400,
          check.reason ?? 'REPAYMENT_INVALID'
        );
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      this.sqlite!
        .prepare(
          'INSERT INTO advance_repayments (id, expense_id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, input.expense_id, input.amount_mmk, input.amount_thb, input.note, now, now);
      return this.sqlite!.prepare('SELECT * FROM advance_repayments WHERE id = ?').get(id) as AdvanceRepaymentRecord;
    });

    return tx();
  }

  async updateRepayment(
    id: string,
    input: { amount_mmk: number; amount_thb: number; note: string }
  ): Promise<AdvanceRepaymentRecord> {
    if (this.supabase) {
      const { data: current } = await this.supabase
        .from('advance_repayments')
        .select('*')
        .eq('id', id)
        .single();
      if (!current) throw new DomainError('Repayment record not found.', 404, 'NOT_FOUND');

      const { data: exp } = await this.supabase.from('expenses').select('*').eq('id', current.expense_id).single();
      const { data: existingReps } = await this.supabase
        .from('advance_repayments')
        .select('id, amount_mmk, amount_thb')
        .eq('expense_id', current.expense_id);

      const check = validateRepaymentLimits({
        expense: exp ? { ...exp, amount_mmk: Number(exp.amount_mmk), amount_thb: Number(exp.amount_thb) } : null,
        existingRepayments: (existingReps ?? []).map((r) => ({
          id: r.id,
          amount_mmk: Number(r.amount_mmk),
          amount_thb: Number(r.amount_thb),
        })),
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
        excludeRepaymentId: id,
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === 'EXCEEDS_MMK'
            ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).`
            : check.reason === 'EXCEEDS_THB'
              ? `THB repayment exceeds outstanding amount (${check.remainingThb}).`
              : 'Invalid repayment update.',
          400,
          check.reason ?? 'REPAYMENT_INVALID'
        );
      }

      const { data, error } = await this.supabase
        .from('advance_repayments')
        .update({ amount_mmk: input.amount_mmk, amount_thb: input.amount_thb, note: input.note })
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw new DomainError(error.message, 400, 'DB_ERROR');
      return { ...data, amount_mmk: Number(data.amount_mmk), amount_thb: Number(data.amount_thb) };
    }

    const tx = this.sqlite!.transaction(() => {
      const current = this.sqlite!.prepare('SELECT * FROM advance_repayments WHERE id = ?').get(id) as
        | AdvanceRepaymentRecord
        | undefined;
      if (!current) throw new DomainError('Repayment record not found.', 404, 'NOT_FOUND');

      const exp = this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(current.expense_id) as
        | ExpenseRecord
        | undefined;
      const existingReps = this.sqlite!
        .prepare('SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?')
        .all(current.expense_id) as Array<Pick<AdvanceRepaymentRecord, 'id' | 'amount_mmk' | 'amount_thb'>>;

      const check = validateRepaymentLimits({
        expense: exp ?? null,
        existingRepayments: existingReps,
        newAmountMmk: input.amount_mmk,
        newAmountThb: input.amount_thb,
        excludeRepaymentId: id,
      });
      if (!check.allowed) {
        throw new DomainError(
          check.reason === 'EXCEEDS_MMK'
            ? `MMK repayment exceeds outstanding amount (${check.remainingMmk}).`
            : check.reason === 'EXCEEDS_THB'
              ? `THB repayment exceeds outstanding amount (${check.remainingThb}).`
              : 'Invalid repayment update.',
          400,
          check.reason ?? 'REPAYMENT_INVALID'
        );
      }

      this.sqlite!
        .prepare('UPDATE advance_repayments SET amount_mmk = ?, amount_thb = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(input.amount_mmk, input.amount_thb, input.note, new Date().toISOString(), id);
      return this.sqlite!.prepare('SELECT * FROM advance_repayments WHERE id = ?').get(id) as AdvanceRepaymentRecord;
    });
    return tx();
  }

  async deleteRepayment(id: string): Promise<void> {
    if (this.supabase) {
      const { error, count } = await this.supabase.from('advance_repayments').delete({ count: 'exact' }).eq('id', id);
      if (error) throw new DomainError(error.message, 400, 'DB_ERROR');
      if (!count) throw new DomainError('Repayment record not found.', 404, 'NOT_FOUND');
      return;
    }

    const res = this.sqlite!.prepare('DELETE FROM advance_repayments WHERE id = ?').run(id);
    if (res.changes === 0) throw new DomainError('Repayment record not found.', 404, 'NOT_FOUND');
  }

  async listAuditLogs(opts: ListQueryOptions): Promise<PaginatedResponse<AuditLogRecord>> {
    const timezone = opts.timezone || 'Asia/Yangon';
    const all = await this.getAllAuditLogs();
    const searchLower = (opts.search ?? '').trim().toLowerCase();

    const filtered = all.filter((row) => {
      if (opts.tableName && opts.tableName !== 'all' && row.table_name !== opts.tableName) return false;
      if (opts.action && opts.action !== 'all' && row.action !== opts.action) return false;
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

  async exportBackup(): Promise<BackupPayload> {
    const [incomes, expenses, advance_repayments, audit_logs] = await Promise.all([
      this.getAllIncomes(),
      this.getAllExpenses(),
      this.getAllRepayments(),
      this.getAllAuditLogs(),
    ]);
    return {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      source: this.dbMode,
      data: {
        incomes,
        expenses,
        advance_repayments,
        audit_logs,
      },
    };
  }

  async restoreBackup(payload: BackupPayload): Promise<{
    incomesAdded: number;
    expensesAdded: number;
    repaymentsAdded: number;
    skippedDuplicates: number;
  }> {
    if (!payload || !payload.data || !Array.isArray(payload.data.incomes) || !Array.isArray(payload.data.expenses) || !Array.isArray(payload.data.advance_repayments)) {
      throw new DomainError('Invalid backup file format.', 400, 'INVALID_BACKUP');
    }

    const totalAttempted =
      payload.data.incomes.length + payload.data.expenses.length + payload.data.advance_repayments.length;
    if (totalAttempted > MAX_RESTORE_ROWS) {
      throw new DomainError('Backup file exceeds maximum allowed record count.', 400, 'BACKUP_TOO_LARGE');
    }

    const nowIso = new Date().toISOString();
    const sanitizedIncomes: IncomeRecord[] = [];
    for (const inc of payload.data.incomes) {
      if (
        !inc ||
        !isUuid(inc.id) ||
        !isValidRestoreAmount(inc.amount_mmk) ||
        !isValidRestoreAmount(inc.amount_thb) ||
        (toMinorUnits(inc.amount_mmk) <= 0 && toMinorUnits(inc.amount_thb) <= 0)
      ) {
        throw new DomainError('Backup contains invalid income record.', 400, 'INVALID_BACKUP_INCOME');
      }
      const createdAt = parseSafeTimestamp(inc.created_at, nowIso);
      sanitizedIncomes.push({
        id: inc.id,
        amount_mmk: fromMinorUnits(toMinorUnits(inc.amount_mmk)),
        amount_thb: fromMinorUnits(toMinorUnits(inc.amount_thb)),
        note: sanitizeText(inc.note, 500),
        created_at: createdAt,
        updated_at: parseSafeTimestamp(inc.updated_at, createdAt),
      });
    }

    const sanitizedExpenses: ExpenseRecord[] = [];
    for (const exp of payload.data.expenses) {
      const description = sanitizeText(exp?.description, 300);
      if (
        !exp ||
        !isUuid(exp.id) ||
        !['personal', 'business', 'advance'].includes(exp.category) ||
        !description ||
        !isValidRestoreAmount(exp.amount_mmk) ||
        !isValidRestoreAmount(exp.amount_thb) ||
        (toMinorUnits(exp.amount_mmk) <= 0 && toMinorUnits(exp.amount_thb) <= 0)
      ) {
        throw new DomainError('Backup contains invalid expense record.', 400, 'INVALID_BACKUP_EXPENSE');
      }
      const createdAt = parseSafeTimestamp(exp.created_at, nowIso);
      sanitizedExpenses.push({
        id: exp.id,
        category: exp.category,
        description,
        amount_mmk: fromMinorUnits(toMinorUnits(exp.amount_mmk)),
        amount_thb: fromMinorUnits(toMinorUnits(exp.amount_thb)),
        note: sanitizeText(exp.note, 500),
        created_at: createdAt,
        updated_at: parseSafeTimestamp(exp.updated_at, createdAt),
      });
    }

    const sanitizedRepayments: AdvanceRepaymentRecord[] = [];
    for (const rep of payload.data.advance_repayments) {
      if (
        !rep ||
        !isUuid(rep.id) ||
        !isUuid(rep.expense_id) ||
        !isValidRestoreAmount(rep.amount_mmk) ||
        !isValidRestoreAmount(rep.amount_thb) ||
        (toMinorUnits(rep.amount_mmk) <= 0 && toMinorUnits(rep.amount_thb) <= 0)
      ) {
        throw new DomainError('Backup contains invalid repayment record.', 400, 'INVALID_BACKUP_REPAYMENT');
      }
      const createdAt = parseSafeTimestamp(rep.created_at, nowIso);
      sanitizedRepayments.push({
        id: rep.id,
        expense_id: rep.expense_id,
        amount_mmk: fromMinorUnits(toMinorUnits(rep.amount_mmk)),
        amount_thb: fromMinorUnits(toMinorUnits(rep.amount_thb)),
        note: sanitizeText(rep.note, 500),
        created_at: createdAt,
        updated_at: parseSafeTimestamp(rep.updated_at, createdAt),
      });
    }

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('restore_ledger_backup', {
        p_incomes: sanitizedIncomes,
        p_expenses: sanitizedExpenses,
        p_repayments: sanitizedRepayments,
      });
      if (error) throw new DomainError(error.message, 400, 'RESTORE_FAILED');
      const incomesAdded = Number(data?.incomesAdded ?? 0);
      const expensesAdded = Number(data?.expensesAdded ?? 0);
      const repaymentsAdded = Number(data?.repaymentsAdded ?? 0);
      return {
        incomesAdded,
        expensesAdded,
        repaymentsAdded,
        skippedDuplicates: Math.max(0, totalAttempted - (incomesAdded + expensesAdded + repaymentsAdded)),
      };
    }

    const tx = this.sqlite!.transaction(() => {
      let incomesAdded = 0;
      let expensesAdded = 0;
      let repaymentsAdded = 0;

      const insIncome = this.sqlite!.prepare(
        'INSERT OR IGNORE INTO incomes (id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      );
      for (const inc of sanitizedIncomes) {
        const res = insIncome.run(inc.id, inc.amount_mmk, inc.amount_thb, inc.note, inc.created_at, inc.updated_at);
        incomesAdded += res.changes;
      }

      const insExpense = this.sqlite!.prepare(
        'INSERT OR IGNORE INTO expenses (id, category, description, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const exp of sanitizedExpenses) {
        const res = insExpense.run(
          exp.id,
          exp.category,
          exp.description,
          exp.amount_mmk,
          exp.amount_thb,
          exp.note,
          exp.created_at,
          exp.updated_at
        );
        expensesAdded += res.changes;
      }

      const insRep = this.sqlite!.prepare(
        'INSERT OR IGNORE INTO advance_repayments (id, expense_id, amount_mmk, amount_thb, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const rep of sanitizedRepayments) {
        const existingRep = this.sqlite!.prepare('SELECT id FROM advance_repayments WHERE id = ?').get(rep.id);
        if (existingRep) continue;

        const exp = this.sqlite!.prepare('SELECT * FROM expenses WHERE id = ?').get(rep.expense_id) as
          | ExpenseRecord
          | undefined;
        const currentReps = this.sqlite!
          .prepare('SELECT id, amount_mmk, amount_thb FROM advance_repayments WHERE expense_id = ?')
          .all(rep.expense_id) as Array<Pick<AdvanceRepaymentRecord, 'id' | 'amount_mmk' | 'amount_thb'>>;

        const check = validateRepaymentLimits({
          expense: exp ?? null,
          existingRepayments: currentReps,
          newAmountMmk: rep.amount_mmk,
          newAmountThb: rep.amount_thb,
        });
        if (!check.allowed) {
          throw new DomainError('Backup repayment violates advance limit.', 400, 'INVALID_BACKUP_REPAYMENT');
        }

        const res = insRep.run(
          rep.id,
          rep.expense_id,
          rep.amount_mmk,
          rep.amount_thb,
          rep.note,
          rep.created_at,
          rep.updated_at
        );
        repaymentsAdded += res.changes;
      }

      return {
        incomesAdded,
        expensesAdded,
        repaymentsAdded,
        skippedDuplicates: Math.max(0, totalAttempted - (incomesAdded + expensesAdded + repaymentsAdded)),
      };
    });

    return tx();
  }
}

export const db = new LedgerDatabaseService();
