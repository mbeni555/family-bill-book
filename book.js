// Reads and changes the bill workbooks. Uses sheets.js for raw API calls.
// Layout it relies on (same as the 2026 book):
//   Setup:   B Bill, C Category, D Due Day, E Default Amt, F Account, G Website, H Active, I Notes
//   Month:   B Due, C Bill, D Amount, E Paid, F Status, G Notes, H Link, J Category (hidden)
//            row 5 is the header, bills start at row 6, and a "TOTALS" row follows the last bill row.
//   Income:  B Pay Date, C Period, D Expected (earner 1); G Pay Date, H Period, I Expected (earner 2)
//   App:     hidden tab with one row per year: Year, Spreadsheet ID, Title, ReadOnly (optional)
//            plus optional row: Share, comma-separated family emails (for sharing new year books)
import * as api from './sheets.js';
import * as m from './model.js';

const q = (title) => `'${String(title).replace(/'/g, "''")}'`;

// Stops text that starts with = + - @ (or leading control whitespace) from being read as a formula.
const safe = (v) => (typeof v === 'string' && /^[\t\r\n]*[=+\-@]/.test(v) ? `'${v}` : (v ?? ''));

function requireTotals(month) {
  if (!month.totalsRow) throw new Error(`Could not find the TOTALS row on ${month.title}.`);
}

// ---------- loading ----------

// The list of year books + optional share emails from the private hidden "App" tab in the first book
// (plus any optional fallback archiveBooks in config.js).
export async function loadYearIndex(firstId, archiveBooks = []) {
  const first = await api.getBook(firstId);
  let fromApp = [];
  const shareSet = new Set();
  if (first.sheets.some((s) => s.title === m.APP_TAB)) {
    const [rows] = await api.batchGetValues(firstId, [`${q(m.APP_TAB)}!A1:D100`]);
    rows.slice(1).forEach((r) => {
      const colA = m.text((r || [])[0]);
      if (/^share$/i.test(colA)) {
        m.text(r[1])
          .split(/[,;\s]+/)
          .map((e) => e.trim().toLowerCase())
          .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
          .forEach((e) => shareSet.add(e));
        return;
      }
      const year = m.num(r[0]);
      const id = m.parseSpreadsheetId(r[1]);
      if (!year || !id) return;
      const readOnly = /^(yes|true|1|archive|readonly|read-only)$/i.test(m.text(r[3]));
      fromApp.push({ year, id, title: m.text(r[2]) || `${year} Bill Book`, readOnly });
    });
  }
  if (!fromApp.some((y) => !y.readOnly)) {
    const years = first.sheets
      .map((s) => m.parseMonthTitle(s.title))
      .filter(Boolean)
      .map((p) => p.year);
    const counts = {};
    years.forEach((y) => { counts[y] = (counts[y] || 0) + 1; });
    const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const activeYear = best ? Number(best) : new Date().getFullYear();
    fromApp = [
      ...fromApp.filter((y) => y.year !== activeYear),
      { year: activeYear, id: firstId, title: first.title, readOnly: false },
    ];
  }
  const seen = new Set(fromApp.map((y) => y.year));
  const archives = (archiveBooks || [])
    .filter((a) => a && a.year && a.id && !seen.has(a.year))
    .map((a) => ({ year: a.year, id: a.id, title: a.title || `${a.year} Bill Book`, readOnly: true }));
  return {
    years: [...archives, ...fromApp].sort((a, b) => a.year - b.year),
    shareEmails: [...shareSet],
  };
}

