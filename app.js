/* ============================================================
   Shift — نظام مبيعات ومخزون وحسابات لمحل زيوت السيارات
   static app · Firestore (shared) · Google sign-in
   ============================================================ */
(function () {
  'use strict';

  var DEMO = /[?&]demo=1/.test(location.search);
  var FB = window.FB_CONFIG || null;
  var fs = null, au = null;

  if (!DEMO && FB && window.firebase) {
    try {
      if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FB);
      fs = firebase.firestore();
      au = firebase.auth();
    } catch (e) { console.error(e); }
  }

  var COL = {
    products: 'shift_products', sales: 'shift_sales', payments: 'shift_payments',
    expenses: 'shift_expenses', customers: 'shift_customers', closes: 'shift_closes',
    meta: 'shift_meta'
  };
  var DEF_SETTINGS = { shopName: 'Shift', tagline: 'زيوت وخدمة سيارات', phone: '', logo: '', lowStock: 3 };

  var S = {
    products: [], sales: [], payments: [], expenses: [], customers: [], closes: [],
    settings: Object.assign({}, DEF_SETTINGS), access: { owners: [] },
    cart: [], cartOpen: false, cust: '', disc: 0, q: '', pq: '', sq: '', bc: '', scanStream: null, scanStop: null,
    tab: (function () { try { var t = new URLSearchParams(location.search).get('tab'); return t || 'cashier'; } catch (e) { return 'cashier'; } })(), user: null, ready: false, unsubs: [],
    repMonth: dkey(Date.now()).slice(0, 7), repMode: 'month',
    closeDate: dkey(Date.now()), counted: '', diffShown: false, custView: ''
  };

  /* ---------------- helpers ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, '')); return isNaN(n) ? 0 : n; }
  function money(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function mny(n) { return money(n) + ' ج.م'; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function dkey(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function dlabel(k) { var p = String(k).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function clock(ts) {
    var d = new Date(ts), h = d.getHours(), m = pad2(d.getMinutes()), ap = h < 12 ? 'ص' : 'م', hh = h % 12;
    if (hh === 0) hh = 12;
    return hh + ':' + m + ' ' + ap;
  }
  function uid(p) { return (p || 'x') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  var toastT;
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast on' + (isErr ? ' err' : '');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.className = 'toast'; }, isErr ? 4200 : 2400);
  }
  function byId(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }

  /* ---------------- store ---------------- */
  function save(col, data, id) {
    var docId = id || uid(col.slice(0, 3));
    var doc = Object.assign({}, data, { updatedAt: Date.now() });
    delete doc.id;
    if (DEMO || !fs) {
      var arr = S[col], i = -1;
      for (var k = 0; k < arr.length; k++) if (arr[k].id === docId) i = k;
      var local = Object.assign({ id: docId }, doc);
      if (i >= 0) arr[i] = local; else arr.push(local);
      if (col === 'sales') arr.sort(function (a, b) { return b.ts - a.ts; });
      render();
      return local;
    }
    fs.collection(COL[col]).doc(docId).set(doc).catch(function (e) {
      toast('مشكلة في الحفظ: ' + ((e && e.code) || 'اتصال') + ' — جرّب تاني', 1);
    });
    return Object.assign({ id: docId }, doc);
  }
  function remove(col, id) {
    if (DEMO || !fs) {
      S[col] = S[col].filter(function (x) { return x.id !== id; });
      render();
      return;
    }
    fs.collection(COL[col]).doc(id).delete().catch(function (e) {
      toast('مشكلة في الحذف: ' + ((e && e.code) || 'اتصال'), 1);
    });
  }
  function saveMeta(docName, data) {
    if (DEMO || !fs) {
      if (docName === 'settings') S.settings = Object.assign({}, S.settings, data);
      if (docName === 'access') S.access = Object.assign({}, S.access, data);
      render();
      return;
    }
    fs.collection(COL.meta).doc(docName).set(data, { merge: true }).catch(function (e) {
      toast('مشكلة في الحفظ: ' + ((e && e.code) || 'اتصال'), 1);
    });
  }

  /* ---------------- auth ---------------- */
  function showGate(msg) {
    $('#gate').hidden = false;
    $('#app').hidden = true;
    $('#gateMsg').textContent = msg || '';
  }
  function startApp() {
    $('#gate').hidden = true;
    $('#app').hidden = false;
    $('#who').textContent = DEMO ? 'وضع تجريبي' : ((S.user && S.user.email) || '');
    $('#demoBadge').hidden = !DEMO;
    applyBrand();
    subscribe();
    S.ready = true;
    render();
  }
  function applyBrand() {
    var st = S.settings;
    $('#shopName').textContent = st.shopName || 'Shift';
    $('#shopTag').textContent = st.tagline || '';
    var slot = $('#logoSB');
    if (st.logo) slot.innerHTML = '<img src="' + esc(st.logo) + '" alt="logo">';
    else slot.innerHTML = '<span>SHIFT</span>';
  }
  function subscribe() {
    if (DEMO || !fs) return;
    [['products', COL.products], ['sales', COL.sales], ['payments', COL.payments],
      ['expenses', COL.expenses], ['customers', COL.customers], ['closes', COL.closes]].forEach(function (pair) {
      var key = pair[0];
      var un = fs.collection(pair[1]).onSnapshot(function (snap) {
        S[key] = snap.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; });
        if (key === 'sales') S.sales.sort(function (a, b) { return b.ts - a.ts; });
        if (key === 'closes') S.closes.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
        render();
      }, function (e) {
        toast('مشكلة في تحميل البيانات: ' + ((e && e.code) || 'اتصال'), 1);
      });
      S.unsubs.push(un);
    });
    S.unsubs.push(fs.collection(COL.meta).doc('settings').onSnapshot(function (d) {
      if (d.exists) { S.settings = Object.assign({}, DEF_SETTINGS, d.data()); applyBrand(); render(); }
    }));
    S.unsubs.push(fs.collection(COL.meta).doc('access').onSnapshot(function (d) {
      if (d.exists) S.access = d.data() || { owners: [] };
    }));
  }
  function initAuth() {
    if (DEMO) { seedDemo(); startApp(); return; }
    if (!au) { showGate('مش قادر أوصل لخدمة الدخول. اتأكد من الإنترنت وجرّب تحديث الصفحة.'); return; }
    $('#btnSignIn').addEventListener('click', function () {
      $('#gateMsg').textContent = '';
      var prov = new firebase.auth.GoogleAuthProvider();
      prov.setCustomParameters({ prompt: 'select_account' });
      au.signInWithPopup(prov).catch(function (e) {
        if (e && (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request')) return;
        $('#gateMsg').textContent = 'تعذر الدخول بجوجل. جرّب تاني.';
      });
    });
    au.onAuthStateChanged(function (u) {
      if (!u) { S.user = null; showGate(''); return; }
      S.user = u;
      fs.collection(COL.meta).doc('access').get().then(function (d) {
        if (!d.exists) {
          return fs.collection(COL.meta).doc('access').set({ owners: [u.email], createdAt: Date.now() }).then(function () {
            S.access = { owners: [u.email] };
          });
        }
        S.access = d.data() || { owners: [] };
      }).then(function () {
        startApp();
      }).catch(function () {
        showGate('الحساب ده (' + (u.email || '') + ') مش مسموح يدخل النظام. كلّم صاحب المحل يضيفه.');
        if (au) au.signOut();
      });
    });
  }

  /* ---------------- navigation ---------------- */
  var TABS = [
    { id: 'cashier', label: 'كاشير' },
    { id: 'products', label: 'الأصناف' },
    { id: 'stock', label: 'المخزون' },
    { id: 'customers', label: 'الورش والعملاء' },
    { id: 'close', label: 'تقفيلة اليوم' },
    { id: 'reports', label: 'التقارير' },
    { id: 'settings', label: 'الإعدادات' }
  ];
  function paintNav() {
    $('#nav').innerHTML = TABS.map(function (t) {
      return '<button data-act="tab" data-id="' + t.id + '" class="' + (S.tab === t.id ? 'on' : '') + '">' + t.label + '</button>';
    }).join('');
  }
  function render() {
    if (!S.ready) return;
    paintNav();
    var fn = VIEWS[S.tab] || VIEWS.cashier;
    $('#view').innerHTML = fn();
    if (S.tab === 'cashier') paintCashierLists();
  }

  /* ---------------- cashier ---------------- */
  function cartTotals() {
    var sub = 0;
    S.cart.forEach(function (it) { sub += it.price * it.qty; });
    var disc = Math.min(num(S.disc), sub);
    return { sub: sub, disc: disc, total: sub - disc };
  }
  function pgridHTML() {
    var q = S.q.trim().toLowerCase();
    var list = S.products.filter(function (p) {
      if (!q) return true;
      return (p.name + ' ' + (p.brand || '') + ' ' + (p.grade || '') + ' ' + (p.size || '') + ' ' + (p.barcode || '')).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar'); });
    if (!S.products.length) {
      return '<div class="empty" style="grid-column:1/-1"><b>مفيش أصناف لسه</b>ضيف أصنافك من تبويب «الأصناف» — اسم وسعر وخلاص، أو استورد قايمتك كلها مرة واحدة.</div>';
    }
    if (!list.length) return '<div class="empty" style="grid-column:1/-1">مفيش صنف بالبحث ده.</div>';
    return list.map(function (p) {
      var st = num(p.stock), cls = st <= 0 ? 'out' : (st <= num(S.settings.lowStock || 3) ? 'low' : '');
      var stTxt = st <= 0 ? 'خلص' : 'رصيد ' + money(st);
      return '<button class="pcard" data-act="add" data-id="' + p.id + '">'
        + '<span class="pc-top"><span class="pb' + (/motul/i.test(p.brand || '') ? ' motul' : '') + '">' + esc(p.brand || 'صنف') + '</span>'
        + '<span class="ps ' + cls + '">' + stTxt + '</span></span>'
        + '<span class="pn">' + esc(p.name) + '</span>'
        + '<span class="pg">' + esc([p.grade, p.size].filter(Boolean).join(' · ')) + '</span>'
        + '<span class="pc-bot"><span class="pp">' + money(p.price) + '<i>ج.م</i></span><span class="pc-plus">+</span></span>'
        + '</button>';
    }).join('');
  }
  function cartHTML() {
    var t = cartTotals(), cust = byId(S.customers, S.cust);
    var rows = !S.cart.length
      ? '<div class="cart-empty"><span class="ce-mark">SHIFT</span><b>السلة فاضية</b><small>امسح باركود أو اضغط على صنف</small></div>'
      : S.cart.map(function (it) {
        return '<div class="cart-row">'
          + '<div class="cr-main"><div class="cn">' + esc(it.name) + '</div><div class="cm">' + money(it.price) + ' ج.م</div></div>'
          + '<div class="qty"><button data-act="qdec" data-id="' + it.pid + '">−</button><span class="qv">' + it.qty + '</span><button data-act="qinc" data-id="' + it.pid + '">+</button></div>'
          + '<div class="ct">' + money(it.price * it.qty) + '</div>'
          + '<button class="cr-del" data-act="qdel" data-id="' + it.pid + '" aria-label="حذف">×</button>'
          + '</div>';
      }).join('');
    return '<div class="cart-h">'
      + '<div class="cart-title"><span>السلة</span><b class="c">' + S.cart.length + '</b></div>'
      + '<div class="cart-hacts">'
      + '<button class="cart-toggle" data-act="cart-toggle">' + (S.cartOpen ? 'إخفاء' : 'عرض') + '</button>'
      + '<button class="cart-clear" data-act="cart-clear">تفريغ</button>'
      + '</div></div>'
      + '<div class="cart-list">' + rows + '</div>'
      + '<div class="cart-foot">'
      + '<div class="cart-extra">'
      + '<div class="tot"><span>الإجمالي</span><span class="v" id="subV">' + money(t.sub) + '</span></div>'
      + '<div class="tot"><span>خصم</span><input class="inp disc-in" id="discIn" data-act="disc" inputmode="decimal" value="' + (S.disc ? esc(S.disc) : '') + '" placeholder="0"></div>'
      + '<select class="inp cust-sel" data-act="cust"><option value="">عميل نقدي</option>'
      + S.customers.map(function (c) { return '<option value="' + c.id + '"' + (S.cust === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('')
      + '</select>'
      + (cust ? '<div class="cust-due">مستحق على ' + esc(cust.name) + ': <b>' + money(custBalance(cust.id)) + '</b> ج.م</div>' : '')
      + '</div>'
      + '<div class="payband"><span>المطلوب</span><b id="grandV">' + money(t.total) + '</b><i>ج.م</i></div>'
      + '<div class="pay-grid">'
      + '<button class="btn pay-cash" data-act="pay" data-id="cash"' + (S.cart.length ? '' : ' disabled') + '>تحصيل نقدي</button>'
      + '<button class="btn pay-credit" data-act="pay" data-id="credit"' + (S.cart.length && cust ? '' : ' disabled') + '>آجل</button>'
      + '</div>'
      + '</div>';
  }
  function paintCashierLists() {
    var g = $('#pgrid'); if (g) g.innerHTML = pgridHTML();
    var c = $('#cartBox'); if (c) { c.innerHTML = cartHTML(); c.className = 'cart' + (S.cartOpen ? '' : ' collapsed'); }
    var cnt = $('#pcount'); if (cnt) cnt.textContent = S.products.length + ' صنف';
  }
  function paintTotals() {
    var t = cartTotals();
    var s = $('#subV'), g = $('#grandV');
    if (s) s.textContent = money(t.sub);
    if (g) g.textContent = money(t.total);
  }

  function addToCart(pid) {
    var p = byId(S.products, pid); if (!p) return;
    var it = null;
    for (var i = 0; i < S.cart.length; i++) if (S.cart[i].pid === pid) it = S.cart[i];
    if (it) it.qty++;
    else S.cart.push({ pid: p.id, name: p.name, brand: p.brand || '', grade: p.grade || '', price: num(p.price), cost: num(p.cost), qty: 1 });
    if (window.innerWidth <= 1000) S.cartOpen = true;
    paintCashierLists();
  }
  function qtyChange(pid, d) {
    var i = -1;
    for (var k = 0; k < S.cart.length; k++) if (S.cart[k].pid === pid) i = k;
    if (i < 0) return;
    S.cart[i].qty += d;
    if (S.cart[i].qty <= 0) S.cart.splice(i, 1);
    paintCashierLists();
  }
  function findByCode(code) {
    var c = String(code || '').trim();
    if (!c) return null;
    var i, p;
    for (i = 0; i < S.products.length; i++) {
      p = S.products[i];
      if (String(p.barcode || '').trim() === c) return p;
    }
    var low = c.toLowerCase();
    for (i = 0; i < S.products.length; i++) {
      p = S.products[i];
      if (String(p.name || '').trim().toLowerCase() === low) return p;
    }
    return null;
  }
  function bcSubmit() {
    var inp = $('#bc'); if (!inp) return;
    var code = inp.value.trim();
    if (!code) return;
    var p = findByCode(code);
    if (!p) { toast('مفيش صنف بالباركود ده: ' + code, 1); inp.select(); return; }
    addToCart(p.id);
    inp.value = '';
    S.bc = '';
    toast('تمت إضافة ' + p.name);
    inp.focus();
  }
  function stopScan() {
    if (S.scanStop) { try { S.scanStop(); } catch (e) {} S.scanStop = null; }
    if (S.scanStream) { try { S.scanStream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {} S.scanStream = null; }
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var ex = document.querySelector('script[data-src="' + src + '"]');
      if (ex) { if (ex.getAttribute('data-ok')) res(); else { ex.addEventListener('load', res); ex.addEventListener('error', rej); } return; }
      var el = document.createElement('script');
      el.src = src; el.async = true; el.setAttribute('data-src', src);
      el.onload = function () { el.setAttribute('data-ok', '1'); res(); };
      el.onerror = function () { rej(new Error('load failed')); };
      document.head.appendChild(el);
    });
  }
  var ZXING_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
  function onScannedCode(code) {
    code = String(code || '').trim();
    if (!code) return;
    stopScan();
    var p = findByCode(code);
    if (p) { closeDialog(); addToCart(p.id); toast('تمت إضافة ' + p.name); return; }
    closeDialog();
    var bc = $('#bc');
    if (bc) { bc.value = code; bc.focus(); }
    toast('باركود ' + code + ' مش متسجل على أي صنف', 1);
  }
  function scanDialog() {
    var cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    var native = !!window.BarcodeDetector;
    var body = '<div class="note blue" style="margin-bottom:10px">وجّه كاميرا الموبايل على الباركود — أو اكتب الكود تحت.</div>'
      + (cam ? '<div class="scan-box"><video id="scanVid" playsinline muted></video><div class="scan-frame"></div></div>' : '')
      + '<div class="hint" id="scanMsg" style="text-align:center;margin-top:8px">' + (cam ? 'جاري تشغيل الكاميرا…' : 'المتصفح مش بيدعم الكاميرا هنا — اكتب الباركود تحت أو في خانة الكاشير.') + '</div>'
      + '<label class="fld" style="margin-top:12px"><span>أو اكتب الباركود</span><input class="inp num" id="scanManual" inputmode="numeric" dir="ltr" placeholder="باركود"></label>';
    openDialog('مسح باركود', body, '<button class="btn" data-act="scan-manual">إضافة للسلة</button><button class="btn ghost" data-act="close-dlg">إغلاق</button>');
    if (!cam) return;
    var video = $('#scanVid'), msg = $('#scanMsg');
    function fail() {
      if (msg) msg.textContent = 'مش قادر أفتح الكاميرا. اسمح للموقع بالكاميرا أو اكتب الباركود تحت.';
      var box = document.querySelector('.scan-box');
      if (box) box.style.display = 'none';
    }
    if (native) {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then(function (stream) {
        S.scanStream = stream;
        video.srcObject = stream;
        return video.play();
      }).then(function () {
        var det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] });
        if (msg) msg.textContent = 'جاري القراءة…';
        var stop = false;
        S.scanStop = function () { stop = true; };
        (function loop() {
          if (stop) return;
          det.detect(video).then(function (codes) {
            if (stop) return;
            if (codes && codes.length) { onScannedCode(codes[0].rawValue || ''); return; }
            setTimeout(loop, 220);
          }).catch(function () { if (!stop) setTimeout(loop, 400); });
        })();
      }).catch(fail);
      return;
    }
    /* Browsers without BarcodeDetector (iPhone/Safari): load the ZXing decoder on demand */
    loadScript(ZXING_URL).then(function () {
      if (!window.ZXing || !window.ZXing.BrowserMultiFormatReader) throw new Error('zxing missing');
      if (msg) msg.textContent = 'جاري القراءة…';
      var reader = new window.ZXing.BrowserMultiFormatReader();
      S.scanStop = function () { try { reader.reset(); } catch (e) {} };
      return reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video, function (res) {
        if (res) onScannedCode(res.getText());
      });
    }).catch(fail);
  }

  function checkout(pay) {
    if (!S.cart.length) { toast('السلة فاضية', 1); return; }
    var cust = byId(S.customers, S.cust);
    if (pay === 'credit' && !cust) { toast('اختار الورشة الأول عشان الآجل', 1); return; }
    var t = cartTotals();
    var sale = {
      ts: Date.now(), day: dkey(Date.now()),
      items: S.cart.map(function (it) { return { pid: it.pid, name: it.name, brand: it.brand || '', grade: it.grade || '', qty: it.qty, price: it.price, cost: it.cost || 0 }; }),
      sub: t.sub, disc: t.disc, total: t.total, pay: pay,
      custId: cust ? cust.id : '', custName: cust ? cust.name : '',
      by: (S.user && S.user.email) || 'demo'
    };
    S.cart.forEach(function (it) {
      var p = byId(S.products, it.pid);
      if (p) save('products', Object.assign({}, p, { stock: num(p.stock) - it.qty }), p.id);
    });
    save('sales', sale);
    S.cart = []; S.disc = 0; S.cust = '';
    render();
    showReceipt(sale);
  }

  /* ---------------- receipt ---------------- */
  function receiptHTML(sale) {
    var st = S.settings;
    var rows = (sale.items || []).map(function (it) {
      return '<tr><td>' + esc(it.name) + '<br><span style="font-size:9.5px">' + money(it.qty) + ' × ' + money(it.price) + '</span></td><td class="r">' + money(it.qty * it.price) + '</td></tr>';
    }).join('');
    return '<div class="receipt">'
      + '<div class="rh"><div class="rl">SHIFT</div><div class="rs">' + esc(st.tagline || 'زيوت وخدمة سيارات') + '</div>'
      + (st.phone ? '<div class="rs" dir="ltr">' + esc(st.phone) + '</div>' : '') + '</div>'
      + '<div style="display:flex;justify-content:space-between;font-size:10.5px;margin-bottom:4px"><span>' + dlabel(sale.day) + ' · ' + clock(sale.ts) + '</span><span>#' + String(sale.ts).slice(-5) + '</span></div>'
      + '<table>' + rows + '</table>'
      + '<div class="rt">'
      + '<div class="line"><span>الإجمالي</span><span class="num">' + money(sale.sub) + '</span></div>'
      + (sale.disc ? '<div class="line"><span>خصم</span><span class="num">-' + money(sale.disc) + '</span></div>' : '')
      + '<div class="line grand"><span>المطلوب</span><span class="num">' + money(sale.total) + ' ج.م</span></div>'
      + '<div class="line"><span>الدفع</span><span>' + (sale.pay === 'credit' ? 'آجل — ' + esc(sale.custName) : 'نقدي') + '</span></div>'
      + '</div>'
      + '<div class="rf">شكراً لتعاملكم مع Shift<br>قطع غيار وزيوت — الأسعار شاملة</div>'
      + '</div>';
  }
  function showReceipt(sale) {
    $('#printArea').innerHTML = receiptHTML(sale);
    openDialog('تم تسجيل البيع', '<div style="background:#F7F7F8;border:1px dashed var(--line2);padding:10px;border-radius:4px">' + receiptHTML(sale) + '</div>',
      '<button class="btn" data-act="print">طباعة الإيصال</button><button class="btn ghost" data-act="close-dlg">تم</button>');
  }

  /* ---------------- dialog ---------------- */
  function openDialog(title, body, footer) {
    var d = $('#dlg');
    d.innerHTML = '<div class="dlg-h"><b>' + esc(title) + '</b><button data-act="close-dlg" aria-label="إغلاق">×</button></div>'
      + '<div class="dlg-b">' + body + '</div>'
      + (footer ? '<div class="dlg-f">' + footer + '</div>' : '');
    if (!d.open) d.showModal();
    var first = d.querySelector('input:not([type=hidden]),textarea,select');
    if (first) setTimeout(function () { try { first.focus(); } catch (e) {} }, 60);
  }
  function closeDialog() { stopScan(); var d = $('#dlg'); if (d.open) d.close(); }

  /* ---------------- money maths ---------------- */
  function custBalance(cid) {
    var bal = 0;
    S.sales.forEach(function (s) { if (s.pay === 'credit' && s.custId === cid) bal += num(s.total); });
    S.payments.forEach(function (p) { if (p.custId === cid) bal -= num(p.amount); });
    return bal;
  }
  function dayStats(dk) {
    var o = { cash: 0, credit: 0, count: 0, profit: 0, payIn: 0, exp: 0 };
    S.sales.forEach(function (s) {
      if (s.day !== dk) return;
      o.count++;
      if (s.pay === 'credit') o.credit += num(s.total); else o.cash += num(s.total);
      (s.items || []).forEach(function (it) { o.profit += (num(it.price) - num(it.cost)) * num(it.qty); });
    });
    S.payments.forEach(function (p) { if (dkey(p.ts) === dk) o.payIn += num(p.amount); });
    S.expenses.forEach(function (e) { if (dkey(e.ts) === dk) o.exp += num(e.amount); });
    o.expected = o.cash + o.payIn - o.exp;
    return o;
  }

  /* ---------------- actions ---------------- */
  var ACT = {
    tab: function (el) { S.tab = el.getAttribute('data-id'); S.q = ''; S.pq = ''; render(); window.scrollTo(0, 0); },
    add: function (el) { addToCart(el.getAttribute('data-id')); },
    scan: function () { scanDialog(); },
    'scan-manual': function () {
      var v = $('#scanManual'); var code = v ? v.value.trim() : '';
      var p = findByCode(code);
      if (!p) { toast('مفيش صنف بالباركود ده', 1); return; }
      stopScan(); closeDialog(); addToCart(p.id); toast('تمت إضافة ' + p.name);
    },
    'cart-clear': function () { if (!S.cart.length) return; if (confirm('تفريغ السلة؟')) { S.cart = []; S.disc = 0; paintCashierLists(); } },
    'cart-toggle': function () { S.cartOpen = !S.cartOpen; var a = $('.cart'); if (a) a.className = 'cart' + (S.cartOpen ? '' : ' collapsed'); paintCashierLists(); },
    qinc: function (el) { qtyChange(el.getAttribute('data-id'), 1); },
    qdec: function (el) { qtyChange(el.getAttribute('data-id'), -1); },
    qdel: function (el) { var id = el.getAttribute('data-id'); S.cart = S.cart.filter(function (x) { return x.pid !== id; }); paintCashierLists(); },
    pay: function (el) { checkout(el.getAttribute('data-id')); },
    print: function () { window.print(); },
    'close-dlg': function () { closeDialog(); },
    'prod-new': function () { productDialog(null); },
    'prod-edit': function (el) { productDialog(byId(S.products, el.getAttribute('data-id'))); },
    'prod-save': function () { saveProduct(); },
    'prod-del': function (el) {
      var p = byId(S.products, el.getAttribute('data-id'));
      if (p && confirm('تحذف الصنف «' + p.name + '»؟')) { remove('products', p.id); closeDialog(); toast('تم حذف الصنف'); }
    },
    'import-open': function () { importDialog(); },
    'import-do': function () { doImport(); },
    'cust-new': function () { customerDialog(null); },
    'cust-save': function () { saveCustomer(); },
    'cust-open': function (el) { custStatement(el.getAttribute('data-id')); },
    'cust-pay': function (el) { paymentDialog(el.getAttribute('data-id')); },
    'cust-paysave': function () { savePayment(); },
    'cust-del': function (el) {
      var c = byId(S.customers, el.getAttribute('data-id'));
      if (!c) return;
      if (custBalance(c.id) > 0) { toast('عليه فلوس، سدد الأول', 1); return; }
      if (confirm('تحذف العميل «' + c.name + '»؟')) { remove('customers', c.id); toast('تم الحذف'); }
    },
    restock: function (el) { restock(el.getAttribute('data-id')); },
    'exp-add': function () { addExpense(); },
    'close-save': function () { saveClose(); },
    'rep-mode': function (el) { S.repMode = el.getAttribute('data-id'); render(); },
    'save-settings': function () { saveSettings(); },
    'add-owner': function () { addOwner(); },
    'del-owner': function (el) { delOwner(el.getAttribute('data-id')); },
    'backup-export': function () { exportBackup(); },
    'backup-import': function () { importBackup(); },
    'sign-out': function () { if (au) au.signOut().then(function () { location.reload(); }); },
    'logo-pick': function () { var i = $('#logoFile'); if (i) i.click(); }
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    if (ACT[act]) { e.preventDefault(); ACT[act](el); }
  });
  document.addEventListener('input', function (e) {
    var t = e.target, act = t.getAttribute('data-act');
    if (act === 'q') { S.q = t.value; var g = $('#pgrid'); if (g) g.innerHTML = pgridHTML(); }
    else if (act === 'pq') { S.pq = t.value; paintProducts(); }
    else if (act === 'disc') { S.disc = num(t.value); paintTotals(); }
    else if (act === 'close-counted') { S.counted = t.value; paintCloseDiff(); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-act') === 'bc' && (e.key === 'Enter' || e.keyCode === 13)) { e.preventDefault(); bcSubmit(); }
  });

  document.addEventListener('change', function (e) {
    var t = e.target, act = t.getAttribute('data-act');
    if (act === 'cust') { S.cust = t.value; paintCashierLists(); }
    else if (act === 'close-date') { S.closeDate = t.value || dkey(Date.now()); S.counted = ''; render(); }
    else if (act === 'rep-month') { S.repMonth = t.value || S.repMonth; render(); }
    else if (act === 'logo-file') { readLogo(t); }
    else if (act === 'backup-file') { readBackup(t); }
  });

  /* ---------------- views (defined further down) ---------------- */
  var VIEWS = {};

  VIEWS.cashier = function () {
    return '<div class="pos">'
      + '<section class="pos-main">'
      + '<div class="scanbar">'
      + '<div class="bcf"><span class="bcf-ico">|||</span>'
      + '<input id="bc" data-act="bc" class="bc-inp" placeholder="باركود الصنف — امسح أو اكتب واضغط Enter" autocomplete="off" inputmode="numeric" value="' + esc(S.bc) + '">'
      + '<button class="btn bc-btn" data-act="scan">مسح بالكاميرا</button></div>'
      + '<div class="sf"><input id="q" data-act="q" class="sf-inp" placeholder="ابحث بالاسم أو الماركة أو الدرجة…" value="' + esc(S.q) + '" autocomplete="off">'
      + '<span class="sf-cnt" id="pcount">' + S.products.length + ' صنف</span></div>'
      + '</div>'
      + '<div class="pgrid" id="pgrid">' + pgridHTML() + '</div>'
      + '</section>'
      + '<aside class="cart' + (S.cartOpen ? '' : ' collapsed') + '" id="cartBox">' + cartHTML() + '</aside>'
      + '</div>';
  };

  /* boot is at the end of app.js */
  /* ================= products ================= */
  function productsTableHTML() {
    var q = S.pq.trim().toLowerCase();
    var list = S.products.filter(function (p) {
      if (!q) return true;
      return (p.name + ' ' + (p.brand || '') + ' ' + (p.grade || '') + ' ' + (p.size || '')).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar'); });
    if (!S.products.length) {
      return '<div class="empty"><b>مفيش أصناف لسه</b>اضغط «صنف جديد» وتكتب الاسم والسعر، أو استخدم «استيراد قايمة» وتلصق أصنافك كلها مرة واحدة.</div>';
    }
    if (!list.length) return '<div class="empty">مفيش صنف بالاسم ده.</div>';
    var rows = list.map(function (p) {
      var st = num(p.stock), cls = st <= 0 ? 'bad' : (st <= num(S.settings.lowStock || 3) ? 'warn' : 'ok');
      return '<tr>'
        + '<td><b>' + esc(p.name) + '</b><div class="muted">' + esc([p.grade, p.size, p.pkg].filter(Boolean).join(' · ')) + '</div>'
        + (p.barcode ? '<div class="muted num" dir="ltr" style="font-size:11px">' + esc(p.barcode) + '</div>' : '') + '</td>'
        + '<td><span class="chip' + (/motul/i.test(p.brand || '') ? ' red' : '') + '">' + esc(p.brand || '—') + '</span></td>'
        + '<td class="n">' + (num(p.cost) ? money(p.cost) : '—') + '</td>'
        + '<td class="n" style="color:var(--red)">' + money(p.price) + '</td>'
        + '<td><span class="pill ' + cls + '">' + money(st) + '</span></td>'
        + '<td style="white-space:nowrap"><button class="btn sm ghost" data-act="prod-edit" data-id="' + p.id + '">تعديل</button></td>'
        + '</tr>';
    }).join('');
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>الماركة</th><th>التكلفة</th><th>سعر البيع</th><th>الرصيد</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function paintProducts() {
    var w = $('#prodTableWrap'); if (w) w.innerHTML = productsTableHTML();
    var c = $('#prodCount');
    if (c) c.textContent = S.products.length + ' صنف مسجّل';
  }
  VIEWS.products = function () {
    return '<div class="card" style="margin-bottom:14px"><div class="card-b">'
      + '<div class="row" style="gap:8px">'
      + '<input class="inp" style="flex:1;min-width:180px" data-act="pq" placeholder="ابحث في الأصناف…" value="' + esc(S.pq) + '">'
      + '<button class="btn" data-act="prod-new">+ صنف جديد</button>'
      + '<button class="btn ghost" data-act="import-open">استيراد قايمة</button>'
      + '</div>'
      + '<div class="note" style="margin-top:10px">أهم حاجة: تضيف صنف في ثانيتين — <b>اسم وسعر</b> وبس. الماركة والدرجة والعبوة والتكلفة والرصيد كلها اختيارية، وتقدر تزوّدها بعدين.</div>'
      + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>الأصناف</h3><span class="hint" id="prodCount">' + S.products.length + ' صنف مسجّل</span></div>'
      + '<div id="prodTableWrap">' + productsTableHTML() + '</div></div>';
  };

  function productDialog(p) {
    var isEdit = !!p;
    p = p || {};
    var pkgOpts = ['عبوة', 'لتر', 'كيلو', 'علبة'].map(function (v) {
      return '<option value="' + v + '"' + (p.pkg === v ? ' selected' : '') + '>' + v + '</option>';
    }).join('');
    var body = '<input type="hidden" id="pfId" value="' + esc(p.id || '') + '">'
      + '<label class="fld"><span>اسم الصنف <i>*</i></span><input class="inp" id="pfName" value="' + esc(p.name || '') + '" placeholder="مثال: موتول 8100 5W-30"></label>'
      + '<label class="fld"><span>الباركود (اختياري — امسحه هنا أو اكتبه)</span><input class="inp num" id="pfBarcode" inputmode="numeric" dir="ltr" value="' + esc(p.barcode || '') + '" placeholder="6221031..."></label>'
      + '<div class="fld-2">'
      + '<label class="fld"><span>سعر البيع <i>*</i></span><input class="inp num" id="pfPrice" inputmode="decimal" value="' + (p.price != null ? esc(p.price) : '') + '" placeholder="0"></label>'
      + '<label class="fld"><span>الماركة</span><input class="inp" id="pfBrand" list="brandList" value="' + esc(p.brand || '') + '" placeholder="Motul"></label>'
      + '</div>'
      + '<datalist id="brandList"><option value="Motul"><option value="Shell"><option value="Mobil"><option value="Castrol"><option value="Total"><option value="Liqui Moly"><option value="Fuchs"><option value="Valvoline"><option value="Comma"><option value="Abro"></datalist>'
      + '<div class="fld-2">'
      + '<label class="fld"><span>الدرجة / اللزوجة</span><input class="inp" id="pfGrade" list="gradeList" value="' + esc(p.grade || '') + '" placeholder="5W-30"></label>'
      + '<label class="fld"><span>المقاس / الحجم</span><input class="inp" id="pfSize" value="' + esc(p.size || '') + '" placeholder="1L / 4L / 20L"></label>'
      + '</div>'
      + '<datalist id="gradeList"><option value="0W-20"><option value="5W-30"><option value="5W-40"><option value="10W-30"><option value="10W-40"><option value="15W-40"><option value="20W-50"><option value="ATF"><option value="DOT4"><option value="85W-140"></datalist>'
      + '<div class="fld-2">'
      + '<label class="fld"><span>نوع العبوة</span><select class="inp" id="pfPkg">' + pkgOpts + '</select></label>'
      + '<label class="fld"><span>سعر التكلفة (لحساب الربح)</span><input class="inp num" id="pfCost" inputmode="decimal" value="' + (p.cost != null ? esc(p.cost) : '') + '" placeholder="اختياري"></label>'
      + '</div>'
      + '<label class="fld"><span>الرصيد في المخزن</span><input class="inp num" id="pfStock" inputmode="decimal" value="' + (p.stock != null ? esc(p.stock) : '0') + '"></label>'
      + (isEdit ? '<button class="btn danger sm" data-act="prod-del" data-id="' + esc(p.id) + '" style="margin-top:4px">حذف الصنف</button>' : '');
    openDialog(isEdit ? 'تعديل صنف' : 'صنف جديد', body,
      '<button class="btn" data-act="prod-save">حفظ</button><button class="btn ghost" data-act="close-dlg">إلغاء</button>');
  }
  function saveProduct() {
    var id = $('#pfId').value;
    var name = $('#pfName').value.trim();
    var price = num($('#pfPrice').value);
    if (!name) { toast('اكتب اسم الصنف', 1); return; }
    if (!price) { toast('اكتب سعر البيع', 1); return; }
    var data = {
      name: name, price: price,
      brand: $('#pfBrand').value.trim(),
      grade: $('#pfGrade').value.trim(),
      size: $('#pfSize').value.trim(),
      pkg: $('#pfPkg').value,
      cost: num($('#pfCost').value),
      stock: num($('#pfStock').value),
      barcode: String($('#pfBarcode').value || '').replace(/\s+/g, '')
    };
    save('products', data, id || null);
    closeDialog();
    toast(id ? 'تم تعديل الصنف' : 'تمت إضافة الصنف');
  }

  /* ---------- bulk import ---------- */
  function importDialog() {
    var body = '<div class="note blue" style="margin-bottom:10px">اكتب كل صنف في سطر، وبين كل خانة <b>فاصلة</b>. الترتيب:<br>'
      + '<b>اسم الصنف, السعر, الماركة, الدرجة, العبوة, المقاس, التكلفة, الرصيد, الباركود</b><br>'
      + 'أقل حاجة: الاسم والسعر (الباركود في الآخر واختياري). مثال:<br><span dir="ltr" style="display:inline-block;margin-top:4px">موتول 8100 5W-30, 1450, Motul, 5W-30, عبوة, 5L, 1200, 6, 6221031400015</span></div>'
      + '<label class="fld"><span>الصق الأصناف هنا</span><textarea class="inp" id="impText" rows="9" placeholder="اسم الصنف, السعر&#10;زيت فرامل DOT4, 180"></textarea></label>'
      + '<div class="row"><button class="btn ghost sm" data-act="import-file">اختار ملف CSV</button><input type="file" id="impFile" accept=".csv,.txt" hidden data-act="imp-file" style="display:none"><span class="hint" id="impCount"></span></div>';
    openDialog('استيراد قايمة أصناف', body,
      '<button class="btn" data-act="import-do">استورد</button><button class="btn ghost" data-act="close-dlg">إلغاء</button>');
    var f = $('#impFile');
    if (f) f.addEventListener('change', function () {
      var file = f.files && f.files[0]; if (!file) return;
      var rd = new FileReader();
      rd.onload = function () { var t = $('#impText'); if (t) { t.value = String(rd.result || ''); impPreview(); } };
      rd.readAsText(file, 'utf-8');
    });
    var ta = $('#impText');
    if (ta) ta.addEventListener('input', impPreview);
    var pick = document.querySelector('[data-act="import-file"]');
    if (pick) pick.addEventListener('click', function () { var ff = $('#impFile'); if (ff) ff.click(); });
  }
  function parseImport(text) {
    var out = [], skipped = 0;
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var parts = line.split(/\t|,|;/).map(function (x) { return x.replace(/^"|"$/g, '').trim(); });
      if (parts.length < 2) { skipped++; return; }
      var price = num(parts[1]);
      if (!parts[0] || !price) { skipped++; return; }
      out.push({
        name: parts[0], price: price,
        brand: parts[2] || '', grade: parts[3] || '', pkg: parts[4] || 'عبوة',
        size: parts[5] || '', cost: num(parts[6]), stock: num(parts[7]),
        barcode: String(parts[8] || '').replace(/\s+/g, '')
      });
    });
    return { list: out, skipped: skipped };
  }
  function impPreview() {
    var t = $('#impText'), c = $('#impCount');
    if (!t || !c) return;
    var r = parseImport(t.value);
    c.textContent = r.list.length
      ? r.list.length + ' صنف جاهز' + (r.skipped ? ' · ' + r.skipped + ' سطر اتجاهل (من غير اسم أو سعر)' : '')
      : 'مفيش أسطر صالحة — كل سطر لازم يبقى فيه اسم وسعر';
  }
  function doImport() {
    var t = $('#impText');
    var parsed = parseImport(t ? t.value : '');
    var list = parsed.list;
    if (!list.length) { toast('مفيش أصناف صالحة — كل سطر لازم يبقى فيه اسم وسعر', 1); return; }
    if (DEMO || !fs) { list.forEach(function (p) { save('products', p); }); }
    else {
      var chunk = [];
      list.forEach(function (p) {
        p.createdAt = Date.now(); p.updatedAt = Date.now();
        chunk.push(p);
        if (chunk.length === 400) { commitChunk(chunk); chunk = []; }
      });
      if (chunk.length) commitChunk(chunk);
    }
    closeDialog();
    toast('تم استيراد ' + list.length + ' صنف' + (parsed.skipped ? ' · اتجاهل ' + parsed.skipped + ' سطر' : ''));
  }
  function commitChunk(list) {
    var b = fs.batch();
    list.forEach(function (p) { b.set(fs.collection(COL.products).doc(), p); });
    b.commit().catch(function (e) { toast('مشكلة في الاستيراد: ' + ((e && e.code) || 'اتصال'), 1); });
  }

  /* ================= stock ================= */
  VIEWS.stock = function () {
    var low = num(S.settings.lowStock || 3);
    var need = S.products.filter(function (p) { return num(p.stock) <= low; })
      .sort(function (a, b) { return num(a.stock) - num(b.stock); });
    var needRows = need.length ? need.map(function (p) {
      return '<tr>'
        + '<td><b>' + esc(p.name) + '</b><div class="muted">' + esc([p.brand, p.grade, p.size].filter(Boolean).join(' · ')) + '</div></td>'
        + '<td><span class="pill ' + (num(p.stock) <= 0 ? 'bad' : 'warn') + '">' + money(p.stock) + '</span></td>'
        + '<td style="white-space:nowrap"><input class="inp num" id="rs_' + p.id + '" inputmode="decimal" placeholder="الكمية" style="width:88px;display:inline-block;padding:6px 8px">'
        + ' <button class="btn sm" data-act="restock" data-id="' + p.id + '">أضف للمخزون</button></td>'
        + '</tr>';
    }).join('') : '<tr><td colspan="3"><div class="empty">تمام — مفيش أصناف قربت تخلص.</div></td></tr>';
    return '<div class="stats" style="margin-bottom:14px">'
      + '<div class="stat"><span class="l">أصناف محتاجة تزويد</span><span class="v">' + need.length + '</span></div>'
      + '<div class="stat k2"><span class="l">إجمالي الأصناف</span><span class="v">' + S.products.length + '</span></div>'
      + '<div class="stat k3"><span class="l">حد التنبيه</span><span class="v">' + low + ' <small>قطعة</small></span></div>'
      + '</div>'
      + '<div class="card"><div class="card-h"><h3>محتاج تزويد</h3><span class="hint">اكتب الكمية اللي وصلت واضغط أضف</span></div>'
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>الرصيد</th><th>تزويد</th></tr></thead><tbody>' + needRows + '</tbody></table></div></div>';
  };
  function restock(id) {
    var p = byId(S.products, id); if (!p) return;
    var inp = $('#rs_' + id);
    var q = num(inp ? inp.value : 0);
    if (!q) { toast('اكتب الكمية', 1); return; }
    save('products', Object.assign({}, p, { stock: num(p.stock) + q }), p.id);
    toast('تم تزويد ' + p.name + ' بـ ' + money(q));
  }

  /* ================= customers ================= */
  VIEWS.customers = function () {
    var totalDue = 0;
    S.customers.forEach(function (c) { totalDue += Math.max(0, custBalance(c.id)); });
    var rows = S.customers.length ? S.customers.map(function (c) {
      var bal = custBalance(c.id);
      return '<tr>'
        + '<td><b>' + esc(c.name) + '</b><div class="muted">' + esc(c.phone || '') + '</div></td>'
        + '<td class="n" style="color:' + (bal > 0 ? 'var(--bad)' : 'var(--ok)') + '">' + money(bal) + '</td>'
        + '<td style="white-space:nowrap">'
        + '<button class="btn sm ghost" data-act="cust-open" data-id="' + c.id + '">كشف حساب</button> '
        + '<button class="btn sm" data-act="cust-pay" data-id="' + c.id + '">دفعة</button> '
        + '<button class="btn sm danger" data-act="cust-del" data-id="' + c.id + '">حذف</button>'
        + '</td></tr>';
    }).join('') : '<tr><td colspan="3"><div class="empty"><b>مفيش ورش مسجلة</b>ضيف الورش اللي بتتعامل معاها بالآجل، وتابع كل ورشة عليها كام.</div></td></tr>';
    return '<div class="stats" style="margin-bottom:14px">'
      + '<div class="stat"><span class="l">إجمالي المستحق على الورش</span><span class="v">' + money(totalDue) + ' <small>ج.م</small></span></div>'
      + '<div class="stat k2"><span class="l">عدد العملاء</span><span class="v">' + S.customers.length + '</span></div>'
      + '</div>'
      + '<div class="card"><div class="card-h"><h3>الورش والعملاء</h3><button class="btn sm" data-act="cust-new">+ عميل / ورشة</button></div>'
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الاسم</th><th>المستحق</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  };
  function customerDialog(c) {
    c = c || {};
    var body = '<input type="hidden" id="cfId" value="' + esc(c.id || '') + '">'
      + '<label class="fld"><span>اسم الورشة / العميل <i>*</i></span><input class="inp" id="cfName" value="' + esc(c.name || '') + '"></label>'
      + '<label class="fld"><span>التليفون</span><input class="inp" id="cfPhone" inputmode="tel" dir="ltr" value="' + esc(c.phone || '') + '"></label>';
    openDialog(c.id ? 'تعديل عميل' : 'عميل / ورشة جديدة', body,
      '<button class="btn" data-act="cust-save">حفظ</button><button class="btn ghost" data-act="close-dlg">إلغاء</button>');
  }
  function saveCustomer() {
    var id = $('#cfId').value, name = $('#cfName').value.trim(), phone = $('#cfPhone').value.trim();
    if (!name) { toast('اكتب الاسم', 1); return; }
    save('customers', { name: name, phone: phone }, id || null);
    closeDialog(); toast('تم الحفظ');
  }
  function custStatement(cid) {
    var c = byId(S.customers, cid); if (!c) return;
    var items = [];
    S.sales.forEach(function (s) { if (s.pay === 'credit' && s.custId === cid) items.push({ ts: s.ts, label: 'فاتورة آجل', amount: num(s.total), sign: 1, day: s.day }); });
    S.payments.forEach(function (p) { if (p.custId === cid) items.push({ ts: p.ts, label: 'دفعة' + (p.note ? ' — ' + p.note : ''), amount: num(p.amount), sign: -1, day: dkey(p.ts) }); });
    items.sort(function (a, b) { return a.ts - b.ts; });
    var rows = items.length ? items.map(function (i) {
      return '<tr><td class="muted">' + dlabel(i.day) + ' · ' + clock(i.ts) + '</td><td>' + esc(i.label) + '</td>'
        + '<td class="n" style="color:' + (i.sign > 0 ? 'var(--bad)' : 'var(--ok)') + '">' + (i.sign > 0 ? '+' : '-') + money(i.amount) + '</td></tr>';
    }).join('') : '<tr><td colspan="3"><div class="empty">مفيش حركة على الحساب.</div></td></tr>';
    var bal = custBalance(cid);
    var body = '<div class="stats" style="margin-bottom:12px"><div class="stat"><span class="l">المستحق الحالي</span><span class="v">' + money(bal) + ' <small>ج.م</small></span></div>'
      + '<div class="stat k2"><span class="l">التليفون</span><span class="v" style="font-size:17px" dir="ltr">' + esc(c.phone || '—') + '</span></div></div>'
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>الحركة</th><th>المبلغ</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    openDialog('كشف حساب — ' + c.name, body,
      '<button class="btn" data-act="cust-pay" data-id="' + cid + '">تسجيل دفعة</button><button class="btn ghost" data-act="close-dlg">إغلاق</button>');
  }
  function paymentDialog(cid) {
    var c = byId(S.customers, cid); if (!c) return;
    var bal = custBalance(cid);
    var body = '<div class="kv"><span>المستحق على ' + esc(c.name) + '</span><b>' + money(bal) + ' ج.م</b></div>'
      + '<label class="fld" style="margin-top:12px"><span>المبلغ المدفوع <i>*</i></span><input class="inp num" id="payAmt" inputmode="decimal" value="' + (bal > 0 ? money(bal) : '') + '"></label>'
      + '<label class="fld"><span>ملاحظة (اختياري)</span><input class="inp" id="payNote" placeholder="كاش / تحويل / رقم الإيصال"></label>'
      + '<input type="hidden" id="payCust" value="' + cid + '">';
    openDialog('تسجيل دفعة', body,
      '<button class="btn" data-act="cust-paysave">حفظ الدفعة</button><button class="btn ghost" data-act="close-dlg">إلغاء</button>');
  }
  function savePayment() {
    var cid = $('#payCust').value, amt = num($('#payAmt').value), note = $('#payNote').value.trim();
    if (!cid) return;
    if (amt <= 0) { toast('اكتب مبلغ صحيح', 1); return; }
    save('payments', { ts: Date.now(), custId: cid, amount: amt, note: note });
    closeDialog(); toast('تم تسجيل دفعة ' + money(amt) + ' ج.م');
  }

  /* ================= daily close ================= */
  VIEWS.close = function () {
    var dk = S.closeDate || dkey(Date.now());
    var o = dayStats(dk);
    var net = o.cash + o.credit;
    var todaySales = S.sales.filter(function (s) { return s.day === dk; });
    var saleRows = todaySales.length ? todaySales.map(function (s) {
      return '<tr><td class="muted">' + clock(s.ts) + '</td>'
        + '<td>' + (s.pay === 'credit' ? 'آجل — ' + esc(s.custName) : 'نقدي') + '</td>'
        + '<td class="muted">' + (s.items || []).length + ' صنف</td>'
        + '<td class="n">' + money(s.total) + '</td></tr>';
    }).join('') : '<tr><td colspan="4"><div class="empty">مفيش فواتير في اليوم ده.</div></td></tr>';
    return '<div class="card" style="margin-bottom:14px"><div class="card-b"><div class="row">'
      + '<label class="fld" style="margin:0"><span>تاريخ التقفيلة</span><input class="inp" type="date" data-act="close-date" value="' + dk + '"></label>'
      + '<div class="spacer"></div>'
      + '<button class="btn ghost" data-act="exp-open">+ مصروف</button>'
      + '</div></div></div>'
      + '<div class="stats" style="margin-bottom:14px">'
      + '<div class="stat"><span class="l">مبيعات نقدية</span><span class="v">' + money(o.cash) + ' <small>ج.م</small></span><span class="s">' + o.count + ' فاتورة</span></div>'
      + '<div class="stat k2"><span class="l">مبيعات آجل</span><span class="v">' + money(o.credit) + ' <small>ج.م</small></span><span class="s">على الورش</span></div>'
      + '<div class="stat k4"><span class="l">تحصيلات ورش</span><span class="v">' + money(o.payIn) + ' <small>ج.م</small></span><span class="s">دفعات مستلمة</span></div>'
      + '<div class="stat k3"><span class="l">مصاريف</span><span class="v">' + money(o.exp) + ' <small>ج.م</small></span><span class="s">اليوم</span></div>'
      + '</div>'
      + '<div class="grid g2">'
      + '<div class="card"><div class="card-h"><h3>تقفيلة الدرج</h3><span class="hint">المتوقع = نقدي + تحصيلات − مصاريف</span></div><div class="card-b">'
      + '<div class="kv"><span>إجمالي المبيعات (نقدي + آجل)</span><b>' + money(net) + '</b></div>'
      + '<div class="kv"><span>المتوقع في الدرج</span><b style="color:var(--red);font-size:19px">' + money(o.expected) + ' ج.م</b></div>'
      + '<label class="fld" style="margin-top:14px"><span>النقدية الفعلية في الدرج</span><input class="inp num" id="countedIn" data-act="close-counted" inputmode="decimal" value="' + esc(S.counted) + '" placeholder="اكتب اللي عدّيته"></label>'
      + '<div id="closeDiff">' + closeDiffHTML(o) + '</div>'
      + '<button class="btn block" style="margin-top:12px" data-act="close-save">حفظ التقفيلة</button>'
      + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>فواتير اليوم</h3><span class="hint">' + todaySales.length + '</span></div>'
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الوقت</th><th>النوع</th><th>أصناف</th><th>الإجمالي</th></tr></thead><tbody>' + saleRows + '</tbody></table></div></div>'
      + '</div>'
      + (S.closes.length ? '<div class="card" style="margin-top:14px"><div class="card-h"><h3>تقفيلات محفوظة</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>اليوم</th><th>مبيعات</th><th>آجل</th><th>مصاريف</th><th>المتوقع</th><th>الفعلي</th><th>الفرق</th></tr></thead><tbody>'
        + S.closes.slice(0, 30).map(function (c) {
          var d = num(c.diff);
          return '<tr><td><b>' + dlabel(c.date) + '</b></td><td class="n">' + money(c.cash) + '</td><td class="n">' + money(c.credit) + '</td><td class="n">' + money(c.exp) + '</td><td class="n">' + money(c.expected) + '</td><td class="n">' + money(c.counted) + '</td>'
            + '<td><span class="pill ' + (Math.abs(d) < 0.01 ? 'ok' : (d > 0 ? 'warn' : 'bad')) + '">' + (d > 0 ? '+' : '') + money(d) + '</span></td></tr>';
        }).join('') + '</tbody></table></div></div>' : '');
  };
  function closeDiffHTML(o) {
    if (S.counted === '' || S.counted == null) return '<div class="note" style="margin-top:4px">اكتب النقدية اللي عدّيته عشان يظهر الفرق.</div>';
    var counted = num(S.counted), d = counted - o.expected;
    var cls = Math.abs(d) < 0.01 ? 'ok' : (d > 0 ? 'warn' : 'bad');
    var txt = Math.abs(d) < 0.01 ? 'مطابق تماماً' : (d > 0 ? 'زيادة في الدرج' : 'عجز في الدرج');
    return '<div class="kv" style="border:0"><span>الفرق</span><span class="pill ' + cls + '" style="font-size:14px;padding:5px 13px">' + (d > 0 ? '+' : '') + money(d) + ' ج.م · ' + txt + '</span></div>';
  }
  function paintCloseDiff() {
    var box = $('#closeDiff');
    if (box) box.innerHTML = closeDiffHTML(dayStats(S.closeDate));
  }
  function saveClose() {
    var dk = S.closeDate || dkey(Date.now());
    var o = dayStats(dk);
    if (S.counted === '') { toast('اكتب النقدية الفعلية الأول', 1); return; }
    var counted = num(S.counted);
    var rec = {
      date: dk, ts: Date.now(), cash: o.cash, credit: o.credit, count: o.count,
      payIn: o.payIn, exp: o.exp, expected: o.expected, counted: counted, diff: counted - o.expected
    };
    var existing = null;
    S.closes.forEach(function (c) { if (c.date === dk) existing = c; });
    save('closes', rec, existing ? existing.id : null);
    toast('تم حفظ تقفيلة ' + dlabel(dk));
  }
  function addExpense() {
    var dk = S.closeDate || dkey(Date.now());
    var body = '<label class="fld"><span>المصروف</span><input class="inp" id="expDesc" placeholder="مثال: كهرباء / شاي / نقل"></label>'
      + '<label class="fld"><span>المبلغ <i>*</i></span><input class="inp num" id="expAmt" inputmode="decimal" placeholder="0"></label>'
      + '<div class="note">المصروف بيتسجل على يوم ' + dlabel(dk) + '.</div>';
    openDialog('مصروف جديد', body,
      '<button class="btn" data-act="exp-save">حفظ المصروف</button><button class="btn ghost" data-act="close-dlg">إلغاء</button>');
  }
  ACT['exp-open'] = addExpense;
  ACT['exp-save'] = function () {
    var desc = $('#expDesc').value.trim(), amt = num($('#expAmt').value);
    if (!desc) { toast('اكتب وصف المصروف', 1); return; }
    if (amt <= 0) { toast('اكتب المبلغ', 1); return; }
    var dk = S.closeDate || dkey(Date.now());
    var base = new Date(dk + 'T12:00:00').getTime();
    save('expenses', { ts: base, day: dk, desc: desc, amount: amt });
    closeDialog(); toast('تم تسجيل المصروف');
  };
  /* ================= reports ================= */
  function repRange() {
    if (S.repMode === 'today') {
      var k = dkey(Date.now());
      return { from: new Date(k + 'T00:00:00').getTime(), to: new Date(k + 'T23:59:59').getTime(), label: 'النهاردة ' + dlabel(k), days: [k] };
    }
    var m = S.repMonth || dkey(Date.now()).slice(0, 7);
    var y = +m.slice(0, 4), mo = +m.slice(5, 7);
    var from = new Date(y, mo - 1, 1).getTime(), to = new Date(y, mo, 1).getTime() - 1;
    var days = [], last = new Date(y, mo, 0).getDate();
    for (var d = 1; d <= last; d++) days.push(y + '-' + pad2(mo) + '-' + pad2(d));
    return { from: from, to: to, label: 'شهر ' + pad2(mo) + '/' + y, days: days };
  }
  VIEWS.reports = function () {
    var r = repRange();
    var sales = S.sales.filter(function (s) { return s.ts >= r.from && s.ts <= r.to; });
    var exp = 0, payIn = 0, rev = 0, credit = 0, profit = 0;
    sales.forEach(function (s) {
      rev += num(s.total);
      if (s.pay === 'credit') credit += num(s.total);
      (s.items || []).forEach(function (it) { profit += (num(it.price) - num(it.cost)) * num(it.qty); });
    });
    S.expenses.forEach(function (e) { if (e.ts >= r.from && e.ts <= r.to) exp += num(e.amount); });
    S.payments.forEach(function (p) { if (p.ts >= r.from && p.ts <= r.to) payIn += num(p.amount); });
    var net = profit - exp;

    var byDay = {};
    r.days.forEach(function (d) { byDay[d] = 0; });
    sales.forEach(function (s) { if (byDay[s.day] != null) byDay[s.day] += num(s.total); });
    var maxDay = 1;
    r.days.forEach(function (d) { if (byDay[d] > maxDay) maxDay = byDay[d]; });
    var bars = r.days.map(function (d, di) {
      var v = byDay[d] || 0;
      var lbl = (di === 0 || (+d.slice(8)) % 5 === 0) ? (+d.slice(8)) : '';
      return '<div class="bar"><span class="tip">' + dlabel(d) + ' · ' + money(v) + '</span>'
        + '<i class="' + (v ? '' : 'z') + '" style="height:' + (v ? Math.max(4, Math.round(v / maxDay * 118)) : 3) + 'px"></i>'
        + '<span>' + lbl + '</span></div>';
    }).join('');

    function agg(keyFn) {
      var m = {};
      sales.forEach(function (s) {
        (s.items || []).forEach(function (it) {
          var k = keyFn(it) || 'بدون';
          if (!m[k]) m[k] = { rev: 0, qty: 0 };
          m[k].rev += num(it.price) * num(it.qty);
          m[k].qty += num(it.qty);
        });
      });
      return Object.keys(m).map(function (k) { return { k: k, rev: m[k].rev, qty: m[k].qty }; })
        .sort(function (a, b) { return b.rev - a.rev; });
    }
    function hbars(list, unit) {
      if (!list.length) return '<div class="empty">مفيش بيانات في الفترة دي.</div>';
      var max = list[0].rev || 1;
      return list.slice(0, 8).map(function (x) {
        return '<div class="hbar"><span>' + esc(x.k) + '</span><span class="hb"><i style="width:' + Math.max(2, Math.round(x.rev / max * 100)) + '%"></i></span><span class="hv">' + money(x.rev) + '</span></div>';
      }).join('');
    }
    var topProducts = [];
    (function () {
      var m = {};
      sales.forEach(function (s) {
        (s.items || []).forEach(function (it) {
          var k = it.name || '—';
          if (!m[k]) m[k] = { rev: 0, qty: 0 };
          m[k].rev += num(it.price) * num(it.qty);
          m[k].qty += num(it.qty);
        });
      });
      topProducts = Object.keys(m).map(function (k) { return { k: k, rev: m[k].rev, qty: m[k].qty }; })
        .sort(function (a, b) { return b.rev - a.rev; }).slice(0, 10);
    })();

    var topRows = topProducts.length ? topProducts.map(function (p, i) {
      return '<tr><td class="muted">' + (i + 1) + '</td><td><b>' + esc(p.k) + '</b></td><td class="n">' + money(p.qty) + '</td><td class="n" style="color:var(--red)">' + money(p.rev) + '</td></tr>';
    }).join('') : '<tr><td colspan="4"><div class="empty">مفيش مبيعات في الفترة دي.</div></td></tr>';

    return '<div class="card" style="margin-bottom:14px"><div class="card-b"><div class="row">'
      + '<button class="btn ' + (S.repMode === 'today' ? '' : 'ghost') + ' sm" data-act="rep-mode" data-id="today">النهاردة</button>'
      + '<button class="btn ' + (S.repMode === 'month' ? '' : 'ghost') + ' sm" data-act="rep-mode" data-id="month">شهر</button>'
      + '<input class="inp" type="month" data-act="rep-month" value="' + esc(S.repMonth) + '" style="width:170px">'
      + '<div class="spacer"></div><span class="hint">' + r.label + '</span>'
      + '</div></div></div>'
      + '<div class="stats" style="margin-bottom:14px">'
      + '<div class="stat"><span class="l">إجمالي المبيعات</span><span class="v">' + money(rev) + ' <small>ج.م</small></span><span class="s">' + sales.length + ' فاتورة</span></div>'
      + '<div class="stat k4"><span class="l">ربح تقديري</span><span class="v">' + money(profit) + ' <small>ج.م</small></span><span class="s">سعر البيع − التكلفة</span></div>'
      + '<div class="stat k2"><span class="l">آجل</span><span class="v">' + money(credit) + ' <small>ج.م</small></span><span class="s">على الورش</span></div>'
      + '<div class="stat k3"><span class="l">مصاريف</span><span class="v">' + money(exp) + ' <small>ج.م</small></span><span class="s">تحصيلات: ' + money(payIn) + '</span></div>'
      + '</div>'
      + '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>المبيعات يوم بيوم</h3><span class="hint">صافي بعد المصاريف: ' + money(net) + ' ج.م</span></div>'
      + '<div class="card-b"><div class="bars">' + bars + '</div></div></div>'
      + '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">'
      + '<div class="card"><div class="card-h"><h3>المبيعات حسب الماركة</h3></div><div class="card-b">' + hbars(agg(function (it) { return it.brand; })) + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>المبيعات حسب الدرجة</h3></div><div class="card-b">' + hbars(agg(function (it) { return it.grade; })) + '</div></div>'
      + '</div>'
      + '<div class="card" style="margin-top:14px"><div class="card-h"><h3>أفضل 10 أصناف</h3></div>'
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr></thead><tbody>' + topRows + '</tbody></table></div></div>';
  };

  /* ================= settings ================= */
  VIEWS.settings = function () {
    var st = S.settings;
    var owners = (S.access && S.access.owners) || [];
    return '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">'
      + '<div class="card"><div class="card-h"><h3>بيانات المحل</h3></div><div class="card-b">'
      + '<label class="fld"><span>اسم المحل</span><input class="inp" id="stName" value="' + esc(st.shopName || '') + '"></label>'
      + '<label class="fld"><span>سطر تحت الاسم (يظهر في الإيصال)</span><input class="inp" id="stTag" value="' + esc(st.tagline || '') + '"></label>'
      + '<label class="fld"><span>تليفون المحل</span><input class="inp" id="stPhone" dir="ltr" value="' + esc(st.phone || '') + '"></label>'
      + '<label class="fld"><span>حد تنبيه المخزون</span><input class="inp num" id="stLow" inputmode="numeric" value="' + esc(st.lowStock || 3) + '"></label>'
      + '<div class="row" style="margin-bottom:12px"><button class="btn ghost sm" data-act="logo-pick">' + (st.logo ? 'تغيير اللوجو' : 'ارفع لوجو المحل') + '</button>'
      + (st.logo ? '<button class="btn sm danger" data-act="logo-clear">شيل اللوجو</button>' : '')
      + '<input type="file" id="logoFile" accept="image/*" hidden data-act="logo-file"></div>'
      + '<button class="btn block" data-act="save-settings">حفظ البيانات</button>'
      + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>الحسابات المسموحة</h3><span class="hint">الدخول بحساب جوجل</span></div><div class="card-b">'
      + owners.map(function (e) {
        return '<div class="kv"><span dir="ltr">' + esc(e) + '</span><button class="link-btn" data-act="del-owner" data-id="' + esc(e) + '">إزالة</button></div>';
      }).join('')
      + '<div class="row" style="margin-top:12px"><input class="inp" id="newOwner" placeholder="إيميل جوجل لصاحب المحل" dir="ltr" style="flex:1"><button class="btn sm" data-act="add-owner">إضافة</button></div>'
      + '<div class="note" style="margin-top:10px">ضيف إيميل صاحب المحل هنا قبل ما تسلمه النظام، وهو يدخل بحسابه.</div>'
      + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>نسخة احتياطية</h3></div><div class="card-b">'
      + '<div class="note" style="margin-bottom:12px">البيانات محفوظة أونلاين ومتزامنة على كل الأجهزة. النسخة الاحتياطية للحفظ الإضافي أو النقل.</div>'
      + '<button class="btn ghost block" style="margin-bottom:8px" data-act="backup-export">تنزيل نسخة (JSON)</button>'
      + '<button class="btn ghost block" data-act="backup-import">استعادة من نسخة</button>'
      + '<input type="file" id="backupFile" accept=".json,application/json" hidden data-act="backup-file">'
      + '</div></div>'
      + '<div class="card"><div class="card-h"><h3>الحساب</h3></div><div class="card-b">'
      + '<div class="kv"><span>مسجل الدخول</span><b dir="ltr" style="font-family:var(--font);font-size:13px">' + esc((S.user && S.user.email) || 'وضع تجريبي') + '</b></div>'
      + (DEMO ? '<div class="note" style="margin-top:10px">وضع تجريبي: أي تعديل هنا مش بيتحفظ.</div>'
        : '<button class="btn dark block" style="margin-top:12px" data-act="sign-out">خروج من الحساب</button>')
      + '</div></div>'
      + '<div class="card" style="grid-column:1/-1"><div class="card-h"><h3>دليل سريع</h3></div><div class="card-b">'
      + '<ul class="help">'
      + '<li><b>كاشير:</b> دوّر على الصنف، اضغط عليه، ظبط الكمية، واختار نقدي أو آجل (الآجل لازم تختار الورشة). الإيصال يطلع للطباعة على طابعة 80 مم.</li>'
      + '<li><b>الأصناف:</b> «+ صنف جديد» اسم وسعر وخلاص. لو عندك قايمة كبيرة استخدم «استيراد قايمة» والصق الأسطر.</li>'
      + '<li><b>المخزون:</b> بيوريك اللي خلص أو قرب يخلص، وتزوّد الكمية في ثانية.</li>'
      + '<li><b>الورش:</b> كل ورشة عليها كام، وكشف حسابها، وتسجيل دفعة.</li>'
      + '<li><b>تقفيلة اليوم:</b> مبيعات نقدي وآجل ومصاريف، والمتوقع في الدرج، وتكتب اللي عدّيته فيظهر الفرق.</li>'
      + '<li><b>التقارير:</b> مبيعات الشهر، الربح التقديري، أفضل الأصناف، والمبيعات حسب الماركة والدرجة.</li>'
      + '</ul></div></div>'
      + '</div>';
  };
  function saveSettings() {
    var data = {
      shopName: $('#stName').value.trim() || 'Shift',
      tagline: $('#stTag').value.trim(),
      phone: $('#stPhone').value.trim(),
      lowStock: num($('#stLow').value) || 3
    };
    saveMeta('settings', data);
    applyBrand();
    toast('تم حفظ البيانات');
  }
  ACT['logo-clear'] = function () { saveMeta('settings', { logo: '' }); applyBrand(); toast('تم شيل اللوجو'); };
  function addOwner() {
    var inp = $('#newOwner'); if (!inp) return;
    var email = inp.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('اكتب إيميل صحيح', 1); return; }
    var owners = ((S.access && S.access.owners) || []).slice();
    if (owners.indexOf(email) >= 0) { toast('الإيميل ده مضاف بالفعل'); return; }
    owners.push(email);
    saveMeta('access', { owners: owners });
    S.access = Object.assign({}, S.access, { owners: owners });
    render();
    toast('تمت إضافة ' + email);
  }
  function delOwner(email) {
    var owners = ((S.access && S.access.owners) || []).filter(function (e) { return e !== email; });
    if (!owners.length) { toast('لازم يفضل حساب واحد على الأقل', 1); return; }
    if (!confirm('تشيل ' + email + ' من الحسابات المسموحة؟')) return;
    saveMeta('access', { owners: owners });
    S.access = Object.assign({}, S.access, { owners: owners });
    render();
  }
  function readLogo(input) {
    var f = input.files && input.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 360, w = img.width, h = img.height;
        if (w > max) { h = Math.round(h * max / w); w = max; }
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        var url = cv.toDataURL('image/png');
        saveMeta('settings', { logo: url });
        S.settings.logo = url;
        applyBrand(); render();
        toast('تم حفظ اللوجو');
      };
      img.src = String(rd.result || '');
    };
    rd.readAsDataURL(f);
  }

  /* ================= backup ================= */
  function exportBackup() {
    var data = {
      app: 'shift', version: 1, exportedAt: new Date().toISOString(),
      settings: S.settings, access: S.access,
      products: S.products, sales: S.sales, payments: S.payments,
      expenses: S.expenses, customers: S.customers, closes: S.closes
    };
    var blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'shift-backup-' + dkey(Date.now()) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    toast('تم تنزيل النسخة');
  }
  function importBackup() { var f = $('#backupFile'); if (f) f.click(); }
  function readBackup(input) {
    var f = input.files && input.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var data;
      try { data = JSON.parse(String(rd.result || '')); } catch (e) { toast('الملف مش نسخة صالحة', 1); return; }
      if (!data || data.app !== 'shift') { toast('الملف مش نسخة Shift', 1); return; }
      if (!confirm('استعادة النسخة هتضيف/تحدّث بيانات النسخة في النظام. نكمل؟')) return;
      ['products', 'sales', 'payments', 'expenses', 'customers', 'closes'].forEach(function (k) {
        var list = data[k] || [];
        if (!list.length) return;
        if (DEMO || !fs) { list.forEach(function (o) { var id = o.id; delete o.id; save(k, o, id); }); return; }
        var chunk = [];
        list.forEach(function (o) {
          var id = o.id; delete o.id;
          chunk.push({ id: id, doc: o });
          if (chunk.length === 400) { commitRestore(k, chunk); chunk = []; }
        });
        if (chunk.length) commitRestore(k, chunk);
      });
      if (data.settings) saveMeta('settings', data.settings);
      if (data.access && data.access.owners) saveMeta('access', { owners: data.access.owners });
      toast('تمت الاستعادة');
    };
    rd.readAsText(f, 'utf-8');
  }
  function commitRestore(col, chunk) {
    var b = fs.batch();
    chunk.forEach(function (x) {
      var ref = x.id ? fs.collection(COL[col]).doc(x.id) : fs.collection(COL[col]).doc();
      b.set(ref, x.doc, { merge: true });
    });
    b.commit().catch(function (e) { toast('مشكلة في الاستعادة: ' + ((e && e.code) || 'اتصال'), 1); });
  }

  /* ================= demo data ================= */
  function seedDemo() {
    var now = Date.now(), day = dkey(now);
    var P = [
      ['موتول 8100 X-cess 5W-40', 1750, 'Motul', '5W-40', 'عبوة', '5L', 1450, 8, '6221031400015'],
      ['موتول 6100 Synergie 10W-40', 980, 'Motul', '10W-40', 'عبوة', '4L', 800, 12],
      ['موتول 4100 Power 15W-50', 720, 'Motul', '15W-50', 'عبوة', '4L', 590, 5],
      ['موتول 300V 15W-50', 2400, 'Motul', '15W-50', 'عبوة', '2L', 2050, 2],
      ['موتول ATF III', 340, 'Motul', 'ATF', 'عبوة', '1L', 265, 14, '6221031400022'],
      ['موتول DOT4 فرامل', 195, 'Motul', 'DOT4', 'عبوة', '0.5L', 150, 9],
      ['موتول Coolant G13', 260, 'Motul', 'تبريد', 'عبوة', '5L', 205, 6],
      ['زيت هيدروليك 68', 420, 'Shell', '68', 'لتر', '20L', 340, 3],
      ['شحم كالسيوم', 150, 'Comma', 'شحم', 'كيلو', '1kg', 110, 0],
      ['فلتر زيت كورولا', 90, '', '', 'علبة', '', 60, 25]
    ];
    S.products = P.map(function (r) {
      return { id: uid('p'), name: r[0], price: r[1], brand: r[2], grade: r[3], pkg: r[4], size: r[5], cost: r[6], stock: r[7], barcode: r[8] || '' };
    });
    S.customers = [
      { id: uid('c'), name: 'ورشة الحاج سيد', phone: '01001234567' },
      { id: uid('c'), name: 'ورشة النور', phone: '01109876543' },
      { id: uid('c'), name: 'مركز الشيفت للصيانة', phone: '01555667788' }
    ];
    function mkSale(minutesAgo, items, pay, custIdx) {
      var it = items.map(function (x) {
        var p = S.products[x[0]];
        return { pid: p.id, name: p.name, brand: p.brand, grade: p.grade, qty: x[1], price: p.price, cost: p.cost };
      });
      var sub = it.reduce(function (a, b) { return a + b.price * b.qty; }, 0);
      var cust = custIdx != null ? S.customers[custIdx] : null;
      var s = {
        id: uid('s'), ts: now - minutesAgo * 60000, day: day, items: it, sub: sub, disc: 0, total: sub,
        pay: pay, custId: cust ? cust.id : '', custName: cust ? cust.name : '', by: 'demo'
      };
      S.sales.push(s);
      return s;
    }
    mkSale(300, [[0, 1], [4, 2]], 'cash', null);
    mkSale(250, [[1, 2]], 'credit', 0);
    mkSale(190, [[5, 1], [9, 1]], 'cash', null);
    mkSale(120, [[2, 1], [6, 1]], 'credit', 1);
    mkSale(75, [[3, 1]], 'cash', null);
    mkSale(40, [[1, 1], [4, 1]], 'cash', null);
    mkSale(15, [[7, 1]], 'credit', 2);
    S.sales.sort(function (a, b) { return b.ts - a.ts; });
    S.payments = [{ id: uid('pay'), ts: now - 60 * 60000, custId: S.customers[0].id, amount: 500, note: 'كاش' }];
    S.expenses = [
      { id: uid('e'), ts: new Date(day + 'T10:00:00').getTime(), day: day, desc: 'شاي ومياه', amount: 60 },
      { id: uid('e'), ts: new Date(day + 'T12:00:00').getTime(), day: day, desc: 'توصيل بضاعة', amount: 150 }
    ];
  }

  /* boot */
  initAuth();
})();
