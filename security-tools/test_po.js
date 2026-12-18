// Harness uji logika PO dengan mock Google Apps Script (in-memory sheet).
const fs = require("fs");

// Statistik pembacaan: dipakai tes performa (berapa kali sheet dibaca).
const READS = {};

function makeSheet(name, rows) {
  const data = rows ? rows.map(r => r.slice()) : [];
  const sheet = {
    name,
    data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow(r) { data.push(r.slice()); },
    setFrozenRows() { return sheet; },
    getRange(row, col, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const rng = {
        getValues() {
          READS[name] = (READS[name] || 0) + 1;
          const out = [];
          for (let r = 0; r < nr; r++) {
            const line = [];
            for (let c = 0; c < nc; c++) {
              line.push((data[row - 1 + r] || [])[col - 1 + c] !== undefined ? data[row - 1 + r][col - 1 + c] : "");
            }
            out.push(line);
          }
          return out;
        },
        setValues(vals) {
          for (let r = 0; r < vals.length; r++) {
            while (data.length < row + r) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              data[row - 1 + r][col - 1 + c] = vals[r][c];
            }
          }
          return rng;
        },
        setValue(v) { return rng.setValues([[v]]); },
        getValue() { return rng.getValues()[0][0]; },
        getFormula() { return ""; },
        setFormula() { return rng; },
        setFontWeight() { return rng; },
        setBackground() { return rng; },
        setFontColor() { return rng; },
        setHorizontalAlignment() { return rng; },
        setWrap() { return rng; },
        setNumberFormat() { return rng; },
        setFontSize() { return rng; },
        setFontFamily() { return rng; }
      };
      return rng;
    }
  };
  return sheet;
}

// Baris 4 = header; kolom 30/31 dipakai untuk uji refresh summary (JUMLAH IN / STOK AKHIR).
const SUM_IN = 29;    // 0-based index kolom 30
const SUM_STOCK = 30; // 0-based index kolom 31
function sumRow(name, stock, price) {
  const r = [name, stock, "", price];
  r[SUM_IN] = 0;
  r[SUM_STOCK] = 0;
  return r;
}
const headerRow = ["", "", "", ""];
headerRow[SUM_IN] = "JUMLAH IN";
headerRow[SUM_STOCK] = "STOK AKHIR";

const monthly = makeSheet("Des 2026", [
  ["", "", "", ""],
  ["", "", "", ""],
  ["", "", "", ""],
  headerRow,                       // baris 4 = header (sesuai sheet asli)
  sumRow("Cabai Rawit", 10, 25000),
  sumRow("Bawang Merah", 5, 30000),
  sumRow("Tomat", 0, 12000)
]);

const sheets = [];
const ss = {
  getSheetByName(n) { return sheets.find(s => s.getName() === n) || null; },
  insertSheet(n) { const s = makeSheet(n, []); sheets.push(s); return s; },
  getSheets() { return sheets.concat([monthly]); }
};

global.SpreadsheetApp = { getActiveSpreadsheet: () => ss };
global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };

// CacheService tiruan (Map) — menguji jalur cache listpo/pocount/meta
const _cacheStore = new Map();
global.CacheService = {
  getScriptCache: () => ({
    get: k => (_cacheStore.has(k) ? _cacheStore.get(k) : null),
    put: (k, v) => { _cacheStore.set(k, v); },
    remove: k => { _cacheStore.delete(k); },
  }),
};
global.ContentService = { MimeType: { JSON: "json" }, createTextOutput: t => ({ setMimeType: () => t }) };
global.Utilities = {
  formatDate(d, tz, fmt) {
    const p = n => String(n).padStart(2, "0");
    const y = d.getFullYear(), m = p(d.getMonth() + 1), dd = p(d.getDate());
    const hh = p(d.getHours()), mi = p(d.getMinutes()), se = p(d.getSeconds());
    if (fmt === "yyyyMMdd") return "" + y + m + dd;
    if (fmt === "yyyy-MM-dd") return y + "-" + m + "-" + dd;
    return y + "-" + m + "-" + dd + " " + hh + ":" + mi + ":" + se;
  }
};

