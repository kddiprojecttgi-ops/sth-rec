# Daily Expense Management System

A production-ready, bilingual (**Burmese default** / **English**) single-user financial ledger for managing **MMK (Myanmar Kyat)** and **THB (Thai Baht)** independently, with advance receivable repayment tracking, monthly & category reporting, Excel/PDF exports, immutable audit logs, JSON backup/restore, and PIN-protected session security.

## Key Features

- **Dual Independent Currency Ledgers (MMK & THB)**: Never mixes or auto-converts currencies. Uses `NUMERIC(18,2)` in PostgreSQL and exact integer minor-unit arithmetic in the backend.
- **Dashboard**: Six horizontal summary cards (Total MMK/THB Income, Current Month MMK/THB Expenses, Remaining MMK/THB Balance), Outstanding Advances, Recent Transactions, and separate MMK/THB Recharts visualizations.
- **Income & Expense Management**: Single- or dual-currency entry, Personal / Business / Advance categories, server-side search, multi-column sorting, date-range and currency filtering, pagination (20 / 50 / 100), and confirmation dialogs.
- **Advance & Repayment Tracking**: Treats `Advance` expenses as receivables, supports partial and multiple repayments, blocks repayments exceeding remaining MMK/THB balances at both application and database trigger levels, and protects advances with repayment history from unsafe deletion.
- **Reports & Exports**: Monthly and custom date-range reports with previous-month comparisons, category breakdowns, separate MMK/THB Bar/Line/Pie charts, SheetJS `.xlsx` exports, `jsPDF` + `autoTable` PDF export (with embedded **Noto Sans Myanmar** font support), and print-ready layout.
- **Audit History & Backup/Restore**: Database-triggered immutable audit logs (`INSERT` / `UPDATE` / `DELETE`), portable JSON backup export, and duplicate-safe validated restore.
- **PIN Security**: First-run numeric PIN setup (or `APP_PIN` env var), `scrypt` PIN hashing, HMAC-SHA256 signed Bearer session tokens stored in memory, rate-limiting & brute-force lockout, and automatic inactivity lock screen.

---

## Project Structure

```text
├── server.ts                        # Express + Vite dev/prod server (port 3000)
├── server/
│   ├── middleware/auth.ts           # Bearer session verification & security headers
│   ├── routes/auth.ts               # PIN setup, verify, logout, change-pin (rate-limited)
│   ├── routes/ledger.ts             # Dashboard, incomes, expenses, repayments, reports, audit, settings, backup
│   └── services/
│       ├── db.ts                    # Supabase PostgreSQL service (with local SQLite fallback when env unset)
│       ├── money.ts                 # Exact integer minor-unit financial math & validation
│       └── security.ts              # scrypt hashing, HMAC tokens, brute-force limiter
├── supabase/
│   └── migrations/
│       └── 001_initial_schema.sql   # Full PostgreSQL schema, constraints, triggers, RLS, RPC restore
├── src/
│   ├── strings/                     # my.ts (Burmese default), en.ts (English), index.ts
│   ├── components/                  # dashboard, income, expenses, repayments, reports, audit, settings, common
│   ├── services/api.ts              # In-memory Bearer token API client
│   ├── types/index.ts               # Shared TypeScript interfaces
│   └── utils/                       # format.ts, export.ts (SheetJS + jsPDF)
└── tests/ledger.test.ts             # Automated Vitest suite
```

---

## Database Setup (Supabase PostgreSQL)

1. Create a new project in [Supabase](https://supabase.com/).
2. Open the **SQL Editor** in your Supabase dashboard and execute the entire migration file:
   `supabase/migrations/001_initial_schema.sql`
   This creates:
   - `app_settings`, `incomes`, `expenses`, `advance_repayments`, and `audit_logs`
   - `NUMERIC(18,2)` columns and positive-amount `CHECK` constraints
   - Automatic `updated_at` and immutable `audit_logs` triggers
   - `FOR UPDATE` row-locking triggers validating advance repayment bounds
   - Row Level Security (`RLS`) policies blocking direct `anon`/`authenticated` browser access
   - Transactional `restore_ledger_backup` RPC function
3. Copy your project's **Project URL** (`SUPABASE_URL`) and **Service Role Key** (`SUPABASE_SERVICE_ROLE_KEY`) from **Project Settings -> API**.
4. Configure scheduled automated backups in Supabase (**Database -> Backups**).

> **Note on Local Preview Mode**: If `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are not yet configured in `.env`, the backend automatically runs against a local SQLite ledger (`./data/local_ledger.db`) with matching constraints and audit triggers so you can test and use the app immediately. Once `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, it connects directly to Supabase PostgreSQL.

---

## Local Development Instructions

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment variables**:
   Create a `.env` file from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SESSION_SECRET` (at least 32 random characters). Leave `APP_PIN` blank to configure and change your numeric PIN directly in the UI.
3. **Run the development server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.
4. **Run automated tests & typecheck**:
   ```bash
   npm test
   npm run lint
   ```

---

## Production Deployment Instructions

1. Set all environment variables securely on your hosting platform (Cloud Run, Render, Railway, Fly.io, or VPS behind HTTPS/TLS):
   - `NODE_ENV=production`
   - `SUPABASE_URL=...`
   - `SUPABASE_SERVICE_ROLE_KEY=...`
   - `SESSION_SECRET=...` (strong random 32+ char secret)
   - `APP_PIN=` (optional; leave empty to manage PIN inside the app database)
2. Build the frontend bundle:
   ```bash
   npm run build
   ```
3. Start the production server:
   ```bash
   npm start
   ```

---

## Security Checklist

- [x] **No Service Role Key in Frontend**: `SUPABASE_SERVICE_ROLE_KEY` is read strictly on the server in `server/services/db.ts` and never prefixed with `VITE_`.
- [x] **Row Level Security Enabled**: All tables enable RLS with restrictive policies denying direct client `anon`/`authenticated` queries.
- [x] **Server-Side PIN Verification**: Numeric PINs are hashed with per-record random salts using `crypto.scryptSync` and compared with `crypto.timingSafeEqual`.
- [x] **Signed Expiring Sessions**: HMAC-SHA256 signed tokens with server-side `token_version` revocation on logout and PIN change, held in browser memory (not `localStorage`).
- [x] **Brute-Force Protection**: IP-keyed rate limiter locks PIN attempts for 15 minutes after 5 consecutive failures (`429 Too Many Requests`).
- [x] **Auto-Lock**: Configurable client inactivity timeout automatically clears the in-memory token and displays the lock screen.
- [x] **Transactional Integrity & Audit Trail**: Repayment bounds and audit log entries are enforced inside database transactions/triggers.
- [x] **Production HTTPS**: Serve behind TLS/HTTPS in production so Bearer tokens and PIN submissions are encrypted in transit.
