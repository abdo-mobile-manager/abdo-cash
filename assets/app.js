/* Abdo Cash - UI layer. Vanilla JS on top of core.js, no network. */
(function () {
  'use strict';
  var C = window.Core;
  var S = null;
  var view = 'home';
  var ctx = { id: null };
  var pending = [];
  var ui = { range: 'today', from: '', to: '', q: '', logType: '', pinBuf: '', pinMode: 'unlock', pinFirst: '' };
  var screenEl, sheetEl, sheetBody, toastEl;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return C.fmt(n); }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.add('hidden'); }, 2200);
  }

  function save() {
    S.updatedAt = Date.now();
    try { ABDO.save(JSON.stringify(S)); } catch (e) { toast('مش قادر أحفظ'); }
  }

  function openSheet(html) {
    sheetBody.innerHTML = html;
    sheetEl.classList.remove('hidden');
    var f = sheetBody.querySelector('input,select,textarea');
    if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 120);
  }
  function closeSheet() { sheetEl.classList.add('hidden'); sheetBody.innerHTML = ''; }

  function ask(title, body, yesLabel, onYes, danger) {
    openSheet('<h2>' + esc(title) + '</h2><p class="note">' + esc(body || '') + '</p>' +
      '<div class="btns"><button class="btn ' + (danger ? 'danger' : '') + '" data-action="ask-yes">' + esc(yesLabel || 'تمام') + '</button>' +
      '<button class="btn ghost" data-action="ask-no">إلغاء</button></div>');
    sheetBody.querySelector('[data-action="ask-yes"]').onclick = function () { closeSheet(); onYes(); };
    sheetBody.querySelector('[data-action="ask-no"]').onclick = closeSheet;
  }

  function todayKey() { return C.dateKey(Date.now()); }

  function acctName(id) { var a = C.findAccount(S, id); return a ? a.name : '—'; }
  function personName(id) { var p = C.findPerson(S, id); return p ? p.name : '—'; }

  /* ---------- boot ---------- */
  function boot() {
    screenEl = $('screen'); sheetEl = $('sheet'); sheetBody = $('sheetBody'); toastEl = $('toast');
    var raw = '';
    try { raw = ABDO.load(); } catch (e) { raw = ''; }
    if (raw && raw.length > 2) {
      try { S = C.migrate(JSON.parse(raw)); } catch (e) { S = C.seed(C.newState()); }
    } else {
      S = C.seed(C.newState());
      save();
    }
    C.seed(S);
    refreshSmsQueue();
    autoPostQueue();
    document.addEventListener('click', onClick, false);
    document.addEventListener('focusin', function (e) {
      var t = e.target && e.target.tagName;
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') document.body.classList.add('kb');
    });
    document.addEventListener('focusout', function () {
      setTimeout(function () { document.body.classList.remove('kb'); }, 120);
    });
    sheetEl.addEventListener('click', function (e) { if (e.target === sheetEl) closeSheet(); });
    if (ABDO.hasPin()) showLock(); else startApp();
    window.ABDO_CB = onNativeCallback;
  }

  function startApp() {
    $('lock').classList.add('hidden');
    $('app').classList.remove('hidden');
    go('home');
  }

  /* ---------- lock ---------- */
  function showLock() {
    $('app').classList.add('hidden');
    $('lock').classList.remove('hidden');
    ui.pinBuf = '';
    ui.pinMode = 'unlock';
    $('lockHint').textContent = 'اكتب الرقم السري';
    renderDots();
    var pad = $('pad');
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'];
    pad.innerHTML = keys.map(function (k) {
      if (k === 'bio') return '<button id="padBio" data-action="biometric" class="wide">☝</button>';
      if (k === 'del') return '<button id="padDel" data-action="pad-del">⌫</button>';
      return '<button id="pad' + k + '" data-action="pad-' + k + '">' + k + '</button>';
    }).join('');
    $('btnBio').classList.toggle('hidden', !(ABDO.biometricAvailable() && ABDO.biometricEnabled()));
    if (ABDO.biometricAvailable() && ABDO.biometricEnabled()) setTimeout(function () { ABDO.promptBiometric(); }, 350);
  }

  function renderDots() {
    var n = Math.max(4, ui.pinBuf.length);
    var h = '';
    for (var i = 0; i < n; i++) h += '<span class="dot' + (i < ui.pinBuf.length ? ' on' : '') + '"></span>';
    $('lockDots').innerHTML = h;
  }

  function pinKey(k) {
    if (k === 'del') { ui.pinBuf = ui.pinBuf.slice(0, -1); renderDots(); return; }
    if (ui.pinBuf.length >= 8) return;
    ui.pinBuf += k;
    renderDots();
    if (ui.pinBuf.length >= 4) setTimeout(tryPin, 120);
  }

  function tryPin() {
    if (ui.pinBuf.length < 4) return;
    if (ui.pinMode === 'unlock') {
      if (ABDO.checkPin(ui.pinBuf)) { startApp(); return; }
      ui.pinBuf = '';
      renderDots();
      $('lockHint').textContent = 'الرقم غلط، جرب تاني';
      return;
    }
    if (ui.pinMode === 'set-first') {
      ui.pinFirst = ui.pinBuf;
      ui.pinBuf = '';
      ui.pinMode = 'set-second';
      $('lockHint').textContent = 'اكتب الرقم السري تاني للتأكيد';
      renderDots();
      return;
    }
    if (ui.pinMode === 'set-second') {
      if (ui.pinBuf === ui.pinFirst) {
        ABDO.setPin(ui.pinBuf);
        toast('الرقم السري اتظبط');
        startApp();
      } else {
        $('lockHint').textContent = 'الرقمين مش زي بعض، ابدأ من الأول';
        ui.pinMode = 'set-first';
        ui.pinFirst = '';
        ui.pinBuf = '';
        renderDots();
      }
    }
  }

  function onNativeCallback(name, payload) {
    if (name === 'biometric') {
      if (payload && payload.ok) startApp();
      else if (payload && payload.error) toast('البصمة مش متاحة');
    } else if (name === 'smsperm') {
      if (payload && payload.granted) { scanSms(); toast('تمام، هنقرأ رسايل المحافظ'); }
      else toast('من غير الإذن مش هقدر أقرا الرسايل');
      go(view);
    } else if (name === 'export') {
      if (payload && payload.ok) toast('النسخة اتحفظت');
      else if (!(payload && payload.cancelled)) toast('مش قادر أحفظ النسخة');
    } else if (name === 'import') {
      if (payload && payload.ok) importText(payload.content);
      else if (!(payload && payload.cancelled)) toast('مش قادر أقرا الملف');
    }
  }

  /* ---------- router ---------- */
  function go(v, id) {
    view = v; ctx.id = id || null;
    if (v === 'new' && !ui.form) ui.form = makeForm('in');
    var tabs = document.querySelectorAll('.tabs button');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-action') === 'tab:' + v);
    }
    var titles = { home: 'Abdo Cash', accounts: 'الحسابات', new: 'عملية جديدة', people: 'الناس', reports: 'التقارير', sms: 'رسايل المحافظ', account: 'الحساب', person: 'الشخص', audit: 'سجل التعديلات', settings: 'الإعدادات', log: 'سجل العمليات' };
    $('hdrTitle').textContent = titles[v] || 'Abdo Cash';
    render();
    screenEl.scrollTop = 0;
  }

  function render() {
    var html = '';
    if (view === 'home') html = viewHome();
    else if (view === 'accounts') html = viewAccounts();
    else if (view === 'account') html = viewAccount(ctx.id);
    else if (view === 'new') html = viewNew();
    else if (view === 'people') html = viewPeople();
    else if (view === 'person') html = viewPerson(ctx.id);
    else if (view === 'reports') html = viewReports();
    else if (view === 'sms') html = viewSms();
    else if (view === 'audit') html = viewAudit();
    else if (view === 'settings') html = viewSettings();
    else if (view === 'log') html = viewLog();
    screenEl.innerHTML = html;
    updateBadge();
  }

  function updateBadge() {
    var b = $('smsBadge');
    if (!b) return;
    if (pending.length) { b.textContent = String(pending.length); b.classList.remove('hidden'); }
    else b.classList.add('hidden');
  }

  window.onHardwareBack = function () {
    if (!sheetEl.classList.contains('hidden')) { closeSheet(); return 'handled'; }
    if (view === 'account' || view === 'person') { go(view === 'account' ? 'accounts' : 'people'); return 'handled'; }
    if (view !== 'home') { go('home'); return 'handled'; }
    return 'exit';
  };

  /* ---------- home ---------- */
  function opIcon(t) {
    return { in: '↓', out: '↑', transfer: '⇄', line_to_person: '➤', debt_owed_to_me: '✚', debt_i_owe: '✖', debt_collect: '✓', debt_pay: '•' }[t] || '•';
  }
  function opSign(t) {
    if (t === 'in' || t === 'debt_collect') return 1;
    if (t === 'out' || t === 'debt_pay') return -1;
    return 0;
  }
  function opRow(op, opts) {
    opts = opts || {};
    var a = C.num(op.amount);
    var sign = opSign(op.type);
    var cls = sign > 0 ? 'pos' : (sign < 0 ? 'neg' : '');
    var amtTxt = (sign > 0 ? '+' : (sign < 0 ? '-' : '')) + money(a);
    var sub = C.typeAr(op.type);
    if (op.type === 'out' && op.category) {
      sub = op.category === 'expense' ? 'مصروف' : op.category === 'personal' ? 'سحب شخصي' : 'دفع لشخص';
    }
    if (op.type === 'line_to_person') sub += op.settled ? '' : ' · لسه متحصلة';
    if (op.personId) sub += ' · ' + personName(op.personId);
    else if (op.accountId) sub += ' · ' + acctName(op.accountId);
    var tags = '';
    if (op.source === 'sms') tags += '<span class="tag sms">رسالة</span>';
    if (op.type === 'line_to_person' && !op.settled) tags += '<span class="tag pend">مستنية</span>';
    var right = opts.actions ? '' : '<div class="amt ' + cls + '">' + amtTxt + '</div>';
    return '<div class="row" data-action="op:open:' + op.id + '">' +
      '<div class="ic">' + opIcon(op.type) + '</div>' +
      '<div class="main"><div class="t1">' + esc(sub) + tags + '</div>' +
      '<div class="t2">' + C.dayLabel(C.dateKey(op.ts)) + ' · ' + C.timeLabel(op.ts) + (op.note ? ' · ' + esc(op.note) : '') + '</div></div>' +
      right + (opts.actions || '') + '</div>';
  }

  function viewHome() {
    var s = C.summary(S);
    var t = C.dayTotals(S, todayKey());
    var recent = C.opsInRange(S, null, null).slice(0, 6);
    var unsettled = S.ops.filter(function (o) { return !o.deleted && o.type === 'line_to_person' && !o.settled; }).slice(0, 3);
    var h = '';
    h += '<div class="hero"><div class="hero-label">المتاح (خزنة + خطوط)</div>' +
      '<div class="hero-value">' + money(s.available) + ' <span style="font-size:15px;color:var(--dim)">جنيه</span></div>' +
      '<div class="hero-sub">خزنة ' + money(s.cash) + ' · خطوط ' + money(s.lines) + '</div></div>';
    h += '<div class="grid2">' +
      '<div class="card"><span class="k">ليا عند الناس</span><div class="v pos">' + money(s.receivable) + '</div></div>' +
      '<div class="card"><span class="k">عليا للناس</span><div class="v neg">' + money(s.payable) + '</div></div>' +
      '<div class="card"><span class="k">تحويلات لسه متحصلة</span><div class="v warn">' + money(s.pending) + '</div><div class="s">' + s.pendingCount + ' عملية</div></div>' +
      '<div class="card"><span class="k">الصافي</span><div class="v">' + money(s.net) + '</div></div></div>';
    h += '<div class="quick">' +
      '<button data-action="new:in"><span class="ico pos">↓</span>دخل</button>' +
      '<button data-action="new:out"><span class="ico neg">↑</span>خرج</button>' +
      '<button data-action="new:line_to_person"><span class="ico warn">➤</span>تحويل لشخص</button>' +
      '<button data-action="tab:new"><span class="ico">⋯</span>كل العمليات</button></div>';
    h += '<h3 class="sec">اليوم · ' + C.dayLabel(todayKey()) + '</h3><div class="card">' +
      '<div class="stat-line"><span>داخل</span><b class="pos">' + money(t.in) + '</b></div>' +
      '<div class="stat-line"><span>خارج</span><b class="neg">' + money(t.out) + '</b></div>' +
      '<div class="stat-line"><span>عمولة التحويلات</span><b class="pos">' + money(t.commission) + '</b></div>' +
      '<div class="stat-line"><span>رسوم</span><b class="neg">' + money(t.fee) + '</b></div>' +
      '<div class="stat-line"><span>صافي الربح</span><b class="' + (t.profit >= 0 ? 'pos' : 'neg') + '">' + money(t.profit) + '</b></div>' +
      '<div class="stat-line"><span>عدد العمليات</span><b>' + t.count + '</b></div></div>';
    if (unsettled.length) {
      h += '<h3 class="sec">تحويلات مستنية التحصيل</h3>';
      unsettled.forEach(function (o) {
        h += '<div class="row"><div class="ic warn">➤</div><div class="main"><div class="t1">' + esc(personName(o.personId)) +
          '</div><div class="t2">' + money(C.num(o.amount) + C.num(o.commission)) + ' مستنية · ' + C.dayLabel(C.dateKey(o.ts)) + '</div></div>' +
          '<button class="btn small" data-action="op:settle:' + o.id + '">تحصيل</button></div>';
      });
    }
    h += '<h3 class="sec">آخر العمليات</h3>';
    if (!recent.length) h += '<div class="empty">مفيش عمليات لسه. ابدأ من الزرار الأخضر تحت.</div>';
    else recent.forEach(function (o) { h += opRow(o); });
    if (C.isDayClosed(S, todayKey())) h += '<div class="pill">✔ اليوم مقفول</div>';
    else h += '<div class="pill" data-action="day:close">🔒 اقفل اليوم</div>';
    return h;
  }

  /* ---------- accounts ---------- */
  function viewAccounts() {
    var cash = C.cashAccounts(S), lines = C.lineAccounts(S);
    var h = '<h3 class="sec">الخزنة</h3>';
    cash.forEach(function (a) { h += accRow(a); });
    h += '<h3 class="sec">خطوط الكاش</h3>';
    if (!lines.length) h += '<div class="empty">مفيش خطوط. ضيف خط ورقمه ورصيده الافتتاحي.</div>';
    lines.forEach(function (a) { h += accRow(a); });
    h += '<div class="btns"><button class="btn ghost" data-action="acc:add:cash">+ خزنة</button>' +
      '<button class="btn" data-action="acc:add:line">+ خط كاش</button></div>';
    return h;
  }
  function accRow(a) {
    var b = C.accountBalance(S, a.id);
    var prov = a.provider ? C.providerAr(a.provider) : '';
    var sub = [prov, a.number].filter(Boolean).join(' · ') || (a.kind === 'cash' ? 'كاش في اليد' : '');
    return '<div class="row" data-action="account:open:' + a.id + '"><div class="ic">' + (a.kind === 'cash' ? '▣' : '▤') + '</div>' +
      '<div class="main"><div class="t1">' + esc(a.name) + '</div><div class="t2">' + esc(sub) + '</div></div>' +
      '<div class="amt">' + money(b) + '</div></div>';
  }

  function viewAccount(id) {
    var a = C.findAccount(S, id);
    if (!a) return '<div class="empty">الحساب مش موجود</div>';
    var b = C.accountBalance(S, a.id);
    var ops = C.opsInRange(S, null, null, { accountId: a.id }).slice(0, 60);
    var h = '<div class="hero"><div class="hero-label">' + esc(a.name) + '</div>' +
      '<div class="hero-value">' + money(b) + '</div>' +
      '<div class="hero-sub">' + (a.kind === 'cash' ? 'خزنة' : 'خط ' + C.providerAr(a.provider)) +
      (a.number ? ' · ' + esc(a.number) : '') + ' · افتتاحي ' + money(a.opening) + '</div></div>';
    h += '<div class="quick">' +
      '<button data-action="new:in:' + a.id + '"><span class="ico pos">↓</span>دخل</button>' +
      '<button data-action="new:out:' + a.id + '"><span class="ico neg">↑</span>خرج</button>' +
      '<button data-action="new:transfer:' + a.id + '"><span class="ico">⇄</span>تحويل</button>' +
      '<button data-action="acc:edit:' + a.id + '"><span class="ico">✎</span>تعديل</button></div>';
    h += '<h3 class="sec">كشف الحساب</h3>';
    if (!ops.length) h += '<div class="empty">مفيش حركة على الحساب ده.</div>';
    else ops.forEach(function (o) { h += opRow(o); });
    return h;
  }

  /* ---------- people ---------- */
  function viewPeople() {
    var h = '';
    var list = S.people.filter(function (p) { return !p.archived; });
    if (!list.length) h += '<div class="empty">ضيف الناس اللي ليك أو عليك معاهم فلوس.</div>';
    list.forEach(function (p) {
      var b = C.personBalance(S, p.id);
      var cls = b > 0 ? 'pos' : (b < 0 ? 'neg' : 'muted');
      var label = b > 0 ? 'ليا عنده' : (b < 0 ? 'عليا له' : 'مظبوط');
      h += '<div class="row" data-action="person:open:' + p.id + '"><div class="ic">☺</div>' +
        '<div class="main"><div class="t1">' + esc(p.name) + '</div><div class="t2">' + (p.phone ? esc(p.phone) : label) + '</div></div>' +
        '<div class="amt ' + cls + '">' + money(Math.abs(b)) + '</div></div>';
    });
    h += '<div class="btns"><button class="btn" data-action="person:add">+ شخص جديد</button></div>';
    return h;
  }

  function viewPerson(id) {
    var p = C.findPerson(S, id);
    if (!p) return '<div class="empty">الشخص مش موجود</div>';
    var b = C.personBalance(S, p.id);
    var ops = C.opsInRange(S, null, null, { personId: p.id }).slice(0, 60);
    var h = '<div class="hero"><div class="hero-label">' + esc(p.name) + '</div>' +
      '<div class="hero-value ' + (b > 0 ? 'pos' : (b < 0 ? 'neg' : '')) + '">' + money(Math.abs(b)) + '</div>' +
      '<div class="hero-sub">' + (b > 0 ? 'ليا عنده' : (b < 0 ? 'عليا له' : 'الحساب مظبوط')) + (p.phone ? ' · ' + esc(p.phone) : '') + '</div></div>';
    h += '<div class="quick">' +
      '<button data-action="new:debt_owed_to_me:' + p.id + '"><span class="ico">✚</span>دين ليا</button>' +
      '<button data-action="new:debt_i_owe:' + p.id + '"><span class="ico">✖</span>دين عليا</button>' +
      '<button data-action="new:debt_collect:' + p.id + '"><span class="ico pos">✓</span>تحصيل</button>' +
      '<button data-action="new:debt_pay:' + p.id + '"><span class="ico neg">•</span>سداد</button></div>';
    h += '<div class="btns"><button class="btn ghost small" data-action="person:edit:' + p.id + '">تعديل البيانات</button>' +
      '<button class="btn ghost small" data-action="person:share:' + p.id + '">مشاركة الحساب</button></div>';
    h += '<h3 class="sec">الحركات</h3>';
    if (!ops.length) h += '<div class="empty">مفيش حركات.</div>';
    else ops.forEach(function (o) { h += opRow(o); });
    return h;
  }

  /* ---------- new operation ---------- */
  function makeForm(type, preId) {
    var cash = C.cashAccounts(S)[0] || {};
    var lines = C.lineAccounts(S);
    var f = {
      type: type || 'in',
      accountId: '', toAccountId: '', cashAccountId: cash.id || '',
      personId: '', amount: '', commission: '', fee: '',
      category: 'expense', note: '', date: todayKey(), settled: true
    };
    if (type === 'debt_owed_to_me' || type === 'debt_i_owe') {
      f.personId = preId || '';
    } else if (preId && (type === 'debt_collect' || type === 'debt_pay')) {
      f.personId = preId; f.accountId = cash.id || '';
    } else if (preId && type === 'line_to_person') {
      f.personId = preId; f.accountId = (lines[0] || {}).id || '';
    } else if (preId) {
      f.accountId = preId;
      if (type === 'transfer') f.toAccountId = (lines[0] || {}).id || '';
    } else if (type === 'line_to_person') {
      f.accountId = (lines[0] || {}).id || '';
    } else {
      f.accountId = cash.id || '';
    }
    return f;
  }

  function openNew(type, preId) {
    ui.form = makeForm(type, preId);
    go('new');
  }

  function acctOptions(selected, kinds) {
    var out = '';
    S.accounts.filter(function (a) { return !a.archived && (!kinds || kinds.indexOf(a.kind) >= 0); })
      .forEach(function (a) {
        out += '<option value="' + a.id + '"' + (a.id === selected ? ' selected' : '') + '>' +
          esc(a.name) + (a.number ? ' (' + esc(a.number) + ')' : '') + ' · ' + money(C.accountBalance(S, a.id)) + '</option>';
      });
    return out;
  }
  function personOptions(selected) {
    var out = '<option value="">اختار الشخص</option>';
    S.people.filter(function (p) { return !p.archived; }).forEach(function (p) {
      var b = C.personBalance(S, p.id);
      out += '<option value="' + p.id + '"' + (p.id === selected ? ' selected' : '') + '>' + esc(p.name) +
        (b ? ' · ' + money(Math.abs(b)) + (b > 0 ? ' ليا' : ' عليا') : '') + '</option>';
    });
    return out;
  }

  function viewNew() {
    var f = ui.form;
    var h = '<div class="chips" style="margin-bottom:14px">';
    C.TYPES.forEach(function (t) {
      h += '<button class="chip' + (t.id === f.type ? ' on' : '') + '" data-action="newtype:' + t.id + '">' + esc(t.ar) + '</button>';
    });
    h += '</div>';
    var typeHint = '';
    C.TYPES.forEach(function (t) { if (t.id === f.type) typeHint = t.hint; });
    h += '<div class="note" style="margin-bottom:12px">' + esc(typeHint) + '</div>';

    if (f.type === 'in' || f.type === 'out') {
      h += '<div class="field"><label>الحساب</label><select id="f_account">' + acctOptions(f.accountId) + '</select></div>';
    }
    if (f.type === 'out') {
      h += '<div class="field"><label>نوع الخرج</label><div class="chips" id="f_cat">' +
        ['expense|مصروف', 'personal|سحب شخصي', 'person|دفع لشخص'].map(function (p) {
          var v = p.split('|');
          return '<button class="chip' + (f.category === v[0] ? ' on' : '') + '" data-action="cat:' + v[0] + '">' + v[1] + '</button>';
        }).join('') + '</div></div>';
      if (f.category === 'person') {
        h += '<div class="field"><label>الشخص</label><select id="f_person">' + personOptions(f.personId) + '</select>' +
          '<input id="f_newperson" placeholder="أو اكتب اسم شخص جديد" style="margin-top:8px"></div>';
      }
    }
    if (f.type === 'transfer') {
      h += '<div class="field"><label>من حساب</label><select id="f_account">' + acctOptions(f.accountId) + '</select></div>';
      h += '<div class="field"><label>إلى حساب</label><select id="f_to">' + acctOptions(f.toAccountId) + '</select></div>';
    }
    if (f.type === 'line_to_person') {
      h += '<div class="field"><label>الخط اللي هيتبعت منه</label><select id="f_account">' + acctOptions(f.accountId, ['line']) + '</select></div>';
      h += '<div class="field"><label>الشخص</label><select id="f_person">' + personOptions(f.personId) + '</select>' +
        '<input id="f_newperson" placeholder="أو اكتب اسم شخص جديد" style="margin-top:8px"></div>';
      h += '<div class="field"><label>الخزنة اللي هتستلم فيها</label><select id="f_cash">' + acctOptions(f.cashAccountId, ['cash']) + '</select></div>';
    }
    if (f.type === 'debt_owed_to_me' || f.type === 'debt_i_owe' || f.type === 'debt_collect' || f.type === 'debt_pay') {
      h += '<div class="field"><label>الشخص</label><select id="f_person">' + personOptions(f.personId) + '</select>' +
        '<input id="f_newperson" placeholder="أو اكتب اسم شخص جديد" style="margin-top:8px"></div>';
      if (f.type === 'debt_collect' || f.type === 'debt_pay') {
        h += '<div class="field"><label>الحساب</label><select id="f_account">' + acctOptions(f.accountId) + '</select></div>';
      }
    }

    h += '<div class="field"><label>المبلغ</label><input id="f_amount" inputmode="decimal" placeholder="0" value="' + esc(f.amount) + '"></div>';
    if (f.type === 'line_to_person') {
      h += '<div class="field"><label>العمولة (ربحك من التحويل)</label><input id="f_comm" inputmode="decimal" placeholder="0" value="' + esc(f.commission) + '"></div>';
      h += '<div class="field"><label>رسوم الخط (لو الشركة خصمت)</label><input id="f_fee" inputmode="decimal" placeholder="0" value="' + esc(f.fee) + '"></div>';
      h += '<div class="field"><label>الكاش وصل الخزنة؟</label><div class="chips">' +
        '<button class="chip' + (f.settled ? ' on' : '') + '" data-action="set:settled:1">استلمت الكاش</button>' +
        '<button class="chip' + (!f.settled ? ' on' : '') + '" data-action="set:settled:0">لسه مستنية</button></div></div>';
    }
    h += '<div class="field"><label>التاريخ</label><input id="f_date" type="date" value="' + esc(f.date) + '"></div>';
    h += '<div class="field"><label>ملاحظة</label><input id="f_note" placeholder="اختياري" value="' + esc(f.note) + '"></div>';
    h += '<button class="btn" id="btnSaveOp" data-action="op:save">حفظ العملية</button>';
    return h;
  }

  function readForm() {
    var f = ui.form;
    function val(id) { var e = $(id); return e ? e.value : null; }
    if (val('f_account') != null) f.accountId = val('f_account');
    if (val('f_to') != null) f.toAccountId = val('f_to');
    if (val('f_cash') != null) f.cashAccountId = val('f_cash');
    if (val('f_person') != null) f.personId = val('f_person');
    if (val('f_amount') != null) f.amount = val('f_amount');
    if (val('f_comm') != null) f.commission = val('f_comm');
    if (val('f_fee') != null) f.fee = val('f_fee');
    if (val('f_date') != null) f.date = val('f_date') || todayKey();
    if (val('f_note') != null) f.note = val('f_note');
    var np = $('f_newperson');
    if (np && np.value.trim()) f.newPerson = np.value.trim();
    return f;
  }

  function saveForm() {
    var f = readForm();
    if (f.newPerson) {
      var p = C.addPerson(S, { name: f.newPerson });
      f.personId = p.id;
    }
    var ts = f.date === todayKey() ? Date.now() : C.startOfDay(f.date) + 12 * 3600 * 1000;
    var r = C.addOp(S, {
      ts: ts, type: f.type, accountId: f.accountId, toAccountId: f.toAccountId,
      cashAccountId: f.cashAccountId, personId: f.personId, amount: f.amount,
      commission: f.commission, fee: f.fee, category: f.category, note: f.note, settled: f.settled
    });
    if (!r.ok) { toast(r.error); return; }
    save();
    if (C.isDayClosed(S, C.dateKey(ts))) toast('اتسجلت، بس اليوم ده مقفول');
    else toast('اتسجلت');
    ui.form = null;
    go('home');
  }

  /* ---------- reports ---------- */
  function rangeKeys() {
    var t = todayKey();
    if (ui.range === 'today') return [t, t];
    if (ui.range === 'week') {
      var d = new Date(); d.setDate(d.getDate() - 6);
      return [C.dateKey(d.getTime()), t];
    }
    if (ui.range === 'month') {
      var n = new Date(); n.setDate(1);
      return [C.dateKey(n.getTime()), t];
    }
    if (ui.range === 'custom') return [ui.from || t, ui.to || t];
    return ['2000-01-01', t];
  }

  function viewReports() {
    var r = rangeKeys();
    var from = r[0], to = r[1];
    var ops = C.opsInRange(S, from, to);
    var t = { in: 0, out: 0, commission: 0, fee: 0, profit: 0, count: ops.length, expense: 0, personal: 0, paidPerson: 0 };
    ops.forEach(function (o) {
      var a = C.num(o.amount), c = C.num(o.commission), f = C.num(o.fee);
      if (o.type === 'in' || o.type === 'debt_collect') t.in += a;
      if (o.type === 'out' || o.type === 'debt_pay') t.out += a;
      if (o.type === 'out' && o.category === 'expense') t.expense += a;
      if (o.type === 'out' && o.category === 'personal') t.personal += a;
      if (o.type === 'out' && o.category === 'person') t.paidPerson += a;
      if (o.type === 'line_to_person') { t.commission += c; t.fee += f; if (o.settled) t.in += a + c; }
    });
    t.profit = t.commission - t.fee;
    var h = '<div class="chips" style="margin-bottom:12px">' +
      [['today', 'اليوم'], ['week', 'آخر ٧ أيام'], ['month', 'الشهر'], ['all', 'الكل'], ['custom', 'مخصص']].map(function (p) {
        return '<button class="chip' + (ui.range === p[0] ? ' on' : '') + '" data-action="range:' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div>';
    if (ui.range === 'custom') {
      h += '<div class="field"><label>من</label><input type="date" id="r_from" value="' + esc(ui.from || from) + '"></div>' +
        '<div class="field"><label>إلى</label><input type="date" id="r_to" value="' + esc(ui.to || to) + '"></div>' +
        '<button class="btn ghost" data-action="range:apply">تطبيق</button>';
    }
    h += '<div class="card" style="margin-bottom:10px"><div class="k">من ' + C.dayLabel(from) + ' إلى ' + C.dayLabel(to) + '</div>' +
      '<div class="stat-line"><span>داخل</span><b class="pos">' + money(t.in) + '</b></div>' +
      '<div class="stat-line"><span>خارج</span><b class="neg">' + money(t.out) + '</b></div>' +
      '<div class="stat-line"><span>مصروف</span><b>' + money(t.expense) + '</b></div>' +
      '<div class="stat-line"><span>سحب شخصي</span><b>' + money(t.personal) + '</b></div>' +
      '<div class="stat-line"><span>دفع لأشخاص</span><b>' + money(t.paidPerson) + '</b></div>' +
      '<div class="stat-line"><span>عمولة</span><b class="pos">' + money(t.commission) + '</b></div>' +
      '<div class="stat-line"><span>رسوم</span><b class="neg">' + money(t.fee) + '</b></div>' +
      '<div class="stat-line"><span>صافي الربح</span><b class="' + (t.profit >= 0 ? 'pos' : 'neg') + '">' + money(t.profit) + '</b></div>' +
      '<div class="stat-line"><span>عدد العمليات</span><b>' + t.count + '</b></div></div>';
    h += '<h3 class="sec">أرصدة الحسابات دلوقتي</h3><div class="card"><table class="table"><tr><th>الحساب</th><th>الرصيد</th></tr>';
    S.accounts.filter(function (a) { return !a.archived; }).forEach(function (a) {
      h += '<tr><td>' + esc(a.name) + '</td><td>' + money(C.accountBalance(S, a.id)) + '</td></tr>';
    });
    h += '</table></div>';
    h += '<h3 class="sec">أدوات</h3><div class="quick">' +
      '<button data-action="view:log"><span class="ico">▤</span>سجل العمليات</button>' +
      '<button data-action="day:close"><span class="ico">🔒</span>تقفيل اليوم</button>' +
      '<button id="btnExport2" data-action="backup:export"><span class="ico">⤓</span>نسخة احتياطية</button>' +
      '<button id="btnImport2" data-action="backup:import"><span class="ico">⤒</span>استرجاع</button>' +
      '<button data-action="view:audit"><span class="ico">✎</span>سجل التعديلات</button>' +
      '<button data-action="view:settings"><span class="ico">⚙</span>الإعدادات</button>' +
      '<button data-action="tab:sms"><span class="ico">✉</span>رسايل المحافظ</button>' +
      '<button data-action="share:summary"><span class="ico">↗</span>مشاركة الملخص</button></div>';
    return h;
  }

  function viewLog() {
    var r = rangeKeys();
    var ops = C.opsInRange(S, r[0], r[1], { q: ui.q, type: ui.logType });
    var h = '<div class="field"><input id="l_q" placeholder="دور في العمليات (اسم، ملاحظة، مبلغ)" value="' + esc(ui.q) + '">' +
      '<button class="btn ghost small" style="margin-top:8px" data-action="log:search">بحث</button></div>';
    h += '<div class="chips" style="margin-bottom:12px"><button class="chip' + (!ui.logType ? ' on' : '') + '" data-action="logtype:">الكل</button>';
    C.TYPES.forEach(function (t) {
      h += '<button class="chip' + (ui.logType === t.id ? ' on' : '') + '" data-action="logtype:' + t.id + '">' + esc(t.ar) + '</button>';
    });
    h += '</div>';
    h += '<div class="note" style="margin-bottom:8px">' + ops.length + ' عملية</div>';
    if (!ops.length) h += '<div class="empty">مفيش عمليات في الفترة دي.</div>';
    ops.slice(0, 200).forEach(function (o) { h += opRow(o); });
    return h;
  }

  function viewAudit() {
    var list = S.audit.slice(-200).reverse();
    var h = '<div class="note" style="margin-bottom:10px">كل إضافة أو تعديل أو حذف بيتسجل هنا، ومش بيتشال.</div>';
    if (!list.length) h += '<div class="empty">السجل فاضي.</div>';
    list.forEach(function (e) {
      h += '<div class="row"><div class="ic">' + (e.action.indexOf('delete') >= 0 ? '✖' : '•') + '</div>' +
        '<div class="main"><div class="t1">' + esc(e.summary) + '</div><div class="t2">' +
        C.dayLabel(C.dateKey(e.ts)) + ' · ' + C.timeLabel(e.ts) + ' · ' + esc(e.action) + '</div></div></div>';
    });
    return h;
  }

  /* ---------- SMS ---------- */
  function pruneSmsKeys() {
    var keys = Object.keys(S.smsKeys || {});
    if (keys.length <= 800) return;
    keys.sort(function (a, b) { return (S.smsKeys[a] || 0) - (S.smsKeys[b] || 0); });
    keys.slice(0, keys.length - 800).forEach(function (k) { delete S.smsKeys[k]; });
  }

  function refreshSmsQueue() {
    var file = [];
    try {
      var raw = ABDO.pendingSms();
      file = raw ? JSON.parse(raw) : [];
    } catch (e) { file = []; }
    var merged = [];
    function accept(item) {
      if (!item || !item.id) return;
      if (merged.some(function (p) { return p.id === item.id; })) return;
      var k = C.smsKeyOf(item);
      var alreadyInMemory = pending.some(function (p) { return p.id === item.id; });
      if (S.smsKeys[k] && !alreadyInMemory) return;
      S.smsKeys[k] = S.smsKeys[k] || Date.now();
      merged.push(item);
    }
    pending.forEach(accept);
    file.forEach(accept);
    var dropped = pending.length + file.length !== merged.length;
    pending = merged;
    pruneSmsKeys();
    if (dropped || file.length !== pending.length) storeQueue();
    else updateBadge();
  }

  function autoPostQueue() {
    if (!S.settings.autoPost) return;
    var keep = [];
    var posted = 0;
    pending.forEach(function (item) {
      var p = item.parsed || C.parseSms(item.address, item.body);
      var acc = C.matchAccount(S, item);
      if (p.confidence === 'high' && acc && p.amount) {
        var guess = C.smsToOp(S, item, acc.id);
        var r = C.addOp(S, guess);
        if (r.ok) { posted++; return; }
      }
      keep.push(item);
    });
    if (posted) {
      pending = keep;
      storeQueue();
      save();
      toast(posted + ' رسالة اتحولت لعملية تلقائي');
    }
  }

  function storeQueue() {
    try { ABDO.setPending(JSON.stringify(pending)); } catch (e) { }
    updateBadge();
  }

  function scanSms() {
    if (!ABDO.hasSmsPermission()) { ABDO.requestSmsPermission(); return; }
    var since = C.num(S.settings.lastSmsScan) || 0;
    var arr = [];
    try { arr = JSON.parse(ABDO.readSms(since > 0 ? since : Date.now() - 45 * 86400000, 300)); } catch (e) { arr = []; }
    var added = 0;
    arr.forEach(function (item) {
      if (!item || !item.id) return;
      if (S.smsSeen[item.id]) return;
      var k = C.smsKeyOf(item);
      if (S.smsKeys[k]) { S.smsSeen[item.id] = Date.now(); return; }
      if (pending.some(function (p) { return p.id === item.id || C.smsKeyOf(p) === k; })) return;
      S.smsSeen[item.id] = Date.now();
      S.smsKeys[k] = Date.now();
      pending.push(item);
      added++;
    });
    S.settings.lastSmsScan = Date.now();
    save();
    storeQueue();
    autoPostQueue();
    toast(added ? added + ' رسالة جديدة' : 'مفيش رسايل جديدة');
    render();
  }

  function viewSms() {
    var perm = ABDO.hasSmsPermission();
    var h = '<div class="note" style="margin-bottom:10px">الرسايل بتتقري من تليفونك بس، ومفيش حاجة بتطلع منه. راجع الرسالة وأكدها عشان تتحول لعملية.</div>';
    if (!perm) {
      h += '<div class="card" style="margin-bottom:10px"><div class="k">محتاج إذن الرسايل</div>' +
        '<div class="note" style="margin-bottom:10px">عشان أقرا رسايل المحافظ وأحوّلها لعمليات، لازم تسمح بالوصول للرسايل. الرسايل مش بتطلع من التليفون.</div>' +
        '<button class="btn" data-action="sms:perm">اسمح بالرسايل</button></div>';
    } else {
      h += '<div class="btns" style="margin-bottom:10px"><button class="btn ghost small" data-action="sms:scan">اقرا الرسايل الجديدة</button>' +
        '<button class="btn ghost small" data-action="sms:paste">لصق رسالة</button></div>';
    }
    if (!pending.length) h += '<div class="empty">مفيش رسايل مستنية المراجعة.</div>';
    pending.forEach(function (item, i) {
      var p = item.parsed || C.parseSms(item.address, item.body);
      var dir = p.direction === 'in' ? 'داخل' : (p.direction === 'out' ? 'خارج' : 'مش واضح');
      var cls = p.direction === 'in' ? 'pos' : (p.direction === 'out' ? 'neg' : 'warn');
      h += '<div class="card" style="margin-bottom:10px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
        '<b class="' + cls + '">' + dir + ' · ' + money(p.amount || 0) + '</b>' +
        '<span class="tag">' + esc(C.providerAr(p.provider)) + '</span></div>' +
        '<div class="note" style="margin-bottom:8px">' + esc(String(item.body || '').slice(0, 180)) + '</div>' +
        (p.balance != null ? '<div class="note" style="margin-bottom:8px">رصيد المحفظة في الرسالة: ' + money(p.balance) + '</div>' : '') +
        '<div class="chips" style="margin-bottom:8px">' +
        '<button class="chip on" data-action="sms:confirm:' + i + '">تأكيد وعمل عملية</button>' +
        '<button class="chip" data-action="sms:ignore:' + i + '">تجاهل</button></div>' +
        '<div class="note">' + C.dayLabel(C.dateKey(item.date)) + ' · ' + C.timeLabel(item.date) + ' · ' + esc(item.address || '') + '</div></div>';
    });
    return h;
  }

  function confirmSms(i) {
    var item = pending[i];
    if (!item) return;
    var guess = C.smsToOp(S, item);
    var acc = C.matchAccount(S, item);
    var pre = {
      type: guess.type,
      accountId: guess.accountId || '',
      cashAccountId: (C.cashAccounts(S)[0] || {}).id || '',
      amount: guess.amount,
      note: guess.note,
      category: guess.category || 'expense'
    };
    ui.smsConfirm = { index: i, item: item };
    var p = item.parsed || C.parseSms(item.address, item.body);
    openSheet('<h2>تأكيد رسالة</h2>' +
      '<div class="note" style="margin-bottom:10px">' + esc(String(item.body || '').slice(0, 200)) + '</div>' +
      '<div class="field"><label>نوع العملية</label><select id="s_type">' +
      C.TYPES.map(function (t) { return '<option value="' + t.id + '"' + (t.id === pre.type ? ' selected' : '') + '>' + esc(t.ar) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label>الحساب</label><select id="s_acc">' + acctOptions(pre.accountId) + '</select></div>' +
      '<div class="field"><label>المبلغ</label><input id="s_amount" inputmode="decimal" value="' + esc(p.amount || '') + '"></div>' +
      '<div class="btns"><button class="btn" id="btnSaveSms" data-action="sms:save">حفظ</button>' +
      '<button class="btn ghost" data-action="sms:cancel">إلغاء</button></div>');
  }

  function saveSmsOp() {
    var c = ui.smsConfirm;
    if (!c) return;
    var item = c.item;
    var type = $('s_type').value;
    var acc = $('s_acc').value;
    var amt = $('s_amount').value;
    var r = C.addOp(S, {
      ts: item.date || Date.now(),
      type: type,
      accountId: acc,
      cashAccountId: (C.cashAccounts(S)[0] || {}).id || '',
      amount: amt,
      category: type === 'out' ? 'expense' : '',
      note: 'من رسالة ' + String(item.address || ''),
      source: 'sms',
      smsId: item.id
    });
    if (!r.ok) { toast(r.error); return; }
    pending.splice(c.index, 1);
    storeQueue();
    save();
    closeSheet();
    ui.smsConfirm = null;
    toast('اتسجلت من الرسالة');
    go('home');
  }

  function persistPending() {
    try { ABDO.setPending(JSON.stringify(pending)); } catch (e) { }
    updateBadge();
  }

  /* ---------- settings ---------- */
  function viewSettings() {
    var h = '';
    h += '<div class="card" style="margin-bottom:10px"><div class="k">القفل</div>' +
      '<div class="stat-line"><span>رقم سري</span><b>' + (ABDO.hasPin() ? 'مفعّل' : 'مقفول') + '</b></div>' +
      '<div class="stat-line"><span>البصمة</span><b>' + (ABDO.biometricAvailable() ? (ABDO.biometricEnabled() ? 'مفعّلة' : 'متاحة') : 'مش متاحة') + '</b></div>' +
      '<div class="btns"><button class="btn ghost small" id="btnPin" data-action="pin:set">' + (ABDO.hasPin() ? 'تغيير الرقم السري' : 'ضع رقم سري') + '</button>' +
      '<button class="btn ghost small" id="btnBioToggle" data-action="bio:toggle">' + (ABDO.biometricEnabled() ? 'اقفل البصمة' : 'فعّل البصمة') + '</button></div></div>';
    h += '<div class="card" style="margin-bottom:10px"><div class="k">الرسايل</div>' +
      '<div class="stat-line"><span>إذن قراءة الرسايل</span><b>' + (ABDO.hasSmsPermission() ? 'مسموح' : 'مش مسموح') + '</b></div>' +
      '<div class="stat-line"><span>ترحيل تلقائي</span><b>' + (S.settings.autoPost ? 'مفعّل' : 'مقفول') + '</b></div>' +
      '<div class="note" style="margin:8px 0">لما الترحيل التلقائي يبقى مقفول، الرسالة بتستنى تأكيدك. لو فعّلته، الرسايل الواضحة بتتحول لعملية لوحدها.</div>' +
      '<div class="btns"><button class="btn ghost small" data-action="sms:perm">إذن الرسايل</button>' +
      '<button class="btn ghost small" id="btnAuto" data-action="autopost:toggle">' + (S.settings.autoPost ? 'اقفل الترحيل' : 'فعّل الترحيل') + '</button></div>' +
      '<div style="margin-top:8px"><button class="btn ghost small" id="btnForget" data-action="sms:forget">امسح سجل الرسايل المقروءة</button></div></div>';
    h += '<div class="card" style="margin-bottom:10px"><div class="k">العمولة الافتراضية</div>' +
      '<div class="field"><label>نسبة العمولة %</label><input id="st_pct" inputmode="decimal" value="' + esc(S.settings.commissionPct) + '"></div>' +
      '<div class="field"><label>أقل عمولة</label><input id="st_min" inputmode="decimal" value="' + esc(S.settings.commissionMin) + '"></div>' +
      '<div class="field"><label>اسمك (يظهر في الملخص)</label><input id="st_name" value="' + esc(S.settings.ownerName) + '"></div>' +
      '<button class="btn ghost small" data-action="settings:save">حفظ</button></div>';
    h += '<div class="card" style="margin-bottom:10px"><div class="k">النسخ الاحتياطي</div>' +
      '<div class="note" style="margin-bottom:8px">البيانات محفوظة على التليفون بس. اعمل نسخة احتياطية بين فترة والتانية، وبالأخص قبل ما تشيل التطبيق.</div>' +
      '<div class="btns"><button class="btn ghost small" id="btnExport" data-action="backup:export">تصدير ملف</button>' +
      '<button class="btn ghost small" id="btnImport" data-action="backup:import">استرجاع ملف</button></div></div>';
    h += '<div class="card"><div class="k">عن التطبيق</div>' +
      '<div class="stat-line"><span>الإصدار</span><b>' + esc(ABDO.version()) + '</b></div>' +
      '<div class="stat-line"><span>العمليات</span><b>' + S.ops.filter(function (o) { return !o.deleted; }).length + '</b></div>' +
      '<div class="note" style="margin-top:8px">Abdo Cash · تطبيق حسابات لخطوط الكاش. بياناتك على تليفونك، مفيش سيرفر ومفيش حساب.</div></div>';
    return h;
  }

  /* ---------- sheets: account, person, op, day, backup ---------- */
  function sheetAccount(id, kind) {
    var a = id ? C.findAccount(S, id) : null;
    var k = a ? a.kind : (kind || 'cash');
    openSheet('<h2>' + (a ? 'تعديل حساب' : (k === 'cash' ? 'خزنة جديدة' : 'خط كاش جديد')) + '</h2>' +
      '<div class="field"><label>الاسم</label><input id="a_name" value="' + esc(a ? a.name : '') + '"></div>' +
      (k === 'line' ? '<div class="field"><label>الشبكة</label><select id="a_prov">' +
        C.PROVIDERS.map(function (p) {
          return '<option value="' + p.id + '"' + (a && a.provider === p.id ? ' selected' : '') + '>' + esc(p.ar) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="field"><label>رقم الخط</label><input id="a_num" inputmode="numeric" value="' + esc(a ? a.number : '') + '"></div>' : '') +
      '<div class="field"><label>الرصيد الافتتاحي</label><input id="a_open" inputmode="decimal" value="' + esc(a ? a.opening : 0) + '"></div>' +
      '<div class="btns"><button class="btn" id="btnSaveAcc" data-action="acc:save' + (a ? ':' + a.id : ':' + k) + '">حفظ</button>' +
      '<button class="btn ghost" data-action="sheet:close">إلغاء</button></div>' +
      (a ? '<div style="margin-top:10px"><button class="btn danger" data-action="acc:del:' + a.id + '">أرشفة الحساب</button></div>' : ''));
  }

  function sheetPerson(id) {
    var p = id ? C.findPerson(S, id) : null;
    openSheet('<h2>' + (p ? 'تعديل شخص' : 'شخص جديد') + '</h2>' +
      '<div class="field"><label>الاسم</label><input id="p_name" value="' + esc(p ? p.name : '') + '"></div>' +
      '<div class="field"><label>الموبايل</label><input id="p_phone" inputmode="tel" value="' + esc(p ? p.phone : '') + '"></div>' +
      '<div class="field"><label>ملاحظة</label><input id="p_note" value="' + esc(p ? p.note : '') + '"></div>' +
      '<div class="btns"><button class="btn" id="btnSavePerson" data-action="person:save' + (p ? ':' + p.id : '') + '">حفظ</button>' +
      '<button class="btn ghost" data-action="sheet:close">إلغاء</button></div>');
  }

  function sheetOp(id) {
    var op = C.findOp(S, id);
    if (!op) return;
    var a = C.findAccount(S, op.accountId);
    openSheet('<h2>' + esc(C.typeAr(op.type)) + '</h2>' +
      '<div class="note" style="margin-bottom:10px">' + C.dayLabel(C.dateKey(op.ts)) + ' · ' + C.timeLabel(op.ts) +
      (a ? ' · ' + esc(a.name) : '') + (op.personId ? ' · ' + esc(personName(op.personId)) : '') +
      (op.source === 'sms' ? ' · من رسالة' : '') + '</div>' +
      '<div class="field"><label>المبلغ</label><input id="o_amount" inputmode="decimal" value="' + esc(op.amount) + '"></div>' +
      '<div class="field"><label>التاريخ</label><input id="o_date" type="date" value="' + C.dateKey(op.ts) + '"></div>' +
      '<div class="field"><label>ملاحظة</label><input id="o_note" value="' + esc(op.note) + '"></div>' +
      '<div class="btns"><button class="btn" data-action="op:update:' + op.id + '">حفظ التعديل</button>' +
      '<button class="btn ghost" data-action="sheet:close">إلغاء</button></div>' +
      '<div style="margin-top:10px"><button class="btn danger" data-action="op:delete:' + op.id + '">حذف العملية</button></div>');
  }

  function sheetDay() {
    var key = todayKey();
    var rec = C.dayRecord(S, key);
    var s = C.summary(S);
    if (rec) {
      openSheet('<h2>اليوم مقفول</h2>' +
        '<div class="stat-line"><span>الكاش المفروض</span><b>' + money(rec.expectedCash) + '</b></div>' +
        '<div class="stat-line"><span>اللي عددته</span><b>' + (rec.countedCash == null ? '—' : money(rec.countedCash)) + '</b></div>' +
        '<div class="stat-line"><span>الفرق</span><b class="' + (rec.diff === 0 ? 'pos' : 'neg') + '">' + (rec.diff == null ? '—' : money(rec.diff)) + '</b></div>' +
        (rec.note ? '<div class="note">' + esc(rec.note) + '</div>' : '') +
        '<div style="margin-top:12px"><button class="btn ghost" data-action="day:reopen">فتح اليوم للتعديل</button></div>');
      return;
    }
    openSheet('<h2>تقفيل يوم ' + C.dayLabel(key) + '</h2>' +
      '<div class="stat-line"><span>الكاش في الخزنة دلوقتي</span><b>' + money(s.cash) + '</b></div>' +
      '<div class="note" style="margin:8px 0">عدّ الكاش اللي في إيدك واكتبه، والفرق هيتسجل في السجل.</div>' +
      '<div class="field"><label>الكاش اللي عددته</label><input id="d_count" inputmode="decimal" placeholder="' + money(s.cash) + '"></div>' +
      '<div class="field"><label>ملاحظة</label><input id="d_note" placeholder="اختياري"></div>' +
      '<div class="btns"><button class="btn" id="btnDaySave" data-action="day:save">اقفل اليوم</button>' +
      '<button class="btn ghost" data-action="sheet:close">إلغاء</button></div>');
  }

  function sheetMenu() {
    openSheet('<h2>القائمة</h2>' +
      '<div class="quick">' +
      '<button data-action="view:settings"><span class="ico">⚙</span>الإعدادات</button>' +
      '<button data-action="view:audit"><span class="ico">✎</span>سجل التعديلات</button>' +
      '<button id="btnExport2" data-action="backup:export"><span class="ico">⤓</span>نسخة احتياطية</button>' +
      '<button id="btnImport2" data-action="backup:import"><span class="ico">⤒</span>استرجاع</button>' +
      '<button data-action="day:close"><span class="ico">🔒</span>تقفيل اليوم</button>' +
      '<button data-action="lock:now"><span class="ico">🔑</span>اقفل التطبيق</button></div>' +
      '<div class="note" style="margin-top:12px">Abdo Cash · بياناتك على تليفونك بس.</div>');
  }

  function sheetPaste() {
    openSheet('<h2>لصق رسالة</h2>' +
      '<div class="note" style="margin-bottom:8px">لو الرسالة على تليفون تاني، الصقها هنا وأنا أطلع منها المبلغ.</div>' +
      '<textarea id="paste_txt" rows="4" placeholder="الصق نص الرسالة"></textarea>' +
      '<div class="btns"><button class="btn" data-action="sms:pastego">اقرا الرسالة</button>' +
      '<button class="btn ghost" data-action="sheet:close">إلغاء</button></div>');
  }

  function doPaste() {
    var txt = ($('paste_txt') || {}).value || '';
    var p = C.parseSms('', txt);
    if (p.confidence === 'low' || p.amount == null) {
      openSheet('<h2>مش واضحة</h2><div class="note">مش لاقي مبلغ في الرسالة دي.</div>' +
        '<div class="btns"><button class="btn ghost" data-action="sheet:close">تمام</button></div>');
      return;
    }
    var item = {
      id: 'sms-paste-' + Date.now(),
      address: 'لصق يدوي',
      body: txt,
      date: Date.now(),
      parsed: p
    };
    pending.push(item);
    ABDO.setPending(JSON.stringify(pending));
    updateBadge();
    closeSheet();
    go('sms');
  }

  function exportBackup() {
    var payload = {
      app: 'Abdo Cash',
      kind: 'backup',
      version: ABDO.version(),
      exportedAt: new Date().toISOString(),
      state: S
    };
    var d = new Date();
    var name = 'AbdoCash-backup-' + d.getFullYear() + C.dateKey(Date.now()).slice(5).replace('-', '') + '.json';
    ABDO.exportBackup(JSON.stringify(payload, null, 1), name);
  }

  function importText(text) {
    var parsed = null;
    try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
    if (!parsed) { toast('الملف مش مقروء'); return; }
    var st = parsed.state ? parsed.state : parsed;
    if (!st || !st.accounts || !st.ops) { toast('الملف مش نسخة من Abdo Cash'); return; }
    ask('استرجاع نسخة', 'هيتم استبدال البيانات الحالية بالنسخة دي. العملية دي متتسجلش في السجل.', 'استرجع', function () {
      S = C.migrate(st);
      C.seed(S);
      C.audit(S, 'restore', '', 'استرجاع نسخة احتياطية');
      save();
      refreshSmsQueue();
      go('home');
      toast('تم الاسترجاع');
    }, true);
  }

  function shareSummary() {
    var s = C.summary(S);
    var t = C.dayTotals(S, todayKey());
    var lines = [];
    lines.push('Abdo Cash · ' + C.dayLabel(todayKey()));
    lines.push('المتاح: ' + money(s.available) + ' (خزنة ' + money(s.cash) + ' + خطوط ' + money(s.lines) + ')');
    lines.push('ليا عند الناس: ' + money(s.receivable) + ' · عليا: ' + money(s.payable));
    lines.push('داخل اليوم: ' + money(t.in) + ' · خارج: ' + money(t.out) + ' · ربح: ' + money(t.profit));
    ABDO.share(lines.join('\n'));
  }

  /* ---------- click routing ---------- */
  function onClick(e) {
    var el = e.target;
    while (el && el !== document.body && !el.getAttribute) el = el.parentNode;
    var node = e.target;
    var action = null;
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute('data-action')) { action = node.getAttribute('data-action'); break; }
      node = node.parentNode;
    }
    if (!action) return;
    var p = action.split(':');
    var a = p[0] + (p[1] ? ':' + p[1] : '');
    if (p[0] === 'pad' && p[1]) { pinKey(p[1]); return; }
    if (p[0] === 'tab') { go(p[1]); return; }
    switch (action) {
      case 'sheet:close': closeSheet(); return;
      case 'menu': sheetMenu(); return;
      case 'sms': go('sms'); refreshSmsQueue(); return;
      case 'biometric': ABDO.promptBiometric(); return;
      case 'lock:now': closeSheet(); showLock(); return;
      case 'pin:set': closeSheet(); ui.pinMode = 'set-first'; ui.pinFirst = ''; ui.pinBuf = ''; $('app').classList.add('hidden'); $('lock').classList.remove('hidden'); $('lockHint').textContent = 'اكتب رقم سري جديد (٤ أرقام على الأقل)'; renderDots(); $('btnBio').classList.add('hidden'); return;
      case 'bio:toggle': {
        if (!ABDO.biometricAvailable()) { toast('البصمة مش متاحة على الجهاز'); return; }
        if (!ABDO.hasPin()) { toast('حط رقم سري الأول'); return; }
        ABDO.setBiometric(!ABDO.biometricEnabled());
        toast(ABDO.biometricEnabled() ? 'البصمة اتفعّلت' : 'البصمة اتقفلت');
        render();
        return;
      }
      case 'autopost:toggle': S.settings.autoPost = !S.settings.autoPost; save(); render(); return;
      case 'settings:save': {
        S.settings.commissionPct = C.num($('st_pct').value);
        S.settings.commissionMin = C.num($('st_min').value);
        S.settings.ownerName = $('st_name').value.trim();
        save(); toast('اتحفظ'); render(); return;
      }
      case 'op:save': saveForm(); return;
      case 'range:apply': ui.from = $('r_from').value; ui.to = $('r_to').value; render(); return;
      case 'log:search': ui.q = ($('l_q') || {}).value || ''; render(); return;
      case 'day:close': closeSheet(); sheetDay(); return;
      case 'day:save': {
        var counted = $('d_count').value === '' ? null : C.num($('d_count').value);
        var note = $('d_note').value;
        var r = C.closeDay(S, todayKey(), counted, note);
        if (!r.ok) { toast(r.error); return; }
        save(); closeSheet(); go('home'); toast('اليوم اتقفل');
        return;
      }
      case 'day:reopen':
        ask('فتح اليوم', 'هيتم فتح اليوم للتعديل، والخطوة دي هتتسجل في السجل.', 'افتح', function () {
          C.reopenDay(S, todayKey(), 'فتح يدوي'); save(); go('home');
        }, true);
        return;
      case 'backup:export': closeSheet(); exportBackup(); return;
      case 'backup:import': closeSheet(); ABDO.importBackup(); return;
      case 'share:summary': shareSummary(); return;
      case 'sms:perm': ABDO.requestSmsPermission(); return;
      case 'sms:scan': scanSms(); return;
      case 'sms:forget':
        ask('سجل الرسايل', 'هيتم نسيان الرسايل اللي اتقرت قبل كده، وأول قراءة جديدة هتعرض تاني رسايل آخر ٤٥ يوم.', 'امسح', function () {
          S.smsKeys = {}; S.smsSeen = {}; S.settings.lastSmsScan = 0; save(); go('settings'); toast('اتمسح');
        }, true);
        return;
      case 'sms:paste': sheetPaste(); return;
      case 'sms:pastego': doPaste(); return;
      case 'sms:save': saveSmsOp(); return;
      case 'sms:cancel': closeSheet(); return;
      case 'ask-yes': case 'ask-no': return;
    }
    if (p[0] === 'new' && p[1]) { closeSheet(); openNew(p[1], p[2]); return; }
    if (p[0] === 'newtype') { readForm(); ui.form.type = p[1]; render(); return; }
    if (p[0] === 'cat') { readForm(); ui.form.category = p[1]; render(); return; }
    if (p[0] === 'set' && p[1] === 'settled') { readForm(); ui.form.settled = p[2] === '1'; render(); return; }
    if (p[0] === 'range') { ui.range = p[1]; render(); return; }
    if (p[0] === 'logtype') { ui.logType = p[1] || ''; render(); return; }
    if (p[0] === 'view') { go(p[1]); return; }
    if (p[0] === 'account' && p[1] === 'open') { go('account', p[2]); return; }
    if (p[0] === 'person' && p[1] === 'open') { go('person', p[2]); return; }
    if (p[0] === 'person' && p[1] === 'add') { sheetPerson(null); return; }
    if (p[0] === 'person' && p[1] === 'edit') { sheetPerson(p[2]); return; }
    if (p[0] === 'person' && p[1] === 'share') { closeSheet(); sharePerson(p[2]); return; }
    if (p[0] === 'person' && p[1] === 'save') { savePerson(p[2]); return; }
    if (p[0] === 'acc' && p[1] === 'add') { sheetAccount(null, p[2]); return; }
    if (p[0] === 'acc' && p[1] === 'edit') { sheetAccount(p[2]); return; }
    if (p[0] === 'acc' && p[1] === 'save') { saveAccount(p[2]); return; }
    if (p[0] === 'acc' && p[1] === 'del') {
      ask('أرشفة الحساب', 'الحساب هيتشال من القوايم، وحركاته هتفضل في السجل.', 'أرشف', function () {
        C.updateAccount(S, p[2], { archived: true }); save(); go('accounts');
      }, true);
      return;
    }
    if (p[0] === 'op' && p[1] === 'open') { sheetOp(p[2]); return; }
    if (p[0] === 'op' && p[1] === 'update') { updateOp(p[2]); return; }
    if (p[0] === 'op' && p[1] === 'delete') {
      closeSheet();
      ask('حذف العملية', 'العملية هتتشال من الحسابات، وهتفضل في سجل التعديلات.', 'احذف', function () {
        C.deleteOp(S, p[2]); save(); go(view === 'account' || view === 'person' ? view : 'home', ctx.id);
      }, true);
      return;
    }
    if (p[0] === 'op' && p[1] === 'settle') {
      var op = C.findOp(S, p[2]);
      C.settleOp(S, p[2], op && op.cashAccountId); save(); go('home'); toast('اتحصلت');
      return;
    }
    if (p[0] === 'sms' && p[1] === 'confirm') { confirmSms(parseInt(p[2], 10)); return; }
    if (p[0] === 'sms' && p[1] === 'ignore') {
      pending.splice(parseInt(p[2], 10), 1);
      storeQueue(); render();
      return;
    }
  }

  function saveAccount(pre) {
    var name = $('a_name').value.trim();
    var open = $('a_open').value;
    var prov = $('a_prov') ? $('a_prov').value : '';
    var numv = $('a_num') ? $('a_num').value.trim() : '';
    if (pre && pre.indexOf('acc-') === 0) {
      C.updateAccount(S, pre, { name: name, provider: prov, number: numv, opening: open });
    } else {
      C.addAccount(S, { kind: pre === 'line' ? 'line' : 'cash', name: name, provider: prov, number: numv, opening: open });
    }
    save(); closeSheet(); go('accounts'); toast('اتحفظ');
  }

  function savePerson(id) {
    var d = { name: $('p_name').value.trim(), phone: $('p_phone').value.trim(), note: $('p_note').value.trim() };
    if (!d.name) { toast('اكتب الاسم'); return; }
    var p = id ? C.updatePerson(S, id, d) : C.addPerson(S, d);
    save(); closeSheet(); go('people'); toast('اتحفظ');
  }

  function updateOp(id) {
    var op = C.findOp(S, id);
    if (!op) return;
    var date = $('o_date').value || C.dateKey(op.ts);
    var ts = date === todayKey() ? Date.now() : C.startOfDay(date) + 12 * 3600 * 1000;
    var r = C.editOp(S, id, { amount: $('o_amount').value, note: $('o_note').value, ts: ts });
    if (!r.ok) { toast(r.error); return; }
    save(); closeSheet(); render(); toast('اتعدلت');
  }

  function sharePerson(id) {
    var p = C.findPerson(S, id);
    if (!p) return;
    var b = C.personBalance(S, p.id);
    var ops = C.opsInRange(S, null, null, { personId: p.id }).slice(0, 10);
    var out = ['حساب ' + p.name + ':'];
    out.push(b > 0 ? 'ليا عنده ' + money(b) : (b < 0 ? 'عليا له ' + money(-b) : 'الحساب مظبوط'));
    ops.forEach(function (o) {
      out.push(C.dayLabel(C.dateKey(o.ts)) + ' · ' + C.typeAr(o.type) + ' · ' + money(o.amount));
    });
    ABDO.share(out.join('\n'));
  }

  /* ---------- start ---------- */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