// Everything the screens need for one year's book, in as few requests as possible.
export async function loadBook(id, year, { readOnly = false } = {}) {
  const info = await api.getBook(id);
  if (readOnly) {
    const monthSheets = info.sheets
      .map((s) => ({ s, p: m.parseLegacyMonthTitle(s.title, year) }))
      .filter((x) => x.p && x.p.year === year)
      .sort((a, b) => a.p.month - b.p.month);
    const ranges = monthSheets.map((x) => `${q(x.s.title)}!A1:E200`);
    const values = await api.batchGetValues(id, ranges, 'UNFORMATTED_VALUE');
    const months = monthSheets.map((x, k) => ({
      title: x.s.title,
      sheetId: x.s.sheetId,
      index: x.s.index,
      year: x.p.year,
      month: x.p.month,
      ...m.parseLegacyMonth(values[k]),
    }));
    return { id, title: info.title, year, readOnly: true, sheets: info.sheets, months, setup: null, income: null };
  }
  const byTitle = new Map(info.sheets.map((s) => [s.title, s]));
  const monthSheets = info.sheets
    .filter((s) => {
      const p = m.parseMonthTitle(s.title);
      return p && p.year === year;
    })
    .sort((a, b) => m.parseMonthTitle(a.title).month - m.parseMonthTitle(b.title).month);
  const setupSheet = byTitle.get('Setup');
  const incomeSheet = byTitle.get('Income');

  const ranges = monthSheets.map((s) => `${q(s.title)}!B1:J200`);
  if (setupSheet) ranges.push(`${q('Setup')}!B1:I200`);
  if (incomeSheet) ranges.push(`${q('Income')}!B1:J60`);
  const values = await api.batchGetValues(id, ranges, 'UNFORMATTED_VALUE');
  const links = await api.batchGetValues(
    id,
    monthSheets.map((s) => `${q(s.title)}!H1:H200`),
    'FORMULA',
  );

  const n = monthSheets.length;
  const months = monthSheets.map((s, k) => {
    const p = m.parseMonthTitle(s.title);
    return {
      title: s.title,
      sheetId: s.sheetId,
      index: s.index,
      year: p.year,
      month: p.month,
      ...m.parseMonth(values[k], links[k]),
    };
  });
  const setup = setupSheet ? { sheetId: setupSheet.sheetId, ...m.parseSetup(values[n]) } : null;
  const income = incomeSheet ? m.parseIncome(values[n + (setupSheet ? 1 : 0)]) : null;
  return { id, title: info.title, year, readOnly: false, sheets: info.sheets, months, setup, income };
}

// Re-fetches a single month tab (used after editing/adding/removing a bill so we don't reload all 12 months).
export async function reloadSingleMonth(bookId, monthMeta) {
  const [values] = await api.batchGetValues(bookId, [`${q(monthMeta.title)}!B1:J200`], 'UNFORMATTED_VALUE');
  const [links] = await api.batchGetValues(bookId, [`${q(monthMeta.title)}!H1:H200`], 'FORMULA');
  return {
    title: monthMeta.title,
    sheetId: monthMeta.sheetId,
    index: monthMeta.index,
    year: monthMeta.year,
    month: monthMeta.month,
    ...m.parseMonth(values, links),
  };
}

// Re-fetches only the Setup tab (used after editing/adding a Setup bill).
export async function reloadSetupOnly(bookId, setupSheetId) {
  const [rows] = await api.batchGetValues(bookId, [`${q('Setup')}!B1:I200`], 'UNFORMATTED_VALUE');
  return { sheetId: setupSheetId, ...m.parseSetup(rows) };
}

