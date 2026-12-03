/* My Finance — daily expenses, monthly bills, budgets and trends.
 * Everything is stored in this browser's localStorage. No server, no account. */
(() => {
  'use strict';

  const STORAGE_KEY = 'myfinance.v1';
  const DEFAULT_CATEGORIES = [
    'Food & Drinks', 'Groceries', 'Transport', 'Bills & Utilities', 'Housing',
    'Loans', 'Insurance', 'Subscriptions', 'Shopping', 'Health',
    'Entertainment', 'Family', 'Savings', 'Others',
  ];
  const NEAR_LIMIT = 0.8; // budgets show a warning from 80% used

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const cents = (n) => Math.round(Number(n || 0) * 100);
  const sum = (arr) => arr.reduce((t, n) => t + cents(n), 0) / 100;
  const sub = (a, b) => (cents(a) - cents(b)) / 100;
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const thisMonth = () => today().slice(0, 7);
  const daysIn = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const shiftMonth = (ym, delta) => {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  };
  const monthName = (ym, opts = { month: 'long', year: 'numeric' }) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, opts);
  };
  const shortMonth = (ym) => monthName(ym, { month: 'short', year: 'numeric' });
  const dayName = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  };
  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  // ---------- state ----------
  const freshState = () => ({
    version: 2,
    settings: { currency: 'RM', defaultIncome: 0, remindDays: 3, notify: false },
    categories: [...DEFAULT_CATEGORIES],
    expenses: [],      // {id, date:'YYYY-MM-DD', amount, category, note}
    commitments: [],   // {id, name, category, dueDay, startMonth, endMonth, variable, amounts:[{from:'YYYY-MM', amount}]}
    paid: {},          // {'YYYY-MM': {commitId: {date:'YYYY-MM-DD', amount?}}}
    income: {},        // {'YYYY-MM': amount}, overrides settings.defaultIncome
    budgets: {},       // {category: monthly limit}
    lastNotified: '',
  });

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return freshState();
      return normalise(JSON.parse(raw));
    } catch (e) {
      console.error('Could not read saved data', e);
      return freshState();
    }
  }

  function normalise(data) {
    const base = freshState();
    if (!data || typeof data !== 'object') throw new Error('Not a valid backup file');
    const paid = {};
    if (data.paid && typeof data.paid === 'object') {
      for (const [ym, m] of Object.entries(data.paid)) {
        if (!m || typeof m !== 'object') continue;
        paid[ym] = {};
        // v1 stored just the paid date as a string.
        for (const [id, v] of Object.entries(m)) paid[ym][id] = typeof v === 'string' ? { date: v } : v;
      }
    }
    return {
      version: 2,
      settings: { ...base.settings, ...(data.settings || {}) },
      categories: Array.isArray(data.categories) && data.categories.length ? data.categories.map(String) : base.categories,
      expenses: Array.isArray(data.expenses) ? data.expenses.filter((e) => e && e.date && e.amount > 0) : [],
      commitments: Array.isArray(data.commitments) ? data.commitments.filter((c) => c && c.name && Array.isArray(c.amounts)) : [],
      paid,
      income: data.income && typeof data.income === 'object' ? data.income : {},
      budgets: data.budgets && typeof data.budgets === 'object' ? data.budgets : {},
      lastNotified: data.lastNotified || '',
    };
  }

  let state = load();
  let viewMonth = thisMonth();
  let trendRange = 6;

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('Could not save. Storage may be full.');
    }
  }

  const money = (n) => {
    const v = Number(n || 0);
    const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${v < 0 ? '−' : ''}${state.settings.currency ? state.settings.currency + ' ' : ''}${s}`;
  };

  // Amount without the currency symbol, for compact tables.
  const num = (n) => {
    const v = Number(n || 0);
    return (v < 0 ? '−' : '') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const inCurrency = () => (state.settings.currency ? `Amounts in ${state.settings.currency}.` : '');

  // ---------- domain ----------
  const incomeFor = (ym) => (state.income[ym] != null ? Number(state.income[ym]) : Number(state.settings.defaultIncome || 0));
  const expensesFor = (ym) => state.expenses.filter((e) => e.date.startsWith(ym));
  const isActive = (c, ym) => c.startMonth <= ym && (!c.endMonth || c.endMonth >= ym);
  const amountFor = (c, ym) => {
    const sorted = [...c.amounts].sort((a, b) => a.from.localeCompare(b.from));
    let amt = sorted[0]?.amount ?? 0;
    for (const a of sorted) if (a.from <= ym) amt = a.amount;
    return Number(amt);
  };
  const paidInfo = (c, ym) => (state.paid[ym] && state.paid[ym][c.id]) || null;
  const isPaid = (c, ym) => Boolean(paidInfo(c, ym));
  // Recorded amounts for a bill whose amount changes, most recent first, before a month.
  const pastActuals = (c, beforeYm) => Object.keys(state.paid)
    .filter((ym) => ym < beforeYm && state.paid[ym][c.id] && state.paid[ym][c.id].amount != null)
    .sort().reverse().map((ym) => Number(state.paid[ym][c.id].amount));
  // What a bill is expected to cost: for changing bills, the average of the last 3 payments.
  function estimateFor(c, ym) {
    if (!c.variable) return amountFor(c, ym);
    const recent = pastActuals(c, ym).slice(0, 3);
    return recent.length ? round2(sum(recent) / recent.length) : amountFor(c, ym);
  }
  // What a bill costs in a month: the amount actually paid if recorded, else the estimate.
  function costFor(c, ym) {
    const p = paidInfo(c, ym);
    return p && p.amount != null ? Number(p.amount) : estimateFor(c, ym);
  }
  const dueDayIn = (c, ym) => Math.min(Number(c.dueDay) || 1, daysIn(ym));
  const commitmentsFor = (ym) => state.commitments
    .filter((c) => isActive(c, ym))
    .sort((a, b) => dueDayIn(a, ym) - dueDayIn(b, ym) || a.name.localeCompare(b.name));
  const remindDays = () => Math.max(0, Number(state.settings.remindDays ?? 3));

  function daysUntilDue(c, ym) {
    const [y, m] = ym.split('-').map(Number);
    const due = new Date(y, m - 1, dueDayIn(c, ym));
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((due - t) / 86400000);
  }

  function dueStatus(c, ym) {
    if (isPaid(c, ym)) return { cls: 'paid', text: '✓ Paid' };
    const diff = daysUntilDue(c, ym);
    if (diff < 0) return { cls: 'overdue', text: '! Overdue', diff };
    if (diff === 0) return { cls: 'soon', text: 'Due today', diff };
    if (diff <= remindDays()) return { cls: 'soon', text: diff === 1 ? 'Due tomorrow' : `Due in ${diff}d`, diff };
    return null;
  }

  // Bills that need attention: unpaid and overdue or due within the reminder window.
  function billsNeedingAttention() {
    const now = thisMonth();
    const out = [];
    const prev = shiftMonth(now, -1);
    // Last month only counts if bills were being ticked off then (avoids flagging months before you started).
    const months = [...(state.paid[prev] ? [prev] : []), now, shiftMonth(now, 1)];
    for (const ym of months) {
      for (const c of commitmentsFor(ym)) {
        const st = dueStatus(c, ym);
        if (st && st.cls !== 'paid') out.push({ c, ym, st });
      }
    }
    return out;
  }

  function categorySpend(ym) {
    const totals = new Map();
    const add = (cat, amt) => totals.set(cat, (cents(totals.get(cat) || 0) + cents(amt)) / 100);
    expensesFor(ym).forEach((e) => add(e.category, e.amount));
    commitmentsFor(ym).forEach((c) => add(c.category, costFor(c, ym)));
    return totals;
  }

  function budgetState(spent, limit) {
    if (!limit) return null;
    const ratio = spent / limit;
    if (ratio > 1) return { cls: 'over', text: '! Over budget', ratio };
    if (ratio >= NEAR_LIMIT) return { cls: 'warn', text: '⚠ Near limit', ratio };
    return { cls: 'ok', text: '', ratio };
  }

  function monthStats(ym) {
    const commit = sum(commitmentsFor(ym).map((c) => costFor(c, ym)));
    const exp = sum(expensesFor(ym).map((e) => e.amount));
    const total = (cents(commit) + cents(exp)) / 100;
    const income = incomeFor(ym);
    return { ym, commit, exp, total, income, left: sub(income, total) };
  }

  function setPaid(id, ym, info) {
    state.paid[ym] = state.paid[ym] || {};
    if (info) state.paid[ym][id] = info;
    else delete state.paid[ym][id];
    if (!Object.keys(state.paid[ym]).length) delete state.paid[ym];
    save();
    render();
  }

  // ---------- UI: toast & tooltip ----------
  let toastTimer;
  function toast(msg, undoFn) {
    const el = $('#toast');
    el.innerHTML = esc(msg) + (undoFn ? ' <button type="button">Undo</button>' : '');
    if (undoFn) $('button', el).onclick = () => { undoFn(); el.classList.remove('show'); };
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), undoFn || msg.length > 60 ? 5000 : 2500);
  }

  const tip = $('#tooltip');
  function showTip(x, y, html) {
    tip.innerHTML = html;
    const half = tip.offsetWidth / 2 + 8;
    x = Math.min(Math.max(x, half), window.innerWidth - half);
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.classList.add('show');
  }
  function hideTip() { tip.classList.remove('show'); }

  // ---------- tabs ----------
  let currentTab = 'overview';
  function showTab(name) {
    currentTab = name;
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    hideTip();
    window.scrollTo({ top: 0 });
    // Charts size themselves to their container, so draw them once visible.
    if (name === 'overview') renderOverview();
    if (name === 'trends') renderTrends();
    if (name === 'expenses' && matchMedia('(pointer:fine)').matches) $('#quickAdd [name=amount]').focus();
  }
  $$('.tabbar button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.goto)));

  // ---------- month nav ----------
  $('#prevMonth').onclick = () => { viewMonth = shiftMonth(viewMonth, -1); render(); };
  $('#nextMonth').onclick = () => { viewMonth = shiftMonth(viewMonth, 1); render(); };
  $('#monthLabel').onclick = () => { viewMonth = thisMonth(); render(); };

  // ---------- categories in selects ----------
  function fillCategorySelect(sel, { withAll = false, keep } = {}) {
    const current = keep ?? sel.value;
    const cats = [...state.categories];
    if (current && !cats.includes(current) && current !== '__all') cats.push(current);
    sel.innerHTML = (withAll ? '<option value="__all">All categories</option>' : '') +
      cats.map((c) => `<option>${esc(c)}</option>`).join('');
    if (current && [...sel.options].some((o) => o.value === current)) sel.value = current;
  }

  // ---------- render ----------
  function render() {
    $('#monthLabel').textContent = monthName(viewMonth);
    $('#monthLabel').title = viewMonth === thisMonth() ? 'Current month' : 'Back to current month';
    renderOverview();
    renderExpenses();
    renderCommitments();
    renderBudgets();
    if (currentTab === 'trends') renderTrends();
    renderSettings();
  }

  function renderOverview() {
    const ym = viewMonth;
    const s = monthStats(ym);
    const exps = expensesFor(ym);
    const commits = commitmentsFor(ym);
    const paidTotal = sum(commits.filter((c) => isPaid(c, ym)).map((c) => costFor(c, ym)));

    const hero = $('#heroBalance');
    if (s.income > 0) {
      hero.textContent = money(s.left);
      hero.classList.toggle('negative', s.left < 0);
      $('#heroSub').textContent = s.left < 0
        ? `Overspent by ${money(-s.left)}`
        : `${Math.round((s.total / s.income) * 100)}% of income used`;
    } else {
      hero.textContent = money(-s.total);
      hero.classList.toggle('negative', s.total > 0);
      $('#heroSub').textContent = 'Set your income in Settings to see what is left.';
    }
    const pct = s.income > 0 ? Math.min(100, (s.total / s.income) * 100) : 0;
    $('#heroProgress').style.width = pct + '%';
    $('#heroProgress').classList.toggle('over', s.income > 0 && s.total > s.income);

    $('#statIncome').textContent = money(s.income);
    $('#statIncomeHint').textContent = s.income > 0 ? (state.income[ym] != null ? 'this month only' : 'usual income') : 'tap to set';
    $('#statCommit').textContent = money(s.commit);
    $('#statCommitHint').textContent = commits.length ? `${money(paidTotal)} paid` : 'none yet';
    $('#statExpense').textContent = money(s.exp);
    $('#statExpenseHint').textContent = plural(exps.length, 'item');

    renderAlerts(ym);
    renderDailyChart(ym, exps);
    renderCategoryChart(ym);

    const unpaid = commits.filter((c) => !isPaid(c, ym));
    $('#upcomingList').innerHTML = unpaid.length
      ? unpaid.map((c) => commitItem(c, ym)).join('')
      : `<li class="empty">${commits.length ? 'All commitments paid this month 🎉' : 'No commitments yet. Add them in the Commitments tab.'}</li>`;
  }

  function renderAlerts(ym) {
    const items = [];
    // Bill reminders are about today, so they only show on the current month.
    if (ym === thisMonth()) {
      for (const { c, ym: m, st } of billsNeedingAttention()) {
        const overdue = st.cls === 'overdue';
        const when = overdue ? `was due ${dayName(`${m}-${pad(dueDayIn(c, m))}`)}` : st.text.toLowerCase();
        items.push(`<li class="alert-item" data-goto-tab="commitments" data-month="${m}">
          <span class="ico ${overdue ? 'bad' : 'warn'}">${overdue ? '!' : '⏰'}</span>
          <span class="grow"><b>${esc(c.name)}</b> ${esc(when)}</span>
          <span class="item-amt">${esc(money(costFor(c, m)))}</span></li>`);
      }
    }
    const spend = categorySpend(ym);
    for (const [cat, limit] of Object.entries(state.budgets)) {
      const spent = spend.get(cat) || 0;
      const b = budgetState(spent, limit);
      if (!b || b.cls === 'ok') continue;
      const over = b.cls === 'over';
      items.push(`<li class="alert-item" data-goto-tab="budgets">
        <span class="ico ${over ? 'bad' : 'warn'}">${over ? '!' : '⚠'}</span>
        <span class="grow"><b>${esc(cat)}</b> ${over ? `over budget by ${esc(money(sub(spent, limit)))}` : `${Math.round(b.ratio * 100)}% of budget used`}</span>
        <span class="item-amt">${esc(money(spent))}</span></li>`);
    }
    $('#alertsCard').hidden = !items.length;
    $('#alertsList').innerHTML = items.join('');
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  const shortNum = (v) => (v >= 1000 ? (v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + 'k' : v.toLocaleString());
  // Column path with a 4px rounded top and a square base.
  function colPath(x, yTop, w, h, rounded) {
    const yb = yTop + h;
    const r = rounded ? Math.min(4, w / 2, h) : 0;
    return `M${x},${yb} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${yb} Z`;
  }
  function gridAndAxis(W, padL, padR, top, step, y) {
    let svg = '';
    for (let v = 0; v <= top + 1e-9; v += step) {
      svg += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/>`;
      svg += `<text class="axis-text" x="${padL - 6}" y="${y(v) + 3}" text-anchor="end">${shortNum(v)}</text>`;
    }
    return svg;
  }

  function renderDailyChart(ym, exps) {
    const wrap = $('#dailyChart');
    hideTip();
    const n = daysIn(ym);
    const perDay = Array.from({ length: n }, () => ({ total: 0, count: 0 }));
    for (const e of exps) {
      const d = Number(e.date.slice(8, 10)) - 1;
      perDay[d].total = (cents(perDay[d].total) + cents(e.amount)) / 100;
      perDay[d].count++;
    }
    const max = Math.max(...perDay.map((d) => d.total));
    if (!max) { wrap.innerHTML = '<div class="empty">No daily expenses recorded this month yet.</div>'; return; }

    const W = Math.max(280, Math.round(wrap.clientWidth || 640)), H = 170, padL = 36, padR = 4, padT = 8, padB = 22;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const step = niceStep(max / 3);
    const top = Math.ceil(max / step) * step;
    const slot = plotW / n;
    const bw = Math.min(24, slot - 2);
    const y = (v) => padT + plotH - (v / top) * plotH;
    const isNow = ym === thisMonth();
    const todayD = new Date().getDate();

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily spending for ${esc(monthName(ym))}">`;
    svg += gridAndAxis(W, padL, padR, top, step, y);
    perDay.forEach((d, i) => {
      const day = i + 1;
      const cx = padL + slot * i + slot / 2;
      if (d.total > 0) {
        const h = Math.max(2, (d.total / top) * plotH);
        svg += `<rect class="hit" data-i="${i}" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${plotH}"/>`;
        svg += `<path class="bar" data-i="${i}" d="${colPath(cx - bw / 2, padT + plotH - h, bw, h, true)}"/>`;
      }
      if (day === 1 || day % 5 === 0 || (isNow && day === todayD)) {
        svg += `<text class="axis-text${isNow && day === todayD ? ' today' : ''}" x="${cx}" y="${H - 6}" text-anchor="middle">${day}</text>`;
      }
    });
    wrap.innerHTML = svg + '</svg>';

    const onHover = (ev) => {
      const i = ev.target.dataset.i;
      if (i == null) return;
      const d = perDay[i];
      $$('.bar', wrap).forEach((b) => b.classList.toggle('hover', b.dataset.i === i));
      const bar = $(`.bar[data-i="${i}"]`, wrap).getBoundingClientRect();
      showTip(bar.left + bar.width / 2, bar.top,
        `<b>${esc(dayName(`${ym}-${pad(Number(i) + 1)}`))}</b> · ${esc(money(d.total))} · ${plural(d.count, 'item')}`);
    };
    const leave = () => { hideTip(); $$('.bar', wrap).forEach((b) => b.classList.remove('hover')); };
    $$('.hit, .bar', wrap).forEach((el) => {
      el.addEventListener('pointerenter', onHover);
      el.addEventListener('pointerleave', leave);
      el.addEventListener('click', onHover);
    });
  }

  function renderCategoryChart(ym) {
    const rows = [...categorySpend(ym).entries()].sort((a, b) => b[1] - a[1]);
    const total = sum(rows.map((r) => r[1]));
    const el = $('#categoryChart');
    if (!rows.length) { el.innerHTML = '<div class="empty">Nothing spent yet this month.</div>'; return; }
    const max = rows[0][1];
    el.innerHTML = rows.map(([cat, amt]) => `
      <div class="cat-row" title="${esc(cat)}: ${esc(money(amt))}${state.budgets[cat] ? ` of ${esc(money(state.budgets[cat]))} budget` : ''}">
        <span class="cat-name">${esc(cat)}</span>
        <div class="cat-track"><div class="cat-bar" style="width:${(amt / max) * 100}%"></div></div>
        <span class="cat-val">${esc(money(amt))}<small>${Math.round((amt / total) * 100)}%</small></span>
      </div>`).join('');
  }

  function commitItem(c, ym) {
    const st = dueStatus(c, ym);
    const p = paidInfo(c, ym);
    const end = c.endMonth ? ` · until ${esc(shortMonth(c.endMonth))}` : '';
    const estimated = c.variable && !(p && p.amount != null);
    return `<li class="item${p ? ' is-paid' : ''}" data-commit="${c.id}">
      <input type="checkbox" class="check" ${p ? 'checked' : ''} aria-label="Mark ${esc(c.name)} as paid" data-pay="${c.id}">
      <div class="item-main">
        <div class="item-title">${esc(c.name)}${st ? `<span class="badge ${st.cls}">${st.text}</span>` : ''}</div>
        <div class="item-sub">Due ${ordinal(dueDayIn(c, ym))} · ${esc(c.category)}${c.variable ? ' · changes monthly' : ''}${end}</div>
      </div>
      <div class="item-amt">${estimated ? '≈ ' : ''}${esc(money(costFor(c, ym)))}${estimated ? '<span class="est">estimate</span>' : ''}</div>
    </li>`;
  }

  function renderExpenses() {
    fillCategorySelect($('#quickAdd [name=category]'));
    const filterSel = $('#expenseFilter');
    fillCategorySelect(filterSel, { withAll: true, keep: filterSel.value || '__all' });
    const dateInput = $('#quickAdd [name=date]');
    if (!dateInput.value || dateInput.value.slice(0, 7) !== viewMonth) {
      dateInput.value = viewMonth === thisMonth() ? today() : `${viewMonth}-01`;
    }

    const filter = filterSel.value;
    const list = expensesFor(viewMonth)
      .filter((e) => filter === '__all' || e.category === filter)
      .sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));

    const el = $('#expenseList');
    if (!list.length) { el.innerHTML = '<div class="empty">No expenses here yet.</div>'; return; }
    const groups = new Map();
    list.forEach((e) => { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); });
    el.innerHTML = `<div class="commit-summary"><span>Total: <b>${esc(money(sum(list.map((e) => e.amount))))}</b></span><span>${plural(list.length, 'item')}</span></div>` +
      [...groups.entries()].map(([date, items]) => `
      <div class="day-group">
        <div class="day-head"><span>${esc(dayName(date))}${date === today() ? ' · Today' : ''}</span><span>${esc(money(sum(items.map((i) => i.amount))))}</span></div>
        <ul class="list">${items.map((e) => `
          <li class="item" data-expense="${e.id}">
            <div class="item-main">
              <div class="item-title">${esc(e.note || e.category)}</div>
              <div class="item-sub">${esc(e.note ? e.category : '')}</div>
            </div>
            <div class="item-amt">${esc(money(e.amount))}</div>
          </li>`).join('')}
        </ul>
      </div>`).join('');
  }

  function renderCommitments() {
    const ym = viewMonth;
    const active = commitmentsFor(ym);
    const inactive = state.commitments.filter((c) => !isActive(c, ym)).sort((a, b) => a.name.localeCompare(b.name));
    const total = sum(active.map((c) => costFor(c, ym)));
    const paid = sum(active.filter((c) => isPaid(c, ym)).map((c) => costFor(c, ym)));
    $('#commitSummary').innerHTML = active.length
      ? `<span>Total: <b>${esc(money(total))}</b></span><span>Paid: <b>${esc(money(paid))}</b></span><span>Remaining: <b>${esc(money(sub(total, paid)))}</b></span>`
      : '';
    let html = active.length ? active.map((c) => commitItem(c, ym)).join('') : '<li class="empty">No commitments for this month. Tap “+ Add” to create one.</li>';
    if (inactive.length) {
      html += `<li class="day-head" style="margin-top:1rem"><span>Not active in ${esc(monthName(ym))}</span><span></span></li>` +
        inactive.map((c) => `<li class="item is-paid" data-commit="${c.id}">
          <div class="item-main"><div class="item-title">${esc(c.name)}</div>
          <div class="item-sub">${esc(shortMonth(c.startMonth))} – ${c.endMonth ? esc(shortMonth(c.endMonth)) : 'ongoing'}</div></div>
          <div class="item-amt">${esc(money(amountFor(c, ym)))}</div></li>`).join('');
    }
    $('#commitList').innerHTML = html;
    $('#calendarAllBtn').hidden = !state.commitments.length;
  }

  function renderBudgets() {
    const ym = viewMonth;
    const spend = categorySpend(ym);
    const cats = [...new Set([...state.categories, ...Object.keys(state.budgets), ...spend.keys()])];
    const rows = cats.map((cat) => {
      const spent = spend.get(cat) || 0;
      const limit = Number(state.budgets[cat] || 0);
      return { cat, spent, limit, b: budgetState(spent, limit) };
    });
    // Limits first (most used first), then unbudgeted categories with spending, then the rest.
    rows.sort((a, b) => (Boolean(b.limit) - Boolean(a.limit))
      || (a.limit && b.limit ? b.b.ratio - a.b.ratio : b.spent - a.spent)
      || a.cat.localeCompare(b.cat));

    const budgeted = rows.filter((r) => r.limit);
    const totalLimit = sum(budgeted.map((r) => r.limit));
    const totalSpent = sum(budgeted.map((r) => r.spent));
    const overCount = budgeted.filter((r) => r.b.cls === 'over').length;
    $('#budgetSummary').innerHTML = budgeted.length
      ? `<span>Budgeted: <b>${esc(money(totalLimit))}</b></span><span>Spent: <b>${esc(money(totalSpent))}</b></span>` +
        `<span>${overCount ? `<b class="neg">${overCount} over budget</b>` : `Left: <b>${esc(money(sub(totalLimit, totalSpent)))}</b>`}</span>`
      : '';

    $('#budgetList').innerHTML = rows.map(({ cat, spent, limit, b }) => {
      if (!limit) {
        return `<li class="budget-item unset" data-budget="${esc(cat)}">
          <div class="budget-top"><span class="name">${esc(cat)}</span><span class="set-link">Set limit</span></div>
          <div class="budget-sub"><span>${spent ? `${esc(money(spent))} spent, no limit` : 'No limit'}</span></div></li>`;
      }
      const left = sub(limit, spent);
      return `<li class="budget-item" data-budget="${esc(cat)}">
        <div class="budget-top"><span class="name">${esc(cat)}</span><span class="amt">${esc(money(spent))} / ${esc(money(limit))}</span></div>
        <div class="budget-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(b.ratio * 100)}" aria-label="${esc(cat)} budget used">
          <div class="budget-fill ${b.cls}" style="width:${Math.min(100, b.ratio * 100)}%"></div></div>
        <div class="budget-sub">
          <span>${left >= 0 ? `${esc(money(left))} left` : `<span class="bad">${esc(money(-left))} over</span>`}</span>
          <span class="${b.cls === 'over' ? 'bad' : b.cls === 'warn' ? 'warn' : ''}">${b.text ? b.text + ' · ' : ''}${Math.round(b.ratio * 100)}%</span>
        </div></li>`;
    }).join('');
  }

  // ---------- trends ----------
  function renderTrends() {
    const months = Array.from({ length: trendRange }, (_, i) => shiftMonth(viewMonth, i - trendRange + 1));
    const stats = months.map(monthStats);
    const withData = stats.filter((s) => s.total > 0);
    const avg = withData.length ? round2(sum(withData.map((s) => s.total)) / withData.length) : 0;
    const cur = stats[stats.length - 1];
    const highest = withData.reduce((m, s) => (!m || s.total > m.total ? s : m), null);
    const diffPct = avg ? Math.round(((cur.total - avg) / avg) * 100) : 0;

    $('#trendStats').innerHTML = `
      <div class="stat card"><span class="stat-label">Average / month</span><span class="stat-value">${esc(money(avg))}</span>
        <span class="stat-hint">over ${plural(withData.length, 'month')} with spending</span></div>
      <div class="stat card"><span class="stat-label">${esc(monthName(viewMonth, { month: 'long' }))} vs average</span>
        <span class="stat-value ${avg && cur.total > avg ? 'up' : avg ? 'down' : ''}">${avg ? `${diffPct > 0 ? '▲' : diffPct < 0 ? '▼' : ''} ${Math.abs(diffPct)}%` : '–'}</span>
        <span class="stat-hint">${avg ? (diffPct > 0 ? 'spending more than usual' : diffPct < 0 ? 'spending less than usual' : 'same as usual') : 'not enough data yet'}</span></div>
      <div class="stat card"><span class="stat-label">Highest month</span><span class="stat-value">${highest ? esc(money(highest.total)) : '–'}</span>
        <span class="stat-hint">${highest ? esc(shortMonth(highest.ym)) : 'no spending yet'}</span></div>`;

    renderTrendChart(stats);
    renderCompareTable(shiftMonth(viewMonth, -1), viewMonth);

    $('#tableCurrency').textContent = `${inCurrency()} Daily = daily expenses. Tap a month to open it.`;
    $('#monthTable').innerHTML = `<table class="data"><thead><tr><th>Month</th><th>Commit&shy;ments</th><th>Daily</th><th>Income</th><th>Left</th></tr></thead><tbody>` +
      [...stats].reverse().map((s) => `<tr data-month="${s.ym}" class="${s.ym === viewMonth ? 'current' : ''}">
        <td>${esc(monthName(s.ym, { month: 'short' }))} <span class="muted">${s.ym.slice(2, 4)}</span></td><td>${num(s.commit)}</td><td>${num(s.exp)}</td>
        <td>${num(s.income)}</td><td class="${s.left < 0 ? 'neg' : ''}">${num(s.left)}</td></tr>`).join('') +
      '</tbody></table>';
  }

  function renderTrendChart(stats) {
    const wrap = $('#trendChart');
    hideTip();
    const max = Math.max(...stats.map((s) => Math.max(s.total, s.income)));
    if (!max) { wrap.innerHTML = '<div class="empty">No data yet. Add expenses or commitments to see trends.</div>'; return; }
    const n = stats.length;
    const W = Math.max(280, Math.round(wrap.clientWidth || 640)), H = 220, padL = 40, padR = 4, padT = 10, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const step = niceStep(max / 4);
    const top = Math.ceil(max / step) * step;
    const slot = plotW / n;
    const bw = Math.min(24, slot - 6);
    const y = (v) => padT + plotH - (v / top) * plotH;
    const GAP = 2;

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly spending compared over ${n} months">`;
    stats.forEach((s, i) => {
      if (s.ym === viewMonth) svg += `<rect class="slot selected" x="${padL + slot * i + 1}" y="${padT}" width="${slot - 2}" height="${plotH}" rx="6"/>`;
    });
    svg += gridAndAxis(W, padL, padR, top, step, y);
    stats.forEach((s, i) => {
      const cx = padL + slot * i + slot / 2;
      const x = cx - bw / 2;
      const h1 = s.commit > 0 ? Math.max(2, (s.commit / top) * plotH) : 0;
      const h2 = s.exp > 0 ? Math.max(2, (s.exp / top) * plotH) : 0;
      const base = padT + plotH;
      svg += `<g class="col" data-i="${i}">`;
      if (h1) svg += `<path class="seg1" d="${colPath(x, base - h1, bw, h1, !h2)}"/>`;
      if (h2) {
        const y2 = base - h1 - (h1 ? GAP : 0) - h2;
        svg += `<path class="seg2" d="${colPath(x, y2, bw, h2, true)}"/>`;
      }
      svg += '</g>';
      if (s.income > 0) {
        const iw = Math.min(slot - 4, bw + 14);
        svg += `<line class="income" x1="${cx - iw / 2}" x2="${cx + iw / 2}" y1="${y(s.income)}" y2="${y(s.income)}"/>`;
      }
      const showYear = i === 0 || s.ym.endsWith('-01');
      const every = n > 8 && W < 420 ? 2 : 1;
      if (i % every === 0 || s.ym === viewMonth) {
        svg += `<text class="axis-text${s.ym === viewMonth ? ' today' : ''}" x="${cx}" y="${H - 18}" text-anchor="middle">${esc(monthName(s.ym, { month: 'short' }))}</text>`;
        if (showYear) svg += `<text class="axis-text" x="${cx}" y="${H - 5}" text-anchor="middle">${s.ym.slice(0, 4)}</text>`;
      }
      svg += `<rect class="slot hit-col" data-i="${i}" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${plotH + padB}"/>`;
    });
    wrap.innerHTML = svg + '</svg>';

    const onHover = (ev) => {
      const i = Number(ev.target.dataset.i);
      const s = stats[i];
      $$('.col', wrap).forEach((g) => g.classList.toggle('hover', Number(g.dataset.i) === i));
      const r = ev.target.getBoundingClientRect();
      const svgRect = $('svg', wrap).getBoundingClientRect();
      const topY = svgRect.top + y(Math.max(s.total, s.income)) * (svgRect.width / W);
      showTip(r.left + r.width / 2, topY,
        `<b>${esc(monthName(s.ym))}</b><br>Commitments ${esc(money(s.commit))}<br>Daily expenses ${esc(money(s.exp))}<br>` +
        `Total ${esc(money(s.total))}${s.income ? `<br>Income ${esc(money(s.income))} · Left ${esc(money(s.left))}` : ''}`);
    };
    const leave = () => { hideTip(); $$('.col', wrap).forEach((g) => g.classList.remove('hover')); };
    $$('.hit-col', wrap).forEach((el) => {
      el.addEventListener('pointerenter', onHover);
      el.addEventListener('pointerleave', leave);
      el.addEventListener('click', (ev) => {
        if (ev.pointerType === 'touch' && !tip.classList.contains('show')) return onHover(ev);
        goToMonth(stats[Number(el.dataset.i)].ym);
      });
    });
  }

  function renderCompareTable(prevYm, ym) {
    $('#compareTitle').textContent = `By category: ${monthName(prevYm, { month: 'short' })} vs ${monthName(ym, { month: 'short' })}`;
    const prev = categorySpend(prevYm), cur = categorySpend(ym);
    const cats = [...new Set([...prev.keys(), ...cur.keys()])]
      .sort((a, b) => (cur.get(b) || 0) - (cur.get(a) || 0) || (prev.get(b) || 0) - (prev.get(a) || 0));
    if (!cats.length) { $('#compareTable').innerHTML = '<div class="empty">No spending in either month yet.</div>'; return; }
    const change = (p, c) => {
      const d = sub(c, p);
      if (!d) return '<span class="muted">same</span>';
      const pctTxt = p ? `<br><small>${d > 0 ? '+' : '−'}${Math.abs(Math.round((d / p) * 100))}%</small>` : '<br><small>new</small>';
      return `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${num(Math.abs(d))}${pctTxt}</span>`;
    };
    $('#compareCurrency').textContent = `${inCurrency()} ▲ means you spent more, ▼ less.`;
    const pt = sum([...prev.values()]), ct = sum([...cur.values()]);
    $('#compareTable').innerHTML = `<table class="data"><thead><tr><th>Category</th><th>${esc(monthName(prevYm, { month: 'short' }))}</th><th>${esc(monthName(ym, { month: 'short' }))}</th><th>Change</th></tr></thead><tbody>` +
      cats.map((cat) => {
        const p = prev.get(cat) || 0, c = cur.get(cat) || 0;
        return `<tr><td>${esc(cat)}</td><td>${num(p)}</td><td>${num(c)}</td><td>${change(p, c)}</td></tr>`;
      }).join('') +
      `<tr class="current"><td>Total</td><td>${num(pt)}</td><td>${num(ct)}</td><td>${change(pt, ct)}</td></tr></tbody></table>`;
  }

  function goToMonth(ym) { viewMonth = ym; render(); showTab('overview'); }

  $$('.segmented button').forEach((b) => b.addEventListener('click', () => {
    trendRange = Number(b.dataset.range);
    $$('.segmented button').forEach((x) => x.classList.toggle('active', x === b));
    renderTrends();
  }));
  $('#monthTable').addEventListener('click', (ev) => {
    const tr = ev.target.closest('tr[data-month]');
    if (tr) goToMonth(tr.dataset.month);
  });

  function renderSettings() {
    const f = $('#settingsForm');
    if (!f.contains(document.activeElement)) {
      f.defaultIncome.value = state.settings.defaultIncome || '';
      f.monthIncome.value = state.income[viewMonth] ?? '';
      f.currency.value = state.settings.currency;
      f.remindDays.value = remindDays();
    }
    $('#incomeMonthName').textContent = monthName(viewMonth);
    $('#categoryList').innerHTML = state.categories.map((c, i) =>
      `<li>${esc(c)}<button type="button" data-delcat="${i}" aria-label="Remove ${esc(c)}">×</button></li>`).join('');
    renderNotifyStatus();
  }

  // ---------- events: lists ----------
  document.addEventListener('change', (ev) => {
    const id = ev.target.dataset && ev.target.dataset.pay;
    if (!id) return;
    const c = state.commitments.find((x) => x.id === id);
    if (!c) return;
    if (!ev.target.checked) return setPaid(id, viewMonth, null);
    if (c.variable) {
      ev.target.checked = false; // stays unticked until the amount is entered
      return openPayDialog(c, viewMonth);
    }
    setPaid(id, viewMonth, { date: today() });
    toast(`${c.name} marked as paid`);
  });
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-pay]')) return;
    const al = ev.target.closest('[data-goto-tab]');
    if (al) {
      if (al.dataset.month && al.dataset.month !== viewMonth) { viewMonth = al.dataset.month; render(); }
      return showTab(al.dataset.gotoTab);
    }
    const ci = ev.target.closest('[data-commit]');
    if (ci) return openCommitDialog(ci.dataset.commit);
    const ei = ev.target.closest('[data-expense]');
    if (ei) return openExpenseDialog(ei.dataset.expense);
    const bi = ev.target.closest('[data-budget]');
    if (bi) return openBudgetDialog(bi.dataset.budget);
  });
  $('#expenseFilter').addEventListener('change', renderExpenses);

  // ---------- quick add expense ----------
  function budgetNote(cat, ym) {
    const limit = Number(state.budgets[cat] || 0);
    if (!limit) return '';
    const spent = categorySpend(ym).get(cat) || 0;
    const b = budgetState(spent, limit);
    if (b.cls === 'over') return ` ! ${cat} is over budget by ${money(sub(spent, limit))}.`;
    if (b.cls === 'warn') return ` ⚠ ${Math.round(b.ratio * 100)}% of ${cat} budget used.`;
    return ` ${money(sub(limit, spent))} left in ${cat}.`;
  }

  $('#quickAdd').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const amount = round2(f.amount.value);
    if (!(amount > 0)) return toast('Enter an amount');
    const e = { id: uid(), date: f.date.value, amount, category: f.category.value, note: f.note.value.trim(), created: Date.now() };
    state.expenses.push(e);
    save();
    if (e.date.slice(0, 7) !== viewMonth) viewMonth = e.date.slice(0, 7);
    f.amount.value = '';
    f.note.value = '';
    render();
    toast(`Added ${money(amount)}.${budgetNote(e.category, e.date.slice(0, 7))}`, () => {
      state.expenses = state.expenses.filter((x) => x.id !== e.id); save(); render();
    });
    if (matchMedia('(pointer:fine)').matches) f.amount.focus();
  });

  // ---------- expense dialog ----------
  const expDlg = $('#expenseDialog');
  const expForm = $('#expenseForm');
  function openExpenseDialog(id) {
    const e = state.expenses.find((x) => x.id === id);
    if (!e) return;
    fillCategorySelect(expForm.category, { keep: e.category });
    expForm.id.value = e.id;
    expForm.amount.value = e.amount;
    expForm.date.value = e.date;
    expForm.note.value = e.note || '';
    expDlg.showModal();
  }
  expForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const e = state.expenses.find((x) => x.id === expForm.id.value);
    if (!e) return expDlg.close();
    e.amount = round2(expForm.amount.value);
    e.date = expForm.date.value;
    e.category = expForm.category.value;
    e.note = expForm.note.value.trim();
    save(); expDlg.close(); render(); toast('Expense updated');
  });
  expForm.addEventListener('click', (ev) => {
    const a = ev.target.dataset.action;
    if (a === 'cancel') expDlg.close();
    if (a === 'delete') {
      const idx = state.expenses.findIndex((x) => x.id === expForm.id.value);
      if (idx < 0) return expDlg.close();
      const [removed] = state.expenses.splice(idx, 1);
      save(); expDlg.close(); render();
      toast('Expense deleted', () => { state.expenses.push(removed); save(); render(); });
    }
  });

  // ---------- commitment dialog ----------
  const cDlg = $('#commitDialog');
  const cForm = $('#commitForm');
  function syncVariableLabels() {
    const v = cForm.variable.checked;
    $('#commitAmountLabel').textContent = v ? 'Usual amount (estimate)' : 'Amount / month';
    $('#commitHint').textContent = v
      ? 'You will enter the real amount each month when you tick it as paid. The estimate is used until then.'
      : 'Set an end month for loans or instalments that finish. Changing the amount only affects this month onwards.';
  }
  cForm.variable.addEventListener('change', syncVariableLabels);

  function openCommitDialog(id) {
    const c = id && state.commitments.find((x) => x.id === id);
    $('#commitDialogTitle').textContent = c ? 'Edit commitment' : 'New commitment';
    $('[data-action=delete]', cForm).hidden = !c;
    $('[data-action=calendar]', cForm).hidden = !c;
    fillCategorySelect(cForm.category, { keep: c ? c.category : (state.categories.includes('Bills & Utilities') ? 'Bills & Utilities' : state.categories[0]) });
    cForm.id.value = c ? c.id : '';
    cForm.name.value = c ? c.name : '';
    cForm.variable.checked = Boolean(c && c.variable);
    cForm.amount.value = c ? amountFor(c, viewMonth) : '';
    cForm.dueDay.value = c ? c.dueDay : '';
    cForm.startMonth.value = c ? c.startMonth : viewMonth;
    cForm.endMonth.value = c ? (c.endMonth || '') : '';
    syncVariableLabels();
    cDlg.showModal();
    if (!c) cForm.name.focus();
  }
  $('#addCommitmentBtn').onclick = () => openCommitDialog(null);

  cForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const amount = round2(cForm.amount.value);
    const dueDay = Math.max(1, Math.min(31, parseInt(cForm.dueDay.value, 10) || 1));
    const startMonth = cForm.startMonth.value;
    const endMonth = cForm.endMonth.value || null;
    const variable = cForm.variable.checked;
    if (endMonth && endMonth < startMonth) return toast('End month must be after the start month');
    let c = state.commitments.find((x) => x.id === cForm.id.value);
    if (c) {
      if (amountFor(c, viewMonth) !== amount) {
        // New amount applies from the month being viewed onwards; earlier months keep their history.
        const from = viewMonth < startMonth ? startMonth : viewMonth;
        c.amounts = c.amounts.filter((a) => a.from < from);
        c.amounts.push({ from, amount });
      }
      Object.assign(c, { name: cForm.name.value.trim(), dueDay, category: cForm.category.value, startMonth, endMonth, variable });
      toast('Commitment updated');
    } else {
      c = { id: uid(), name: cForm.name.value.trim(), dueDay, category: cForm.category.value, startMonth, endMonth, variable, amounts: [{ from: startMonth, amount }] };
      state.commitments.push(c);
      toast(`Added ${c.name}`);
    }
    save(); cDlg.close(); render();
  });
  cForm.addEventListener('click', (ev) => {
    const a = ev.target.dataset.action;
    if (a === 'cancel') cDlg.close();
    if (a === 'calendar') {
      const c = state.commitments.find((x) => x.id === cForm.id.value);
      if (c) downloadCalendar([c], `${c.name} reminder`);
    }
    if (a === 'delete') {
      const idx = state.commitments.findIndex((x) => x.id === cForm.id.value);
      if (idx < 0) return cDlg.close();
      if (!confirm('Delete this commitment from every month, including its payment history?')) return;
      const [removed] = state.commitments.splice(idx, 1);
      const paidBackup = {};
      for (const [ym, m] of Object.entries(state.paid)) {
        if (m[removed.id]) { paidBackup[ym] = m[removed.id]; delete m[removed.id]; }
        if (!Object.keys(m).length) delete state.paid[ym];
      }
      save(); cDlg.close(); render();
      toast(`${removed.name} deleted`, () => {
        state.commitments.push(removed);
        for (const [ym, d] of Object.entries(paidBackup)) { state.paid[ym] = state.paid[ym] || {}; state.paid[ym][removed.id] = d; }
        save(); render();
      });
    }
  });

  // ---------- record payment (bills that change monthly) ----------
  const payDlg = $('#payDialog');
  const payForm = $('#payForm');
  function openPayDialog(c, ym) {
    payForm.id.value = c.id;
    payForm.dataset.month = ym;
    $('#payTitle').textContent = `${c.name}: ${monthName(ym, { month: 'long' })}`;
    const last = pastActuals(c, ym)[0];
    $('#payHint').textContent = last != null
      ? `Last payment was ${money(last)}. Enter what you paid this month.`
      : 'Enter the amount on this month’s bill.';
    payForm.amount.value = estimateFor(c, ym) || '';
    payForm.date.value = ym === thisMonth() ? today() : `${ym}-${pad(dueDayIn(c, ym))}`;
    payDlg.showModal();
    payForm.amount.select();
  }
  payForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const c = state.commitments.find((x) => x.id === payForm.id.value);
    if (!c) return payDlg.close();
    const amount = round2(payForm.amount.value);
    setPaid(c.id, payForm.dataset.month, { date: payForm.date.value, amount });
    payDlg.close();
    toast(`${c.name}: ${money(amount)} paid`);
  });
  payForm.addEventListener('click', (ev) => { if (ev.target.dataset.action === 'cancel') payDlg.close(); });

  // ---------- budget dialog ----------
  const bDlg = $('#budgetDialog');
  const bForm = $('#budgetForm');
  function openBudgetDialog(cat) {
    const limit = state.budgets[cat];
    bForm.category.value = cat;
    $('#budgetTitle').textContent = `${cat} budget`;
    const spent = categorySpend(viewMonth).get(cat) || 0;
    const prevSpent = categorySpend(shiftMonth(viewMonth, -1)).get(cat) || 0;
    $('#budgetHint').textContent = `Spent ${money(spent)} in ${monthName(viewMonth, { month: 'long' })}` +
      (prevSpent ? ` and ${money(prevSpent)} the month before.` : '.');
    bForm.limit.value = limit || '';
    $('[data-action=remove]', bForm).hidden = !limit;
    bDlg.showModal();
    bForm.limit.focus();
  }
  bForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const cat = bForm.category.value;
    state.budgets[cat] = round2(bForm.limit.value);
    save(); bDlg.close(); render(); toast(`${cat} budget set to ${money(state.budgets[cat])} a month`);
  });
  bForm.addEventListener('click', (ev) => {
    const a = ev.target.dataset.action;
    if (a === 'cancel') bDlg.close();
    if (a === 'remove') {
      const cat = bForm.category.value;
      const old = state.budgets[cat];
      delete state.budgets[cat];
      save(); bDlg.close(); render();
      toast(`${cat} limit removed`, () => { state.budgets[cat] = old; save(); render(); });
    }
  });

  // ---------- reminders: calendar (.ics) ----------
  const icsEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  // Lines longer than 75 octets must be folded (RFC 5545).
  function icsFold(line) {
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line;
    const out = [];
    let cur = '', len = 0;
    for (const ch of line) {
      const n = new TextEncoder().encode(ch).length;
      if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
      cur += ch; len += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  const ymd = (ym, d) => `${ym.replace('-', '')}${pad(d)}`;

  function buildCalendar(commits) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const days = remindDays();
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Finance//Bill reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const c of commits) {
      const d = Math.min(31, Math.max(1, Number(c.dueDay) || 1));
      const start = c.startMonth;
      const first = dueDayIn(c, start);
      const next = new Date(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, first + 1);
      // For days 29–31, pick the last available day in shorter months.
      let rule = d > 28
        ? `RRULE:FREQ=MONTHLY;BYMONTHDAY=${Array.from({ length: d - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
        : `RRULE:FREQ=MONTHLY;BYMONTHDAY=${d}`;
      if (c.endMonth) rule += `;UNTIL=${ymd(c.endMonth, daysIn(c.endMonth))}`;
      const amt = c.variable ? `about ${money(estimateFor(c, shiftMonth(thisMonth(), 1)))}` : money(amountFor(c, thisMonth()));
      lines.push(
        'BEGIN:VEVENT',
        `UID:${c.id}@myfinance`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${ymd(start, first)}`,
        `DTEND;VALUE=DATE:${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`,
        rule,
        `SUMMARY:${icsEsc(`${c.name} due (${amt})`)}`,
        `DESCRIPTION:${icsEsc(`${c.category} bill. Tick it off in My Finance once paid.`)}`,
        'TRANSP:TRANSPARENT',
      );
      if (days > 0) {
        // All-day events start at midnight: remind at 9am, N days before.
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(`${c.name} is due in ${plural(days, 'day')}`)}`,
          `TRIGGER:-PT${days * 24 - 9}H`, 'END:VALARM');
      }
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(`${c.name} is due today`)}`, 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  function downloadCalendar(commits, label) {
    if (!commits.length) return toast('Add a commitment first');
    const name = commits.length === 1 ? commits[0].name.replace(/[^\w-]+/g, '-').toLowerCase() : 'commitments';
    download(`${name}-reminders.ics`, buildCalendar(commits), 'text/calendar');
    toast(`${label || 'Reminders'} downloaded. Open the file to add it to your calendar.`);
  }
  const calendarAll = () => downloadCalendar(state.commitments.filter((c) => !c.endMonth || c.endMonth >= thisMonth()), `${plural(state.commitments.length, 'commitment')}`);
  $('#calendarAllBtn').onclick = calendarAll;
  $('#calendarAllBtn2').onclick = calendarAll;

  // ---------- reminders: notifications when the app opens ----------
  function renderNotifyStatus() {
    const el = $('#notifyStatus');
    const tog = $('#notifyToggle');
    if (!('Notification' in window)) {
      tog.disabled = true; tog.checked = false;
      el.textContent = 'This browser does not support notifications. On iPhone, add the app to your Home Screen first.';
      return;
    }
    tog.checked = Boolean(state.settings.notify) && Notification.permission === 'granted';
    el.textContent = Notification.permission === 'denied'
      ? 'Notifications are blocked for this site. Allow them in your browser or phone settings.'
      : '';
  }

  $('#notifyToggle').addEventListener('change', async (ev) => {
    if (!ev.target.checked) { state.settings.notify = false; save(); return renderNotifyStatus(); }
    let perm = Notification.permission;
    if (perm !== 'granted') perm = await Notification.requestPermission();
    state.settings.notify = perm === 'granted';
    save(); renderNotifyStatus();
    if (state.settings.notify) {
      state.lastNotified = '';
      if (!checkReminders(true)) toast('Notifications on. Nothing is due right now.');
    }
  });

  async function notify(title, body) {
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) return reg.showNotification(title, { body, icon: 'icon.svg', tag: 'bills-due' });
      new Notification(title, { body, icon: 'icon.svg', tag: 'bills-due' });
    } catch (e) { /* notifications are best-effort */ }
  }

  // Shows one notification a day listing bills that are overdue or due soon.
  function checkReminders(force) {
    if (!state.settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return false;
    if (!force && state.lastNotified === today()) return false;
    const due = billsNeedingAttention();
    if (!due.length) return false;
    const overdue = due.filter((d) => d.st.cls === 'overdue');
    const title = overdue.length ? `${plural(overdue.length, 'commitment')} overdue` : `${plural(due.length, 'commitment')} due soon`;
    const body = due.slice(0, 4).map(({ c, ym, st }) => `${c.name}: ${money(costFor(c, ym))} (${st.text.replace(/^[!✓] /, '').toLowerCase()})`).join('\n') +
      (due.length > 4 ? `\n+${due.length - 4} more` : '');
    notify(title, body);
    state.lastNotified = today();
    save();
    return true;
  }

  // ---------- settings ----------
  $('#settingsForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    state.settings.defaultIncome = Math.max(0, Number(f.defaultIncome.value) || 0);
    state.settings.currency = f.currency.value.trim();
    state.settings.remindDays = Math.max(0, Math.min(14, parseInt(f.remindDays.value, 10) || 0));
    if (f.monthIncome.value === '') delete state.income[viewMonth];
    else state.income[viewMonth] = Math.max(0, Number(f.monthIncome.value) || 0);
    save(); document.activeElement.blur(); render(); toast('Settings saved');
  });

  $('#addCategoryForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = ev.target.name.value.trim();
    if (!name) return;
    if (state.categories.some((c) => c.toLowerCase() === name.toLowerCase())) return toast('That category already exists');
    state.categories.push(name);
    ev.target.reset();
    save(); render(); toast(`Added category “${name}”`);
  });
  $('#categoryList').addEventListener('click', (ev) => {
    const i = ev.target.dataset.delcat;
    if (i == null) return;
    if (state.categories.length <= 1) return toast('Keep at least one category');
    const [name] = state.categories.splice(Number(i), 1);
    save(); render();
    toast(`Removed “${name}” (existing entries keep it)`, () => { state.categories.splice(Number(i), 0, name); save(); render(); });
  });

  // ---------- backup / export ----------
  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  $('#exportJson').onclick = () => download(`my-finance-backup-${today()}.json`, JSON.stringify(state, null, 2), 'application/json');
  $('#importJson').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const data = normalise(JSON.parse(await file.text()));
      if (!confirm(`Replace your current data with this backup?\n\n${data.expenses.length} expenses, ${data.commitments.length} commitments.`)) return;
      state = data; save(); render(); toast('Backup restored');
    } catch (e) {
      toast('That file is not a valid backup');
    }
  });
  $('#exportCsv').onclick = () => {
    const ym = viewMonth;
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Type', 'Date', 'Name / Note', 'Category', 'Amount', 'Status']];
    expensesFor(ym).sort((a, b) => a.date.localeCompare(b.date))
      .forEach((e) => rows.push(['Expense', e.date, e.note, e.category, e.amount.toFixed(2), '']));
    commitmentsFor(ym).forEach((c) => {
      const p = paidInfo(c, ym);
      rows.push(['Commitment', `${ym}-${pad(dueDayIn(c, ym))}`, c.name, c.category, costFor(c, ym).toFixed(2),
        p ? `Paid ${p.date}` : c.variable ? 'Unpaid (estimate)' : 'Unpaid']);
    });
    download(`my-finance-${ym}.csv`, '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
  };
  $('#clearAll').onclick = () => {
    if (!confirm('Delete ALL expenses, commitments, budgets and settings on this device? This cannot be undone.')) return;
    state = freshState(); save(); render(); toast('All data deleted');
  };

  // Keep in sync if the app is open in two tabs.
  window.addEventListener('storage', (ev) => { if (ev.key === STORAGE_KEY) { state = load(); render(); } });
  // Refresh "today" markers and reminders when coming back to the app.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); checkReminders(); } });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { renderOverview(); if (currentTab === 'trends') renderTrends(); }, 150);
  });

  render();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.ready.then(() => checkReminders()).catch(() => {});
  } else {
    checkReminders();
  }
})();
