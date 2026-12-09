/* Abdo Cash - core bookkeeping logic. No DOM, no network. Testable in node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TYPES = [
    { id: 'in', ar: 'دخل', hint: 'فلوس دخلت خزنة أو خط' },
    { id: 'out', ar: 'خرج', hint: 'مصروف أو سحب شخصي أو دفع لشخص' },
    { id: 'line_to_person', ar: 'تحويل لشخص من خط', hint: 'بعت من خط واستلمت كاش بعمولة' },
    { id: 'transfer', ar: 'تحويل بين حسابي', hint: 'من حساب لحساب' },
    { id: 'debt_owed_to_me', ar: 'دين ليا على شخص', hint: 'سجل دين من غير حركة كاش' },
    { id: 'debt_i_owe', ar: 'دين عليا لشخص', hint: 'سجل دين عليا' },
    { id: 'debt_collect', ar: 'تحصيل دين', hint: 'استلمت كاش من دين' },
    { id: 'debt_pay', ar: 'سداد دين', hint: 'دفعت كاش لدين عليا' }
  ];

  var PROVIDERS = [
    { id: 'vodafone', ar: 'فودافون كاش' },
    { id: 'etisalat', ar: 'اتصالات كاش' },
    { id: 'orange', ar: 'أورنج كاش' },
    { id: 'we', ar: 'WE باي' },
    { id: 'other', ar: 'خط تاني' }
  ];

  function num(v) {
    var n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/,/g, '.'));
    return isFinite(n) ? n : 0;
  }
  function round2(n) { return Math.round((num(n) + Number.EPSILON) * 100) / 100; }
  function fmt(n) {
    var v = round2(n);
    var neg = v < 0;
    v = Math.abs(v);
    var s = v.toFixed(v % 1 === 0 ? 0 : 2);
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + parts.join('.');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function timeLabel(ts) {
    var d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function dayLabel(key) {
    var p = String(key).split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }
  function startOfDay(key) {
    var p = String(key).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2], 0, 0, 0, 0).getTime();
  }
  function endOfDay(key) { return startOfDay(key) + 86400000 - 1; }

  function newState(now) {
    var t = now || Date.now();
    return {
      schema: 1,
      createdAt: t,
      updatedAt: t,
      settings: {
        autoPost: false,
        smsScan: true,
        lastSmsScan: 0,
        commissionPct: 0.5,
        commissionMin: 1,
        ownerName: ''
      },
      accounts: [],
      people: [],
      ops: [],
      audit: [],
      days: [],
      smsSeen: {},
      smsKeys: {},
      counters: { acc: 0, person: 0, op: 0, audit: 0 }
    };
  }

  function seed(state) {
    if (!state.accounts || state.accounts.length === 0) {
      state.accounts = state.accounts || [];
      state.counters = state.counters || { acc: 0, person: 0, op: 0, audit: 0 };
      state.accounts.push({
        id: 'acc-' + (++state.counters.acc),
        kind: 'cash',
        name: 'الخزنة',
        provider: '',
        number: '',
        opening: 0,
        createdAt: Date.now(),
        archived: false
      });
    }
    return state;
  }

  function migrate(raw) {
    var st = raw && typeof raw === 'object' ? raw : newState();
    st.schema = st.schema || 1;
    st.settings = Object.assign(newState().settings, st.settings || {});
    st.accounts = st.accounts || [];
    st.people = st.people || [];
    st.ops = st.ops || [];
    st.audit = st.audit || [];
    st.days = st.days || [];
    st.smsSeen = st.smsSeen || {};
    st.smsKeys = st.smsKeys || {};
    st.counters = Object.assign({ acc: 0, person: 0, op: 0, audit: 0 }, st.counters || {});
    return st;
  }

  function findAccount(st, id) {
    for (var i = 0; i < st.accounts.length; i++) if (st.accounts[i].id === id) return st.accounts[i];
    return null;
  }
  function findPerson(st, id) {
    for (var i = 0; i < st.people.length; i++) if (st.people[i].id === id) return st.people[i];
    return null;
  }
  function findOp(st, id) {
    for (var i = 0; i < st.ops.length; i++) if (st.ops[i].id === id) return st.ops[i];
    return null;
  }

  function addAccount(st, a) {
    var acc = {
      id: 'acc-' + (++st.counters.acc),
      kind: a.kind === 'line' ? 'line' : 'cash',
      name: String(a.name || '').trim() || (a.kind === 'line' ? 'خط' : 'خزنة'),
      provider: a.provider || '',
      number: String(a.number || '').trim(),
      opening: round2(a.opening),
      createdAt: Date.now(),
      archived: false
    };
    st.accounts.push(acc);
    audit(st, 'account_add', acc.id, 'حساب جديد: ' + acc.name);
    return acc;
  }

  function updateAccount(st, id, patch) {
    var a = findAccount(st, id);
    if (!a) return null;
    var before = { name: a.name, kind: a.kind, provider: a.provider, number: a.number, opening: a.opening };
    if (patch.name != null) a.name = String(patch.name).trim() || a.name;
    if (patch.provider != null) a.provider = patch.provider;
    if (patch.number != null) a.number = String(patch.number).trim();
    if (patch.opening != null) a.opening = round2(patch.opening);
    if (patch.archived != null) a.archived = !!patch.archived;
    audit(st, 'account_edit', a.id, 'تعديل حساب: ' + a.name, before, {
      name: a.name, kind: a.kind, provider: a.provider, number: a.number, opening: a.opening
    });
    return a;
  }

  function addPerson(st, p) {
    var person = {
      id: 'person-' + (++st.counters.person),
      name: String(p.name || '').trim() || 'شخص',
      phone: String(p.phone || '').trim(),
      note: String(p.note || '').trim(),
      createdAt: Date.now(),
      archived: false
    };
    st.people.push(person);
    audit(st, 'person_add', person.id, 'شخص جديد: ' + person.name);
    return person;
  }

  function updatePerson(st, id, patch) {
    var p = findPerson(st, id);
    if (!p) return null;
    var before = { name: p.name, phone: p.phone, note: p.note };
    if (patch.name != null) p.name = String(patch.name).trim() || p.name;
    if (patch.phone != null) p.phone = String(patch.phone).trim();
    if (patch.note != null) p.note = String(patch.note).trim();
    if (patch.archived != null) p.archived = !!patch.archived;
    audit(st, 'person_edit', p.id, 'تعديل شخص: ' + p.name, before, { name: p.name, phone: p.phone, note: p.note });
    return p;
  }

  function audit(st, action, ref, summary, before, after) {
    st.counters.audit = st.counters.audit || 0;
    var e = {
      id: 'aud-' + (++st.counters.audit),
      ts: Date.now(),
      action: action,
      ref: ref || '',
      summary: summary || '',
      before: before || null,
      after: after || null
    };
    st.audit.push(e);
    if (st.audit.length > 3000) st.audit.splice(0, st.audit.length - 3000);
    return e;
  }

  /* ---------- balances ---------- */

  function opAmounts(op) {
    return { amt: round2(op.amount), comm: round2(op.commission), fee: round2(op.fee) };
  }

  function accountDelta(op, accountId) {
    if (op.deleted) return 0;
    var a = opAmounts(op);
    switch (op.type) {
      case 'in':
        return op.accountId === accountId ? a.amt : 0;
      case 'out':
        return op.accountId === accountId ? -a.amt : 0;
      case 'debt_collect':
        return op.accountId === accountId ? a.amt : 0;
      case 'debt_pay':
        return op.accountId === accountId ? -a.amt : 0;
      case 'transfer':
        if (op.accountId === accountId) return -a.amt;
        if (op.toAccountId === accountId) return a.amt;
        return 0;
      case 'line_to_person':
        if (op.accountId === accountId) return -(a.amt + a.fee);
        if (op.cashAccountId && op.cashAccountId === accountId) return op.settled ? (a.amt + a.comm) : 0;
        return 0;
      default:
        return 0;
    }
  }

  function accountBalance(st, accountId, untilTs) {
    var a = findAccount(st, accountId);
    if (!a) return 0;
    var b = num(a.opening);
    for (var i = 0; i < st.ops.length; i++) {
      var op = st.ops[i];
      if (op.deleted) continue;
      if (untilTs && op.ts > untilTs) continue;
      b += accountDelta(op, accountId);
    }
    return round2(b);
  }

  function personDelta(op, personId) {
    if (op.deleted || op.personId !== personId) return 0;
    var a = opAmounts(op);
    switch (op.type) {
      case 'out':
        return op.category === 'person' ? a.amt : 0;
      case 'debt_owed_to_me':
        return a.amt;
      case 'debt_i_owe':
        return -a.amt;
      case 'debt_collect':
        return -a.amt;
      case 'debt_pay':
        return a.amt;
      case 'line_to_person':
        return op.settled ? 0 : round2(a.amt + a.comm);
      default:
        return 0;
    }
  }

  function personBalance(st, personId, untilTs) {
    var b = 0;
    for (var i = 0; i < st.ops.length; i++) {
      var op = st.ops[i];
      if (op.deleted) continue;
      if (untilTs && op.ts > untilTs) continue;
      b += personDelta(op, personId);
    }
    return round2(b);
  }

  function cashAccounts(st) {
    return st.accounts.filter(function (a) { return !a.archived && a.kind === 'cash'; });
  }
  function lineAccounts(st) {
    return st.accounts.filter(function (a) { return !a.archived && a.kind === 'line'; });
  }

  function summary(st, dateKeyStr) {
    var until = dateKeyStr ? endOfDay(dateKeyStr) : null;
    var cash = 0, lines = 0;
    st.accounts.forEach(function (a) {
      if (a.archived) return;
      var b = accountBalance(st, a.id, until);
      if (a.kind === 'cash') cash += b; else lines += b;
    });
    var receivable = 0, payable = 0;
    st.people.forEach(function (p) {
      if (p.archived) return;
      var b = personBalance(st, p.id, until);
      if (b > 0) receivable += b; else payable += -b;
    });
    var pending = 0, pendingCount = 0;
    st.ops.forEach(function (op) {
      if (op.deleted || op.type !== 'line_to_person' || op.settled) return;
      if (until && op.ts > until) return;
      pending += round2(num(op.amount) + num(op.commission));
      pendingCount++;
    });
    return {
      cash: round2(cash),
      lines: round2(lines),
      available: round2(cash + lines),
      receivable: round2(receivable),
      payable: round2(payable),
      pending: round2(pending),
      pendingCount: pendingCount,
      net: round2(cash + lines + receivable - payable)
    };
  }

  function dayTotals(st, dateKeyStr) {
    var from = startOfDay(dateKeyStr), to = endOfDay(dateKeyStr);
    var t = { in: 0, out: 0, expense: 0, personal: 0, paidPerson: 0, commission: 0, fee: 0, count: 0, transfers: 0, debts: 0 };
    st.ops.forEach(function (op) {
      if (op.deleted || op.ts < from || op.ts > to) return;
      var a = opAmounts(op);
      t.count++;
      switch (op.type) {
        case 'in': t.in += a.amt; break;
        case 'out':
          t.out += a.amt;
          if (op.category === 'expense') t.expense += a.amt;
          else if (op.category === 'personal') t.personal += a.amt;
          else if (op.category === 'person') t.paidPerson += a.amt;
          break;
        case 'line_to_person':
          t.commission += a.comm; t.fee += a.fee;
          if (op.settled) t.in += a.amt + a.comm;
          break;
        case 'transfer': t.transfers += a.amt; break;
        case 'debt_collect': t.in += a.amt; t.debts++; break;
        case 'debt_pay': t.out += a.amt; t.debts++; break;
        case 'debt_owed_to_me':
        case 'debt_i_owe': t.debts++; break;
      }
    });
    t.profit = round2(t.commission - t.fee);
    ['in', 'out', 'expense', 'personal', 'paidPerson', 'commission', 'fee', 'transfers'].forEach(function (k) {
      t[k] = round2(t[k]);
    });
    return t;
  }

  /* ---------- operations ---------- */

  function validateOp(st, op) {
    var a = num(op.amount);
    if (!(a > 0)) return 'المبلغ لازم يكون أكبر من صفر';
    if (!op.ts) return 'التاريخ مطلوب';
    if (op.type === 'transfer') {
      if (!op.accountId || !op.toAccountId) return 'اختار الحسابين';
      if (op.accountId === op.toAccountId) return 'الحسابين لازم يكونوا مختلفين';
    } else if (op.type === 'line_to_person') {
      var acc = findAccount(st, op.accountId);
      if (!acc || acc.kind !== 'line') return 'اختار خط للتحويل';
      if (!op.personId) return 'اختار الشخص';
      if (!op.cashAccountId) return 'اختار الخزنة اللي هتستلم فيها';
    } else if (op.type === 'out') {
      if (!op.accountId) return 'اختار الحساب';
      if (op.category === 'person' && !op.personId) return 'اختار الشخص';
    } else if (op.type === 'debt_owed_to_me' || op.type === 'debt_i_owe') {
      if (!op.personId) return 'اختار الشخص';
    } else if (op.type === 'debt_collect' || op.type === 'debt_pay') {
      if (!op.personId) return 'اختار الشخص';
      if (!op.accountId) return 'اختار الحساب';
    } else if (op.type === 'in') {
      if (!op.accountId) return 'اختار الحساب';
    }
    return null;
  }

  function normalizeOp(st, op) {
    var out = {
      id: op.id || null,
      ts: op.ts || Date.now(),
      type: op.type,
      accountId: op.accountId || '',
      toAccountId: op.toAccountId || '',
      cashAccountId: op.cashAccountId || '',
      personId: op.personId || '',
      amount: round2(op.amount),
      commission: round2(op.commission),
      fee: round2(op.fee),
      category: op.category || '',
      note: String(op.note || '').trim(),
      settled: op.settled !== false,
      source: op.source || 'manual',
      smsId: op.smsId || '',
      deleted: false
    };
    if (out.type !== 'out') out.category = out.category === 'person' ? 'person' : '';
    return out;
  }

  function addOp(st, raw) {
    var op = normalizeOp(st, raw);
    var err = validateOp(st, op);
    if (err) return { ok: false, error: err };
    op.id = 'op-' + (++st.counters.op);
    st.ops.push(op);
    audit(st, 'op_add', op.id, 'عملية: ' + typeAr(op.type) + ' ' + fmt(op.amount));
    return { ok: true, op: op };
  }

  function editOp(st, id, patch) {
    var op = findOp(st, id);
    if (!op) return { ok: false, error: 'العملية مش موجودة' };
    var before = JSON.parse(JSON.stringify(op));
    var merged = Object.assign({}, op, patch);
    merged.id = op.id;
    var cand = normalizeOp(st, merged);
    cand.deleted = !!op.deleted;
    var err = validateOp(st, cand);
    if (err) return { ok: false, error: err };
    Object.keys(cand).forEach(function (k) { op[k] = cand[k]; });
    op.editedAt = Date.now();
    audit(st, 'op_edit', op.id, 'تعديل عملية: ' + typeAr(op.type) + ' ' + fmt(op.amount), before, {
      amount: op.amount, type: op.type, accountId: op.accountId, note: op.note
    });
    return { ok: true, op: op };
  }

  function deleteOp(st, id) {
    var op = findOp(st, id);
    if (!op) return { ok: false, error: 'العملية مش موجودة' };
    op.deleted = true;
    op.deletedAt = Date.now();
    audit(st, 'op_delete', op.id, 'حذف عملية: ' + typeAr(op.type) + ' ' + fmt(op.amount));
    return { ok: true };
  }

  function settleOp(st, id, cashAccountId) {
    var op = findOp(st, id);
    if (!op || op.type !== 'line_to_person') return { ok: false, error: 'العملية مش موجودة' };
    if (op.settled) return { ok: false, error: 'متحصلة بالفعل' };
    op.settled = true;
    if (cashAccountId) op.cashAccountId = cashAccountId;
    op.settledAt = Date.now();
    audit(st, 'op_settle', op.id, 'تحصيل تحويل: ' + fmt(num(op.amount) + num(op.commission)));
    return { ok: true };
  }

  function typeAr(id) {
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i].ar;
    return id;
  }
  function providerAr(id) {
    for (var i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].id === id) return PROVIDERS[i].ar;
    return id || '';
  }

  function opsInRange(st, fromKey, toKey, opts) {
    opts = opts || {};
    var from = fromKey ? startOfDay(fromKey) : 0;
    var to = toKey ? endOfDay(toKey) : Date.now() + 86400000;
    var out = st.ops.filter(function (op) {
      if (op.deleted && !opts.includeDeleted) return false;
      if (op.ts < from || op.ts > to) return false;
      if (opts.type && op.type !== opts.type) return false;
      if (opts.accountId && op.accountId !== opts.accountId && op.toAccountId !== opts.accountId && op.cashAccountId !== opts.accountId) return false;
      if (opts.personId && op.personId !== opts.personId) return false;
      if (opts.q) {
        var q = String(opts.q).trim();
        if (q) {
          var hay = [op.note, typeAr(op.type), fmt(op.amount)].join(' ');
          var acc = findAccount(st, op.accountId);
          var per = findPerson(st, op.personId);
          if (acc) hay += ' ' + acc.name;
          if (per) hay += ' ' + per.name;
          if (hay.indexOf(q) === -1) return false;
        }
      }
      return true;
    });
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }

  /* ---------- day close ---------- */

  function dayRecord(st, key) {
    for (var i = 0; i < st.days.length; i++) if (st.days[i].date === key) return st.days[i];
    return null;
  }
  function isDayClosed(st, key) { return !!dayRecord(st, key); }

  function closeDay(st, key, countedCash, note) {
    var existing = dayRecord(st, key);
    if (existing) return { ok: false, error: 'اليوم مقفول بالفعل' };
    var s = summary(st, key);
    var rec = {
      date: key,
      closedAt: Date.now(),
      expectedCash: s.cash,
      countedCash: countedCash == null ? null : round2(countedCash),
      diff: countedCash == null ? null : round2(num(countedCash) - s.cash),
      note: String(note || '').trim()
    };
    st.days.push(rec);
    audit(st, 'day_close', key, 'تقفيل يوم ' + dayLabel(key));
    return { ok: true, record: rec };
  }

  function reopenDay(st, key, reason) {
    var idx = -1;
    for (var i = 0; i < st.days.length; i++) if (st.days[i].date === key) idx = i;
    if (idx < 0) return { ok: false, error: 'اليوم مش مقفول' };
    st.days.splice(idx, 1);
    audit(st, 'day_reopen', key, 'فتح يوم ' + dayLabel(key) + (reason ? ': ' + reason : ''));
    return { ok: true };
  }

  /* ---------- SMS parsing (mirrors the native parser) ---------- */

  function normDigits(s) {
    return String(s || '')
      .replace(/[\u0660-\u0669]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x0660 + 48); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x06F0 + 48); });
  }

  function providerOf(address, body) {
    var both = (String(address || '') + ' ' + normDigits(body)).toLowerCase();
    if (both.indexOf('vodafone') >= 0 || both.indexOf('فودافون') >= 0) return 'vodafone';
    if (both.indexOf('etisalat') >= 0 || both.indexOf('اتصالات') >= 0) return 'etisalat';
    if (both.indexOf('orange') >= 0 || both.indexOf('اورنج') >= 0 || both.indexOf('أورنج') >= 0) return 'orange';
    if (both.indexOf('we pay') >= 0 || both.indexOf('وي باي') >= 0 || both.indexOf('wepay') >= 0) return 'we';
    return 'other';
  }

  function parseNumStr(raw) {
    var s = String(raw == null ? '' : raw).trim().replace(/[.,]+$/, '');
    if (!s) return null;
    if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) {
      s = s.replace(/,/g, '');
    } else if (s.indexOf(',') >= 0) {
      var parts = s.split(',');
      var thousands = parts.length > 1;
      for (var i = 1; i < parts.length; i++) if (parts[i].length !== 3) thousands = false;
      s = thousands ? parts.join('') : s.replace(',', '.');
    }
    var n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  /** One key per physical SMS: same sender, same text, within the same two minutes. */
  function smsKeyOf(item) {
    if (item && item.key) return item.key;
    var body = normDigits((item && item.body) || '').replace(/\s+/g, ' ').trim();
    var bucket = Math.floor(((item && item.date) || 0) / 120000);
    return ((item && item.address) || '').trim() + '|' + body + '|' + bucket;
  }

  function parseSms(address, body) {
    var text = normDigits(body);
    var res = {
      provider: providerOf(address, body),
      wallet: false,
      direction: 'unknown',
      amount: null,
      balance: null,
      fee: null,
      confidence: 'low'
    };
    res.wallet = text.indexOf('محفظ') >= 0 || /wallet/i.test(text) || text.indexOf('رصيد') >= 0 || res.provider !== 'other';
    var m = text.match(/([0-9][0-9.,]*)\s*(?:جنيه|ج\.م|جم|EGP|L\.E|LE)/i);
    if (m) res.amount = parseNumStr(m[1]);
    m = text.match(/(?:رصيد|الرصيد|رصيدك|balance)[^0-9]{0,30}([0-9][0-9.,]*)/i);
    if (m) res.balance = parseNumStr(m[1]);
    m = text.match(/(?:رسوم|عمولة|مصاريف|fee)[^0-9]{0,20}([0-9][0-9.,]*)/i);
    if (m) res.fee = parseNumStr(m[1]);
    if (/(?:إلى|الى|الي|إلي|ل)\s*محفظت|to your wallet/i.test(text)) res.direction = 'in';
    else if (/من\s*محفظتك|from your wallet/i.test(text)) res.direction = 'out';
    else if (/استلمت|استلام|تم استلام|إيداع|ايداع|تم إضافة|تم اضافة|أضيف|اضيف|received|deposit|credited/i.test(text)) res.direction = 'in';
    else if (/سحب|تم سحب|خصم|تم خصم|دفع|تم دفع|تحويل|sent|transfer|withdraw|debited|deducted/i.test(text)) res.direction = 'out';
    if (res.wallet && res.amount != null && res.balance != null && res.direction !== 'unknown') res.confidence = 'high';
    else if (res.wallet && res.amount != null && res.direction !== 'unknown') res.confidence = 'medium';
    return res;
  }

  /** Suggests which account an SMS belongs to: by number, then by provider, then the only line. */
  function matchAccount(st, sms) {
    var body = normDigits(sms.body || '');
    var lines = lineAccounts(st);
    var i;
    for (i = 0; i < lines.length; i++) {
      var n = String(lines[i].number || '').replace(/\s/g, '');
      if (n && n.length >= 6 && body.indexOf(n) >= 0) return lines[i];
    }
    var prov = sms.parsed ? sms.parsed.provider : providerOf(sms.address, sms.body);
    var byProv = lines.filter(function (l) { return l.provider === prov; });
    if (byProv.length === 1) return byProv[0];
    if (lines.length === 1) return lines[0];
    return null;
  }

  function smsToOp(st, sms, accountId) {
    var p = sms.parsed || parseSms(sms.address, sms.body);
    var acc = accountId || (matchAccount(st, sms) || {}).id || '';
    var cash = cashAccounts(st)[0];
    var base = {
      ts: sms.date || Date.now(),
      accountId: acc,
      amount: p.amount || 0,
      commission: 0,
      fee: p.fee || 0,
      note: 'من رسالة: ' + String(sms.body || '').slice(0, 80),
      source: 'sms',
      smsId: sms.id || '',
      settled: true
    };
    if (p.direction === 'in') {
      base.type = 'in';
    } else if (p.direction === 'out') {
      base.type = 'out';
      base.category = 'expense';
      base.fee = 0;
    } else {
      base.type = 'in';
    }
    if (!acc && base.type === 'in' && cash) base.accountId = cash.id;
    return base;
  }

  function commissionFor(st, amount) {
    var pct = num(st.settings.commissionPct);
    var min = num(st.settings.commissionMin);
    var c = round2(num(amount) * pct / 100);
    if (c < min) c = round2(min);
    return c;
  }

  return {
    TYPES: TYPES,
    PROVIDERS: PROVIDERS,
    num: num,
    round2: round2,
    fmt: fmt,
    dateKey: dateKey,
    timeLabel: timeLabel,
    dayLabel: dayLabel,
    startOfDay: startOfDay,
    endOfDay: endOfDay,
    newState: newState,
    seed: seed,
    migrate: migrate,
    findAccount: findAccount,
    findPerson: findPerson,
    findOp: findOp,
    addAccount: addAccount,
    updateAccount: updateAccount,
    addPerson: addPerson,
    updatePerson: updatePerson,
    audit: audit,
    accountDelta: accountDelta,
    accountBalance: accountBalance,
    personDelta: personDelta,
    personBalance: personBalance,
    cashAccounts: cashAccounts,
    lineAccounts: lineAccounts,
    summary: summary,
    dayTotals: dayTotals,
    validateOp: validateOp,
    normalizeOp: normalizeOp,
    addOp: addOp,
    editOp: editOp,
    deleteOp: deleteOp,
    settleOp: settleOp,
    typeAr: typeAr,
    providerAr: providerAr,
    opsInRange: opsInRange,
    dayRecord: dayRecord,
    isDayClosed: isDayClosed,
    closeDay: closeDay,
    reopenDay: reopenDay,
    normDigits: normDigits,
    providerOf: providerOf,
    parseSms: parseSms,
    smsKeyOf: smsKeyOf,
    parseNumStr: parseNumStr,
    matchAccount: matchAccount,
    smsToOp: smsToOp,
    commissionFor: commissionFor
  };
});