// Fast startup: loads only the target month + Setup first so Home renders immediately,
// and returns a loadRest() function to fill in the remaining months + Income in the background.
export async function loadBookFast(id, year, targetMonthIdx, { readOnly = false } = {}) {
  const info = await api.getBook(id);
  if (readOnly) {
    const data = await loadBook(id, year, { readOnly: true });
    return { data, loadRest: null };
  }
  const byTitle = new Map(info.sheets.map((s) => [s.title, s]));
  const monthSheets = info.sheets
    .filter((s) => {
      const p = m.parseMonthTitle(s.title);
      return p && p.year === year;
    })
    .sort((a, b) => m.parseMonthTitle(a.title).month - m.parseMonthTitle(b.title).month);
  const setupSheet = byTitle.get('Setup');
  const incomeSheet = byTitle.get('Income');

  const pickSheet = monthSheets.find((s) => m.parseMonthTitle(s.title).month === targetMonthIdx)
    || monthSheets[monthSheets.length - 1]
    || null;
  const otherSheets = monthSheets.filter((s) => s !== pickSheet);

  const firstRanges = [];
  if (pickSheet) firstRanges.push(`${q(pickSheet.title)}!B1:J200`);
  if (setupSheet) firstRanges.push(`${q('Setup')}!B1:I200`);
  const firstVals = await api.batchGetValues(id, firstRanges, 'UNFORMATTED_VALUE');
  const firstLinks = pickSheet
    ? await api.batchGetValues(id, [`${q(pickSheet.title)}!H1:H200`], 'FORMULA')
    : [];

  const months = [];
  if (pickSheet) {
    const p = m.parseMonthTitle(pickSheet.title);
    months.push({
      title: pickSheet.title,
      sheetId: pickSheet.sheetId,
      index: pickSheet.index,
      year: p.year,
      month: p.month,
      ...m.parseMonth(firstVals[0], firstLinks[0]),
    });
  }
  const setup = setupSheet
    ? { sheetId: setupSheet.sheetId, ...m.parseSetup(firstVals[pickSheet ? 1 : 0]) }
    : null;

  // Placeholder metadata for the other months so month navigation knows they exist.
  const data = {
    id,
    title: info.title,
    year,
    readOnly: false,
    partial: otherSheets.length > 0 || !!incomeSheet,
    sheets: info.sheets,
    months,
    setup,
    income: null,
  };

  if (!data.partial) return { data, loadRest: null };

  const loadRest = async () => {
    const restRanges = otherSheets.map((s) => `${q(s.title)}!B1:J200`);
    if (incomeSheet) restRanges.push(`${q('Income')}!B1:J60`);
    const restVals = await api.batchGetValues(id, restRanges, 'UNFORMATTED_VALUE');
    const restLinks = otherSheets.length
      ? await api.batchGetValues(id, otherSheets.map((s) => `${q(s.title)}!H1:H200`), 'FORMULA')
      : [];
    const loaded = otherSheets.map((s, k) => {
      const p = m.parseMonthTitle(s.title);
      return {
        title: s.title,
        sheetId: s.sheetId,
        index: s.index,
        year: p.year,
        month: p.month,
        ...m.parseMonth(restVals[k], restLinks[k]),
      };
    });
    const byMonth = new Map(data.months.map((x) => [x.month, x]));
    loaded.forEach((x) => { if (!byMonth.has(x.month)) byMonth.set(x.month, x); });
    data.months = [...byMonth.values()].sort((a, b) => a.month - b.month);
    if (incomeSheet) data.income = m.parseIncome(restVals[otherSheets.length]);
    data.partial = false;
    return data;
  };

  return { data, loadRest };
}

// ---------- editing a month ----------

// f: { due, bill, amount, paid, status, notes, url, category }
export function saveMonthRow(data, month, row, f) {
  const values = [[
    f.due ?? '',
    safe(f.bill),
    f.amount ?? '',
    f.paid ?? '',
    f.status,
    safe(f.notes ?? ''),
    m.hyperlinkFormula(f.url),
  ]];
  const ranges = [{ range: `${q(month.title)}!B${row}:H${row}`, values }];
  if (f.category !== undefined) {
    ranges.push({ range: `${q(month.title)}!J${row}`, values: [[safe(f.category)]] });
  }
  return api.batchUpdateValues(data.id, ranges);
}

export async function addMonthBill(data, month, f) {
  requireTotals(month);
  let row = month.emptyRow;
  if (!row) {
    // Insert inside the bill table (above the last bill row) so the TOTALS formulas grow with it.
    const at = Math.max(5, month.totalsRow - 2);
    await api.batchUpdate(data.id, [{
      insertDimension: {
        range: { sheetId: month.sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + 1 },
        inheritFromBefore: true,
      },
    }]);
    row = at + 1;
  }
  return saveMonthRow(data, month, row, f);
}

export function deleteMonthRow(data, month, row) {
  return api.batchUpdate(data.id, [{
    deleteDimension: {
      range: { sheetId: month.sheetId, dimension: 'ROWS', startIndex: row - 1, endIndex: row },
    },
  }]);
}

// ---------- editing Setup ----------

// f: { bill, category, dueDay, defaultAmount, account, url, active, notes }
export function saveSetupBill(data, row, f) {
  const values = [[
    safe(f.bill),
    safe(f.category ?? ''),
    f.dueDay ?? '',
    f.defaultAmount ?? '',
    safe(f.account ?? ''),
    safe(f.url ?? ''),
    f.active,
    safe(f.notes ?? ''),
  ]];
  return api.batchUpdateValues(data.id, [{ range: `${q('Setup')}!B${row}:I${row}`, values }]);
}

