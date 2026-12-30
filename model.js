// Pure logic for the Family Bill Book: parsing sheet rows, the monthly
// roll-forward rules, totals, and pay dates. No network calls live here.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const STATUS = {
  NONE: '–',
  PENDING: '⏳ Pending',
  PAID: '✓ Paid',
  PAID_OFF: '★ PaidOff',
  AUTOPAY: '⟳ AutoPay',
};
export const STATUS_LIST = [STATUS.NONE, STATUS.PENDING, STATUS.PAID, STATUS.PAID_OFF, STATUS.AUTOPAY];
// AutoPay is deliberately not "done": it stays under To pay until someone confirms it was paid.
export const DONE_STATUSES = [STATUS.PAID, STATUS.PAID_OFF];
export const TO_PAY_STATUSES = [STATUS.NONE, STATUS.AUTOPAY];

export const CATEGORIES = [
  'Housing', 'Utilities', 'Insurance/Auto', 'Credit Cards', 'Loans', 'Family', 'Subscriptions', 'Giving', 'Other',
];
export const ACTIVE_VALUES = ['Yes', 'No', 'AutoPay'];
export const APP_TAB = 'App';

// ---------- small helpers ----------

export function text(v) {
  return v == null ? '' : String(v).trim();
}

export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

export function parseMonthTitle(title) {
  const match = /^([A-Za-z]{3})\s(\d{4})$/.exec(String(title).trim());
  if (!match) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === match[1].toLowerCase());
  if (month < 0) return null;
  return { month, year: Number(match[2]) };
}

// Matches older book tab names like "Jan 25", "June 25", "Sept 25", "Oct 2025", "Jan'19".
export function parseLegacyMonthTitle(title, fallbackYear = null) {
  const match = /^([A-Za-z]{3,9})[\s'’\-]*(\d{2,4})?$/.exec(String(title).trim());
  if (!match) return null;
  const prefix = match[1].slice(0, 3).toLowerCase();
  const month = MONTHS.findIndex((x) => x.toLowerCase() === prefix);
  if (month < 0) return null;
  let year = fallbackYear;
  if (match[2]) {
    const raw = Number(match[2]);
    year = raw < 100 ? 2000 + raw : raw;
  }
  return year ? { month, year } : null;
}

export function monthTitle(year, month) {
  return `${MONTHS[month]} ${year}`;
}

// Tolerant status matching, so "Paid" and "✓ Paid" both count as paid.
export function normalizeStatus(value) {
  const t = text(value).toLowerCase();
  if (t.includes('pending')) return STATUS.PENDING;
  if (/paid\s*off|pay\s*off/.test(t)) return STATUS.PAID_OFF;
  if (t.includes('autopay')) return STATUS.AUTOPAY;
  if (t.includes('paid')) return STATUS.PAID;
  return STATUS.NONE;
}

export function isWebUrl(url) {
  return /^https?:\/\//i.test(text(url));
}

export function parseSpreadsheetId(input) {
  const t = text(input);
  if (!t) return null;
  const fromUrl = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(t);
  if (fromUrl) return fromUrl[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(t)) return t;
  return null;
}

export function parseHyperlink(formula) {
  const f = text(formula);
  const match = /HYPERLINK\(\s*"([^"]+)"/i.exec(f);
  if (match) return isWebUrl(match[1]) ? match[1].trim() : '';
  if (isWebUrl(f)) return f;
  return '';
}

export function hyperlinkFormula(url) {
  const clean = text(url).replace(/[\r\n\t]/g, '');
  if (!isWebUrl(clean)) return '';
  const safeUrl = clean.replace(/"/g, '%22');
  const label = clean.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
  return `=HYPERLINK("${safeUrl}","${label.replace(/"/g, '')}")`;
}

// True when a note looks like it contains a username or password.
export function looksLikeLogin(note) {
  return /password|passwd|\bpw\b|pass:|login:|\S+@\S+\s*\/\s*\S+/i.test(String(note || ''));
}

// Opens the newest year this account can reach. A book that is not shared (403) or is gone (404)
// is skipped, so one bad book does not lock the person out of the others.
export async function openNewestAvailable(years, open) {
  const skipped = [];
  let failure = null;
  for (const { year } of [...years].sort((a, b) => b.year - a.year)) {
    try {
      await open(year);
      return skipped;
    } catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      failure = failure || e;
      skipped.push(year);
    }
  }
  throw failure || new Error('No bill books are listed.');
}

// ---------- Google Sheets serial dates (day 0 = Dec 30, 1899) ----------

export function serialToDate(serial) {
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
}

export function dateToSerial(year, month, day) {
  return Math.round((Date.UTC(year, month, day) - Date.UTC(1899, 11, 30)) / 86400000);
}

