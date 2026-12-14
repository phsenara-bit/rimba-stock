/**
 * Tes topik PO Mirim AI: pertanyaan PO dirutekan ke fakta PO (baca PO_APP
 * via _poList_), pertanyaan stok tidak ikut terjebak. Spec 12 Des 2026
 * ("buka akses Mirim ke PO biar bisa baca").
 *
 * Jalankan: cd security-tools && node test_ai_po.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const CODE = fs.readFileSync(path.join(__dirname, "..", "Code.gs"), "utf8");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ok  " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? "  → " + String(extra).slice(0, 120) : "")); }
}

function boot() {
  const props = {}, cache = {};
  const sandbox = {
    console: { log: () => {}, error: () => {}, warn: () => {} },
    JSON, Math, Date, String, Number, Array, Object, RegExp,
    parseInt, parseFloat, isNaN, Error,
    Utilities: {
      formatDate: (d, tz, fmt) => {
        if (fmt === "yyyyMMdd") return "20261212";
        if (fmt === "yyyy") return "2026";
        if (fmt === "MM") return "12";
        if (fmt === "dd") return "12";
        return "";
      }
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = v; },
      deleteProperty: (k) => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    ContentService: { MimeType: { JSON: "application/json" }, createTextOutput: (s) => ({ _c: s, getContent: () => s, setMimeType() { return this; } }) },
    UrlFetchApp: { fetch: () => { throw new Error("UrlFetchApp tidak diharapkan dipanggil di test ini"); } },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({}) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(CODE, ctx, { filename: "Code.gs" });
  props.AI_KEY = "test-key";
  props.AI_PROVIDER = "gemini";
  return ctx;
}

// Bentuk data sama seperti return _poList_ (3 PO, status berbeda).
const FAKE_POS = [
  { poId: "PO-20261212-01", date: "2026-12-12", division: "KITCHEN", requester: "Dedi", status: "PENDING",
    lines: [{ row: 2, item: "Ayam Utuh", qty: 5, qtyApproved: 0, unit: "EKOR", status: "PENDING", supplier: "" }] },
  { poId: "PO-20261211-02", date: "2026-12-11", division: "BAR", requester: "Onad", status: "APPROVED",
    lines: [{ row: 3, item: "Sirup Marjan", qty: 2, qtyApproved: 2, unit: "BOTOL", status: "APPROVED", supplier: "SANTI ANGKOW" }] },
  { poId: "PO-20261210-03", date: "2026-12-10", division: "KITCHEN", requester: "Dedi", status: "SENT",
    lines: [{ row: 4, item: "Cabai Rawit", qty: 1, qtyApproved: 1, unit: "KG", status: "SENT", supplier: "Pasar BSD" }] }
];
const STUB_LISTPO = "_poList_ = function(){ return { success:true, pos: " + JSON.stringify(FAKE_POS) +
  ", counts:{pending:1,approved:1,sent:1}, suppliers:[], settings:{} }; };";

console.log("\n=== Deteksi pertanyaan PO ===");
{
  const ctx = boot();
  const isPo = vm.runInContext("_aiIsPoQuestion_", ctx);
  ok("'PO mana yang belum dikirim?' → PO", isPo("PO mana yang belum dikirim?") === true);
  ok("'PO-20261212-01 gimana?' → PO", isPo("PO-20261212-01 gimana?") === true);
  ok("'ada pesanan masuk?' → PO", isPo("ada pesanan masuk?") === true);
  ok("'purchase order status?' → PO", isPo("purchase order status gimana?") === true);
  ok("'stok ayam berapa?' → bukan PO", isPo("stok ayam berapa?") === false);
  ok("'kenapa ayam kampung minus?' → bukan PO", isPo("kenapa ayam kampung minus?") === false);
  ok("'berapa nilai aset bulan ini?' → bukan PO", isPo("berapa nilai aset bulan ini?") === false);
  ok("'barang apa yang kritis?' → bukan PO", isPo("barang apa yang kritis?") === false);
}

console.log("\n=== Fakta PO ===");
{
  const ctx = boot();
  vm.runInContext(STUB_LISTPO, ctx);
  const facts = vm.runInContext("_aiFacts_", ctx)("ada PO yang perlu disetujui?");
  ok("mode = po", facts.mode === "po", facts.mode);
  ok("topic = Purchase Order", facts.topic === "Purchase Order", facts.topic);
  ok("teks memuat PO-20261212-01", facts.text.indexOf("PO-20261212-01") !== -1);
  ok("teks memuat ringkasan status", facts.text.indexOf("menunggu persetujuan") !== -1);
  ok("teks memuat pemohon", facts.text.indexOf("Dedi") !== -1);
  ok("teks memuat supplier", facts.text.indexOf("SANTI ANGKOW") !== -1);
  ok("matchedItems = jumlah PO", facts.matchedItems === 3, facts.matchedItems);
  ok("period kosong (bukan periode stok)", !facts.period);
  ok("today terisi", !!facts.today);
}

console.log("\n=== PO kosong ===");
{
  const ctx = boot();
  vm.runInContext("_poList_ = function(){ return { success:true, pos:[], counts:{pending:0,approved:0,sent:0}, suppliers:[], settings:{} }; };", ctx);
  const facts = vm.runInContext("_aiFacts_", ctx)("ada PO apa?");
  ok("mode tetap po", facts.mode === "po");
  ok("teks bilang belum ada PO", facts.text.indexOf("Belum ada PO") !== -1, facts.text.slice(0, 80));
}

console.log("\n=== PO \"saya\" = milik akun yang login (spec 13 Des) ===");
{
  // Staff Dedi bertanya "PO saya" → hanya PO atas namanya, bukan PO Onad.
  const ctx = boot();
  vm.runInContext(STUB_LISTPO, ctx);
  const facts = vm.runInContext("_aiFacts_", ctx)("PO saya ada ga?", null,
    { user: { username: "dedi", name: "Dedi", role: "staff", divisions: ["KITCHEN"] } });
  ok("mode = po", facts.mode === "po", facts.mode);
  ok("ada blok PO MILIK PENANYA", facts.text.indexOf("PO MILIK PENANYA (pemohon = Dedi)") !== -1, facts.text.slice(0, 120));
  const mineBlock = facts.text.split("PO MILIK PENANYA")[1].split("KETERANGAN STATUS")[0];
  ok("PO milik Dedi masuk (PO-20261212-01)", mineBlock.indexOf("PO-20261212-01") !== -1, mineBlock);
  ok("PO milik Dedi masuk (PO-20261210-03)", mineBlock.indexOf("PO-20261210-03") !== -1, mineBlock);
  ok("PO milik Onad TIDAK masuk blok milik penanya", mineBlock.indexOf("PO-20261211-02") === -1, mineBlock);
  ok("note menyuruh jawab dari blok milik penanya", /PO MILIK PENANYA/.test(facts.note) && /Dedi/.test(facts.note), facts.note);
}
{
  // Staff Onad → hanya PO-20261211-02.
  const ctx = boot();
  vm.runInContext(STUB_LISTPO, ctx);
  const facts = vm.runInContext("_aiFacts_", ctx)("PO punya saya apa aja?", null,
    { user: { username: "onad", name: "Onad", role: "staff", divisions: ["BAR"] } });
  const mineBlock = facts.text.split("PO MILIK PENANYA")[1].split("KETERANGAN STATUS")[0];
  ok("Onad melihat PO-20261211-02 sebagai miliknya", mineBlock.indexOf("PO-20261211-02") !== -1, mineBlock);
  ok("Onad tidak melihat PO Dedi sebagai miliknya", mineBlock.indexOf("PO-20261212-01") === -1, mineBlock);
}
{
  // Staff tanpa PO → jujur bilang tidak ada.
  const ctx = boot();
  vm.runInContext(STUB_LISTPO, ctx);
  const facts = vm.runInContext("_aiFacts_", ctx)("PO saya ada ga?", null,
    { user: { username: "rina", name: "Rina", role: "staff", divisions: ["KITCHEN"] } });
  ok("staff tanpa PO → TIDAK ADA PO atas namanya", /TIDAK ADA PO atas nama Rina/.test(facts.text), facts.text.slice(0, 160));
}
{
  // Staff tidak boleh melihat supplier (sama seperti aplikasi).
  const ctx = boot();
  vm.runInContext(STUB_LISTPO, ctx);
  const factsStaff = vm.runInContext("_aiFacts_", ctx)("ada PO apa?", null,
    { user: { username: "dedi", name: "Dedi", role: "staff", divisions: ["KITCHEN"] } });
  ok("staff tidak melihat nama supplier di fakta PO", factsStaff.text.indexOf("SANTI ANGKOW") === -1, factsStaff.text.slice(0, 200));

  const ctx2 = boot();
  vm.runInContext(STUB_LISTPO, ctx2);
  const factsAdmin = vm.runInContext("_aiFacts_", ctx2)("ada PO apa?", null,
    { user: { username: "ragil", name: "Ragil", role: "admin", divisions: ["KITCHEN", "BAR"] } });
  ok("admin tetap melihat supplier", factsAdmin.text.indexOf("SANTI ANGKOW") !== -1);
}
{
  // _poList_ harus menerima identitas asli penanya (bukan hardcode admin).
  const ctx = boot();
  let seen = null;
  vm.runInContext("_poList_ = function(ss, body, user){ __seen = user; return { success:true, pos: [], counts:{}, suppliers:[], settings:{} }; };", ctx);
  vm.runInContext("var __seen = null;", ctx);
  vm.runInContext("_aiFacts_", ctx)("PO saya?", null,
    { user: { username: "dedi", name: "Dedi", role: "staff", divisions: ["KITCHEN"] } });
  seen = vm.runInContext("__seen", ctx);
  ok("_poList_ dipanggil dengan role staff", seen && seen.role === "staff", JSON.stringify(seen));
  ok("_poList_ dipanggil dengan divisi penanya", seen && Array.isArray(seen.divisions) && seen.divisions[0] === "KITCHEN", JSON.stringify(seen));
}

console.log("\n" + (fail ? "ADA YANG GAGAL" : "SEMUA LULUS") + ": " + pass + " lulus, " + fail + " gagal");
process.exit(fail ? 1 : 0);