export async function addSetupBill(data, f) {
  const setup = data.setup;
  const at = setup.lastRow; // 0-based index of the row right after the last bill
  await api.batchUpdate(data.id, [{
    insertDimension: {
      range: { sheetId: setup.sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + 1 },
      inheritFromBefore: true,
    },
  }]);
  return saveSetupBill(data, at + 1, f);
}

// ---------- creating months ----------

// Fills a freshly copied month tab: clears the old rows, writes the plan, and resets validation.
// Mirrors the Create New Month script, but inserts rows inside the table so SUM ranges grow.
async function fillNewMonth(bookId, sheetId, title, template, plan) {
  const extra = Math.max(plan.length - (template.totalsRow - 6), 0);
  let totalsRow = template.totalsRow;
  const requests = [];
  if (extra > 0) {
    const at = template.totalsRow - 2;
    requests.push({
      insertDimension: {
        range: { sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + extra },
        inheritFromBefore: true,
      },
    });
    totalsRow += extra;
  }
  const lastData = totalsRow - 1; // 1-based row of the last bill row
  requests.push({
    updateCells: {
      rows: [{ values: [{ userEnteredValue: { stringValue: title } }] }],
      fields: 'userEnteredValue',
      start: { sheetId, rowIndex: 1, columnIndex: 1 },
    },
  });
  requests.push({
    repeatCell: {
      range: { sheetId, startRowIndex: 5, endRowIndex: lastData, startColumnIndex: 1, endColumnIndex: 10 },
      cell: {},
      fields: 'userEnteredValue,userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.foregroundColor',
    },
  });
  requests.push(listValidation(sheetId, 5, lastData, 5, m.STATUS_LIST, true));
  requests.push(listValidation(sheetId, 5, lastData, 9, m.CATEGORIES, false));
  await api.batchUpdate(bookId, requests);

  const data = plan.map((b, i) => {
    const r = 6 + i;
    return {
      range: `${q(title)}!B${r}:J${r}`,
      values: [[
        b.due ?? '',
        safe(b.bill),
        b.amount ?? '',
        '',
        b.status,
        safe(b.notes || ''),
        m.hyperlinkFormula(b.url),
        '',
        safe(b.category || ''),
      ]],
    };
  });
  await api.batchUpdateValues(bookId, data);
}

function listValidation(sheetId, startRow0, endRow0, col, options, strict) {
  return {
    setDataValidation: {
      range: { sheetId, startRowIndex: startRow0, endRowIndex: endRow0, startColumnIndex: col, endColumnIndex: col + 1 },
      rule: {
        condition: { type: 'ONE_OF_LIST', values: options.map((v) => ({ userEnteredValue: v })) },
        showCustomUi: true,
        strict,
      },
    },
  };
}

// Adds the next month as a new tab in the same book, right after the latest one.
export async function createMonthInBook(data, template, plan, title) {
  requireTotals(template);
  const reply = await api.batchUpdate(data.id, [{
    duplicateSheet: {
      sourceSheetId: template.sheetId,
      insertSheetIndex: template.index + 1,
      newSheetName: title,
    },
  }]);
  const sheetId = reply.replies[0].duplicateSheet.properties.sheetId;
  await fillNewMonth(data.id, sheetId, title, template, plan);
}

// ---------- starting a new year ----------

async function writeYearIndex(bookId, years, hasAppTab, shareEmails = []) {
  if (!hasAppTab) {
    await api.batchUpdate(bookId, [{ addSheet: { properties: { title: m.APP_TAB, hidden: true } } }]);
  }
  const values = [
    ['Year', 'Spreadsheet ID', 'Title', 'ReadOnly'],
    ...years.map((y) => [y.year, safe(y.id), safe(y.title), y.readOnly ? 'Yes' : '']),
  ];
  if (shareEmails.length) {
    values.push(['Share', safe(shareEmails.join(', ')), '', '']);
  }
  return api.batchUpdateValues(bookId, [{ range: `${q(m.APP_TAB)}!A1:D${values.length}`, values }]);
}