function toTitleCase(s) {
  return String(s || "").toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
}
function createJsonResponse(d) { return d; }
function _g2IsPrivileged(role) { return role === "admin" || role === "superadmin" || role === "owner"; }
function getOrCreateMonthlySheet() { return monthly; }
function updateMonthlyMatrixCell(ss, data) {
  const day = parseInt(data.date.split("-")[2], 10);
  const col = data.type === "OUT" || data.type === "SPOIL" ? 2 * day + 4 : 2 * day + 3;
  const name = String(data.itemName).toLowerCase();
  for (let i = 3; i < monthly.data.length; i++) {
    if (String(monthly.data[i][0]).toLowerCase() === name) {
      const cur = parseFloat(monthly.data[i][col - 1]) || 0;
      monthly.data[i][col - 1] = cur + data.qty;
      return;
    }
  }
  throw new Error("item not found in monthly: " + data.itemName);
}

const path = require("path");
const poCode = fs.readFileSync(path.join(__dirname, "..", "build", "po-section.gs"), "utf8");
global.SHEET_LOG_NAME = "MUTASI_APP";
eval(poCode);

const staff = { username: "chef", name: "Chef Rina", role: "staff", divisions: ["KITCHEN", "LAINNYA"] };
const admin = { username: "ragil", name: "Ragil", role: "admin", divisions: ["KITCHEN", "BAR", "PASTRY", "LAINNYA"] };

