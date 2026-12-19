import type { jsPDF as JsPDFType } from 'jspdf';
import type {
  AdvanceRepaymentRecord,
  ExpenseRecord,
  IncomeRecord,
  ReportSummary,
  UserPreferences,
} from '../types/index.ts';
import type { StringsSchema } from '../strings/index.ts';
import { formatAmount, formatDateTime, formatPlainNumber } from './format.ts';

function containsMyanmar(text: string): boolean {
  return /[\u1000-\u109F]/.test(text);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

let cachedLatinFontBase64: string | null = null;
let cachedMyanmarFontBase64: string | null = null;

async function fetchFontBase64(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return arrayBufferToBase64(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function registerPdfFonts(doc: JsPDFType): Promise<{ latinFont: string; myanmarFont: string }> {
  if (cachedLatinFontBase64 === null || cachedMyanmarFontBase64 === null) {
    const [latin, myanmar] = await Promise.all([
      cachedLatinFontBase64 === null ? fetchFontBase64('/fonts/NotoSans-Regular.ttf') : cachedLatinFontBase64,
      cachedMyanmarFontBase64 === null ? fetchFontBase64('/fonts/NotoSansMyanmar-Regular.ttf') : cachedMyanmarFontBase64,
    ]);
    if (latin) cachedLatinFontBase64 = latin;
    if (myanmar) cachedMyanmarFontBase64 = myanmar;
  }

  let latinFont = 'helvetica';
  if (cachedLatinFontBase64) {
    doc.addFileToVFS('NotoSans-Regular.ttf', cachedLatinFontBase64);
    doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
    latinFont = 'NotoSans';
  }

  let myanmarFont = 'helvetica';
  if (cachedMyanmarFontBase64) {
    doc.addFileToVFS('NotoSansMyanmar-Regular.ttf', cachedMyanmarFontBase64);
    doc.addFont('NotoSansMyanmar-Regular.ttf', 'NotoSansMyanmar', 'normal');
    myanmarFont = 'NotoSansMyanmar';
  }

  return { latinFont, myanmarFont };
}

export async function exportIncomesExcel(
  rows: IncomeRecord[],
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const XLSX = await import('xlsx');
  const sheetRows = rows.map((row, idx) => ({
    [strings.common.rowNo]: idx + 1,
    [strings.common.dateTime]: formatDateTime(row.created_at, prefs),
    [strings.income.amountMmkLabel]: row.amount_mmk,
    [strings.income.amountThbLabel]: row.amount_thb,
    [strings.common.note]: row.note,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Incomes');
  XLSX.writeFile(wb, `incomes_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function exportExpensesExcel(
  rows: ExpenseRecord[],
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const XLSX = await import('xlsx');
  const categoryLabel = (c: ExpenseRecord['category']) =>
    c === 'personal'
      ? strings.categories.personal
      : c === 'business'
        ? strings.categories.business
        : strings.categories.advance;

  const sheetRows = rows.map((row, idx) => ({
    [strings.common.rowNo]: idx + 1,
    [strings.common.dateTime]: formatDateTime(row.created_at, prefs),
    [strings.expenses.categoryLabel]: categoryLabel(row.category),
    [strings.expenses.descriptionLabel]: row.description,
    [strings.expenses.amountMmkLabel]: row.amount_mmk,
    [strings.expenses.amountThbLabel]: row.amount_thb,
    [strings.common.note]: row.note,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
  XLSX.writeFile(wb, `expenses_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function exportRepaymentsExcel(
  rows: AdvanceRepaymentRecord[],
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const XLSX = await import('xlsx');
  const sheetRows = rows.map((row, idx) => ({
    [strings.common.rowNo]: idx + 1,
    [strings.common.dateTime]: formatDateTime(row.created_at, prefs),
    [strings.repayments.advanceItem]: row.expense_description || row.expense_id,
    [strings.repayments.repayMmkLabel]: row.amount_mmk,
    [strings.repayments.repayThbLabel]: row.amount_thb,
    [strings.common.note]: row.note,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Repayments');
  XLSX.writeFile(wb, `advance_repayments_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function exportMonthlyReportExcel(
  report: ReportSummary,
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const generatedStr = formatDateTime(new Date().toISOString(), prefs);

  const summaryRows = [
    {
      Metric: strings.reports.periodLabel,
      MMK: report.periodLabel,
      THB: report.periodLabel,
    },
    {
      Metric: strings.reports.generatedOn,
      MMK: generatedStr,
      THB: generatedStr,
    },
    {
      Metric: strings.reports.incomeMmk + ' / ' + strings.reports.incomeThb,
      MMK: report.incomeMmk,
      THB: report.incomeThb,
    },
    {
      Metric: strings.reports.expenseMmk + ' / ' + strings.reports.expenseThb,
      MMK: report.expenseMmk,
      THB: report.expenseThb,
    },
    {
      Metric: strings.reports.repaymentMmk + ' / ' + strings.reports.repaymentThb,
      MMK: report.repaymentMmk,
      THB: report.repaymentThb,
    },
    {
      Metric: strings.reports.balanceMovementMmk + ' / ' + strings.reports.balanceMovementThb,
      MMK: report.balanceMovementMmk,
      THB: report.balanceMovementThb,
    },
    {
      Metric: strings.reports.outstandingAdvanceMmk + ' / ' + strings.reports.outstandingAdvanceThb,
      MMK: report.outstandingAdvanceMmk,
      THB: report.outstandingAdvanceThb,
    },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const categoryRows = report.categoryBreakdown.map((item) => ({
    Category:
      item.category === 'personal'
        ? strings.categories.personal
        : item.category === 'business'
          ? strings.categories.business
          : strings.categories.advance,
    MMK: item.amount_mmk,
    'MMK %': item.percent_mmk,
    THB: item.amount_thb,
    'THB %': item.percent_thb,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(categoryRows), 'Categories');

  const trendRows = report.monthlySeries.map((p) => ({
    Month: p.month,
    'Income (MMK)': p.income_mmk,
    'Expense (MMK)': p.expense_mmk,
    'Repayment (MMK)': p.repayment_mmk,
    'Income (THB)': p.income_thb,
    'Expense (THB)': p.expense_thb,
    'Repayment (THB)': p.repayment_thb,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trendRows), 'MonthlyTrend');

  XLSX.writeFile(wb, `financial_report_${report.startDate}_to_${report.endDate}.xlsx`);
}

export async function exportMonthlyReportPdf(
  report: ReportSummary,
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const { latinFont, myanmarFont } = await registerPdfFonts(doc);

  const pickFont = (text: string) => (containsMyanmar(text) ? myanmarFont : latinFont);
  const generatedStr = formatDateTime(new Date().toISOString(), prefs);

  doc.setFont(pickFont(strings.appName), 'normal');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(strings.appName, 40, 44);

  doc.setFont(pickFont(strings.reports.title), 'normal');
  doc.setFontSize(12);
  doc.setTextColor(71, 85, 105);
  doc.text(strings.reports.title, 40, 64);

  doc.setFontSize(9.5);
  const periodText = `${strings.reports.periodLabel}: ${report.startDate} - ${report.endDate}`;
  const genText = `${strings.reports.generatedOn}: ${generatedStr}`;
  doc.setFont(pickFont(periodText), 'normal');
  doc.text(periodText, 40, 84);
  doc.setFont(pickFont(genText), 'normal');
  doc.text(genText, 40, 98);

  autoTable(doc, {
    startY: 118,
    head: [[strings.reports.periodLabel, strings.common.mmk, strings.common.thb]],
    body: [
      [
        strings.dashboard.chartIncome,
        formatAmount(report.incomeMmk, 'MMK', prefs),
        formatAmount(report.incomeThb, 'THB', prefs),
      ],
      [
        strings.dashboard.chartExpense,
        formatAmount(report.expenseMmk, 'MMK', prefs),
        formatAmount(report.expenseThb, 'THB', prefs),
      ],
      [
        strings.dashboard.chartRepayment,
        formatAmount(report.repaymentMmk, 'MMK', prefs),
        formatAmount(report.repaymentThb, 'THB', prefs),
      ],
      [
        `${strings.reports.balanceMovementMmk} / ${strings.reports.balanceMovementThb}`,
        formatAmount(report.balanceMovementMmk, 'MMK', prefs),
        formatAmount(report.balanceMovementThb, 'THB', prefs),
      ],
      [
        `${strings.reports.outstandingAdvanceMmk} / ${strings.reports.outstandingAdvanceThb}`,
        formatAmount(report.outstandingAdvanceMmk, 'MMK', prefs),
        formatAmount(report.outstandingAdvanceThb, 'THB', prefs),
      ],
    ],
    styles: {
      font: prefs.language === 'my' ? myanmarFont : latinFont,
      fontSize: 9.5,
      cellPadding: 7,
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      font: prefs.language === 'my' ? myanmarFont : latinFont,
    },
    didParseCell: (data) => {
      data.cell.styles.font = pickFont(String(data.cell.raw ?? ''));
    },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 280;
  doc.setFont(pickFont(strings.reports.categoryReportTitle), 'normal');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(strings.reports.categoryReportTitle, 40, lastY + 26);

  autoTable(doc, {
    startY: lastY + 36,
    head: [[strings.expenses.categoryLabel, strings.common.mmk, 'MMK %', strings.common.thb, 'THB %']],
    body: report.categoryBreakdown.map((item) => [
      item.category === 'personal'
        ? strings.categories.personal
        : item.category === 'business'
          ? strings.categories.business
          : strings.categories.advance,
      formatPlainNumber(item.amount_mmk, prefs.decimalMode),
      `${item.percent_mmk}%`,
      formatPlainNumber(item.amount_thb, prefs.decimalMode),
      `${item.percent_thb}%`,
    ]),
    styles: {
      font: prefs.language === 'my' ? myanmarFont : latinFont,
      fontSize: 9.5,
      cellPadding: 7,
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
    },
    didParseCell: (data) => {
      data.cell.styles.font = pickFont(String(data.cell.raw ?? ''));
    },
  });

  doc.save(`financial_report_${report.startDate}_to_${report.endDate}.pdf`);
}
