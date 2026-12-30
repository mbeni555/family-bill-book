import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../model.js';

test('parseMonthTitle and monthTitle', () => {
  assert.deepEqual(m.parseMonthTitle('Jan 2026'), { month: 0, year: 2026 });
  assert.deepEqual(m.parseMonthTitle('dec 2027'), { month: 11, year: 2027 });
  assert.equal(m.parseMonthTitle('Setup'), null);
  assert.equal(m.parseMonthTitle('Jan 25'), null);
  assert.equal(m.monthTitle(2027, 0), 'Jan 2027');
});

test('parseLegacyMonthTitle handles older tab formats', () => {
  assert.deepEqual(m.parseLegacyMonthTitle('Jan 25', 2025), { month: 0, year: 2025 });
  assert.deepEqual(m.parseLegacyMonthTitle('June 25', 2025), { month: 5, year: 2025 });
  assert.deepEqual(m.parseLegacyMonthTitle('Sept 25', 2025), { month: 8, year: 2025 });
  assert.deepEqual(m.parseLegacyMonthTitle('Oct 2025', 2025), { month: 9, year: 2025 });
  assert.deepEqual(m.parseLegacyMonthTitle("Jan'19", 2019), { month: 0, year: 2019 });
  assert.equal(m.parseLegacyMonthTitle('Dashboard', 2025), null);
});

test('normalizeStatus maps variants cleanly', () => {
  assert.equal(m.normalizeStatus('✓ Paid'), m.STATUS.PAID);
  assert.equal(m.normalizeStatus('paid'), m.STATUS.PAID);
  assert.equal(m.normalizeStatus('★ PaidOff'), m.STATUS.PAID_OFF);
  assert.equal(m.normalizeStatus('pay off'), m.STATUS.PAID_OFF);
  assert.equal(m.normalizeStatus('⏳ Pending'), m.STATUS.PENDING);
  assert.equal(m.normalizeStatus('⟳ AutoPay'), m.STATUS.AUTOPAY);
  assert.equal(m.normalizeStatus('–'), m.STATUS.NONE);
  assert.equal(m.normalizeStatus(''), m.STATUS.NONE);
});

test('hyperlinks, URL validation, and login detection', () => {
  assert.equal(m.parseHyperlink('=HYPERLINK("https://example.com/pay","example.com")'), 'https://example.com/pay');
  assert.equal(m.parseHyperlink('https://example.com'), 'https://example.com');
  assert.equal(m.parseHyperlink('=HYPERLINK("javascript:alert(1)","bad")'), '');
  assert.equal(m.parseHyperlink('javascript:alert(1)'), '');
  assert.equal(m.hyperlinkFormula('https://www.example.com/pay'), '=HYPERLINK("https://www.example.com/pay","example.com")');
  assert.equal(m.hyperlinkFormula('javascript:alert(1)'), '');
  assert.equal(m.hyperlinkFormula(''), '');
  assert.equal(m.looksLikeLogin('user@example.com / secret123'), true);
  assert.equal(m.looksLikeLogin('Password: abc'), true);
  assert.equal(m.looksLikeLogin('Auto ACH on the 4th'), false);
});

test('parseSpreadsheetId accepts URLs and raw IDs and rejects invalid values', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ab';
  assert.equal(m.parseSpreadsheetId(sampleId), sampleId);
  assert.equal(
    m.parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${sampleId}/edit#gid=0`),
    sampleId,
  );
  assert.equal(m.parseSpreadsheetId('not-a-valid-id'), null);
  assert.equal(m.parseSpreadsheetId(''), null);
});

test('serial dates round-trip', () => {
  const jan1 = m.dateToSerial(2026, 0, 1);
  assert.equal(jan1, 46023);
  const d = m.serialToDate(jan1);
  assert.equal(d.getUTCFullYear(), 2026);
  assert.equal(d.getUTCMonth(), 0);
  assert.equal(d.getUTCDate(), 1);
});

test('parseSetup and planMonth roll-forward rules', () => {
  const rows = [
    [null],
    ['Setup'],
    [null],
    [null],
    ['Bill', 'Category', 'Due Day', 'Default Amt', 'Account', 'Website / URL', 'Active', 'Notes'],
    ['Internet', 'Utilities', 10, 75, 'ISP', 'https://isp.example', 'AutoPay', ''],
    ['Mortgage', 'Housing', 1, 2000, 'Bank', 'https://bank.example', 'Yes', 'Main'],
    ['Old Gym', 'Subscriptions', 5, 40, '', '', 'No', 'Cancelled'],
    ['Flexible Card', 'Credit Cards', null, 0, '', '', 'Yes', ''],
  ];
  const setup = m.parseSetup(rows);
  assert.equal(setup.headerRow, 5);
  assert.equal(setup.lastRow, 9);
  assert.equal(setup.bills.length, 4);

  const plan = m.planMonth(setup.bills);
  assert.equal(plan.length, 3);
  assert.equal(plan[0].bill, 'Mortgage');
  assert.equal(plan[0].status, m.STATUS.NONE);
  assert.equal(plan[1].bill, 'Internet');
  assert.equal(plan[1].status, m.STATUS.AUTOPAY);
  assert.equal(plan[2].bill, 'Flexible Card');
  assert.equal(plan[2].amount, null);

  const preview = m.previewPlan(setup.bills);
  assert.deepEqual(preview, { added: 3, autopay: 1, skipped: 1 });
});