function todayIso() {
  const p = n => String(n).padStart(2, "0");
  const d = new Date();
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

function assert(cond, msg) {
  if (!cond) { console.error("GAGAL: " + msg); process.exitCode = 1; }
  else console.log("ok   " + msg);
}

// 1. staff bikin PO 2 barang
let r = _poCreate_(ss, {
  items: [
    { name: "cabai rawit", qty: 2, unit: "kg", division: "KITCHEN" },
    { name: "bawang merah", qty: "3", unit: "kg", division: "KITCHEN" }
  ],
  requestedDate: "2026-12-11",
  notes: "buat weekend"
}, staff);
assert(r.success, "createpo sukses: " + r.message);
assert(/^PO-\d{8}-01$/.test(r.poId), "format PO ID: " + r.poId);
const firstPoId = r.poId;

// 1b. tanggal kirim dari staf diabaikan (hanya admin saat approve)
let lAwal = _poList_(ss, {}, admin);
assert(lAwal.pos[0].requestedDate === "", "tanggal kirim dari staf tidak disimpan: '" + lAwal.pos[0].requestedDate + "'");

// 1c. kiriman identik dobel (tap dua kali) tidak bikin PO kedua
let dup = _poCreate_(ss, {
  items: [
    { name: "cabai rawit", qty: 2, unit: "kg", division: "KITCHEN" },
    { name: "bawang merah", qty: "3", unit: "kg", division: "KITCHEN" }
  ]
}, staff);
assert(dup.success && dup.duplicate === true, "kiriman dobel dikenali: " + dup.message);
assert(dup.poId === firstPoId, "kiriman dobel menunjuk PO yang sama: " + dup.poId);
assert(_poList_(ss, {}, admin).pos.length === 1, "tetap 1 PO setelah dobel tap");

// 2. staff lain tidak boleh PO divisi bukan haknya
r = _poCreate_(ss, { items: [{ name: "Kopi", qty: 1, unit: "kg", division: "BAR" }] }, staff);
assert(!r.success, "staff KITCHEN ditolak buat PO BAR");

// 3. list admin & staff
let l = _poList_(ss, {}, admin);
assert(l.success && l.pos.length === 1, "admin melihat 1 PO");
assert(l.pos[0].status === "PENDING", "status PENDING");
assert(Array.isArray(l.pos[0].events) && l.pos[0].events.length === 1, "PO_LOG mencatat permintaan dibuat");
assert(l.pos[0].events[0].by === "Chef Rina" && l.pos[0].events[0].role === "staff", "pembuat PO tercatat: " + JSON.stringify(l.pos[0].events[0]));
assert(l.pos[0].lines.length === 2, "2 baris PO");
assert(l.pos[0].lines[0].item === "Cabai Rawit", "nama barang Title Case: " + l.pos[0].lines[0].item);

let ls = _poList_(ss, {}, staff);
assert(ls.pos.length === 1, "staff melihat PO divisinya");
let lb = _poList_(ss, {}, { username: "barista", name: "Doni", role: "staff", divisions: ["BAR", "LAINNYA"] });
assert(lb.pos.length === 0, "staff BAR tidak melihat PO KITCHEN");

// 4. approve dengan qty diubah (baris 1 jadi 1.5)
const row1 = l.pos[0].lines[0].row, row2 = l.pos[0].lines[1].row;
r = _poApprove_(ss, { poId: r.poId || l.pos[0].poId, lines: [{ row: row1, qtyApproved: 1.5 }], requestedDate: todayIso() }, admin);
assert(r.success, "approve sukses: " + r.message);
l = _poList_(ss, {}, admin);
assert(l.pos[0].status === "APPROVED", "status APPROVED");
assert(Number(l.pos[0].lines[0].qtyApproved) === 1.5, "qty disetujui 1.5");
assert(l.pos[0].requestedDate === todayIso(), "tanggal kirim tersimpan: " + l.pos[0].requestedDate);
const evSetujui = l.pos[0].events[l.pos[0].events.length - 1];
assert(evSetujui.status === "APPROVED" && evSetujui.by === "Ragil" && evSetujui.role === "admin",
  "persetujuan tercatat dengan nama admin: " + JSON.stringify(evSetujui));

// 5. staff tidak boleh approve
r = _poApprove_(ss, { poId: l.pos[0].poId, lines: [] }, staff);
assert(!r.success, "staff tidak boleh approve");

// 6. kirim ke supplier
r = _poSent_(ss, { poId: l.pos[0].poId, groups: [{ supplier: "Pasar BSD", wa: "08123456789", rows: [row1, row2] }] }, admin);
assert(r.success, "posent sukses: " + r.message);
l = _poList_(ss, {}, admin);
assert(l.pos[0].status === "SENT", "status SENT");
assert(l.pos[0].events.some(e => e.status === "SENT" && /Pasar BSD/.test(e.note)), "pengiriman ke supplier tercatat");
assert(l.pos[0].lines[0].supplier === "Pasar BSD", "supplier tersimpan");
assert(l.suppliers.some(s => s.item === "Cabai Rawit" && s.supplier === "Pasar BSD"), "mapping supplier tersimpan otomatis");

// 7. terima barang → stok masuk
const before = monthly.data[4][2 * new Date().getDate() + 2] || 0;
r = _poReceive_(ss, { poId: l.pos[0].poId, rows: [row1, row2] }, admin);
assert(r.success, "poreceive sukses: " + r.message);
l = _poList_(ss, {}, admin);
assert(l.pos[0].status === "RECEIVED", "status RECEIVED");
const after = monthly.data[4][2 * new Date().getDate() + 2] || 0;
assert(after === before + 1.5, "stok bulanan Cabai Rawit naik 1.5 (" + before + " -> " + after + ")");
const evTerima = l.pos[0].events[l.pos[0].events.length - 1];
assert(evTerima.status === "RECEIVED" && evTerima.by === "Ragil" && evTerima.role === "admin",
  "penerimaan tercatat: siapa + peran: " + JSON.stringify(evTerima));
assert(Array.isArray(r.items) && r.items.length === 2, "respons terima membawa daftar item untuk update lokal");
assert(r.items[0].name === "Cabai Rawit" && Number(r.items[0].qty) === 1.5, "item+Qty di respons: " + JSON.stringify(r.items[0]));
assert(Number(monthly.data[4][SUM_IN]) === 1.5, "summary JUMLAH IN ikut naik (" + monthly.data[4][SUM_IN] + ")");
assert(Number(monthly.data[4][SUM_STOCK]) === 1.5, "summary STOK AKHIR ikut naik (" + monthly.data[4][SUM_STOCK] + ")");

const log = ss.getSheetByName("MUTASI_APP");
assert(log && log.data.length === 3, "MUTASI_APP berisi 2 baris IN");
assert(log.data[1][7] === "IN" && Number(log.data[1][8]) === 1.5, "baris IN qty 1.5");

// 8. batal — staf boleh selama PENDING, tidak boleh setelah disetujui
const p2 = _poCreate_(ss, { items: [{ name: "tomat", qty: 1, unit: "kg", division: "KITCHEN" }] }, staff);
r = _poCancel_(ss, { poId: p2.poId }, staff);
assert(r.success, "staf batal PO sendiri (masih PENDING)");
l = _poList_(ss, {}, admin);
const cancelled = l.pos.find(p => p.poId === p2.poId);
assert(cancelled && cancelled.status === "CANCELLED", "status CANCELLED");
const p2b = _poCreate_(ss, { items: [{ name: "keju", qty: 1, unit: "pcs", division: "KITCHEN" }] }, staff);
r = _poApprove_(ss, { poId: p2b.poId, lines: [], requestedDate: todayIso() }, admin);
assert(r.success, "PO disetujui admin");
r = _poCancel_(ss, { poId: p2b.poId }, staff);
assert(!r.success, "staf TIDAK bisa batal setelah disetujui");
r = _poCancel_(ss, { poId: p2b.poId }, admin);
assert(r.success, "admin bisa batal PO yang sudah disetujui");

// 9. template
r = _poSaveTemplate_(ss, { template: "Halo\n{items}\nKirim {tanggal_kirim}" });
assert(r.success, "simpan template");
assert(_poReadSettings_(ss).template.indexOf("Halo") === 0, "template terbaca");

// 10. approve tanpa tanggal ditolak (tanggal wajib diisi admin)
const p3 = _poCreate_(ss, { items: [{ name: "gula", qty: 1, unit: "kg", division: "KITCHEN" }] }, staff);
r = _poApprove_(ss, { poId: p3.poId, lines: [] }, admin);
assert(!r.success && /tanggal/i.test(r.message), "approve tanpa tanggal ditolak: " + r.message);

// 11. hitung PO untuk badge: staf buat 1 PO baru → pending bertambah
const c1 = _poCount_(ss, admin);
assert(c1.success, "pocount sukses");
const pendingSebelum = c1.pending;
const p4 = _poCreate_(ss, { items: [{ name: "telur", qty: 12, unit: "pcs", division: "KITCHEN" }] }, staff);
const c2 = _poCount_(ss, admin);
assert(c2.pending === pendingSebelum + 1, "pending PO naik 1 (" + pendingSebelum + " -> " + c2.pending + ")");
const cStaff = _poCount_(ss, staff);
assert(cStaff.pending >= 1, "staf melihat PO divisinya: " + cStaff.pending);

// 12. Performa: satu kali baca PO_APP per listpo, dan cache menghindari baca ulang
console.log("");
Object.keys(READS).forEach(k => delete READS[k]);
_cacheStore.clear();

const beforeReads = {};
const snap = () => { Object.keys(READS).forEach(k => { beforeReads[k] = READS[k]; }); };

const o1 = _poListCached_(ss, admin);
assert(o1.success, "listpo (cache dingin) sukses");
assert(Number(READS["PO_APP"] || 0) === 1, "PO_APP dibaca TEPAT 1x per listpo (bukan 2): " + (READS["PO_APP"] || 0));
assert(READS["PO_LOG"] === undefined || READS["PO_LOG"] <= 1, "PO_LOG dibaca maksimal 1x");
const poAppRead1 = READS["PO_APP"] || 0;

const o2 = _poListCached_(ss, admin);
assert(o2.success, "listpo (cache hangat) sukses");
assert((READS["PO_APP"] || 0) === poAppRead1, "buka kedua tidak baca PO_APP lagi (cache hit): " + (READS["PO_APP"] || 0));

// counts ikut dalam respons yang sama (frontend tidak perlu pocount terpisah)
assert(o1.counts && typeof o1.counts.pending === "number", "listpo membawa counts untuk badge");

// supplier/template hanya dikirim ke admin
assert(Array.isArray(o1.suppliers) && o1.settings && o1.settings.template, "admin menerima suppliers + template");
const staffView = _poListCached_(ss, staff);
assert(Array.isArray(staffView.suppliers) && staffView.suppliers.length === 0, "staf tidak menerima daftar supplier");
assert(!staffView.settings || !staffView.settings.template, "staf tidak menerima template pesan");

// PO_LOG dibatasi: hanya PO yang tampil
const wantedOnly = { "PO-TIDAK-ADA": true };
const evFiltered = _poReadEvents_(ss, wantedOnly);
assert(Object.keys(evFiltered).length === 0, "riwayat difilter ke PO yang diminta saja");

// ── Kirim gabungan lintas PO (posentbatch) ──────────────────────────
{
  // dua PO berbeda, dua-duanya APPROVED, barangnya ke supplier yang sama
  const c1 = _poCreate_(ss, { items: [{ name: "antibiotik uji", qty: 1, unit: "kg", division: "KITCHEN" }] }, staff);
  const c2 = _poCreate_(ss, { items: [{ name: "sabun uji", qty: 2, unit: "pcs", division: "KITCHEN" }] }, staff);
  const sid = c1.poId;
  const sid2 = c2.poId;
  const listNow = _poList_(ss, {}, admin);
  const pA = listNow.pos.find(x => x.poId === sid);
  const pB = listNow.pos.find(x => x.poId === sid2);
  const rowA = pA.lines[0].row;
  const rowB = pB.lines[0].row;
  // setujui keduanya
  _poApprove_(ss, { poId: sid, lines: [{ row: rowA, qtyApproved: 1 }], requestedDate: todayIso() }, admin);
  _poApprove_(ss, { poId: sid2, lines: [{ row: rowB, qtyApproved: 2 }], requestedDate: todayIso() }, admin);
  // kirim gabungan
  const batch = _poSentBatch_(ss, { groups: [{ supplier: "SUPPLIER GABUNGAN", wa: "08123456789", rows: [rowA, rowB] }] }, admin);
  assert(batch.success, "posentbatch sukses: " + batch.message);
  assert(batch.rows === 2, "dua baris ditandai terkirim (dapat " + batch.rows + ")");
  assert(batch.pos === 2, "dua PO tercatat (dapat " + batch.pos + ")");
  const after = _poList_(ss, {}, admin);
  const qa = after.pos.find(x => x.poId === sid);
  const qb = after.pos.find(x => x.poId === sid2);
  assert(qa.lines[0].status === "SENT" && qb.lines[0].status === "SENT", "kedua PO jadi SENT");
  assert(qa.lines[0].supplier === "SUPPLIER GABUNGAN" && qb.lines[0].supplier === "SUPPLIER GABUNGAN", "supplier sama tercatat di dua PO");
  // kejadian SENT tercatat di riwayat masing-masing PO
  const evAll = _poReadEvents_(ss, { [sid]: true, [sid2]: true });
  const evA = (evAll[sid] || []).some(e => e.status === "SENT");
  const evB = (evAll[sid2] || []).some(e => e.status === "SENT");
  assert(evA && evB, "riwayat SENT tercatat di kedua PO");
  // baris yang statusnya bukan APPROVED ditolak (tidak ikut terkirim)
  const reject = _poSentBatch_(ss, { groups: [{ supplier: "X", wa: "", rows: [rowA, rowB] }] }, admin);
  assert(!reject.success, "baris yang sudah SENT ditolak saat dikirim ulang");
  // supplier tetap harus diisi
  const noSup = _poSentBatch_(ss, { groups: [{ supplier: "", wa: "", rows: [rowA] }] }, admin);
  assert(!noSup.success, "tanpa supplier ditolak");
}

console.log(process.exitCode ? "\nADA YANG GAGAL" : "\nSEMUA TES PO LULUS");