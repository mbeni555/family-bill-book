// Screens, dialogs, and actions for the Family Bill Book.
import { CONFIG } from './config.js';
import * as auth from './auth.js';
import * as api from './sheets.js';
import * as m from './model.js';
import * as book from './book.js';

const LS_EMAIL = 'billbook.email';
const LS_BOOK_ID = 'billbook.bookId';
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const view = document.getElementById('view');
const tabbar = document.getElementById('tabbar');
const yearSelect = document.getElementById('year-select');
const refreshBtn = document.getElementById('refresh-btn');
const dlg = document.getElementById('dlg');
const dlgBody = document.getElementById('dlg-body');
const toastEl = document.getElementById('toast');

const state = {
  email: null,
  firstBookId: null,
  shareEmails: [], // optional family emails stored in the private App tab
  years: [],       // [{ year, id, title, readOnly }]
  year: null,      // selected year
  data: null,      // loaded workbook for that year
  cache: new Map(), // year -> { data, loadedAt }
  compareYear: null,
  skippedYears: [], // newer years this account could not open at startup
  tab: 'home',
  monthIdx: null, // 0-11, the month shown on Home
  loadedAt: 0,
  busy: false,
};

// ---------- small helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const money = (n) => (n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
const amtVal = (n) => (n == null || n === '' ? '' : String(n));
const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
// '' -> null, '12.5' -> 12.5, junk -> NaN
const parseMoney = (raw) => {
  const t = String(raw ?? '').replace(/[$,\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const field = (label, control) => `<label class="field"><span>${esc(label)}</span>${control}</label>`;
const pair = (o) => (Array.isArray(o) ? o : [o, o]);
const selectHtml = (name, options, selected) => `<select name="${name}">${options.map((o) => {
  const [value, label] = pair(o);
  return `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
}).join('')}</select>`;
const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
const isWebUrl = m.isWebUrl;

function captureBookFromHash() {
  if (!window.location.hash) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const raw = params.get('book');
  const id = m.parseSpreadsheetId(raw);
  if (id) {
    localStorage.setItem(LS_BOOK_ID, id);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}

function resolveFirstBookId() {
  return m.parseSpreadsheetId(CONFIG.firstBookId)
    || m.parseSpreadsheetId(localStorage.getItem(LS_BOOK_ID))
    || null;
}

const STATUS_KEYS = {
  [m.STATUS.NONE]: 'none',
  [m.STATUS.PENDING]: 'pending',
  [m.STATUS.PAID]: 'paid',
  [m.STATUS.PAID_OFF]: 'payoff',
  [m.STATUS.AUTOPAY]: 'autopay',
};
const STATUS_LABELS = {
  [m.STATUS.NONE]: 'To pay',
  [m.STATUS.PENDING]: 'Pending',
  [m.STATUS.PAID]: 'Paid',
  [m.STATUS.PAID_OFF]: 'Paid off',
  [m.STATUS.AUTOPAY]: 'AutoPay',
};

function setView(html) {
  view.innerHTML = html;
}

function card(html, extra = '') {
  return `<section class="card ${extra}">${html}</section>`;
}

let toastTimer = null;
function toast(msg, isError = false) {
  toastEl.textContent = msg;
  toastEl.className = `toast${isError ? ' error' : ''}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3800);
}

function explain(e) {
  if (e instanceof auth.AuthError) return e.message;
  if (e instanceof api.ApiError && e.status === 403 && /insufficient.*scope/i.test(e.message)) {
    return 'Google sign-in is missing permission for your sheets. Sign in again and check every box.';
  }
  if (e instanceof api.ApiError && e.status === 403) {
    return `Google says this account can’t open that book. Check that it is shared with you. Google’s reason: ${e.message}`;
  }
  return (e && e.message) || 'Something went wrong. Try again.';
}

function setDlgError(msg) {
  const el = dlgBody.querySelector('#dlg-error');
  if (!el || !dlg.open) return false;
  el.textContent = msg;
  el.hidden = false;
  return true;
}

function setBusy(on) {
  document.body.classList.toggle('busy', on);
}

// Runs an action once at a time, shows errors in the open dialog (or as a toast).
async function run(fn, { doneMsg } = {}) {
  if (state.busy) return false;
  state.busy = true;
  setBusy(true);
  try {
    await fn();
    if (doneMsg) toast(doneMsg);
    return true;
  } catch (e) {
    if (e instanceof auth.AuthError) {
      closeDialog();
      renderSignIn('Your Google sign-in expired. Sign in again.');
      return false;
    }
    const msg = explain(e);
    if (!setDlgError(msg)) toast(msg, true);
    return false;
  } finally {
    state.busy = false;
    setBusy(false);
  }
}

// ---------- dialog ----------

function openDialog(html, handlers = {}) {
  dlgBody.innerHTML = html;
  const form = dlgBody.querySelector('form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (handlers.submit) handlers.submit(new FormData(form));
    });
  }
  dlgBody.querySelectorAll('[data-dlg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.dlg;
      if (key === 'cancel') return closeDialog();
      if (handlers[key]) handlers[key]();
      return undefined;
    });
  });
  if (!dlg.open) dlg.showModal();
}

function closeDialog() {
  if (dlg.open) dlg.close();
}

// ---------- data ----------

async function reloadYear({ fast = false } = {}) {
  const entry = state.years.find((y) => y.year === state.year);
  if (!entry) throw new Error('That year is not in your list.');
  if (fast && !entry.readOnly) {
    const targetMonth = state.year === new Date().getFullYear() ? new Date().getMonth() : 11;
    const { data, loadRest } = await book.loadBookFast(entry.id, entry.year, targetMonth, { readOnly: false });
    state.data = data;
    state.loadedAt = Date.now();
    state.cache.set(state.year, { data: state.data, loadedAt: state.loadedAt });
    if (loadRest) {
      const loadingYear = state.year;
      loadRest().then(() => {
        state.loadedAt = Date.now();
        state.cache.set(loadingYear, { data, loadedAt: state.loadedAt });
        if (state.year === loadingYear && !dlg.open) render();
      }).catch(() => { /* background fill will retry on manual refresh */ });
    }
    return;
  }
  state.data = await book.loadBook(entry.id, entry.year, { readOnly: !!entry.readOnly });
  state.loadedAt = Date.now();
  state.cache.set(state.year, { data: state.data, loadedAt: state.loadedAt });
}