function buildIncomeLayout(year, income) {
  const lastPrimary = m.lastWithExpected(income.primary.entries);
  const lastSecondary = m.lastWithExpected(income.secondary.entries);
  const pay = m.estimatePaySchedule(
    year,
    lastPrimary ? lastPrimary.date : m.dateToSerial(year - 1, 11, 31),
    lastPrimary && lastPrimary.expected != null ? lastPrimary.expected : 0,
    lastSecondary && lastSecondary.expected != null ? lastSecondary.expected : 0,
  );
  const grid = {};
  const set = (r, c, v) => { (grid[r] = grid[r] || {})[c] = v; };
  const iso = (serial) => m.serialToDate(serial).toISOString().slice(0, 10);
  set(2, 0, `Income — ${year}`);
  set(3, 0, 'Pay dates for this year are estimates. Check them against your pay stubs and update if they change.');
  set(5, 0, safe(income.primary.header || 'Person 1 (biweekly)'));
  set(5, 5, safe(income.secondary.header || 'Person 2 (1st & 16th)'));
  // Same columns as the template tab: B..E for earner 1, G..J for earner 2 (F is a spacer).
  ['Pay Date', 'Period', 'Expected', 'Actual Deposit'].forEach((h, i) => { set(9, i, h); set(9, 5 + i, h); });
  pay.primary.forEach((p, i) => {
    const r = 10 + i;
    set(r, 0, iso(p.date)); set(r, 1, p.period); set(r, 2, p.expected);
  });
  pay.secondary.forEach((p, i) => {
    const r = 10 + i;
    set(r, 5, iso(p.date)); set(r, 6, p.period); set(r, 7, p.expected);
  });
  const lastRow = Math.max(...Object.keys(grid).map(Number));
  const values = [];
  for (let r = 2; r <= lastRow; r++) {
    const row = [];
    for (let c = 0; c < 9; c++) row.push((grid[r] && grid[r][c] != null) ? grid[r][c] : '');
    values.push(row);
  }
  return { range: `${q('Income')}!B2:J${lastRow}`, values };
}

// Creates "<year> Bill Book": copies Setup and the latest month, builds the first month,
// adds an Income calendar and the App index, updates every writable book's year list, and shares it.
export async function createNextYearBook({ source, latest, plan, targetYear, shareWith, years, shareEmails = [] }) {
  requireTotals(latest);
  const created = await api.createSpreadsheet(`${targetYear} Bill Book`);
  const newId = created.id;
  const blankSheetId = created.sheets[0].sheetId;

  const setupCopy = await api.copySheetTo(source.id, source.setup.sheetId, newId);
  const monthCopy = await api.copySheetTo(source.id, latest.sheetId, newId);
  const firstMonth = m.monthTitle(targetYear, 0);

  await api.batchUpdate(newId, [
    { deleteSheet: { sheetId: blankSheetId } },
    { updateSheetProperties: { properties: { sheetId: setupCopy.sheetId, title: 'Setup', index: 0 }, fields: 'title,index' } },
    { updateSheetProperties: { properties: { sheetId: monthCopy.sheetId, title: firstMonth, index: 1 }, fields: 'title,index' } },
  ]);

  const addTabs = [{ addSheet: { properties: { title: m.APP_TAB, hidden: true } } }];
  if (source.income) addTabs.unshift({ addSheet: { properties: { title: 'Income' } } });
  await api.batchUpdate(newId, addTabs);

  await fillNewMonth(newId, monthCopy.sheetId, firstMonth, latest, plan);

  if (source.income) {
    await api.batchUpdateValues(newId, [buildIncomeLayout(targetYear, source.income)]);
  }

  const allYears = [
    ...years.filter((y) => y.year !== targetYear),
    { year: targetYear, id: newId, title: `${targetYear} Bill Book`, readOnly: false },
  ].sort((a, b) => a.year - b.year);

  const mergedShare = [...new Set([...shareEmails, ...shareWith].map((e) => e.trim().toLowerCase()).filter(Boolean))];
  await writeYearIndex(newId, allYears, true, mergedShare);
  for (const y of allYears) {
    if (y.id === newId || y.readOnly) continue;
    const info = await api.getBook(y.id);
    await writeYearIndex(y.id, allYears, info.sheets.some((s) => s.title === m.APP_TAB), mergedShare);
  }

  const shareErrors = [];
  for (const email of shareWith) {
    try {
      await api.shareFile(newId, email);
    } catch (e) {
      shareErrors.push(email);
    }
  }
  return { id: newId, title: `${targetYear} Bill Book`, shareErrors };
}