test('parseMonth, summarize, and groupBills', () => {
  const rows = [
    [], [], [], [],
    ['Due', 'Bill', 'Amount', 'Paid', 'Status', 'Notes', 'Link', null, null],
    [1, 'Mortgage', 2000, 2000, '✓ Paid', '', 'bank.example', null, 'Housing'],
    [5, 'Power', 150, null, '⏳ Pending', '', '', null, 'Utilities'],
    [15, 'Trash', 40, null, '–', '', '', null, 'Utilities'],
    [],
    [null, 'TOTALS', 2190, 2000],
  ];
  const formulas = [
    [], [], [], [], [],
    ['=HYPERLINK("https://bank.example","bank.example")'],
    [], [], [], [],
  ];
  const parsed = m.parseMonth(rows, formulas);
  assert.equal(parsed.totalsRow, 10);
  assert.equal(parsed.emptyRow, 9);
  assert.equal(parsed.bills.length, 3);
  assert.equal(parsed.bills[0].url, 'https://bank.example');

  const s = m.summarize(parsed.bills);
  assert.deepEqual(s, { expected: 2190, paid: 2000, remaining: 190, pct: 91, done: 1, total: 3 });

  const g = m.groupBills(parsed.bills);
  assert.equal(g.toPay.length, 1);
  assert.equal(g.pending.length, 1);
  assert.equal(g.done.length, 1);
});

test('parseLegacyMonth parses older A:E bill rows', () => {
  const rows = [
    ['Due Date', 'Bill', 'Amount', 'Paid', 'Site'],
    ['1', 'Mortgage', 1500, 1500, 'https://bank.example'],
    ['M(6) 3', 'Trash', 35, null, 'trash.example'],
    ['', 'Total', 1535, 1500, ''],
  ];
  const parsed = m.parseLegacyMonth(rows);
  assert.equal(parsed.bills.length, 2);
  assert.equal(parsed.bills[0].status, m.STATUS.PAID);
  assert.equal(parsed.bills[1].due, 3);
  assert.equal(parsed.bills[1].status, m.STATUS.NONE);
});

test('parseIncome reads dynamic earner headers and pay entries', () => {
  const rows = [
    [],
    ['Income — 2026'],
    ['Estimates'],
    [],
    ['Alex (biweekly)', null, null, null, null, 'Jordan (1st & 16th)'],
    [], [], [],
    ['Pay Date', 'Period', 'Expected', 'Actual Deposit', null, 'Pay Date', 'Period', 'Expected'],
    [46030, 'Jan 08', 2500, null, null, 46023, '1-15 Jan', 1800],
  ];
  const parsed = m.parseIncome(rows);
  assert.equal(parsed.primary.name, 'Alex');
  assert.equal(parsed.primary.header, 'Alex (biweekly)');
  assert.equal(parsed.primary.entries.length, 1);
  assert.equal(parsed.secondary.name, 'Jordan');
  assert.equal(parsed.secondary.header, 'Jordan (1st & 16th)');
  assert.equal(parsed.secondary.entries.length, 1);
});

test('estimatePaySchedule generates biweekly and semi-monthly dates', () => {
  const lastPrimary = m.dateToSerial(2026, 11, 24);
  const sched = m.estimatePaySchedule(2027, lastPrimary, 3000, 1500);
  assert.ok(sched.primary.length >= 25 && sched.primary.length <= 27);
  assert.equal(sched.secondary.length, 24);
  assert.equal(sched.primary[0].expected, 3000);
  assert.equal(sched.secondary[0].expected, 1500);
});

test('dueUrgency flags overdue and due-soon unpaid bills in current month only', () => {
  const now = new Date(2026, 11, 10); // Dec 10, 2026
  assert.equal(m.dueUrgency({ due: 5, status: m.STATUS.NONE }, 2026, 11, now), 'overdue');
  assert.equal(m.dueUrgency({ due: 12, status: m.STATUS.PENDING }, 2026, 11, now), 'soon');
  assert.equal(m.dueUrgency({ due: 20, status: m.STATUS.NONE }, 2026, 11, now), null);
  assert.equal(m.dueUrgency({ due: 5, status: m.STATUS.PAID }, 2026, 11, now), null);
  assert.equal(m.dueUrgency({ due: 5, status: m.STATUS.NONE }, 2026, 10, now), null);
});

test('AutoPay bills stay under To pay until marked paid', () => {
  const bills = [{ bill: 'Internet', due: 10, amount: 75, paid: null, status: m.STATUS.AUTOPAY }];
  assert.equal(m.groupBills(bills).toPay.length, 1);
  assert.equal(m.groupBills(bills).done.length, 0);
  assert.equal(m.summarize(bills).done, 0);
});

test('a paid amount with no expected amount still counts', () => {
  const bills = [
    { bill: 'Water', due: 1, amount: null, paid: 40, status: m.STATUS.PENDING },
    { bill: 'Power', due: 2, amount: 100, paid: null, status: m.STATUS.NONE },
  ];
  assert.equal(m.billAmount(bills[0]), 40);
  const s = m.summarize(bills);
  assert.equal(s.expected, 140);
  assert.equal(s.remaining, 100);
  assert.equal(s.total, 2);
});

test('openNewestAvailable skips books this account cannot open', async () => {
  const years = [{ year: 2025 }, { year: 2026 }, { year: 2027 }];
  const fail = (status) => Object.assign(new Error('nope'), { status });
  const opened = [];
  const skipped = await m.openNewestAvailable(years, async (year) => {
    if (year === 2027) throw fail(403);
    opened.push(year);
  });
  assert.deepEqual(skipped, [2027]);
  assert.deepEqual(opened, [2026]);
  await assert.rejects(m.openNewestAvailable(years, async () => { throw fail(404); }), /nope/);
  await assert.rejects(m.openNewestAvailable(years, async () => { throw fail(500); }), /nope/);
});