async function reloadMonth(month) {
  const fresh = await book.reloadSingleMonth(state.data.id, month);
  const idx = state.data.months.findIndex((x) => x.month === month.month && x.year === month.year);
  if (idx >= 0) state.data.months[idx] = fresh;
  else state.data.months.push(fresh);
  state.loadedAt = Date.now();
  state.cache.set(state.year, { data: state.data, loadedAt: state.loadedAt });
}

async function reloadSetup() {
  if (!state.data.setup) return;
  state.data.setup = await book.reloadSetupOnly(state.data.id, state.data.setup.sheetId);
  state.loadedAt = Date.now();
  state.cache.set(state.year, { data: state.data, loadedAt: state.loadedAt });
}

async function openYear(year, { force = false, fast = false } = {}) {
  const previous = { year: state.year, monthIdx: state.monthIdx };
  state.year = year;
  state.monthIdx = null;
  if (state.compareYear === year) state.compareYear = null;
  const cached = !force && state.cache.get(year);
  if (cached) {
    state.data = cached.data;
    state.loadedAt = cached.loadedAt;
    render();
    return;
  }
  try {
    await reloadYear({ fast });
  } catch (e) {
    // Stay on the year that was showing, so the screen and the data still match.
    Object.assign(state, previous);
    if (state.data) render();
    throw e;
  }
  render();
}

function monthFor(year, idx) {
  return state.data.months.find((x) => x.year === year && x.month === idx) || null;
}

function lastMonthOfYear() {
  const list = state.data.months.filter((x) => x.year === state.year);
  return list.length ? list[list.length - 1] : null;
}

// The next thing the book needs: a new month, or a new year book.
function pendingNext() {
  if (state.data && state.data.readOnly) return null;
  const latest = lastMonthOfYear();
  if (!latest) return null;
  if (latest.month < 11) {
    const month = latest.month + 1;
    return { kind: 'month', year: state.year, month, label: m.monthTitle(state.year, month) };
  }
  const nextYear = state.year + 1;
  if (state.years.some((y) => y.year === nextYear)) return null;
  return { kind: 'year', year: nextYear };
}

function defaultMonthIdx() {
  const now = new Date();
  if (state.year === now.getFullYear()) return now.getMonth();
  const latest = lastMonthOfYear();
  return latest ? latest.month : 0;
}

// ---------- startup and sign-in ----------

function renderSignIn(note = '') {
  tabbar.hidden = true;
  yearSelect.hidden = true;
  refreshBtn.hidden = true;
  setView(card(`
    <h1>Family Bill Book</h1>
    <p class="muted">Sign in with your Google account to see and update your bills.</p>
    ${note ? `<p class="error">${esc(note)}</p>` : ''}
    <button class="btn primary block" data-act="sign-in">Sign in with Google</button>
    <p class="muted small">Only the family’s two Google accounts can open this app.</p>
  `, 'signin'));
}

function renderError(msg) {
  tabbar.hidden = true;
  yearSelect.hidden = true;
  refreshBtn.hidden = true;
  setView(card(`<p class="error">${esc(msg)}</p><button class="btn secondary" data-act="retry">Try again</button>
    ${state.email ? `<p class="muted small">Signed in as ${esc(state.email)}</p><button class="btn ghost" data-act="sign-out">Sign out</button>` : ''}`));
}

function renderConnectBook(note = '') {
  tabbar.hidden = true;
  yearSelect.hidden = true;
  refreshBtn.hidden = true;
  setView(card(`
    <h1>Connect your Bill Book</h1>
    <p class="muted">Paste your Google Sheet link or spreadsheet ID once on this device. It stays saved locally in your browser.</p>
    ${note ? `<p class="error">${esc(note)}</p>` : ''}
    <form class="form" id="connect-form">
      ${field('Google Sheet URL or ID', '<input name="book" required placeholder="https://docs.google.com/spreadsheets/d/…" autocomplete="off" />')}
      <button class="btn primary block" type="submit">Connect Bill Book</button>
    </form>
    <button class="btn ghost block" data-act="sign-out">Sign out</button>
  `, 'signin'));
  const form = $('#connect-form', view);
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = new FormData(form).get('book');
      const id = m.parseSpreadsheetId(raw);
      if (!id) return renderConnectBook('That doesn’t look like a Google Sheet link or ID.');
      localStorage.setItem(LS_BOOK_ID, id);
      state.cache.clear();
      return startApp();
    });
  }
}

function openSwitchBook() {
  openDialog(`
    <h2>Switch Bill Book</h2>
    <p class="muted small">Paste the Google Sheet URL or ID of your main Bill Book. It is saved only on this device.</p>
    <form class="form">
      ${field('Google Sheet URL or ID', `<input name="book" required value="${esc(state.firstBookId || '')}" autocomplete="off" />`)}
      <p class="error" id="dlg-error" hidden></p>
      <div class="actions">
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-dlg="cancel">Cancel</button>
        <button type="submit" class="btn primary">Connect</button>
      </div>
    </form>`, {
    submit: async (fd) => {
      const id = m.parseSpreadsheetId(fd.get('book'));
      if (!id) return setDlgError('Enter a valid Google Sheet URL or spreadsheet ID.');
      localStorage.setItem(LS_BOOK_ID, id);
      state.cache.clear();
      closeDialog();
      await startApp();
      return undefined;
    },
  });
}

