/*
 * Marifet Yurdu Defterler – Android katmanı
 * index.html, Claude'daki sürümle aynı kodu kullanır; bu dosya o kodun beklediği
 * window.claude.use("db") ve use("downloads") arayüzlerini telefonda taklit eder:
 *  - Veriler cihazda (Preferences) saklanır, her değişiklikte otomatik kaydedilir.
 *  - Ayrıca Belgeler/MarifetYurdu/otomatik-yedek.json dosyasına otomatik yedek alınır.
 *  - PDF ve yedek dosyaları Belgeler/MarifetYurdu klasörüne yazılır ve paylaş menüsü açılır.
 *  - GitHub erişim anahtarı girilirse veriler gizli bir GitHub deposuna da otomatik yedeklenir.
 *  - Açılışta ve uygulamaya dönüldüğünde GitHub'daki son sürüm kontrol edilir; yeni sürüm
 *    varsa bildirim gösterilir.
 */
(function () {
  "use strict";
  var REPO = "zakirugurbiter/marifet-yurdu-defterler";
  var KEY = "marifet-db";
  var DIR = "MarifetYurdu";
  window.__LOCAL_LIBS = true;

  var Cap = window.Capacitor;
  var isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  window.__NATIVE = isNative;
  var P = (isNative && Cap.Plugins) || {};
  var Prefs = P.Preferences, FS = P.Filesystem, Share = P.Share, AppP = P.App, Notif = P.LocalNotifications, Browser = P.Browser;

  /* ---------------- kalıcı depo ---------------- */
  var store = { students: {}, izinler: {}, kayitlar: {}, menus: {}, app: {} };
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
      kayitlar: Object.entries(store.kayitlar || {}).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      menus: store.menus, settings: (store.app || {}).settings || null, hatirlat: (store.app || {}).hatirlat || null, savedAt: new Date().toISOString()
    };
    var data = JSON.stringify(out);
    try { await FS.writeFile({ path: DIR + "/otomatik-yedek.json", data: data, directory: "DOCUMENTS", encoding: "utf8", recursive: true }); }
    catch (e) { try { await FS.writeFile({ path: DIR + "/otomatik-yedek.json", data: data, directory: "DATA", encoding: "utf8", recursive: true }); } catch (e2) {} }
  }
  function changed() {
    store.__savedAt = new Date().toISOString();
    ghDirty = true; clearTimeout(ghTimer); ghTimer = setTimeout(function () { ghPush(false); }, 15000);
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

  /* ---------------- GitHub'a otomatik yedek (gizli depo) ---------------- */
  var gh = { repo: "zakirugurbiter/marifet-yurdu-veri", token: "", path: "marifet-veri.json" };
  var ghDirty = false, ghTimer = null, ghBusy = false, ghState = "";
  var b64e = function (t) { return btoa(unescape(encodeURIComponent(t))); };
  function exportData() {
    return {
      students: Object.entries(store.students).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      izinler: Object.entries(store.izinler).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      kayitlar: Object.entries(store.kayitlar || {}).map(function (e) { return Object.assign({ id: e[0] }, e[1]); }),
      menus: store.menus, settings: (store.app || {}).settings || null, hatirlat: (store.app || {}).hatirlat || null, savedAt: store.__savedAt || new Date().toISOString()
    };
  }
  function importData(j) {
    var st = { students: {}, izinler: {}, kayitlar: {}, menus: j.menus || {}, app: {} };
    (j.kayitlar || []).forEach(function (x, i) { var o = Object.assign({}, x); delete o.id; st.kayitlar[x.id || ("k" + i)] = o; });
    (j.students || []).forEach(function (x) { var o = Object.assign({}, x); delete o.id; st.students[x.id] = o; });
    (j.izinler || []).forEach(function (x, i) { var o = Object.assign({}, x); delete o.id; st.izinler[x.id || ("r" + i)] = o; });
    if (j.settings) st.app.settings = j.settings;
    if (j.hatirlat) st.app.hatirlat = j.hatirlat;
    st.__savedAt = j.savedAt || new Date().toISOString();
    store = st;
    persistNow();
    subs.forEach(function (f) { try { f(); } catch (e) {} });
  }
  async function kvGet(k) { try { if (Prefs) { var v = (await Prefs.get({ key: k })).value; if (v != null) return v; } } catch (e) {} try { return localStorage.getItem(k); } catch (e) { return null; } }
  async function kvSet(k, v) { try { if (Prefs) await Prefs.set({ key: k, value: v }); } catch (e) {} try { localStorage.setItem(k, v); } catch (e) {} }
  async function ghLoadCfg() {
    try { var v = await kvGet("gh-config"); if (v) gh = Object.assign(gh, JSON.parse(v)); } catch (e) {}
    var l = await kvGet("gh-state"); if (l) ghState = l;
  }
  async function setState(t) { ghState = t; await kvSet("gh-state", t); var e = document.getElementById("ghs"); if (e) e.textContent = t; }
  function ghUrl() { return "https://api.github.com/repos/" + gh.repo + "/contents/" + gh.path; }
  function ghHead(raw) { return { Authorization: "Bearer " + gh.token, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }; }
  function ghErr(r) {
    if (r.status === 401) return "GitHub anahtarı geçersiz ya da süresi dolmuş.";
    if (r.status === 403 || r.status === 404) return "Depoya erişilemiyor: depo adını ve anahtarın yetkisini kontrol edin.";
    return "GitHub hatası (" + r.status + ").";
  }
  function stamp() { var d = new Date(); return d.toLocaleDateString("tr-TR") + " " + d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }); }
  async function ghRemote() {
    var r = await fetch(ghUrl() + "?t=" + Date.now(), { headers: ghHead(true), cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(ghErr(r));
    return await r.json();
  }
  /* ---- Birleştirme: iki cihaz aynı anda (ya da biri internetsizken) değişiklik yaparsa
     hiçbiri kaybolmasın. Son eşleşilen GitHub hali (base) saklanır; her belge için
     yalnız bu cihazda değişen → bu cihazınki, yalnız GitHub'da değişen → GitHub'dakı,
     ikisinde de değişen → bu cihazınki (en son düzenleyen) alınır. */
  var base = null, baseSha = null;
  function stable(o) { return o === undefined ? "∅" : JSON.stringify(o, function (k, v) { return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).sort().reduce(function (a, x) { a[x] = v[x]; return a; }, {}) : v; }); }
  function toMap(j) {
    var m = {};
    ["students", "izinler", "kayitlar"].forEach(function (c) { (j[c] || []).forEach(function (x) { var o = Object.assign({}, x); delete o.id; m[c + "/" + x.id] = o; }); });
    Object.keys(j.menus || {}).forEach(function (k) { m["menus/" + k] = j.menus[k]; });
    if (j.settings) m["app/settings"] = j.settings;
    if (j.hatirlat) m["app/hatirlat"] = j.hatirlat;
    return m;
  }
  function fromMap(m, savedAt) {
    var j = { students: [], izinler: [], kayitlar: [], menus: {}, settings: null, hatirlat: null, savedAt: savedAt || new Date().toISOString() };
    Object.keys(m).forEach(function (k) {
      var i = k.indexOf("/"), c = k.slice(0, i), id = k.slice(i + 1), v = m[k];
      if (c === "menus") j.menus[id] = v; else if (c === "app") j[id] = v; else if (j[c]) j[c].push(Object.assign({ id: id }, v));
    });
    return j;
  }
  function merge3(b, l, r) {
    var out = {}, keys = {}, n = 0;
    [b, l, r].forEach(function (x) { Object.keys(x).forEach(function (k) { keys[k] = 1; }); });
    Object.keys(keys).forEach(function (k) {
      var sb = stable(b[k]), sl = stable(l[k]), sr = stable(r[k]), v;
      if (sl === sr) v = l[k]; else if (sl === sb) { v = r[k]; n++; } else v = l[k];
      if (v !== undefined) out[k] = v;
    });
    return { map: out, fromRemote: n };
  }
  async function setBase(j, sha) { base = toMap(j); baseSha = sha || null; await kvSet("gh-base", JSON.stringify({ sha: baseSha, data: j })); }
  async function loadBase() { try { var t = await kvGet("gh-base"); if (t) { var o = JSON.parse(t); base = toMap(o.data || {}); baseSha = o.sha || null; } } catch (e) {} }
  async function ghMeta() {
    var r = await fetch(ghUrl() + "?t=" + Date.now(), { headers: ghHead(false), cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(ghErr(r));
    return (await r.json()).sha;
  }
  /* GitHub'daki hal ile bu cihazdakini birleştir; birleşik hali cihaza uygula. Değişti mi döner. */
  async function absorb(remote, sha) {
    var local = exportData(), lm = toMap(local);
    var res = merge3(base || {}, lm, toMap(remote));
    var changedLocal = stable(res.map) !== stable(lm);
    if (changedLocal) importData(fromMap(res.map, new Date().toISOString()));
    await setBase(remote, sha);
    ghDirty = stable(res.map) !== stable(toMap(remote));
    return { changedLocal: changedLocal, n: res.fromRemote };
  }
  function syncWarn(msg) {
    var b = document.getElementById("syncbar");
    if (!msg) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "syncbar"; document.body.appendChild(b); b.onclick = function () { location.hash = "ayarlar"; }; }
    b.textContent = "⚠ " + msg + " (dokunun: Ayarlar)";
  }
  var failCount = 0;
  async function ghPush(manual, overwrite) {
    if (!gh.token || ghBusy) return;
    if (!manual && !ghDirty) return;
    if (!Object.keys(store.students || {}).length) {
      ghDirty = false;
      await setState("Bu cihazda henüz öğrenci yok, GitHub'a bir şey gönderilmedi. Ayarlar → Yedekten geri yükle ile yedek dosyanızı seçin; ardından kendiliğinden GitHub'a yedeklenir.");
      if (manual) showToast("Önce yedek dosyanızı yükleyin");
      return;
    }
    ghBusy = true; clearTimeout(ghTimer);
    try {
      for (var attempt = 0; attempt < 3; attempt++) {
        var sha = await ghMeta();
        if (sha && sha !== baseSha && !overwrite) {
          /* başka cihaz bu arada yedeklemiş: önce onun değişikliklerini al */
          var rem = await ghRemote();
          if (rem && Array.isArray(rem.students)) { var a = await absorb(rem, sha); if (a.n) showToast("Diğer cihazdaki " + a.n + " değişiklik birleştirildi"); }
          if (!ghDirty && !manual) { await setState("Son GitHub yedeği: " + stamp()); failCount = 0; syncWarn(null); return; }
        }
        ghDirty = false;
        var data = exportData();
        var body = { message: "Otomatik yedek " + stamp(), content: b64e(JSON.stringify(data, null, 1)) };
        if (sha) body.sha = sha;
        var put = await fetch(ghUrl(), { method: "PUT", headers: Object.assign({ "Content-Type": "application/json" }, ghHead(false)), body: JSON.stringify(body) });
        if (put.ok) {
          var pj = await put.json(); await setBase(data, pj && pj.content && pj.content.sha);
          await setState("Son GitHub yedeği: " + stamp()); failCount = 0; syncWarn(null);
          if (manual) showToast("GitHub'a yedeklendi"); return;
        }
        if (put.status !== 409 && put.status !== 422) { ghDirty = true; throw new Error(ghErr(put)); }
      }
      ghDirty = true; throw new Error("GitHub'a yazılamadı, birazdan tekrar denenecek.");
    } catch (e) {
      ghDirty = true; failCount++;
      await setState("GitHub yedeği alınamadı: " + (e.message || "bağlantı yok") + " Değişiklikler bu cihazda duruyor; bağlantı gelince kendiliğinden gönderilir.");
      if (/anahtar/.test(e.message || "")) syncWarn("GitHub anahtarının süresi dolmuş ya da geçersiz; yedekleme durdu.");
      else if (failCount >= 3) syncWarn("Bir süredir GitHub'a yedeklenemiyor (internet/Wi-Fi?). Değişiklikler bu cihazda duruyor.");
      if (manual) showToast("GitHub'a yedeklenemedi");
      clearTimeout(ghTimer); ghTimer = setTimeout(function () { ghPush(false); }, 120000);
    } finally { ghBusy = false; }
  }
  async function ghPull(force) {
    if (!gh.token || ghBusy) return false;
    ghBusy = true;
    try {
      var sha = await ghMeta();
      if (!sha) { if (force) showToast("GitHub'da henüz yedek yok"); return false; }
      if (!force && sha === baseSha) return false;
      var j = await ghRemote();
      if (!j || !Array.isArray(j.students)) { if (force) showToast("GitHub'da henüz yedek yok"); return false; }
      var localEmpty = !Object.keys(store.students || {}).length;
      if (force || localEmpty) { importData(j); await setBase(j, sha); ghDirty = false; await setState("GitHub'dan alındı: " + stamp()); return true; }
      var a = await absorb(j, sha);
      await setState("GitHub ile eşlendi: " + stamp());
      if (a.changedLocal) showToast("Başka cihazdaki son değişiklikler alındı");
      if (ghDirty) { clearTimeout(ghTimer); ghTimer = setTimeout(function () { ghPush(false); }, 3000); }
      syncWarn(null);
      return a.changedLocal;
    } catch (e) { await setState("GitHub'a ulaşılamadı: " + (e.message || "bağlantı yok")); if (/anahtar/.test(e.message || "")) syncWarn("GitHub anahtarının süresi dolmuş ya da geçersiz; yedekleme durdu."); return false; }
    finally { ghBusy = false; }
  }
  async function ghHistory() {
    var r = await fetch("https://api.github.com/repos/" + gh.repo + "/commits?path=" + encodeURIComponent(gh.path) + "&per_page=40&t=" + Date.now(), { headers: ghHead(false), cache: "no-store" });
    if (!r.ok) throw new Error(ghErr(r));
    return (await r.json()).map(function (c) { return { sha: c.sha, date: c.commit && c.commit.author && c.commit.author.date, msg: c.commit && c.commit.message }; });
  }
  async function ghAt(sha) {
    var r = await fetch(ghUrl() + "?ref=" + sha + "&t=" + Date.now(), { headers: ghHead(true), cache: "no-store" });
    if (!r.ok) throw new Error(ghErr(r));
    return await r.json();
  }
  function ago(d) {
    var m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
    if (m < 1) return "az önce"; if (m < 60) return m + " dk önce"; var h = Math.round(m / 60); if (h < 24) return h + " saat önce"; return Math.round(h / 24) + " gün önce";
  }
  ready = ready.then(ghLoadCfg).then(loadBase).then(function () { return gh.token ? ghPull(false) : false; });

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
      if (!FS) {
        var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: /\.json$/i.test(o.filename) ? "application/json" : "application/octet-stream" });
        var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = o.filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
        showToast(o.filename + " indirildi");
        return { status: "saved" };
      }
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
  async function webVersion() {
    try { var r = await fetch("version.json", { cache: "no-store" }); if (r.ok) info.version = (await r.json()).version || "?"; } catch (e) {}
    var av = document.getElementById("appv"); if (av) av.textContent = appText();
  }
  function appText() {
    return isNative
      ? "Sürüm " + info.version + (upd ? " · yeni sürüm " + upd.v + " hazır" : "") + ". Veriler telefonda saklanır; ayrıca Belgeler/" + DIR + "/otomatik-yedek.json dosyasına yedeklenir."
      : "Web sürümü " + info.version + ". Bu sayfa her açılışta en güncel sürümü yükler. Veriler bu bilgisayarın tarayıcısında saklanır; GitHub'a bağlanırsanız telefonla aynı verileri kullanırsınız.";
  }
  async function checkUpdate(manual) {
    if (!isNative) { await webVersion(); if (manual) showToast("Web sürümü her açılışta kendiliğinden güncellenir"); return; }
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
    var av = document.getElementById("appv");
    if (av) av.textContent = appText();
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
    if (!box || box.childElementCount) return;
    box.innerHTML =
      '<div class="card"><h2>GitHub\'a otomatik yedek</h2>' +
      '<p class="muted" style="margin:0 0 6px">Her değişiklik bu cihaza hemen, birkaç saniye sonra da GitHub\'daki <b>gizli</b> depoya kaydedilir. Telefonda ve bilgisayarda aynı bilgilerle bağlanınca ikisi de aynı verileri kullanır.</p>' +
      '<label for="ghr">Gizli depo</label><input id="ghr" autocomplete="off" autocapitalize="off" spellcheck="false">' +
      '<label for="ght">GitHub erişim anahtarı (token)</label><input id="ght" type="password" autocomplete="off" placeholder="github_pat_…">' +
      '<div class="row" style="margin-top:10px"><button class="btn" id="ghsave">Kaydet ve bağla</button><button class="btn ghost" id="ghnow">Şimdi yedekle</button><button class="btn ghost" id="ghget">GitHub\'dan geri yükle</button><button class="btn ghost" id="ghhist">Önceki bir hale dön</button></div>' +
      '<p class="muted" id="ghs" style="margin-top:8px"></p><div id="ghc"></div></div>' +
      '<div class="card"><h2>Uygulama</h2><p class="muted" id="appv" style="margin:0 0 10px"></p><div class="row"><button class="btn ghost" id="nchk">Güncellemeleri kontrol et</button></div></div>';
    box.querySelector("#ghr").value = gh.repo;
    box.querySelector("#ght").value = gh.token ? "••••••••" : "";
    box.querySelector("#ghs").textContent = gh.token ? (ghState || "Bağlı.") : "Henüz bağlanmadı.";
    box.querySelector("#appv").textContent = appText();
    if (!isNative) {
      var row = box.querySelector("#nchk").parentNode; box.querySelector("#nchk").remove();
      var apk = document.createElement("a"); apk.className = "btn ghost"; apk.style.cssText = "display:inline-flex;align-items:center;text-decoration:none";
      apk.href = "https://github.com/" + REPO + "/releases/latest"; apk.target = "_blank"; apk.rel = "noopener"; apk.textContent = "Android uygulamasını indir";
      row.appendChild(apk);
      if (installEvt) { var ib = document.createElement("button"); ib.className = "btn"; ib.textContent = "Bilgisayara kur";
        ib.onclick = async function () { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; ib.remove(); };
        row.insertBefore(ib, row.firstChild); }
    }
    var nb = box.querySelector("#nchk"); if (nb) nb.onclick = function () { checkUpdate(true); };
    box.querySelector("#ghsave").onclick = async function () {
      var repo = box.querySelector("#ghr").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/+$/, "");
      var tok = box.querySelector("#ght").value.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { showToast("Depo adı kullanıcı/depo biçiminde olmalı"); return; }
      if (tok && tok !== "••••••••") gh.token = tok;
      if (!gh.token) { showToast("Erişim anahtarını yapıştırın"); return; }
      gh.repo = repo;
      await kvSet("gh-config", JSON.stringify(gh));
      await setState("Bağlanıyor…");
      var t = await fetch("https://api.github.com/repos/" + gh.repo, { headers: ghHead(false), cache: "no-store" });
      if (!t.ok) { await setState(ghErr(t)); return; }
      var info2 = await t.json();
      if (!info2.private) { await setState("Bu depo herkese açık! Öğrenci bilgileri için gizli (private) depo kullanın; bağlantı yapılmadı."); gh.token = ""; await kvSet("gh-config", JSON.stringify(gh)); return; }
      var remote = null; try { remote = await ghRemote(); } catch (e) {}
      var c = box.querySelector("#ghc"); c.innerHTML = "";
      if (remote && Array.isArray(remote.students) && Object.keys(store.students).length) {
        c.innerHTML = '<div class="note" style="margin-top:8px">GitHub\'da ' + remote.students.length + ' öğrencilik bir yedek var. Hangisi kullanılsın?<div class="row" style="margin-top:8px"><button class="btn" id="ghuseR">GitHub\'dakini al</button><button class="btn ghost" id="ghuseL">Telefondakini gönder</button></div></div>';
        c.querySelector("#ghuseR").onclick = async function () { await ghPull(true); await setState("GitHub'dan alındı: " + stamp()); c.innerHTML = ""; showToast("Veriler GitHub'dan alındı"); };
        c.querySelector("#ghuseL").onclick = async function () { c.innerHTML = ""; ghDirty = true; await ghPush(true, true); };
      } else if (remote && Array.isArray(remote.students)) { await ghPull(true); }
      else { await ghPush(true); }
    };
    box.querySelector("#ghnow").onclick = function () { if (!gh.token) { showToast("Önce bağlanın"); return; } ghPush(true); };
    box.querySelector("#ghhist").onclick = async function () {
      if (!gh.token) { showToast("Önce bağlanın"); return; }
      var c = box.querySelector("#ghc"); c.innerHTML = '<p class="muted">GitHub geçmişi yükleniyor…</p>';
      try {
        if (ghDirty) await ghPush(true);
        var list = await ghHistory();
        if (!list.length) { c.innerHTML = '<p class="muted">GitHub\'da henüz geçmiş yok.</p>'; return; }
        c.innerHTML = '<div class="note" style="margin-top:8px"><b>Hangi ana dönülsün?</b> Her satır bir otomatik yedek. Seçtiğiniz andaki veriler geri yüklenir; şimdiki hali de geçmişte kalır, isterseniz ona da dönebilirsiniz.<div id="ghlist" style="margin-top:8px;max-height:320px;overflow:auto"></div><div class="row" style="margin-top:8px"><button class="btn ghost" id="ghcl">Kapat</button></div></div>';
        var L = c.querySelector("#ghlist");
        list.forEach(function (it, i) {
          var row = document.createElement("div"); row.className = "izr";
          var t = document.createElement("span"); var d = new Date(it.date);
          t.textContent = d.toLocaleDateString("tr-TR") + " " + d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) + " · " + ago(it.date) + (i === 0 ? " (şimdiki)" : "");
          var b = document.createElement("button"); b.className = "btn ghost"; b.textContent = i === 0 ? "Şimdiki" : "Bu hale dön"; b.disabled = i === 0;
          b.onclick = async function () {
            b.disabled = true; b.textContent = "Yükleniyor…";
            try {
              var j = await ghAt(it.sha);
              if (!j || !Array.isArray(j.students)) throw new Error("Bu yedek okunamadı.");
              j.savedAt = new Date().toISOString(); importData(j); ghDirty = true; await ghPush(true, true);
              if (window.__clearUndo) window.__clearUndo();
              c.innerHTML = ""; showToast(d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) + " haline dönüldü");
            } catch (e) { b.disabled = false; b.textContent = "Bu hale dön"; showToast(e.message || "Geri yüklenemedi"); }
          };
          row.append(t, b); L.appendChild(row);
        });
        c.querySelector("#ghcl").onclick = function () { c.innerHTML = ""; };
      } catch (e) { c.innerHTML = ""; await setState(e.message || "GitHub geçmişi alınamadı."); showToast("GitHub geçmişi alınamadı"); }
    };
    box.querySelector("#ghget").onclick = async function () {
      if (!gh.token) { showToast("Önce bağlanın"); return; }
      var c = box.querySelector("#ghc");
      c.innerHTML = '<div class="note" style="margin-top:8px">Telefondaki veriler GitHub\'daki son yedekle değiştirilecek.<div class="row" style="margin-top:8px"><button class="btn red" id="ghyes">Değiştir</button><button class="btn ghost" id="ghno">Vazgeç</button></div></div>';
      c.querySelector("#ghno").onclick = function () { c.innerHTML = ""; };
      c.querySelector("#ghyes").onclick = async function () { c.innerHTML = ""; if (await ghPull(true)) showToast("GitHub'daki yedek yüklendi"); };
    };
  }
  var css = document.createElement("style");
  css.textContent =
    "header{padding-top:calc(14px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))!important}" +
    "nav{padding-bottom:var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))}" +
    "body{padding-bottom:calc(84px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))}" +
    "h1{display:flex;align-items:center;gap:8px}h1 img{width:34px;height:34px;background:#fff;border-radius:50%;padding:2px}" +
    "#syncbar{position:fixed;left:10px;right:10px;top:calc(8px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)));z-index:41;background:#c62828;color:#fff;border-radius:12px;padding:10px 14px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer}" +
    "#updbar{position:fixed;left:10px;right:10px;bottom:calc(68px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));z-index:40;background:#ff7a1a;color:#fff;border-radius:12px;padding:8px 8px 8px 14px;display:flex;align-items:center;gap:8px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.25)}" +
    "#updbar span{flex:1}#updbar button{border:0;border-radius:9px;min-height:40px;padding:0 12px;background:#fff;color:#b44a00;font-weight:700}#updbar .x2{background:none;color:#fff;font-size:22px;padding:0 8px}";
  document.head.appendChild(css);

  var installEvt = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); installEvt = e;
    var box = document.getElementById("native-extra"); if (box) { box.innerHTML = ""; fillExtra(); }
  });
  if (!isNative && "serviceWorker" in navigator && location.protocol === "https:") {
    window.addEventListener("load", function () { navigator.serviceWorker.register("sw.js").catch(function () {}); });
  }


  /* ---------------- hatırlatma bildirimleri (Android) ----------------
     Önümüzdeki 12 ayın hatırlatmaları tek tek kurulur; "Yaptım" denen ayın kalanları atlanır.
     Uygulama her açıldığında ve hatırlatmalar değiştiğinde yeniden kurulur. */
  var remTimer = null, remLast = null;
  function p2(n) { return String(n).padStart(2, "0"); }
  window.__schedRem = function (H) {
    remLast = H || remLast; if (!Notif || !remLast) return;
    clearTimeout(remTimer);
    remTimer = setTimeout(async function () {
      try {
        var H = remLast, now = new Date(), out = [];
        var pend = await Notif.getPending();
        var old = (pend.notifications || []).filter(function (n) { return n.id >= 5000 && n.id < 6000; }).map(function (n) { return { id: n.id }; });
        if (old.length) await Notif.cancel({ notifications: old });
        (H.list || []).forEach(function (r) {
          if (!r.aktif || !r.metin) return;
          var hm = String(r.saat || "09:00").split(":"), days = r.gun === "her" ? 60 : 12;
          for (var i = 0; i < days; i++) {
            var y, m, d;
            if (r.gun === "her") { var t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i); y = t.getFullYear(); m = t.getMonth() + 1; d = t.getDate(); }
            else { var t2 = new Date(now.getFullYear(), now.getMonth() + i, 1); y = t2.getFullYear(); m = t2.getMonth() + 1; var last = new Date(y, m, 0).getDate(); d = r.gun === "son" ? last : Math.min(+r.gun || 1, last); }
            var at = new Date(y, m - 1, d, +hm[0] || 0, +hm[1] || 0);
            if (at <= now) continue;
            var key = r.gun === "her" ? y + "-" + p2(m) + "-" + p2(d) : y + "-" + p2(m);
            if (((H.done || {})[key] || []).indexOf(r.metin) >= 0) continue;
            out.push({ at: at, body: r.metin });
          }
        });
        out.sort(function (a, b) { return a.at - b.at; });
        out = out.slice(0, 200).map(function (x, i) {
          return { id: 5000 + i, title: "Marifet Yurdu Defterler", body: x.body, schedule: { at: x.at, allowWhileIdle: true }, smallIcon: "ic_stat_notify", extra: { hat: 1 } };
        });
        if (out.length) await Notif.schedule({ notifications: out });
      } catch (e) { console.warn("hatırlatma kurulamadı", e); }
    }, 800);
  };
  document.addEventListener("DOMContentLoaded", function () {
    var h = document.querySelector("h1");
    if (h) { h.textContent = ""; var im = document.createElement("img"); im.src = "logo.png"; im.alt = ""; h.append(im, document.createTextNode("Marifet Yurdu Defterler")); }
    document.title = "Marifet Yurdu Defterler";
    new MutationObserver(fillExtra).observe(document.getElementById("main"), { childList: true });
    fillExtra();
    if (Notif) {
      try {
        Notif.requestPermissions();
        Notif.addListener("localNotificationActionPerformed", function (e) {
          var u = e && e.notification && e.notification.extra && e.notification.extra.url; if (u) openUrl(u); if (e && e.notification && e.notification.extra && e.notification.extra.hat) setTimeout(function () { window.__openBell && window.__openBell(); }, 600);
        });
      } catch (e) {}
    }
    if (AppP) {
      AppP.addListener("pause", function () { persistNow(); backupNow(); ghPush(false); });
      AppP.addListener("resume", function () { window.__schedRem(null); checkUpdate(false); ghPull(false).then(function () { if (ghDirty) ghPush(false); }); });
      AppP.addListener("backButton", function () {
        var d = document.getElementById("dlg");
        if (d && d.classList.contains("open")) d.classList.remove("open");
        else if (location.hash && location.hash !== "#ogrenciler") location.hash = "ogrenciler";
        else AppP.exitApp();
      });
    }
    if (!isNative) {
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") { ghPull(false).then(function () { if (ghDirty) ghPush(false); }); }
        else { persistNow(); ghPush(false); }
      });
    }
    setTimeout(function () { checkUpdate(false); }, 2500);
    setInterval(function () { checkUpdate(false); }, 3 * 60 * 60 * 1000);
  });
})();
