/* My Finance — daily expenses & monthly commitments.
 * Everything is stored in this browser's localStorage. No server, no account. */
(() => {
  'use strict';

  const STORAGE_KEY = 'myfinance.v1';
  const DEFAULT_CATEGORIES = [
    'Food & Drinks', 'Groceries', 'Transport', 'Bills & Utilities', 'Housing',
    'Loans', 'Insurance', 'Subscriptions', 'Shopping', 'Health',
    'Entertainment', 'Family', 'Savings', 'Others',
  ];

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const cents = (n) => Math.round(Number(n || 0) * 100);
  const sum = (arr) => arr.reduce((t, n) => t + cents(n), 0) / 100;
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
    version: 1,
    settings: { currency: 'RM', defaultIncome: 0 },
    categories: [...DEFAULT_CATEGORIES],
    expenses: [],      // {id, date:'YYYY-MM-DD', amount, category, note}
    commitments: [],   // {id, name, category, dueDay, startMonth, endMonth, amounts:[{from:'YYYY-MM', amount}]}
    paid: {},          // {'YYYY-MM': {commitId: 'YYYY-MM-DD'}}
    income: {},        // {'YYYY-MM': amount} — overrides settings.defaultIncome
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
    return {
      version: 1,
      settings: { ...base.settings, ...(data.settings || {}) },
      categories: Array.isArray(data.categories) && data.categories.length ? data.categories.map(String) : base.categories,
      expenses: Array.isArray(data.expenses) ? data.expenses.filter((e) => e && e.date && e.amount > 0) : [],
      commitments: Array.isArray(data.commitments) ? data.commitments.filter((c) => c && c.name && Array.isArray(c.amounts)) : [],
      paid: data.paid && typeof data.paid === 'object' ? data.paid : {},
      income: data.income && typeof data.income === 'object' ? data.income : {},
    };
  }

  let state = load();
  let viewMonth = thisMonth();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('Could not save — storage may be full.');
    }
  }

  const money = (n) => {
    const v = Number(n || 0);
    const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${v < 0 ? '−' : ''}${state.settings.currency ? state.settings.currency + ' ' : ''}${s}`;
  };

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
  const dueDayIn = (c, ym) => Math.min(Number(c.dueDay) || 1, daysIn(ym));
  const isPaid = (c, ym) => Boolean(state.paid[ym] && state.paid[ym][c.id]);
  const commitmentsFor = (ym) => state.commitments
    .filter((c) => isActive(c, ym))
    .sort((a, b) => dueDayIn(a, ym) - dueDayIn(b, ym) || a.name.localeCompare(b.name));

  function dueStatus(c, ym) {
    if (isPaid(c, ym)) return { cls: 'paid', text: '✓ Paid' };
    const now = thisMonth();
    if (ym > now) return null;
    if (ym < now) return { cls: 'overdue', text: '! Overdue' };
    const diff = dueDayIn(c, ym) - new Date().getDate();
    if (diff < 0) return { cls: 'overdue', text: '! Overdue' };
    if (diff === 0) return { cls: 'soon', text: 'Due today' };
    if (diff <= 3) return { cls: 'soon', text: `Due in ${diff}d` };
    return null;
  }

  function togglePaid(id, ym, on) {
    state.paid[ym] = state.paid[ym] || {};
    if (on) state.paid[ym][id] = today();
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
    toastTimer = setTimeout(() => el.classList.remove('show'), undoFn ? 5000 : 2500);
  }

  const tip = $('#tooltip');
  function showTip(x, y, html) {
    tip.innerHTML = html;
    const half = tip.offsetWidth / 2 + 8;
    x = Math.min(Math.max(x, half), window.innerWidth - half);
    tip.style.left = x + 'px'; tip.style.top = y + 'px'; tip.classList.add('show'); }
  function hideTip() { tip.classList.remove('show'); }

  // ---------- tabs ----------
  function showTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    hideTip();
    window.scrollTo({ top: 0 });
    if (name === 'overview') renderOverview();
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
    renderSettings();
  }

  function renderOverview() {
    const ym = viewMonth;
    const income = incomeFor(ym);
    const exps = expensesFor(ym);
    const commits = commitmentsFor(ym);
    const expTotal = sum(exps.map((e) => e.amount));
    const commitTotal = sum(commits.map((c) => amountFor(c, ym)));
    const paidTotal = sum(commits.filter((c) => isPaid(c, ym)).map((c) => amountFor(c, ym)));
    const outgoing = (cents(expTotal) + cents(commitTotal)) / 100;
    const left = (cents(income) - cents(outgoing)) / 100;

    const hero = $('#heroBalance');
    if (income > 0) {
      hero.textContent = money(left);
      hero.classList.toggle('negative', left < 0);
      $('#heroSub').textContent = left < 0
        ? `Over budget by ${money(-left)}`
        : `${Math.round((outgoing / income) * 100)}% of income used`;
    } else {
      hero.textContent = money(-outgoing);
      hero.classList.toggle('negative', outgoing > 0);
      $('#heroSub').textContent = 'Set your income in Settings to see what is left.';
    }
    const pct = income > 0 ? Math.min(100, (outgoing / income) * 100) : 0;
    $('#heroProgress').style.width = pct + '%';
    $('#heroProgress').classList.toggle('over', income > 0 && outgoing > income);

    $('#statIncome').textContent = money(income);
    $('#statIncomeHint').textContent = income > 0 ? (state.income[ym] != null ? 'this month only' : 'usual income') : 'tap to set';
    $('#statCommit').textContent = money(commitTotal);
    $('#statCommitHint').textContent = commits.length ? `${money(paidTotal)} paid` : 'none yet';
    $('#statExpense').textContent = money(expTotal);
    $('#statExpenseHint').textContent = `${exps.length} item${exps.length === 1 ? '' : 's'}`;

    renderDailyChart(ym, exps);
    renderCategoryChart(ym, exps, commits);

    const unpaid = commits.filter((c) => !isPaid(c, ym));
    $('#upcomingList').innerHTML = unpaid.length
      ? unpaid.map((c) => commitItem(c, ym)).join('')
      : `<li class="empty">${commits.length ? 'All commitments paid this month 🎉' : 'No commitments yet. Add them in the Commitments tab.'}</li>`;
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
    for (let v = 0; v <= top + 1e-9; v += step) {
      svg += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/>`;
      svg += `<text class="axis-text" x="${padL - 6}" y="${y(v) + 3}" text-anchor="end">${shortNum(v)}</text>`;
    }
    perDay.forEach((d, i) => {
      const day = i + 1;
      const cx = padL + slot * i + slot / 2;
      const x = cx - bw / 2;
      if (d.total > 0) {
        const h = Math.max(2, (d.total / top) * plotH);
        const yt = padT + plotH - h;
        const r = Math.min(4, bw / 2, h);
        svg += `<rect class="hit" data-i="${i}" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${plotH}"/>`;
        svg += `<path class="bar" data-i="${i}" d="M${x},${padT + plotH} V${yt + r} Q${x},${yt} ${x + r},${yt} H${x + bw - r} Q${x + bw},${yt} ${x + bw},${yt + r} V${padT + plotH} Z"/>`;
      }
      if (day === 1 || day % 5 === 0 || (isNow && day === todayD)) {
        svg += `<text class="axis-text${isNow && day === todayD ? ' today' : ''}" x="${cx}" y="${H - 6}" text-anchor="middle">${day}</text>`;
      }
    });
    svg += '</svg>';
    wrap.innerHTML = svg;

    const onHover = (ev) => {
      const i = ev.target.dataset.i;
      if (i == null) return;
      const d = perDay[i];
      $$('.bar', wrap).forEach((b) => b.classList.toggle('hover', b.dataset.i === i));
      const bar = $(`.bar[data-i="${i}"]`, wrap).getBoundingClientRect();
      showTip(bar.left + bar.width / 2, bar.top,
        `<b>${esc(dayName(`${ym}-${pad(Number(i) + 1)}`))}</b> · ${esc(money(d.total))} · ${d.count} item${d.count === 1 ? '' : 's'}`);
    };
    const leave = () => { hideTip(); $$('.bar', wrap).forEach((b) => b.classList.remove('hover')); };
    $$('.hit, .bar', wrap).forEach((el) => {
      el.addEventListener('pointerenter', onHover);
      el.addEventListener('pointerleave', leave);
      el.addEventListener('click', onHover);
    });
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  const shortNum = (v) => (v >= 1000 ? (v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + 'k' : v.toLocaleString());

  function renderCategoryChart(ym, exps, commits) {
    const totals = new Map();
    const add = (cat, amt) => totals.set(cat, (cents(totals.get(cat) || 0) + cents(amt)) / 100);
    exps.forEach((e) => add(e.category, e.amount));
    commits.forEach((c) => add(c.category, amountFor(c, ym)));
    const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const total = sum(rows.map((r) => r[1]));
    const el = $('#categoryChart');
    if (!rows.length) { el.innerHTML = '<div class="empty">Nothing spent yet this month.</div>'; return; }
    const max = rows[0][1];
    el.innerHTML = rows.map(([cat, amt]) => `
      <div class="cat-row" title="${esc(cat)}: ${esc(money(amt))}">
        <span class="cat-name">${esc(cat)}</span>
        <div class="cat-track"><div class="cat-bar" style="width:${(amt / max) * 100}%"></div></div>
        <span class="cat-val">${esc(money(amt))}<small>${Math.round((amt / total) * 100)}%</small></span>
      </div>`).join('');
  }

  function commitItem(c, ym) {
    const st = dueStatus(c, ym);
    const paid = isPaid(c, ym);
    const end = c.endMonth ? ` · until ${esc(monthName(c.endMonth, { month: 'short', year: 'numeric' }))}` : '';
    return `<li class="item${paid ? ' is-paid' : ''}" data-commit="${c.id}">
      <input type="checkbox" class="check" ${paid ? 'checked' : ''} aria-label="Mark ${esc(c.name)} as paid" data-pay="${c.id}">
      <div class="item-main">
        <div class="item-title">${esc(c.name)}${st ? `<span class="badge ${st.cls}">${st.text}</span>` : ''}</div>
        <div class="item-sub">Due ${ordinal(dueDayIn(c, ym))} · ${esc(c.category)}${end}</div>
      </div>
      <div class="item-amt">${esc(money(amountFor(c, ym)))}</div>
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
    el.innerHTML = `<div class="commit-summary"><span>Total: <b>${esc(money(sum(list.map((e) => e.amount))))}</b></span><span>${list.length} item${list.length === 1 ? '' : 's'}</span></div>` +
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
    const total = sum(active.map((c) => amountFor(c, ym)));
    const paid = sum(active.filter((c) => isPaid(c, ym)).map((c) => amountFor(c, ym)));
    $('#commitSummary').innerHTML = active.length
      ? `<span>Total: <b>${esc(money(total))}</b></span><span>Paid: <b>${esc(money(paid))}</b></span><span>Remaining: <b>${esc(money((cents(total) - cents(paid)) / 100))}</b></span>`
      : '';
    let html = active.length ? active.map((c) => commitItem(c, ym)).join('') : '<li class="empty">No commitments for this month. Tap “+ Add” to create one.</li>';
    if (inactive.length) {
      html += `<li class="day-head" style="margin-top:1rem"><span>Not active in ${esc(monthName(ym))}</span><span></span></li>` +
        inactive.map((c) => `<li class="item is-paid" data-commit="${c.id}">
          <div class="item-main"><div class="item-title">${esc(c.name)}</div>
          <div class="item-sub">${esc(monthName(c.startMonth, { month: 'short', year: 'numeric' }))} – ${c.endMonth ? esc(monthName(c.endMonth, { month: 'short', year: 'numeric' })) : 'ongoing'}</div></div>
          <div class="item-amt">${esc(money(amountFor(c, ym)))}</div></li>`).join('');
    }
    $('#commitList').innerHTML = html;
  }

  function renderSettings() {
    const f = $('#settingsForm');
    if (!f.contains(document.activeElement)) {
      f.defaultIncome.value = state.settings.defaultIncome || '';
      f.monthIncome.value = state.income[viewMonth] ?? '';
      f.currency.value = state.settings.currency;
    }
    $('#incomeMonthName').textContent = monthName(viewMonth);
    $('#categoryList').innerHTML = state.categories.map((c, i) =>
      `<li>${esc(c)}<button type="button" data-delcat="${i}" aria-label="Remove ${esc(c)}">×</button></li>`).join('');
  }

  // ---------- events: lists ----------
  document.addEventListener('change', (ev) => {
    const id = ev.target.dataset && ev.target.dataset.pay;
    if (id) {
      togglePaid(id, viewMonth, ev.target.checked);
      const c = state.commitments.find((x) => x.id === id);
      if (ev.target.checked && c) toast(`${c.name} marked as paid`);
    }
  });
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-pay]')) return;
    const ci = ev.target.closest('[data-commit]');
    if (ci) return openCommitDialog(ci.dataset.commit);
    const ei = ev.target.closest('[data-expense]');
    if (ei) return openExpenseDialog(ei.dataset.expense);
  });
  $('#expenseFilter').addEventListener('change', renderExpenses);

  // ---------- quick add expense ----------
  $('#quickAdd').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const amount = Math.round(Number(f.amount.value) * 100) / 100;
    if (!(amount > 0)) return toast('Enter an amount');
    const e = { id: uid(), date: f.date.value, amount, category: f.category.value, note: f.note.value.trim(), created: Date.now() };
    state.expenses.push(e);
    save();
    if (e.date.slice(0, 7) !== viewMonth) viewMonth = e.date.slice(0, 7);
    f.amount.value = '';
    f.note.value = '';
    render();
    toast(`Added ${money(amount)} · ${e.category}`, () => {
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
    e.amount = Math.round(Number(expForm.amount.value) * 100) / 100;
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
  function openCommitDialog(id) {
    const c = id && state.commitments.find((x) => x.id === id);
    $('#commitDialogTitle').textContent = c ? 'Edit commitment' : 'New commitment';
    $('[data-action=delete]', cForm).hidden = !c;
    fillCategorySelect(cForm.category, { keep: c ? c.category : (state.categories.includes('Bills & Utilities') ? 'Bills & Utilities' : state.categories[0]) });
    cForm.id.value = c ? c.id : '';
    cForm.name.value = c ? c.name : '';
    cForm.amount.value = c ? amountFor(c, viewMonth) : '';
    cForm.dueDay.value = c ? c.dueDay : '';
    cForm.startMonth.value = c ? c.startMonth : viewMonth;
    cForm.endMonth.value = c ? (c.endMonth || '') : '';
    cDlg.showModal();
    if (!c) cForm.name.focus();
  }
  $('#addCommitmentBtn').onclick = () => openCommitDialog(null);

  cForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const amount = Math.round(Number(cForm.amount.value) * 100) / 100;
    const dueDay = Math.max(1, Math.min(31, parseInt(cForm.dueDay.value, 10) || 1));
    const startMonth = cForm.startMonth.value;
    const endMonth = cForm.endMonth.value || null;
    if (endMonth && endMonth < startMonth) return toast('End month must be after the start month');
    let c = state.commitments.find((x) => x.id === cForm.id.value);
    if (c) {
      if (amountFor(c, viewMonth) !== amount) {
        // New amount applies from the month being viewed onwards; earlier months keep their history.
        const from = viewMonth < startMonth ? startMonth : viewMonth;
        c.amounts = c.amounts.filter((a) => a.from < from);
        c.amounts.push({ from, amount });
      }
      Object.assign(c, { name: cForm.name.value.trim(), dueDay, category: cForm.category.value, startMonth, endMonth });
      toast('Commitment updated');
    } else {
      c = { id: uid(), name: cForm.name.value.trim(), dueDay, category: cForm.category.value, startMonth, endMonth, amounts: [{ from: startMonth, amount }] };
      state.commitments.push(c);
      toast(`Added ${c.name}`);
    }
    save(); cDlg.close(); render();
  });
  cForm.addEventListener('click', (ev) => {
    const a = ev.target.dataset.action;
    if (a === 'cancel') cDlg.close();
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

  // ---------- settings ----------
  $('#settingsForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    state.settings.defaultIncome = Math.max(0, Number(f.defaultIncome.value) || 0);
    state.settings.currency = f.currency.value.trim();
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
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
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
    commitmentsFor(ym).forEach((c) => rows.push(['Commitment', `${ym}-${pad(dueDayIn(c, ym))}`, c.name, c.category,
      amountFor(c, ym).toFixed(2), isPaid(c, ym) ? `Paid ${state.paid[ym][c.id]}` : 'Unpaid']));
    download(`my-finance-${ym}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
  };
  $('#clearAll').onclick = () => {
    if (!confirm('Delete ALL expenses, commitments and settings on this device? This cannot be undone.')) return;
    state = freshState(); save(); render(); toast('All data deleted');
  };

  // Keep in sync if the app is open in two tabs.
  window.addEventListener('storage', (ev) => { if (ev.key === STORAGE_KEY) { state = load(); render(); } });
  // Refresh "today" markers when coming back to the app on a new day.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderOverview, 150); });

  render();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