async function copySetupLink() {
  if (!state.firstBookId) return;
  const url = `${window.location.origin}${window.location.pathname}#book=${encodeURIComponent(state.firstBookId)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Setup link copied — share privately with family');
  } catch (e) {
    openDialog(`
      <h2>Device setup link</h2>
      <p class="muted small">Open this link on another family phone or tablet once to connect your Bill Book automatically. Keep the link private.</p>
      <form class="form">
        ${field('Setup link', `<input id="setup-link-input" readonly value="${esc(url)}" />`)}
        <div class="actions">
          <span class="spacer"></span>
          <button type="button" class="btn primary" data-dlg="cancel">Done</button>
        </div>
      </form>`);
    const linkInput = $('#setup-link-input', dlgBody);
    if (linkInput) {
      linkInput.addEventListener('focus', () => linkInput.select());
      linkInput.select();
    }
  }
}

async function startApp() {
  const firstId = resolveFirstBookId();
  if (!firstId) return renderConnectBook();
  state.firstBookId = firstId;
  state.skippedYears = [];
  state.year = null;
  state.data = null;
  tabbar.hidden = true;
  setView('<p class="muted center">Opening your bill book…</p>');
  try {
    const index = await book.loadYearIndex(firstId, CONFIG.archiveBooks);
    state.years = index.years;
    state.shareEmails = index.shareEmails;
    state.skippedYears = await m.openNewestAvailable(state.years, (year) => openYear(year, { fast: true }));
    if (state.skippedYears.length) render();
  } catch (e) {
    if (e instanceof auth.AuthError) return renderSignIn(e.message);
    return renderError(explain(e));
  }
  return undefined;
}

async function onSignIn() {
  try {
    const email = await auth.signIn();
    localStorage.setItem(LS_EMAIL, email);
    state.email = email;
    await startApp();
  } catch (e) {
    renderSignIn(explain(e));
  }
}

function signOut() {
  auth.forget();
  localStorage.removeItem(LS_EMAIL);
  localStorage.removeItem(LS_BOOK_ID);
  state.cache.clear();
  Object.assign(state, {
    email: null, firstBookId: null, shareEmails: [], years: [], year: null, data: null, monthIdx: null, tab: 'home', skippedYears: [],
  });
  renderSignIn('You are signed out on this device.');
}

// ---------- rendering ----------

function render() {
  tabbar.hidden = false;
  document.querySelectorAll('.tabbar button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === state.tab);
  });
  yearSelect.hidden = state.years.length === 0;
  refreshBtn.hidden = state.years.length === 0;
  yearSelect.innerHTML = state.years
    .map((y) => `<option value="${y.year}" ${y.year === state.year ? 'selected' : ''}>${y.year}</option>`)
    .join('');
  switch (state.tab) {
    case 'bills': return renderBills();
    case 'income': return renderIncome();
    case 'year': return renderYear();
    case 'account': return renderAccount();
    default: return renderHome();
  }
}

function stKey(status) {
  return STATUS_KEYS[status] || 'none';
}

function billSub(b, year, monthIdx) {
  const parts = [b.due ? `Due ${ordinal(b.due)}` : 'No due day'];
  if (b.paid != null && b.paid !== 0) parts.push(`Paid ${money(b.paid)}`);
  const urg = m.dueUrgency(b, year, monthIdx);
  const badge = urg === 'overdue'
    ? '<span class="badge overdue">Overdue</span>'
    : (urg === 'soon' ? '<span class="badge soon">Due soon</span>' : '');
  return parts.map(esc).join(' · ') + badge;
}

function billList(items, readOnly = false) {
  return `<section class="card list">${items.map((b) => (readOnly
    ? `<div class="row static">
        <span class="dot" data-cat="${esc(b.category || 'Other')}"></span>
        <span class="grow"><strong>${esc(b.bill)}</strong><small>${billSub(b, state.year, state.monthIdx)}</small></span>
        <span class="amt">${m.billAmount(b) ? money(m.billAmount(b)) : '—'}</span>
        <span class="pill" data-st="${stKey(b.status)}">${esc(STATUS_LABELS[b.status] || 'To pay')}</span>
      </div>`
    : `<button class="row" data-act="edit-month-bill" data-row="${b.row}">
        <span class="dot" data-cat="${esc(b.category || 'Other')}"></span>
        <span class="grow"><strong>${esc(b.bill)}</strong><small>${billSub(b, state.year, state.monthIdx)}</small></span>
        <span class="amt">${m.billAmount(b) ? money(m.billAmount(b)) : '—'}</span>
        <span class="pill" data-st="${stKey(b.status)}">${esc(STATUS_LABELS[b.status] || 'To pay')}</span>
      </button>`)).join('')}</section>`;
}

function listSection(title, items, emptyText = '', readOnly = false) {
  if (!items.length) return emptyText ? `<p class="muted small center">${esc(emptyText)}</p>` : '';
  return `<h2>${esc(title)} · ${items.length}</h2>${billList(items, readOnly)}`;
}

function nextBanner(next) {
  if (next.kind === 'year') {
    return card(`
      <div class="grow"><strong>${next.year} isn’t started yet</strong>
      <small>Creates a new ${next.year} Bill Book from your Setup list.</small></div>
      <button class="btn primary" data-act="create-year">Start ${next.year}</button>`, 'banner');
  }
  return card(`
    <div class="grow"><strong>${esc(next.label)} isn’t set up yet</strong>
    <small>Creates the month from your Setup list.</small></div>
    <button class="btn primary" data-act="create-month">Create ${esc(next.label)}</button>`, 'banner');
}

function renderHome() {
  if (state.monthIdx == null) state.monthIdx = defaultMonthIdx();
  const idx = state.monthIdx;
  const title = m.monthTitle(state.year, idx);
  const month = monthFor(state.year, idx);
  const next = pendingNext();
  const latest = lastMonthOfYear();

  let html = `
    <div class="monthnav">
      <button class="icon" data-act="prev-month" aria-label="Previous month" ${idx === 0 ? 'disabled' : ''}>‹</button>
      <h1>${esc(title)}</h1>
      <button class="icon" data-act="next-month" aria-label="Next month" ${idx === 11 ? 'disabled' : ''}>›</button>
    </div>`;

  const ro = !!state.data.readOnly;
  if (state.skippedYears.length) {
    const list = state.skippedYears.join(', ');
    html += card(`<div class="grow"><strong>Couldn’t open the ${esc(list)} Bill Book</strong>
      <small>Ask whoever created it to share it with ${esc(state.email)} as Editor, then reload.</small></div>`, 'banner warn');
  }
  if (ro) {
    html += card(`<div class="grow"><strong>${state.year} archive (read-only)</strong>
      <small>Older spreadsheet format. You can browse it here or open it in Google Sheets from Account.</small></div>`, 'banner');
  } else if (next && latest && latest.month === idx) {
    html += nextBanner(next);
  }

  if (!month) {
    if (state.data.partial) {
      html += `<p class="muted center">Loading ${esc(title)}…</p>`;
      return setView(html);
    }
    const canCreate = !ro && next && next.kind === 'month' && next.label === title;
    html += card(`<p class="center">${esc(title)} isn’t set up yet.</p>
      ${canCreate ? `<button class="btn primary block" data-act="create-month">Create ${esc(title)}</button>` : ''}`);
    return setView(html);
  }

  const s = m.summarize(month.bills);
  const g = m.groupBills(month.bills);
  const pctWidth = Math.max(0, Math.min(s.pct ?? 0, 100));
  html += card(`
    <div class="stats">
      <div><span>Expected</span><strong>${money(s.expected)}</strong></div>
      <div><span>Paid</span><strong>${money(s.paid)}</strong></div>
      <div><span>Left</span><strong class="${s.remaining > 0 ? '' : 'good'}">${money(s.remaining)}</strong></div>
    </div>
    <div class="bar"><span style="width:${pctWidth}%"></span></div>
    <p class="muted small">${s.pct ?? 0}% paid · ${s.done} of ${s.total} bills handled</p>`, 'summary');

  const none = month.bills.length === 0;
  html += listSection('To pay', g.toPay, none ? 'No bills yet.' : 'Nothing left to pay this month.', ro);
  html += listSection('Pending', g.pending, '', ro);
  if (g.done.length) {
    html += `<details class="done" ${ro ? 'open' : ''}><summary>Done · ${g.done.length}</summary>${billList(g.done, ro)}</details>`;
  }
  if (!ro) html += `<button class="btn secondary block" data-act="add-month-bill">+ Add a one-time bill</button>`;
  return setView(html);
}

function setupRow(b) {
  const activeLabel = { Yes: 'Monthly', AutoPay: 'AutoPay', No: 'Off' }[b.active] || b.active;
  const sub = [
    b.dueDay ? `Due ${ordinal(b.dueDay)}` : 'No due day',
    b.defaultAmount ? money(b.defaultAmount) : null,
  ].filter(Boolean).map(esc).join(' · ');
  return `
    <button class="row" data-act="edit-setup" data-row="${b.row}" data-search="${esc(b.bill.toLowerCase())} ${esc((b.category || '').toLowerCase())}">
      <span class="grow"><strong>${esc(b.bill)}</strong><small>${sub}</small></span>
      <span class="pill" data-active="${esc(b.active)}">${esc(activeLabel)}</span>
    </button>`;
}

function renderBills() {
  const s = state.data.setup;
  if (!s) return setView(card(state.data.readOnly
    ? `${state.year} is an older archive book and doesn’t have a Setup tab.`
    : 'This book has no Setup tab.'));
  let html = '<h1>Bills</h1><p class="muted small">Your master list. Changes apply to months created from now on. Monthly and AutoPay bills roll into new months. Off bills don’t.</p>';
  html += '<input type="search" class="search" data-filter="bills" placeholder="Filter bills by name or category…" aria-label="Filter bills" />';
  const logins = s.bills.filter((b) => m.looksLikeLogin(b.notes));
  if (logins.length) {
    html += card(`<div class="grow"><strong>Move logins out of this sheet</strong>
      <small>${logins.map((b) => esc(b.bill)).join(', ')} has a username or password in its notes. Keep logins in a password manager instead.</small></div>`, 'banner warn');
  }
  const groups = new Map(m.CATEGORIES.map((c) => [c, []]));
  s.bills.forEach((b) => {
    const key = groups.has(b.category) ? b.category : 'Other';
    groups.get(key).push(b);
  });
  for (const [cat, items] of groups) {
    if (!items.length) continue;
    html += `<div class="cat-group"><h2><span class="dot" data-cat="${esc(cat)}"></span>${esc(cat)}</h2>
      <section class="card list">${items.map(setupRow).join('')}</section></div>`;
  }
  html += '<button class="btn secondary block" data-act="add-setup">+ Add a bill to Setup</button>';
  return setView(html);
}

function renderIncome() {
  if (state.data.partial) return setView('<p class="muted center">Loading income calendar…</p>');
  const inc = state.data.income;
  if (!inc) return setView(card(state.data.readOnly
    ? `${state.year} is an older archive book and doesn’t have a separate Income tab.`
    : 'This book has no Income tab.'));
  const today = m.todaySerial();
  const rows = [
    ...inc.primary.entries.map((r) => ({ ...r, who: inc.primary.name })),
    ...inc.secondary.entries.map((r) => ({ ...r, who: inc.secondary.name })),
  ].sort((a, b) => (a.date - b.date) || a.who.localeCompare(b.who));
  const next = rows.find((r) => r.date >= today);

  let html = `<h1>Income ${state.year}</h1>`;
  if (next) {
    html += card(`<div class="grow"><small>Next payday</small><strong>${esc(next.who)} · ${m.fmtDate(next.date)}</strong></div>
      <strong class="amt">${money(next.expected)}</strong>`, 'banner');
  }
  const byMonth = new Map();
  rows.forEach((r) => {
    const d = m.serialToDate(r.date);
    const key = m.monthTitle(d.getUTCFullYear(), d.getUTCMonth());
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(r);
  });
  for (const [key, items] of byMonth) {
    html += `<h2>${esc(key)}</h2><section class="card list">${items.map((r) => `
      <div class="row static ${r.date < today ? 'past' : ''}">
        <span class="grow"><strong>${esc(r.who)}</strong><small>${m.fmtDate(r.date)}${/-/.test(r.period) ? ` · ${esc(r.period)}` : ''}</small></span>
        <span class="amt">${money(r.expected)}</span>
      </div>`).join('')}</section>`;
  }
  html += '<p class="muted small">Pay dates only. Record actual deposits in the Income tab of the Google Sheet.</p>';
  return setView(html);
}

function renderYear() {
  if (state.data.partial) {
    return setView(`<h1>${state.year} at a glance</h1><p class="muted center">Loading year summary…</p>`);
  }
  const months = state.data.months.filter((x) => x.year === state.year);
  const rows = Array.from({ length: 12 }, (_, i) => ({ i, mo: months.find((x) => x.month === i) }));
  const next = pendingNext();
  const latest = lastMonthOfYear();

  let html = `<h1>${state.year} at a glance</h1>`;
  if (next && next.kind === 'year' && latest && latest.month === 11) html += nextBanner(next);

  const monthRows = rows.map(({ i, mo }) => {
    if (!mo) return `<tr><td>${MONTH_NAMES[i]}</td><td colspan="4" class="muted">Not set up</td></tr>`;
    const s = m.summarize(mo.bills);
    return `<tr class="link" data-act="go-month" data-month="${i}">
      <td>${MONTH_NAMES[i]}</td><td>${money(s.expected)}</td><td>${money(s.paid)}</td>
      <td>${money(s.remaining)}</td><td>${s.pct == null ? '—' : `${s.pct}%`}</td></tr>`;
  }).join('');
  const all = m.summarize(months.flatMap((x) => x.bills));
  html += card(`<div class="scroll"><table class="table">
    <thead><tr><th>Month</th><th>Expected</th><th>Paid</th><th>Left</th><th>%</th></tr></thead>
    <tbody>${monthRows}</tbody>
    <tfoot><tr><td>Total</td><td>${money(all.expected)}</td><td>${money(all.paid)}</td>
    <td>${money(all.remaining)}</td><td>${all.pct == null ? '—' : `${all.pct}%`}</td></tr></tfoot>
    </table></div>`, 'flush');

  // Year-over-Year comparison (when another year exists in the dropdown)
  const otherYears = state.years.filter((y) => y.year !== state.year);
  if (otherYears.length) {
    const opts = ['<option value="">Choose a year…</option>', ...otherYears.map((y) => `<option value="${y.year}" ${y.year === state.compareYear ? 'selected' : ''}>${y.year}</option>`)].join('');
    html += `<div class="yoy-head"><h2>Compare with another year</h2><select class="yoy-select" data-yoy aria-label="Compare with year">${opts}</select></div>`;
    if (state.compareYear) {
      const cmp = state.cache.get(state.compareYear);
      if (!cmp) {
        html += card(`<p class="muted center">Loading ${state.compareYear}…</p>`);
      } else {
        const cmpMonths = cmp.data.months.filter((x) => x.year === state.compareYear);
        let sumA = 0;
        let sumB = 0;
        const yoyRows = Array.from({ length: 12 }, (_, i) => {
          const a = months.find((x) => x.month === i);
          const b = cmpMonths.find((x) => x.month === i);
          const pa = a ? m.summarize(a.bills).paid : null;
          const pb = b ? m.summarize(b.bills).paid : null;
          if (pa != null) sumA += pa;
          if (pb != null) sumB += pb;
          const diff = pa != null && pb != null ? m.round2(pa - pb) : null;
          const cls = diff == null ? '' : (diff <= 0 ? 'good' : 'error');
          const diffTxt = diff == null ? '—' : `${diff > 0 ? '+' : ''}${money(diff)}`;
          return `<tr><td>${MONTH_NAMES[i]}</td><td>${money(pa)}</td><td>${money(pb)}</td><td class="${cls}">${diffTxt}</td></tr>`;
        }).join('');
        const totDiff = m.round2(sumA - sumB);
        const totCls = totDiff <= 0 ? 'good' : 'error';
        html += card(`<div class="scroll"><table class="table">
          <thead><tr><th>Month</th><th>${state.year} Paid</th><th>${state.compareYear} Paid</th><th>Diff</th></tr></thead>
          <tbody>${yoyRows}</tbody>
          <tfoot><tr><td>Total</td><td>${money(m.round2(sumA))}</td><td>${money(m.round2(sumB))}</td><td class="${totCls}">${totDiff > 0 ? '+' : ''}${money(totDiff)}</td></tr></tfoot>
          </table></div>`, 'flush');
      }
    }
  }

  // Bill-by-month grid (like the Annual tab)
  const names = new Map();
  months.forEach((mo) => mo.bills.forEach((b) => {
    const key = b.bill.toLowerCase();
    if (!names.has(key)) names.set(key, { name: b.bill, paid: Array(12).fill(null) });
    const cell = names.get(key);
    if (b.paid != null) cell.paid[mo.month] = (cell.paid[mo.month] ?? 0) + b.paid;
  }));
  if (names.size) {
    const head = MONTH_NAMES.map((n) => `<th>${n}</th>`).join('');
    const body = [...names.values()].map((r) => `<tr data-search="${esc(r.name.toLowerCase())}"><td>${esc(r.name)}</td>${r.paid.map((v) => `<td>${v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>`).join('')}</tr>`).join('');
    html += `<h2>Paid by bill</h2>
      <input type="search" class="search" data-filter="year" placeholder="Filter bills in table…" aria-label="Filter bills" />
      ${card(`<div class="scroll"><table class="table grid"><thead><tr><th>Bill</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`, 'flush')}`;
  }
  return setView(html);
}

function renderAccount() {
  const links = state.years.map((y) => `
    <a class="row" href="${esc(sheetUrl(y.id))}" target="_blank" rel="noopener noreferrer">
      <span class="grow"><strong>${y.year} Bill Book${y.readOnly ? ' (archive)' : ''}</strong><small>Open in Google Sheets${y.readOnly ? '' : ' (your backup)'}</small></span>
      <span class="chev">›</span>
    </a>`).join('');
  const deviceButtons = CONFIG.firstBookId
    ? '<button class="btn secondary" data-act="sign-out">Sign out on this device</button>'
    : `<div class="actions">
        <button class="btn secondary" data-act="copy-setup-link">Copy device setup link</button>
        <button class="btn ghost" data-act="switch-book">Switch bill book</button>
        <button class="btn ghost" data-act="sign-out">Sign out</button>
      </div>`;
  return setView(`
    <h1>Account</h1>
    ${card(`<p>Signed in as <strong>${esc(state.email)}</strong></p>
      ${deviceButtons}`)}
    <h2>Your bill books</h2>
    <section class="card list">${links}</section>
    <p class="muted small">Your Google Sheets are the backup. Everything entered in this app is saved there.</p>`);
}

// ---------- month bills ----------

// Notes that hold a login are never shown. A blank field keeps the stored note.
const loginNotesField = (notes) => (m.looksLikeLogin(notes)
  ? `<input name="notes" value="" placeholder="Login saved. Leave blank to keep it." />
     <small class="muted">This note has a login, so it isn’t shown. Leave it blank to keep it as it is.</small>`
  : `<input name="notes" value="${esc(notes)}" />`);

function openMonthBill(row) {
  const month = monthFor(state.year, state.monthIdx);
  if (!month) return;
  const b = row ? month.bills.find((x) => x.row === row) : null;
  const v = b || { due: null, bill: '', amount: null, paid: null, status: m.STATUS.NONE, notes: '', url: '', category: 'Other' };
  const setupMatch = b && state.data.setup
    ? state.data.setup.bills.find((s) => s.bill.toLowerCase() === b.bill.toLowerCase())
    : null;
  const siteLink = isWebUrl(v.url)
    ? `<a class="open-site" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">Open payment site ↗</a>`
    : '';
  openDialog(`
    <h2>${b ? 'Edit bill' : 'Add a one-time bill'}</h2>
    <p class="muted small">${esc(month.title)} only.${setupMatch ? '' : ' Setup isn’t changed.'}</p>
    <form class="form">
      ${field('Bill', `<input name="bill" required value="${esc(v.bill)}" placeholder="e.g. Summer Camp" />`)}
      <div class="two">
        ${field('Due day', `<input name="due" type="number" min="1" max="31" inputmode="numeric" value="${amtVal(v.due)}" />`)}
        ${field('Category', selectHtml('category', m.CATEGORIES, v.category || 'Other'))}
      </div>
      <div class="two">
        ${field('Expected', `<input name="amount" inputmode="decimal" value="${amtVal(v.amount)}" />`)}
        ${field('Paid', `<input name="paid" inputmode="decimal" value="${amtVal(v.paid)}" />`)}
      </div>
      ${field('Status', selectHtml('status', m.STATUS_LIST, v.status))}
      ${field('Notes', loginNotesField(v.notes))}
      ${field('Payment website', `<input name="url" type="url" inputmode="url" placeholder="https://" value="${esc(v.url)}" />${siteLink}`)}
      ${setupMatch ? '<label class="check"><input type="checkbox" name="updateSetup" /><span>Also update due day, amount, category &amp; website in Setup</span></label>' : ''}
      <p class="error" id="dlg-error" hidden></p>
      <div class="actions">
        ${b && b.amount ? '<button type="button" class="btn secondary" data-dlg="payFull">Mark paid in full</button>' : ''}
        ${b ? '<button type="button" class="btn danger" data-dlg="remove">Remove</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-dlg="cancel">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`, {
    submit: (fd) => saveMonthBill(month, b, fd, { setupMatch }),
    payFull: () => saveMonthBill(month, b, null, { payFull: true }),
    remove: () => removeMonthBill(month, b),
  });
}

