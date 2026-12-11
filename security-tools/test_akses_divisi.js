/**
 * Tes batas divisi di RIWAYAT: staf Kitchen tidak boleh melihat transaksi Bar.
 *
 * Kenapa ada: filter divisi hanya dipasang di layar (badge), bukan di data.
 * Akibatnya semua orang melihat riwayat semua divisi walaupun aplikasi
 * menampilkan badge divisi masing-masing.
 *
 * Jalankan: cd security-tools && npm install && node test_akses_divisi.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra === undefined ? "" : "  → " + JSON.stringify(extra))); }
}
const ymd = d => d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
const TODAY = ymd(new Date());

const TXNS = [
  { id: "T-KIT", itemId: 1, itemName: "Beras", type: "OUT", qty: 1, unit: "Kg", date: TODAY, time: "08:00:00", staff: "Rina", division: "KITCHEN", notes: "-" },
  { id: "T-BAR", itemId: 2, itemName: "Susu", type: "OUT", qty: 2, unit: "Liter", date: TODAY, time: "08:10:00", staff: "Doni", division: "BAR", notes: "-" },
  { id: "T-PAS", itemId: 3, itemName: "Tepung", type: "IN", qty: 5, unit: "Kg", date: TODAY, time: "08:20:00", staff: "Sari", division: "PASTRY", notes: "-" },
];

function boot(session) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push("jsdomError: " + (e && e.message)));
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = new JSDOM(html, {
    url: "https://rimbastock.local/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      window.fetch = async (url, init) => {
        let body = {};
        try { body = JSON.parse((init && init.body) || "{}"); } catch (e) {}
        const payload = body.action === "pocount"
          ? { success: true, pending: 0, approved: 0, sent: 0 }
          : { success: true, transactions: [], data: [], items: [], users: [], pos: [], suppliers: [], settings: {} };
        return { ok: true, status: 200, json: async () => payload, text: async () => "" };
      };
      window.alert = () => {};
      window.localStorage.setItem("rimba_alam_transactions_v8", JSON.stringify(TXNS));
      window.localStorage.setItem("rimba_alam_gas_url_v4", "https://gas.local/exec");
      window.localStorage.setItem("rimba_alam_items_v8", JSON.stringify([
        { id: 1, name: "Beras", division: "KITCHEN", unit: "Kg", stock: 10, price: 15000 },
        { id: 2, name: "Susu", division: "BAR", unit: "Liter", stock: 5, price: 20000 },
        { id: 3, name: "Tepung", division: "PASTRY", unit: "Kg", stock: 4, price: 12000 },
      ]));
      window.sessionStorage.setItem("rimba_alam_session", JSON.stringify(session));
    },
  });
  dom.window.addEventListener("error", ev => errors.push("window.error: " + ev.message));
  return { window: dom.window, errors };
}

const rows = w => {
  const el = w.document.getElementById("historyList");
  return el ? el.querySelectorAll(".txn-row").length : -1;
};
const text = w => {
  const el = w.document.getElementById("historyList");
  return el ? el.textContent : "";
};

console.log("\n=== Staf KITCHEN ===");
{
  const { window, errors } = boot({
    username: "rina", name: "Rina", role: "staff", division: "KITCHEN",
    divisions: ["KITCHEN"], loginAt: new Date().toISOString(),
  });
  window.App.navigateTo("history");
  window.App.setHistoryDatePreset("ALL");
  ok("hanya transaksi Kitchen yang tampil", rows(window) === 1, rows(window));
  ok("transaksi Bar tidak ikut", text(window).indexOf("Susu") === -1);
  ok("transaksi Pastry tidak ikut", text(window).indexOf("Tepung") === -1);
  ok("tidak ada error konsol", errors.length === 0, errors);
}

console.log("\n=== Staf BAR ===");
{
  const { window, errors } = boot({
    username: "doni", name: "Doni", role: "staff", division: "BAR",
    divisions: ["BAR"], loginAt: new Date().toISOString(),
  });
  window.App.navigateTo("history");
  window.App.setHistoryDatePreset("ALL");
  ok("hanya transaksi Bar yang tampil", rows(window) === 1, rows(window));
  ok("transaksi Kitchen tidak ikut", text(window).indexOf("Beras") === -1);
  ok("tidak ada error konsol", errors.length === 0, errors);
}

console.log("\n=== Admin ===");
{
  const { window, errors } = boot({
    username: "ragil", name: "Ragil", role: "admin", division: "ADMIN",
    divisions: ["KITCHEN", "BAR", "PASTRY", "LAINNYA"], loginAt: new Date().toISOString(),
  });
  window.App.navigateTo("history");
  window.App.setHistoryDatePreset("ALL");
  ok("admin melihat semua divisi", rows(window) === 3, rows(window));
  ok("tidak ada error konsol", errors.length === 0, errors);
}

console.log("\n" + (fail ? "ADA YANG GAGAL" : "SEMUA LULUS") + ": " + pass + " lulus, " + fail + " gagal");
process.exit(fail ? 1 : 0);