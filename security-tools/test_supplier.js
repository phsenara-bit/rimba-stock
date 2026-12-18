// Tes CRUD supplier + dukungan >1 supplier per barang (build/po-section.gs).
const fs = require("fs");
const path = require("path");

function makeSheet(name, rows) {
  const data = rows ? rows.map(r => r.slice()) : [];
  const sheet = {
    data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow(r) { data.push(r.slice()); },
    deleteRows(start, n) { data.splice(start - 1, n); return sheet; },
    setFrozenRows() { return sheet; },
    getRange(row, col, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const rng = {
        getValues() {
          const out = [];
          for (let r = 0; r < nr; r++) {
            const line = [];
            for (let c = 0; c < nc; c++) {
              const v = (data[row - 1 + r] || [])[col - 1 + c];
              line.push(v === undefined ? "" : v);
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
        clearContent() {
          for (let r = 0; r < nr; r++) {
            for (let c = 0; c < nc; c++) {
              if (data[row - 1 + r]) data[row - 1 + r][col - 1 + c] = "";
            }
          }
          return rng;
        },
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

const supplierSheet = makeSheet("SUPPLIER", [["BARANG", "SUPPLIER", "NO WA"]]);
const sheets = [supplierSheet];
const ss = {
  getSheetByName(n) { return sheets.find(s => s.getName() === n) || null; },
  insertSheet(n) { const s = makeSheet(n, []); sheets.push(s); return s; },
  getSheets() { return sheets; }
};

global.SpreadsheetApp = { getActiveSpreadsheet: () => ss };
global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
const _cache = new Map();
global.CacheService = {
  getScriptCache: () => ({
    get: k => (_cache.has(k) ? _cache.get(k) : null),
    put: (k, v) => { _cache.set(k, v); },
    remove: k => { _cache.delete(k); }
  })
};
global.ContentService = { MimeType: { JSON: "json" }, createTextOutput: t => ({ setMimeType: () => t }) };
global.Utilities = {
  formatDate(d, tz, fmt) {
    const p = n => String(n).padStart(2, "0");
    const y = d.getFullYear(), m = p(d.getMonth() + 1), dd = p(d.getDate());
    if (fmt === "yyyy-MM-dd") return y + "-" + m + "-" + dd;
    return y + "-" + m + "-" + dd + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
};
function toTitleCase(s) {
  return String(s || "").toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
}
function createJsonResponse(d) { return d; }
function _g2IsPrivileged(role) { return role === "admin" || role === "superadmin" || role === "owner"; }

eval(fs.readFileSync(path.join(__dirname, "..", "build", "po-section.gs"), "utf8"));

const admin = { username: "ragil", name: "Ragil", role: "admin", divisions: ["KITCHEN"] };
let gagal = 0;
function assert(cond, msg) {
  if (!cond) { console.error("GAGAL: " + msg); gagal++; }
  else console.log("ok   " + msg);
}
function rows() { return supplierSheet.data.slice(1); }

// 1. tambah supplier + 2 barang, WA dinormalisasi ke 62
let r = _poAddSupplier_(ss, { supplier: "MUNADI", wa: "0852-1882-4087", items: ["Air Kelapa", "Angciu"] }, admin);
assert(r.success, "tambah MUNADI sukses: " + r.message);
assert(r.count === 2, "2 barang dipetakan (dapat " + r.count + ")");
assert(rows().length === 2, "sheet berisi 2 baris (dapat " + rows().length + ")");
assert(rows().every(x => x[2] === "6285218824087"), "no WA jadi 62…: " + rows()[0][2]);
assert(rows().every(x => x[1] === "MUNADI"), "nama supplier tersimpan");

// 2. barang yang sama boleh punya supplier KEDUA (tidak menimpa)
r = _poAddSupplier_(ss, { supplier: "RAGIL", wa: "0852-1306-1513", items: ["Air Kelapa"] }, admin);
assert(r.success, "tambah RAGIL untuk Air Kelapa sukses");
const air = rows().filter(x => String(x[0]).toLowerCase() === "air kelapa");
assert(air.length === 2, "Air Kelapa punya 2 supplier (dapat " + air.length + ")");
assert(air.map(x => x[1]).sort().join("|") === "MUNADI|RAGIL", "supplier: " + air.map(x => x[1]).join(", "));

// 3. tambah ulang pasangan yang sama tidak menduplikasi
r = _poAddSupplier_(ss, { supplier: "MUNADI", wa: "0852-1882-4087", items: ["Air Kelapa"] }, admin);
assert(r.success, "tambah ulang MUNADI sukses");
assert(rows().length === 3, "tidak ada duplikat (baris tetap 3, dapat " + rows().length + ")");

// 4. baca kembali: 3 relasi, WA 62
let read = _poReadSuppliers_(ss);
assert(read.length === 3, "terbaca 3 relasi (dapat " + read.length + ")");
assert(read.every(x => /^62\d+$/.test(x.wa)), "semua WA berformat 62…");

// 5. validasi
r = _poAddSupplier_(ss, { supplier: "", wa: "", items: ["Air Kelapa"] }, admin);
assert(!r.success, "supplier kosong ditolak");
r = _poAddSupplier_(ss, { supplier: "X", wa: "", items: [] }, admin);
assert(!r.success, "tanpa barang ditolak");
r = _poDelSupplier_(ss, { supplier: "TIDAK ADA" }, admin);
assert(!r.success, "hapus supplier tak dikenal ditolak");

// 6. hapus satu pasangan (barang, supplier) saja
r = _poDelSupplier_(ss, { supplier: "RAGIL", item: "Air Kelapa" }, admin);
assert(r.success, "hapus pasangan RAGIL/Air Kelapa sukses");
assert(rows().length === 2, "baris jadi 2 (dapat " + rows().length + ")");
assert(!rows().some(x => x[1] === "RAGIL"), "RAGIL hilang");

// 7. hapus seluruh supplier
r = _poDelSupplier_(ss, { supplier: "MUNADI" }, admin);
assert(r.success, "hapus MUNADI sukses");
assert(rows().length === 0, "sheet kosong lagi (dapat " + rows().length + ")");

// 8. setelah hapus, bisa tambah lagi (sheet tidak korup)
r = _poAddSupplier_(ss, { supplier: "JAPFA", wa: "0812-9788-0019", items: ["Ayam Kampung"] }, admin);
assert(r.success && rows().length === 1, "tambah JAPFA setelah hapus: " + rows().length + " baris");
assert(String(rows()[0][0]) === "Ayam Kampung" && rows()[0][2] === "6281297880019", "isi benar: " + rows()[0].join(" | "));

console.log(gagal ? "\nADA " + gagal + " TES GAGAL" : "\nSEMUA TES SUPPLIER LULUS");
process.exitCode = gagal ? 1 : 0;