function readMonthForm(fd) {
  const amount = parseMoney(fd.get('amount'));
  const paid = parseMoney(fd.get('paid'));
  if (Number.isNaN(amount) || Number.isNaN(paid)) return { error: 'Amounts should be numbers, like 152.40.' };
  const dueRaw = String(fd.get('due') ?? '').trim();
  const due = dueRaw === '' ? null : Number(dueRaw);
  if (due !== null && (!Number.isInteger(due) || due < 1 || due > 31)) {
    return { error: 'Due day should be 1 to 31, or blank.' };
  }
  const url = String(fd.get('url') ?? '').trim();
  if (url && !isWebUrl(url)) return { error: 'The website should start with https://' };
  return {
    value: {
      bill: String(fd.get('bill') ?? '').trim(),
      due,
      amount,
      paid,
      status: fd.get('status') || m.STATUS.NONE,
      notes: String(fd.get('notes') ?? '').trim(),
      url,
      category: fd.get('category') || 'Other',
    },
  };
}

async function saveMonthBill(month, b, fd, opts = {}) {
  let f;
  if (opts.payFull) {
    f = {
      bill: b.bill, due: b.due, amount: b.amount, paid: b.amount,
      status: m.STATUS.PAID, notes: b.notes, url: b.url, category: b.category || 'Other',
    };
  } else {
    const parsed = readMonthForm(fd);
    if (parsed.error) return setDlgError(parsed.error);
    f = parsed.value;
    if (b && m.looksLikeLogin(b.notes) && !f.notes) f.notes = b.notes;
  }
  if (!f.bill) return setDlgError('Enter a bill name.');
  // Entering a payment on an unpaid bill marks it paid unless another status was chosen.
  // If the user explicitly changed status back to "–" (To pay) or AutoPay, respect that choice.
  const wasUnpaid = !b || (m.TO_PAY_STATUSES.includes(b.status) && (b.paid ?? 0) === 0);
  if ((f.paid ?? 0) > 0 && m.TO_PAY_STATUSES.includes(f.status) && wasUnpaid) f.status = m.STATUS.PAID;
  const alsoSetup = Boolean(fd && fd.get('updateSetup') && opts.setupMatch);
  const ok = await run(async () => {
    if (b) await book.saveMonthRow(state.data, month, b.row, f);
    else await book.addMonthBill(state.data, month, f);
    if (alsoSetup) {
      const s = opts.setupMatch;
      await book.saveSetupBill(state.data, s.row, {
        bill: f.bill,
        category: f.category,
        dueDay: f.due,
        defaultAmount: f.amount,
        account: s.account,
        url: f.url,
        active: s.active,
        notes: s.notes,
      });
      await reloadSetup();
    }
    await reloadMonth(month);
  }, { doneMsg: alsoSetup ? 'Saved (month & Setup)' : 'Saved' });
  if (ok) {
    closeDialog();
    render();
  }
  return undefined;
}

