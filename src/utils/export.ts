import type { jsPDF as JsPDFType } from 'jspdf';
import type { Row } from 'write-excel-file/browser';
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

/**
 * Neutralize spreadsheet formula injection in untrusted text cells
 * before exporting to Excel/CSV formats.
 */
function safeTextCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function headerRow(labels: string[]): Row {
  return labels.map((label) => ({
    value: safeTextCell(label),
    fontWeight: 'bold' as const,
  }));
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
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const data: Row[] = [
    headerRow([
      strings.common.rowNo,
      strings.common.dateTime,
      strings.income.amountMmkLabel,
      strings.income.amountThbLabel,
      strings.common.note,
    ]),
    ...rows.map((row, idx): Row => [
      { type: Number, value: idx + 1 },
      { type: String, value: safeTextCell(formatDateTime(row.created_at, prefs)) },
      { type: Number, value: Number(row.amount_mmk) || 0 },
      { type: Number, value: Number(row.amount_thb) || 0 },
      { type: String, value: safeTextCell(row.note) },
    ]),
  ];
  await writeXlsxFile(data, { sheet: 'Incomes' }).toFile(
    `incomes_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportExpensesExcel(
  rows: ExpenseRecord[],
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const categoryLabel = (c: ExpenseRecord['category']) =>
    c === 'personal'
      ? strings.categories.personal
      : c === 'business'
        ? strings.categories.business
        : strings.categories.advance;

  const data: Row[] = [
    headerRow([
      strings.common.rowNo,
      strings.common.dateTime,
      strings.expenses.categoryLabel,
      strings.expenses.descriptionLabel,
      strings.expenses.amountMmkLabel,
      strings.expenses.amountThbLabel,
      strings.common.note,
    ]),
    ...rows.map((row, idx): Row => [
      { type: Number, value: idx + 1 },
      { type: String, value: safeTextCell(formatDateTime(row.created_at, prefs)) },
      { type: String, value: safeTextCell(categoryLabel(row.category)) },
      { type: String, value: safeTextCell(row.description) },
      { type: Number, value: Number(row.amount_mmk) || 0 },
      { type: Number, value: Number(row.amount_thb) || 0 },
      { type: String, value: safeTextCell(row.note) },
    ]),
  ];
  await writeXlsxFile(data, { sheet: 'Expenses' }).toFile(
    `expenses_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportRepaymentsExcel(
  rows: AdvanceRepaymentRecord[],
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const data: Row[] = [
    headerRow([
      strings.common.rowNo,
      strings.common.dateTime,
      strings.repayments.advanceItem,
      strings.repayments.repayMmkLabel,
      strings.repayments.repayThbLabel,
      strings.common.note,
    ]),
    ...rows.map((row, idx): Row => [
      { type: Number, value: idx + 1 },
      { type: String, value: safeTextCell(formatDateTime(row.created_at, prefs)) },
      { type: String, value: safeTextCell(row.expense_description || row.expense_id) },
      { type: Number, value: Number(row.amount_mmk) || 0 },
      { type: Number, value: Number(row.amount_thb) || 0 },
      { type: String, value: safeTextCell(row.note) },
    ]),
  ];
  await writeXlsxFile(data, { sheet: 'Repayments' }).toFile(
    `advance_repayments_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export async function exportMonthlyReportExcel(
  report: ReportSummary,
  strings: StringsSchema,
  prefs: UserPreferences
): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const generatedStr = safeTextCell(formatDateTime(new Date().toISOString(), prefs));
  const categoryName = (cat: string) =>
    cat === 'personal'
      ? strings.categories.personal
      : cat === 'business'
        ? strings.categories.business
        : strings.categories.advance;

  const summaryData: Row[] = [
    headerRow(['Metric', 'MMK', 'THB']),
    [
      { type: String, value: safeTextCell(strings.reports.periodLabel) },
      { type: String, value: safeTextCell(report.periodLabel) },
      { type: String, value: safeTextCell(report.periodLabel) },
    ],
    [
      { type: String, value: safeTextCell(strings.reports.generatedOn) },
      { type: String, value: generatedStr },
      { type: String, value: generatedStr },
    ],
    [
      { type: String, value: safeTextCell(`${strings.reports.incomeMmk} / ${strings.reports.incomeThb}`) },
      { type: Number, value: Number(report.incomeMmk) || 0 },
      { type: Number, value: Number(report.incomeThb) || 0 },
    ],
    [
      { type: String, value: safeTextCell(`${strings.reports.expenseMmk} / ${strings.reports.expenseThb}`) },
      { type: Number, value: Number(report.expenseMmk) || 0 },
      { type: Number, value: Number(report.expenseThb) || 0 },
    ],
    [
      { type: String, value: safeTextCell(`${strings.reports.repaymentMmk} / ${strings.reports.repaymentThb}`) },
      { type: Number, value: Number(report.repaymentMmk) || 0 },
      { type: Number, value: Number(report.repaymentThb) || 0 },
    ],
    [
      { type: String, value: safeTextCell(`${strings.reports.balanceMovementMmk} / ${strings.reports.balanceMovementThb}`) },
      { type: Number, value: Number(report.balanceMovementMmk) || 0 },
      { type: Number, value: Number(report.balanceMovementThb) || 0 },
    ],
    [
      { type: String, value: safeTextCell(`${strings.reports.outstandingAdvanceMmk} / ${strings.reports.outstandingAdvanceThb}`) },
      { type: Number, value: Number(report.outstandingAdvanceMmk) || 0 },
      { type: Number, value: Number(report.outstandingAdvanceThb) || 0 },
    ],
  ];

  const categoryData: Row[] = [
    headerRow(['Category', 'MMK', 'MMK %', 'THB', 'THB %']),
    ...report.categoryBreakdown.map((item): Row => [
      { type: String, value: safeTextCell(categoryName(item.category)) },
      { type: Number, value: Number(item.amount_mmk) || 0 },
      { type: Number, value: Number(item.percent_mmk) || 0 },
      { type: Number, value: Number(item.amount_thb) || 0 },
      { type: Number, value: Number(item.percent_thb) || 0 },
    ]),
  ];

  const trendData: Row[] = [
    headerRow([
      'Month',
      'Income (MMK)',
      'Expense (MMK)',
      'Repayment (MMK)',
      'Income (THB)',
      'Expense (THB)',
      'Repayment (THB)',
    ]),
    ...report.monthlySeries.map((p): Row => [
      { type: String, value: safeTextCell(p.month) },
      { type: Number, value: Number(p.income_mmk) || 0 },
      { type: Number, value: Number(p.expense_mmk) || 0 },
      { type: Number, value: Number(p.repayment_mmk) || 0 },
      { type: Number, value: Number(p.income_thb) || 0 },
      { type: Number, value: Number(p.expense_thb) || 0 },
      { type: Number, value: Number(p.repayment_thb) || 0 },
    ]),
  ];

  await writeXlsxFile([
    { sheet: 'Summary', data: summaryData },
    { sheet: 'Categories', data: categoryData },
    { sheet: 'MonthlyTrend', data: trendData },
  ]).toFile(`financial_report_${report.startDate}_to_${report.endDate}.xlsx`);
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