export function todaySerial() {
  const d = new Date();
  return dateToSerial(d.getFullYear(), d.getMonth(), d.getDate());
}

export function fmtDate(serial) {
  return serialToDate(serial).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

function fmtMonthDay(serial) {
  const d = serialToDate(serial);
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}`;
}

// ---------- parsing ----------

// rows: values of 'Setup'!B1:I200 (row 1 is rows[0]).
export function parseSetup(rows = []) {
  const headerIdx = rows.findIndex((r) => text((r || [])[0]) === 'Bill');
  if (headerIdx < 0) return { headerRow: null, lastRow: null, bills: [] };
  const bills = [];
  let lastRow = headerIdx + 1;
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const bill = text(r[0]);
    if (!bill) continue;
    const active = text(r[6]);
    if (!ACTIVE_VALUES.includes(active)) break; // we have walked past the bill list
    bills.push({
      row: i + 1,
      bill,
      category: text(r[1]),
      dueDay: num(r[2]),
      defaultAmount: num(r[3]) ?? 0,
      account: text(r[4]),
      url: text(r[5]),
      active,
      notes: text(r[7]),
    });
    lastRow = i + 1;
  }
  return { headerRow: headerIdx + 1, lastRow, bills };
}

// rows: values of 'Month'!B1:J200 (UNFORMATTED). formulaRows: 'Month'!H1:H200 (FORMULA).
// Columns: B Due, C Bill, D Amount, E Paid, F Status, G Notes, H Link, J Category.
export function parseMonth(rows = [], formulaRows = []) {
  let totalsRow = null;
  for (let i = 0; i < rows.length; i++) {
    if (text((rows[i] || [])[1]) === 'TOTALS') {
      totalsRow = i + 1;
      break;
    }
  }
  const end = totalsRow ?? rows.length + 1;
  const bills = [];
  let emptyRow = null;
  for (let row = 6; row < end; row++) {
    const r = rows[row - 1] || [];
    const bill = text(r[1]);
    if (!bill) {
      if (emptyRow === null) emptyRow = row;
      continue;
    }
    bills.push({
      row,
      due: num(r[0]),
      bill,
      amount: num(r[2]),
      paid: num(r[3]),
      status: normalizeStatus(r[4]),
      notes: text(r[5]),
      url: parseHyperlink((formulaRows[row - 1] || [])[0]),
      category: text(r[8]),
    });
  }
  return { totalsRow, emptyRow, bills };
}

// Parses older bill books (2017–2025): A Due Date, B Bill, C Amount, D Paid, E Site.
export function parseLegacyMonth(rows = []) {
  const bills = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const bill = text(r[1]);
    if (!bill || /^total/i.test(bill)) continue;
    let due = num(r[0]);
    if (due == null) {
      const mDue = /(\d{1,2})\s*$/.exec(text(r[0])) || /(\d{1,2})/.exec(text(r[0]));
      if (mDue) {
        const d = Number(mDue[1]);
        if (d >= 1 && d <= 31) due = d;
      }
    }
    const amount = num(r[2]);
    const paid = num(r[3]);
    bills.push({
      row: i + 1,
      due,
      bill,
      amount,
      paid,
      status: (paid || 0) > 0 ? STATUS.PAID : STATUS.NONE,
      notes: '',
      url: text(r[4]),
      category: 'Other',
    });
  }
  return { totalsRow: null, emptyRow: null, bills };
}

function personName(header, fallback) {
  const cleaned = text(header).replace(/\s*\([^)]*\)\s*$/, '').trim();
  return cleaned || fallback;
}

// rows: values of 'Income'!B1:J60 (column B is index 0). Pay dates are serial numbers.
// Earner 1: B Pay Date, C Period, D Expected. Earner 2: G Pay Date, H Period, I Expected.
// Section headers (typically row 5, cols B and G) supply the display names dynamically.
export function parseIncome(rows = []) {
  let primaryHeader = '';
  let secondaryHeader = '';
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = rows[i] || [];
    const a = text(r[0]);
    const b = text(r[5]);
    if (/^pay\s*date$/i.test(a) || /^pay\s*date$/i.test(b)) break;
    if (a && b && !/^income\b/i.test(a)) {
      primaryHeader = a;
      secondaryHeader = b;
    }
  }
  const primary = [];
  const secondary = [];
  rows.forEach((raw, i) => {
    const r = raw || [];
    const rowNum = i + 1;
    if (typeof r[0] === 'number' && r[0] > 30000) {
      primary.push({ row: rowNum, date: r[0], period: text(r[1]), expected: num(r[2]) });
    }
    if (typeof r[5] === 'number' && r[5] > 30000) {
      secondary.push({ row: rowNum, date: r[5], period: text(r[6]), expected: num(r[7]) });
    }
  });
  return {
    primary: {
      name: personName(primaryHeader, 'Person 1'),
      header: primaryHeader || 'Person 1 (biweekly)',
      entries: primary,
    },
    secondary: {
      name: personName(secondaryHeader, 'Person 2'),
      header: secondaryHeader || 'Person 2 (1st & 16th)',
      entries: secondary,
    },
  };
}

// ---------- monthly totals and grouping ----------

// What a bill counts for: the expected amount, or what was paid when no expected amount was entered.
export function billAmount(bill) {
  return bill.amount || bill.paid || 0;
}

// Mirrors the sheet's own header: Expected/Paid/Remaining, and "X/Y bills handled"
// where Y counts bills with an amount.
export function summarize(bills) {
  const expected = round2(bills.reduce((s, b) => s + billAmount(b), 0));
  const paid = round2(bills.reduce((s, b) => s + (b.paid || 0), 0));
  const remaining = round2(Math.max(expected - paid, 0));
  const doneAll = bills.filter((b) => DONE_STATUSES.includes(b.status)).length;
  const total = bills.filter((b) => billAmount(b) > 0).length;
  const done = Math.min(doneAll, total);
  const pct = expected > 0 ? Math.round((paid / expected) * 100) : null;
  return { expected, paid, remaining, pct, done, total };
}

export function groupBills(bills) {
  const sorted = [...bills].sort((a, b) => (a.due ?? 999) - (b.due ?? 999) || a.bill.localeCompare(b.bill));
  return {
    toPay: sorted.filter((b) => TO_PAY_STATUSES.includes(b.status)),
    pending: sorted.filter((b) => b.status === STATUS.PENDING),
    done: sorted.filter((b) => DONE_STATUSES.includes(b.status)),
  };
}

// Returns 'overdue', 'soon' (within 5 days), or null for an unpaid bill in the current month.
export function dueUrgency(bill, year, monthIdx, now = new Date()) {
  if (!bill || !bill.due || DONE_STATUSES.includes(bill.status)) return null;
  if (year !== now.getFullYear() || monthIdx !== now.getMonth()) return null;
  const diff = bill.due - now.getDate();
  if (diff < 0) return 'overdue';
  if (diff <= 5) return 'soon';
  return null;
}

// ---------- roll-forward (mirrors the Create New Month Apps Script) ----------

// Yes -> added with "–", AutoPay -> added with "⟳ AutoPay", No -> skipped.
// Sorted by due day; bills with no due day go last; ties sort by name.
export function planMonth(bills) {
  return bills
    .filter((b) => b.active === 'Yes' || b.active === 'AutoPay')
    .map((b) => ({
      bill: b.bill,
      category: b.category || 'Other',
      due: b.dueDay ?? null,
      amount: b.defaultAmount > 0 ? b.defaultAmount : null,
      status: b.active === 'AutoPay' ? STATUS.AUTOPAY : STATUS.NONE,
      notes: b.notes,
      url: b.url,
    }))
    .sort((a, b) => ((a.due ?? 999) - (b.due ?? 999)) || a.bill.localeCompare(b.bill));
}

export function previewPlan(bills) {
  const plan = planMonth(bills);
  return {
    added: plan.length,
    autopay: plan.filter((p) => p.status === STATUS.AUTOPAY).length,
    skipped: bills.length - plan.length,
  };
}

// ---------- pay calendar ----------

export function lastWithExpected(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].expected != null) return list[i];
  }
  return null;
}

// Primary earner: every 14 days from the last known pay date.
// Secondary earner: the 1st and 16th of each month. Both are estimates for a new year.
export function estimatePaySchedule(year, lastBiweeklySerial, biweeklyAmount, semiMonthlyAmount) {
  const start = dateToSerial(year, 0, 1);
  const end = dateToSerial(year + 1, 0, 1);
  const primary = [];
  for (let s = lastBiweeklySerial + 14; s < end; s += 14) {
    if (s >= start) primary.push({ date: s, period: fmtMonthDay(s), expected: biweeklyAmount });
  }
  const secondary = [];
  for (let mo = 0; mo < 12; mo++) {
    const lastDay = new Date(Date.UTC(year, mo + 1, 0)).getUTCDate();
    secondary.push({ date: dateToSerial(year, mo, 1), period: `1-15 ${MONTHS[mo]}`, expected: semiMonthlyAmount });
    secondary.push({ date: dateToSerial(year, mo, 16), period: `16-${lastDay} ${MONTHS[mo]}`, expected: semiMonthlyAmount });
  }
  return { primary, secondary };
}