async function removeMonthBill(month, b) {
  if (!confirm(`Remove “${b.bill}” from ${month.title}? Setup and other months aren’t changed.`)) return;
  const ok = await run(async () => {
    await book.deleteMonthRow(state.data, month, b.row);
    await reloadMonth(month);
  }, { doneMsg: 'Removed' });
  if (ok) {
    closeDialog();
    render();
  }
}

// ---------- Setup bills ----------

function openSetupBill(row) {
  const s = state.data.setup;
  if (!s) return;
  const b = row ? s.bills.find((x) => x.row === row) : null;
  const v = b || { bill: '', category: 'Other', dueDay: null, defaultAmount: null, account: '', url: '', active: 'Yes', notes: '' };
  openDialog(`
    <h2>${b ? 'Edit Setup bill' : 'Add a bill to Setup'}</h2>
    <p class="muted small">Used for months created from now on. Existing months don’t change.</p>
    <form class="form">
      ${field('Bill', `<input name="bill" required value="${esc(v.bill)}" />`)}
      <div class="two">
        ${field('Category', selectHtml('category', m.CATEGORIES, v.category || 'Other'))}
        ${field('Due day', `<input name="dueDay" type="number" min="1" max="31" inputmode="numeric" value="${amtVal(v.dueDay)}" />`)}
      </div>
      <div class="two">
        ${field('Default amount', `<input name="defaultAmount" inputmode="decimal" value="${amtVal(v.defaultAmount)}" />`)}
        ${field('Roll into new months', selectHtml('active', [['Yes', 'Yes, monthly'], ['AutoPay', 'AutoPay'], ['No', 'No, skip']], v.active))}
      </div>
      ${field('Account', `<input name="account" value="${esc(v.account)}" />`)}
      ${field('Website', `<input name="url" type="url" inputmode="url" placeholder="https://" value="${esc(v.url)}" />${isWebUrl(v.url) ? `<a class="open-site" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">Open website ↗</a>` : ''}`)}
      ${field('Notes', loginNotesField(v.notes))}
      <p class="error" id="dlg-error" hidden></p>
      <div class="actions">
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-dlg="cancel">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`, {
    submit: (fd) => saveSetup(b, fd),
  });
}

