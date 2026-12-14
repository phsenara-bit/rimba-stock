/**
 * Tes ROUTER Mirim: pintu masuk doGet/doPost untuk action=askai.
 *
 * Kenapa tes ini ada: dulu akses Mirim dibuka di handler (`_aiIsAllowed_`) tapi
 * masih ada GATE KEDUA di router (`_g2IsPrivileged`) sehingga staff yang SUDAH
 * login tetap ditolak dengan pesan "Mirim khusus untuk akun admin". Bug ini
 * tidak tertangkap tes handler karena tes handler memanggil handleAskAI_
 * langsung, melewati router.
 *
 * Jalankan: cd security-tools && node test_ai_router.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const CODE = fs.readFileSync(path.join(__dirname, "..", "Code.gs"), "utf8");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra === undefined ? "" : "  → " + String(extra).slice(0, 160))); }
}

const SESSION_PREFIX = "sess_v4_";

function boot() {
  const props = { AI_KEY: "test-key", AI_PROVIDER: "gemini" };
  const cache = {};
  const sandbox = {
    console: { log: () => {}, error: () => {}, warn: () => {} },
    JSON, Math, Date, String, Number, Array, Object, RegExp, Boolean,
    parseInt, parseFloat, isNaN, Error,
    Utilities: {
      formatDate: (d, tz, fmt) => {
        if (fmt === "yyyy-MM-dd HH:mm:ss") return "2026-12-13 10:00:00";
        if (fmt === "yyyy-MM-dd") return "2026-12-13";
        if (fmt === "yyyy") return "2026";
        if (fmt === "MM") return "12";
        if (fmt === "dd") return "13";
        return "";
      },
      getUuid: () => "uuid-test",
      computeDigest: () => [1, 2, 3],
      DigestAlgorithm: { SHA_256: "SHA_256" },
      base64Encode: (s) => String(s),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = v; },
        deleteProperty: (k) => { delete props[k]; },
        getProperties: () => Object.assign({}, props),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cache ? cache[k] : null),
        put: (k, v) => { cache[k] = v; },
        remove: (k) => { delete cache[k]; },
      }),
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (s) => ({ _c: s, getContent: () => s, setMimeType() { return this; } }),
    },
    UrlFetchApp: { fetch: () => { throw new Error("tidak diharapkan"); } },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [] }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => "Asia/Jakarta" },
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(CODE, ctx, { filename: "Code.gs" });

  // Sesi selalu dianggap versi terbaru (tidak ada perubahan akun di tes).
  vm.runInContext("_g2UserRev = function(){ return 0; };", ctx);
  // Jangan panggil provider AI sungguhan.
  vm.runInContext("_aiCall_ = function(p){ return 'jawaban-tes'; };", ctx);
  // Fakta distub: tes ini menguji ROUTER (akses), bukan pembacaan sheet.
  vm.runInContext(
    "_aiFacts_ = function(q, t, c){ return { sheetName:'Nov 2026', mode:'item', topic:'stok', " +
    "matchedItems:1, period:'November 2026', isCurrent:true, today:'13 Desember 2026', " +
    "text:'FAKTA TES', note:'' }; };", ctx);

  const putSession = (token, user) => {
    cache[SESSION_PREFIX + token] = JSON.stringify(Object.assign({ rev: 0 }, user));
  };
  return { ctx, cache, putSession, props };
}

const post = (ctx, body) => {
  const out = vm.runInContext("doPost", ctx)({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.getContent());
};

const STAFF = { username: "dedi", name: "Dedi", role: "staff", divisions: ["KITCHEN"] };
const ADMIN = { username: "ragil", name: "Ragil", role: "admin", divisions: ["KITCHEN", "BAR"] };

console.log("\n=== Router askai: staff yang sudah login ===");
{
  const { ctx, putSession } = boot();
  putSession("tok-staff", STAFF);
  const res = post(ctx, { action: "askai", q: "cara input stok?", authToken: "tok-staff" });
  ok("staff TIDAK ditolak router (success)", res.success === true, JSON.stringify(res).slice(0, 200));
  ok("bukan pesan 'khusus admin'", !/khusus untuk akun admin|khusus admin/i.test(JSON.stringify(res)), JSON.stringify(res).slice(0, 160));
  ok("jawaban AI terkirim", res.answer === "jawaban-tes", res.answer);
}

console.log("\n=== Router askai: admin tetap jalan ===");
{
  const { ctx, putSession } = boot();
  putSession("tok-admin", ADMIN);
  const res = post(ctx, { action: "askai", q: "stok ayam?", authToken: "tok-admin" });
  ok("admin boleh", res.success === true, JSON.stringify(res).slice(0, 160));
}

console.log("\n=== Router askai: tanpa sesi tetap ditolak ===");
{
  const { ctx } = boot();
  const res = post(ctx, { action: "askai", q: "cara input stok?", authToken: "tok-palsu" });
  ok("token tidak dikenal → ditolak", res.success === false, JSON.stringify(res).slice(0, 160));
  ok("kode UNAUTHORIZED", res.code === "UNAUTHORIZED", res.code);
}

console.log("\n=== Router doGet askai (jalur lama) ===");
{
  const { ctx, putSession } = boot();
  putSession("tok-staff-g", STAFF);
  const out = vm.runInContext("doGet", ctx)({ parameter: { action: "askai", q: "cara bikin PO?", authToken: "tok-staff-g" } });
  const res = JSON.parse(out.getContent());
  ok("staff lewat doGet juga boleh", res.success === true, JSON.stringify(res).slice(0, 200));
}

console.log("\n=== Tidak ada gate admin tersisa di router ===");
{
  const askaiRoutes = CODE.split('action === "askai"').slice(1).map(s => s.slice(0, 260));
  ok("ada 2 route askai (doGet + doPost)", askaiRoutes.length === 2, askaiRoutes.length);
  ok("tidak ada cek _g2IsPrivileged di route askai",
    askaiRoutes.every(s => s.indexOf("_g2IsPrivileged") === -1), askaiRoutes.map(s => s.slice(0, 120)));
  ok("tidak ada pesan 'Mirim khusus untuk akun admin' di Code.gs",
    CODE.indexOf("Mirim khusus untuk akun admin") === -1);
}

console.log("\n" + (fail ? "ADA YANG GAGAL" : "SEMUA LULUS") + ": " + pass + " lulus, " + fail + " gagal");
process.exit(fail ? 1 : 0);
