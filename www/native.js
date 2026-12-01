/*
 * Marifet Yurdu Defterler – Android katmanı
 * index.html, Claude'daki sürümle aynı kodu kullanır; bu dosya o kodun beklediği
 * window.claude.use("db") ve use("downloads") arayüzlerini telefonda taklit eder:
 *  - Veriler cihazda (Preferences) saklanır, her değişiklikte otomatik kaydedilir.
 *  - Ayrıca Belgeler/MarifetYurdu/otomatik-yedek.json dosyasına otomatik yedek alınır.
 *  - PDF ve yedek dosyaları Belgeler/MarifetYurdu klasörüne yazılır ve paylaş menüsü açılır.
 *  - Açılışta ve uygulamaya dönüldüğünde GitHub'daki son sürüm kontrol edilir; yeni sürüm
 *    varsa bildirim gösterilir.
 */
(function () {
  "use strict";
  var REPO = "zakirugurbiter/marifet-yurdu-defterler";
  var KEY = "marifet-db";
  var DIR = "MarifetYurdu";
  window.__LOCAL_LIBS = true;
  window.__NATIVE = true;

  var Cap = window.Capacitor;
  var P = (Cap && Cap.Plugins) || {};
  var Prefs = P.Preferences, FS = P.Filesystem, Share = P.Share, AppP = P.App, Notif = P.LocalNotifications, Browser = P.Browser;

  /* ---------------- kalıcı depo ---------------- */
  var store = { students: {}, izinler: {}, menus: {}, app: {} };
  var subs = [];
  var ready;
  var saveTimer = null, backupTimer = null;
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };

  async function load() {
    var raw = null;
    try { if (Prefs) raw = (await Prefs.get({ key: KEY })).value; } catch (e) {}
    if (!raw) { try { raw = localStorage.getItem(KEY); } catch (e) {} }
    if (!raw && FS) {
      try { raw = (await FS.readFile({ path: DIR + "/otomatik-yedek.json", directory: "DOCUMENTS", encoding: "utf8" })).data; } catch (e) {}
    }
    if (raw) {
      try {
        var j = JSON.parse(raw);
        if (j.students && !Array.isArray(j.students)) store = Object.assign(store, j);
      } catch (e) {}
    }
  }
  ready = load();

  async function persistNow() {
    clearTimeout(saveTimer); saveTimer = null;
    var txt = JSON.stringify(store);
    try { if (Prefs) await Prefs.set({ key: KEY, value: txt }); } catch (e) {}
    try { localStorage.setItem(KEY, txt); } catch (e) {}
  }
  async function backupNow() {
    clearTimeout(backupTimer); backupTimer = null;
    if (!FS) return;
    var out = {
      students: Object.entries(store.students).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      izinler: Object.entries(store.izinler).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      menus: store.menus, settings: (store.app || {}).settings || null, savedAt: new Date().toISOString()
    };
    var data = JSON.stringify(out);
    try { await FS.writeFile({ path: DIR + "/otomatik-yedek.json", data: data, directory: "DOCUMENTS", encoding: "utf8", recursive: true }); }
    catch (e) { try { await FS.writeFile({ path: DIR + "/otomatik-yedek.json", data: data, directory: "DATA", encoding: "utf8", recursive: true }); } catch (e2) {} }
  }
  function changed() {
    clearTimeout(saveTimer); saveTimer = setTimeout(persistNow, 300);
    clearTimeout(backupTimer); backupTimer = setTimeout(backupNow, 8000);
    subs.forEach(function (f) { try { f(); } catch (e) {} });
  }
  var meta = { fromCache: false, hasPendingWrites: false };
  function colSnap(c) {
    var docs = Object.entries(store[c] || {}).map(function (e) {
      var d = e[1]; return { id: e[0], exists: true, data: function () { return d; }, metadata: meta };
    });
    return { docs: docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: function () { return []; } };
  }
  var nid = 0;
  function newId() { return "n" + Date.now().toString(36) + (nid++).toString(36); }
  function docRef(c, id) {
    return {
      id: id, path: c + "/" + id,
      get: async function () { await ready; var d = (store[c] || {})[id]; return { id: id, exists: !!d, data: function () { return d; }, metadata: meta }; },
      set: async function (d) { await ready; (store[c] = store[c] || {})[id] = clone(d); changed(); },
      update: async function (d) { await ready; store[c][id] = Object.assign({}, store[c][id], clone(d)); changed(); },
      delete: async function () { await ready; if (store[c]) delete store[c][id]; changed(); },
      onSnapshot: function (cb) {
        var f = function () { var d = (store[c] || {})[id]; cb({ id: id, exists: !!d, data: function () { return d; }, metadata: meta }); };
        subs.push(f); ready.then(f); return function () { subs = subs.filter(function (x) { return x !== f; }); };
      }
    };
  }
  function colRef(c) {
    return {
      path: c,
      doc: function (id) { return docRef(c, id || newId()); },
      add: async function (d) { var r = docRef(c, newId()); await r.set(d); return r; },
      get: async function () { await ready; return colSnap(c); },
      onSnapshot: function (cb) {
        var f = function () { cb(colSnap(c)); };
        subs.push(f); ready.then(f); return function () { subs = subs.filter(function (x) { return x !== f; }); };
      }
    };
  }
  var db = {
    collection: function (p) { return colRef(p); },
    doc: function (p) { var a = p.split("/"); return docRef(a[0], a[1]); }
  };

  /* ---------------- dosya kaydet + paylaş ---------------- */
  function toB64(data) {
    return new Promise(function (ok, no) {
      if (typeof data === "string") { ok(btoa(unescape(encodeURIComponent(data)))); return; }
      var blob = data instanceof Blob ? data : new Blob([data]);
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(",")[1]); };
      r.onerror = no; r.readAsDataURL(blob);
    });
  }
  var downloads = {
    save: async function (o) {
      if (!FS) throw { code: "unavailable", message: "Dosya sistemi yok" };
      var b64 = await toB64(o.data), res, where = "Belgeler/" + DIR;
      try { res = await FS.writeFile({ path: DIR + "/" + o.filename, data: b64, directory: "DOCUMENTS", recursive: true }); }
      catch (e) { res = await FS.writeFile({ path: o.filename, data: b64, directory: "CACHE", recursive: true }); where = ""; }
      if (where) showToast(o.filename + " → " + where);
      try { await Share.share({ title: o.filename, url: res.uri, dialogTitle: "Yazdır veya paylaş" }); }
      catch (e) { /* kullanıcı paylaşımı kapattı; dosya yine de kaydedildi */ }
      return { status: "saved" };
    }
  };

  window.claude = {
    use: async function (name) {
      await ready;
      if (name === "db") return db;
      if (name === "downloads") return downloads;
      return null;
    }
  };

  /* ---------------- güncelleme kontrolü ---------------- */
  function newer(a, b) {
    var x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
    for (var i = 0; i < 3; i++) { if ((x[i] || 0) > (y[i] || 0)) return true; if ((x[i] || 0) < (y[i] || 0)) return false; }
    return false;
  }
  var info = { version: "?" }, lastCheck = 0, upd = null;
  async function checkUpdate(manual) {
    if (!manual && Date.now() - lastCheck < 30 * 60 * 1000) return;
    lastCheck = Date.now();
    try {
      if (AppP) info = await AppP.getInfo();
      var r = await fetch("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
      if (!r.ok) throw new Error("http " + r.status);
      var j = await r.json(), latest = String(j.tag_name || "").replace(/^v/, "");
      var apk = (j.assets || []).filter(function (a) { return /\.apk$/i.test(a.name); })[0];
      var url = apk ? apk.browser_download_url : j.html_url;
      if (latest && newer(latest, info.version)) {
        upd = { v: latest, url: url };
        banner();
        var seen = null; try { seen = Prefs && (await Prefs.get({ key: "notified" })).value; } catch (e) {}
        if (Notif && seen !== latest) {
          try {
            await Notif.schedule({ notifications: [{ id: 4200 + (Date.now() % 1000), title: "Marifet Yurdu Defterler güncellendi",
              body: "Yeni sürüm " + latest + " hazır. İndirmek için dokunun.", smallIcon: "ic_stat_notify", extra: { url: url } }] });
            if (Prefs) await Prefs.set({ key: "notified", value: latest });
          } catch (e) {}
        }
        if (manual) showToast("Yeni sürüm var: " + latest);
      } else if (manual) showToast("Uygulama güncel (" + info.version + ")");
    } catch (e) { if (manual) showToast("Güncelleme kontrol edilemedi; internet bağlantısını kontrol edin."); }
    fillExtra();
  }
  function openUrl(u) { if (Browser) Browser.open({ url: u }); else window.open(u, "_blank"); }
  function banner() {
    if (!upd) return;
    var b = document.getElementById("updbar");
    if (!b) { b = document.createElement("div"); b.id = "updbar"; document.body.appendChild(b); }
    b.innerHTML = "";
    var t = document.createElement("span"); t.textContent = "Yeni sürüm " + upd.v + " hazır.";
    var go = document.createElement("button"); go.textContent = "İndir ve kur"; go.onclick = function () { openUrl(upd.url); };
    var x = document.createElement("button"); x.textContent = "×"; x.setAttribute("aria-label", "Kapat"); x.className = "x2"; x.onclick = function () { b.remove(); };
    b.append(t, go, x);
  }

  /* ---------------- arayüz eklemeleri ---------------- */
  function showToast(t) {
    var e = document.getElementById("toast"); if (!e) return;
    e.textContent = t; e.classList.add("on"); clearTimeout(showToast.t);
    showToast.t = setTimeout(function () { e.classList.remove("on"); }, 3200);
  }
  function fillExtra() {
    var box = document.getElementById("native-extra");
    if (!box || box.dataset.done === info.version + (upd ? upd.v : "")) return;
    box.dataset.done = info.version + (upd ? upd.v : "");
    box.innerHTML = '<div class="card"><h2>Uygulama</h2><p class="muted" style="margin:0 0 10px"></p><div class="row"><button class="btn ghost" id="nchk">Güncellemeleri kontrol et</button></div></div>';
    box.querySelector("p").textContent = "Sürüm " + info.version + (upd ? " · yeni sürüm " + upd.v + " hazır" : "") +
      ". Veriler her değişiklikte telefona kaydedilir; ayrıca Belgeler/" + DIR + "/otomatik-yedek.json dosyasına yedeklenir.";
    box.querySelector("#nchk").onclick = function () { checkUpdate(true); };
  }
  var css = document.createElement("style");
  css.textContent =
    "header{padding-top:calc(14px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))!important}" +
    "nav{padding-bottom:var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))}" +
    "body{padding-bottom:calc(84px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))}" +
    "h1{display:flex;align-items:center;gap:8px}h1 img{width:34px;height:34px;background:#fff;border-radius:50%;padding:2px}" +
    "#updbar{position:fixed;left:10px;right:10px;bottom:calc(68px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));z-index:40;background:#ff7a1a;color:#fff;border-radius:12px;padding:8px 8px 8px 14px;display:flex;align-items:center;gap:8px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.25)}" +
    "#updbar span{flex:1}#updbar button{border:0;border-radius:9px;min-height:40px;padding:0 12px;background:#fff;color:#b44a00;font-weight:700}#updbar .x2{background:none;color:#fff;font-size:22px;padding:0 8px}";
  document.head.appendChild(css);

  document.addEventListener("DOMContentLoaded", function () {
    var h = document.querySelector("h1");
    if (h) { h.textContent = ""; var im = document.createElement("img"); im.src = "logo.png"; im.alt = ""; h.append(im, document.createTextNode("Marifet Yurdu Defterler")); }
    document.title = "Marifet Yurdu Defterler";
    new MutationObserver(fillExtra).observe(document.getElementById("main"), { childList: true });
    if (Notif) {
      try {
        Notif.requestPermissions();
        Notif.addListener("localNotificationActionPerformed", function (e) {
          var u = e && e.notification && e.notification.extra && e.notification.extra.url; if (u) openUrl(u);
        });
      } catch (e) {}
    }
    if (AppP) {
      AppP.addListener("pause", function () { persistNow(); backupNow(); });
      AppP.addListener("resume", function () { checkUpdate(false); });
      AppP.addListener("backButton", function () {
        var d = document.getElementById("dlg");
        if (d && d.classList.contains("open")) d.classList.remove("open");
        else if (location.hash && location.hash !== "#ogrenciler") location.hash = "ogrenciler";
        else AppP.exitApp();
      });
    }
    setTimeout(function () { checkUpdate(false); }, 2500);
    setInterval(function () { checkUpdate(false); }, 3 * 60 * 60 * 1000);
  });
})();