async function saveSetup(b, fd) {
  const bill = String(fd.get('bill') ?? '').trim();
  if (!bill) return setDlgError('Enter a bill name.');
  const dueRaw = String(fd.get('dueDay') ?? '').trim();
  const dueDay = dueRaw === '' ? null : Number(dueRaw);
  if (dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) {
    return setDlgError('Due day should be 1 to 31, or blank.');
  }
  const defaultAmount = parseMoney(fd.get('defaultAmount'));
  if (Number.isNaN(defaultAmount)) return setDlgError('Default amount should be a number.');
  const url = String(fd.get('url') ?? '').trim();
  if (url && !isWebUrl(url)) return setDlgError('The website should start with https://');
  const f = {
    bill,
    category: fd.get('category') || 'Other',
    dueDay,
    defaultAmount,
    account: String(fd.get('account') ?? '').trim(),
    url,
    active: fd.get('active') || 'Yes',
    notes: String(fd.get('notes') ?? '').trim(),
  };
  if (b && m.looksLikeLogin(b.notes) && !f.notes) f.notes = b.notes;
  const ok = await run(async () => {
    if (b) await book.saveSetupBill(state.data, b.row, f);
    else await book.addSetupBill(state.data, f);
    await reloadSetup();
  }, { doneMsg: 'Saved' });
  if (ok) {
    closeDialog();
    render();
  }
  return undefined;
}

// ---------- creating months and years ----------

function createMonthFlow() {
  const next = pendingNext();
  if (!next || next.kind !== 'month') return;
  const d = state.data;
  if (!d.setup) return toast('This book has no Setup tab.', true);
  const p = m.previewPlan(d.setup.bills);
  const risky = m.planMonth(d.setup.bills).filter((b) => m.looksLikeLogin(b.notes)).map((b) => b.bill);
  openDialog(`
    <h2>Create ${esc(next.label)}</h2>
    <p>This adds <strong>${p.added}</strong> bills from your Setup list, including ${p.autopay} on AutoPay. ${p.skipped} Off bills are skipped.</p>
    <p class="muted small">You can still add, change, or remove any bill for this month afterward.</p>
    ${risky.length ? `<p class="warn-text"><strong>Heads up:</strong> ${risky.map(esc).join(', ')} has a login in its notes. Those notes are copied into the new month too. Consider moving that login to a password manager first.</p>` : ''}
    <p class="error" id="dlg-error" hidden></p>
    <div class="actions">
      <span class="spacer"></span>
      <button type="button" class="btn ghost" data-dlg="cancel">Cancel</button>
      <button type="button" class="btn primary" data-dlg="go">Create</button>
    </div>`, {
    go: async () => {
      const latest = lastMonthOfYear();
      const plan = m.planMonth(d.setup.bills);
      const ok = await run(async () => {
        await book.createMonthInBook(d, latest, plan, next.label);
        await reloadYear();
      }, { doneMsg: `${next.label} created` });
      if (ok) {
        closeDialog();
        state.monthIdx = next.month;
        render();
      }
    },
  });
}

function createYearFlow() {
  const next = pendingNext();
  if (!next || next.kind !== 'year') return;
  const d = state.data;
  const latest = lastMonthOfYear();
  if (!d.setup || !latest) return toast('This book needs a Setup tab and at least one month first.', true);
  const target = next.year;
  const defaultOthers = state.shareEmails.filter((e) => e.toLowerCase() !== state.email.toLowerCase());
  const risky = d.setup.bills.filter((b) => m.looksLikeLogin(b.notes)).map((b) => b.bill);
  openDialog(`
    <h2>Start the ${target} Bill Book</h2>
    <p>This creates a new Google Sheet called “${target} Bill Book” with:</p>
    <ul>
      <li>Your Setup list, copied as it is now</li>
      <li>January ${target}, built from that list</li>
      <li>An Income calendar with estimated pay dates</li>
    </ul>
    <form class="form">
      ${field('Share with family email(s) (optional)', `<input name="shareWith" value="${esc(defaultOthers.join(', '))}" placeholder="partner@gmail.com" autocomplete="email" />`)}
      <p class="muted small">Your ${state.year} book stays the same, except for a hidden “App” tab that lists the years. The Dashboard and Annual tabs aren’t copied.</p>
      ${risky.length ? `<p class="warn-text"><strong>Heads up:</strong> ${risky.map(esc).join(', ')} has a login in its notes. The notes would be copied into the new book too. Consider moving that login to a password manager first.</p>` : ''}
      <p class="error" id="dlg-error" hidden></p>
      <div class="actions">
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-dlg="cancel">Cancel</button>
        <button type="submit" class="btn primary">Create ${target} Book</button>
      </div>
    </form>`, {
    submit: async (fd) => {
      const rawShare = String(fd.get('shareWith') ?? '').trim();
      const entered = rawShare
        ? rawShare.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)
        : [];
      const invalid = entered.find((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
      if (invalid) return setDlgError(`“${invalid}” doesn’t look like an email address.`);
      const shareWith = entered.filter((e) => e !== state.email.toLowerCase());
      let result = null;
      const ok = await run(async () => {
        result = await book.createNextYearBook({
          source: d,
          latest,
          plan: m.planMonth(d.setup.bills),
          targetYear: target,
          shareWith,
          years: state.years,
          shareEmails: [...new Set([state.email, ...state.shareEmails, ...shareWith])],
        });
        const index = await book.loadYearIndex(state.firstBookId, CONFIG.archiveBooks);
        state.years = index.years;
        state.shareEmails = index.shareEmails;
      }, { doneMsg: `${target} Bill Book created` });
      if (ok) {
        closeDialog();
        await openYear(target);
        if (result && result.shareErrors.length) {
          toast(`Couldn’t share with ${result.shareErrors.join(', ')}. Share the new book from Google Sheets.`, true);
        }
      }
      return undefined;
    },
  });
}

// ---------- navigation and events ----------

function shiftMonth(delta) {
  const idx = state.monthIdx + delta;
  if (idx < 0 || idx > 11) return;
  state.monthIdx = idx;
  render();
}

const ACTIONS = {
  'sign-in': () => onSignIn(),
  'sign-out': () => signOut(),
  'copy-setup-link': () => copySetupLink(),
  'switch-book': () => openSwitchBook(),
  retry: () => boot(),
  'prev-month': () => shiftMonth(-1),
  'next-month': () => shiftMonth(1),
  'add-month-bill': () => openMonthBill(null),
  'create-month': () => createMonthFlow(),
  'create-year': () => createYearFlow(),
  'add-setup': () => openSetupBill(null),
};

function wire() {
  view.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.hasAttribute('disabled')) return;
    const act = el.dataset.act;
    if (act === 'edit-month-bill') return openMonthBill(Number(el.dataset.row));
    if (act === 'edit-setup') return openSetupBill(Number(el.dataset.row));
    if (act === 'go-month') {
      state.tab = 'home';
      state.monthIdx = Number(el.dataset.month);
      render();
      window.scrollTo(0, 0);
      return undefined;
    }
    if (ACTIONS[act]) ACTIONS[act]();
    return undefined;
  });

  view.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-filter]');
    if (!input) return;
    const q = input.value.trim().toLowerCase();
    const kind = input.dataset.filter;
    if (kind === 'bills') {
      view.querySelectorAll('.cat-group').forEach((grp) => {
        let visible = 0;
        grp.querySelectorAll('[data-search]').forEach((row) => {
          const show = !q || row.dataset.search.includes(q);
          row.hidden = !show;
          if (show) visible += 1;
        });
        grp.hidden = visible === 0;
      });
    } else if (kind === 'year') {
      view.querySelectorAll('.table.grid tbody tr[data-search]').forEach((row) => {
        row.hidden = Boolean(q && !row.dataset.search.includes(q));
      });
    }
  });

  view.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-yoy]');
    if (!sel) return;
    const yr = sel.value ? Number(sel.value) : null;
    state.compareYear = yr;
    if (!yr) return render();
    if (state.cache.has(yr)) return render();
    render();
    const entry = state.years.find((y) => y.year === yr);
    if (!entry) return undefined;
    return run(async () => {
      const loaded = await book.loadBook(entry.id, entry.year, { readOnly: !!entry.readOnly });
      state.cache.set(yr, { data: loaded, loadedAt: Date.now() });
      render();
    });
  });

  // Left/right swipe between months on Home (phones/tablets).
  let touchStart = null;
  view.addEventListener('touchstart', (e) => {
    if (state.tab !== 'home' || dlg.open || e.touches.length !== 1) return;
    touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  view.addEventListener('touchend', (e) => {
    if (!touchStart || state.tab !== 'home' || dlg.open || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStart.x;
    const dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      shiftMonth(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  tabbar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    state.tab = btn.dataset.tab;
    render();
    window.scrollTo(0, 0);
  });

  yearSelect.addEventListener('change', () => {
    run(() => openYear(Number(yearSelect.value)));
  });

  refreshBtn.addEventListener('click', () => {
    run(async () => {
      await reloadYear();
      render();
    }, { doneMsg: 'Refreshed' });
  });

  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) closeDialog();
  });

  // Swipe down on the top of a bottom-sheet dialog to dismiss it (iOS sheet feel).
  let sheetDrag = null;
  dlgBody.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || dlgBody.scrollTop > 0) return;
    sheetDrag = { y: e.touches[0].clientY, dy: 0 };
    dlgBody.style.transition = 'none';
  }, { passive: true });
  dlgBody.addEventListener('touchmove', (e) => {
    if (!sheetDrag || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - sheetDrag.y;
    if (dy > 0 && dlgBody.scrollTop <= 0) {
      sheetDrag.dy = dy;
      dlgBody.style.transform = `translateY(${dy}px)`;
    }
  }, { passive: true });
  dlgBody.addEventListener('touchend', () => {
    if (!sheetDrag) return;
    const { dy } = sheetDrag;
    sheetDrag = null;
    dlgBody.style.transition = 'transform 0.2s ease';
    if (dy > 80) {
      dlgBody.style.transform = '';
      dlgBody.style.transition = '';
      closeDialog();
    } else {
      dlgBody.style.transform = '';
    }
  }, { passive: true });

  // Refresh when the phone or laptop comes back to this page.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !state.data || dlg.open || state.busy) return;
    if (Date.now() - state.loadedAt < 60000) return;
    try {
      await reloadYear();
      render();
    } catch (e) {
      // Errors show on the next action.
    }
  });
}

async function boot() {
  captureBookFromHash();
  setView('<p class="muted center">Loading…</p>');
  try {
    await auth.init();
  } catch (e) {
    return renderError(explain(e));
  }
  const saved = localStorage.getItem(LS_EMAIL);
  if (saved) {
    try {
      setView('<p class="muted center">Opening your bill book…</p>');
      state.email = await auth.restore(saved);
      return await startApp();
    } catch (e) {
      localStorage.removeItem(LS_EMAIL);
    }
  }
  renderSignIn();
  return undefined;
}

wire();
boot();
