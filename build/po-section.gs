/* ════════════════════════════════════════════════════════════════════════
   PURCHASE ORDER (PO) — permintaan barang divisi → admin → supplier
   Tab baru:
     PO_APP      : satu baris per item PO (status per baris)
     SUPPLIER    : BARANG | SUPPLIER | NO WA  (diisi bertahap oleh admin)
     PO_SETTING  : KEY | VALUE  (template pesan WA, bisa diubah dari sheet)
   Alur: PENDING → APPROVED → SENT (per supplier) → RECEIVED (stok masuk)
   ════════════════════════════════════════════════════════════════════════ */

const SHEET_PO_NAME = "PO_APP";
const SHEET_SUPPLIER_NAME = "SUPPLIER";
const SHEET_PO_SETTINGS_NAME = "PO_SETTING";
const SHEET_PO_EVENT_NAME = "PO_LOG";

const PO_HEADERS = [
  "PO_ID", "TANGGAL", "DIVISI", "PEMOHON", "BARANG", "QTY MINTA",
  "QTY DISETUJUI", "SATUAN", "STATUS", "SUPPLIER", "NO WA",
  "TANGGAL KIRIM", "CATATAN", "WAKTU UPDATE"
];

const PO_DEFAULT_TEMPLATE =
  "{items}\n\nDikirim: {tanggal_kirim}\n\nMohon diproses ya, terima kasih.";

/* ── cache daftar PO (server, bukan di HP) ─────────────────────────────
   Tab PO selalu minta data segar, tapi Apps Script baca sheet itu mahal.
   Solusi: CacheService 30 detik + nomor versi yang naik tiap ada
   perubahan, jadi mutasi langsung invalidate tanpa nunggu TTL. */

function _poVer_() {
  try {
    const c = CacheService.getScriptCache();
    return parseInt(c.get("g2_po_ver") || "0", 10) || 0;
  } catch (e) { return 0; }
}

function _poBumpVer_() {
  try {
    CacheService.getScriptCache().put("g2_po_ver", String(_poVer_() + 1), 21600);
  } catch (e) {}
}

const PO_LIST_TTL = 30;

function _poVisKey_(user) {
  const isPriv = _g2IsPrivileged(user.role);
  if (isPriv) return "admin";
  return "d" + (user.divisions || []).map(function (d) { return String(d).toUpperCase(); }).sort().join(",");
}

function _poSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_PO_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_PO_NAME);
    sh.appendRow(PO_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, PO_HEADERS.length)
      .setFontWeight("bold").setBackground("#0d47a1").setFontColor("#ffffff");
  }
  return sh;
}

function _poSupplierSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_SUPPLIER_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_SUPPLIER_NAME);
    sh.appendRow(["BARANG", "SUPPLIER", "NO WA"]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 3)
      .setFontWeight("bold").setBackground("#0d47a1").setFontColor("#ffffff");
  }
  return sh;
}

function _poSettingsSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_PO_SETTINGS_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_PO_SETTINGS_NAME);
    sh.appendRow(["KEY", "VALUE"]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 2)
      .setFontWeight("bold").setBackground("#0d47a1").setFontColor("#ffffff");
    sh.appendRow(["template", PO_DEFAULT_TEMPLATE]);
    sh.getRange(2, 2).setWrap(true);
  }
  return sh;
}

/**
 * Riwayat perubahan status PO (PO_LOG): satu baris per kejadian.
 * Dipakai layar detail PO supaya kelihatan "dari permintaan sampai diterima,
 * kapan, dan oleh siapa" — termasuk admin yang menyetujui/menerima.
 */
function _poEventSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_PO_EVENT_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_PO_EVENT_NAME);
    sh.appendRow(["PO_ID", "WAKTU", "STATUS", "OLEH", "ROLE", "KETERANGAN"]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 6)
      .setFontWeight("bold").setBackground("#0d47a1").setFontColor("#ffffff");
  }
  return sh;
}

function _poEvent_(ss, poId, status, user, note) {
  try {
    if (!poId || !status) return;
    const sh = _poEventSheet_(ss);
    const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
    sh.appendRow([
      String(poId),
      now,
      String(status),
      (user && (user.name || user.username)) || "-",
      (user && user.role) || "-",
      String(note || "").slice(0, 200)
    ]);
  } catch (e) {
    console.warn("poEvent: " + e);
  }
}

/**
 * Riwayat status per PO. `wanted` (opsional) membatasi ke PO yang benar-benar
 * ditampilkan, dan hanya `PO_LOG_MAX_ROWS` baris terakhir dibaca — sheet ini
 * bertambah terus, tanpa batas ia jadi beban di setiap buka tab.
 */
const PO_LOG_MAX_ROWS = 3000;
// 12 cukup: satu PO normal hanya 4 kejadian (minta → setuju → kirim → terima).
const PO_LOG_MAX_PER_PO = 12;

function _poReadEvents_(ss, wanted) {
  const sh = ss.getSheetByName(SHEET_PO_EVENT_NAME);
  const byId = {};
  if (!sh) return byId;
  const last = sh.getLastRow();
  if (last < 2) return byId;

  const start = Math.max(2, last - PO_LOG_MAX_ROWS + 1);
  const vals = sh.getRange(start, 1, last - start + 1, 6).getValues();
  vals.forEach(function (r) {
    const id = String(r[0] || "").trim();
    if (!id) return;
    if (wanted && !wanted[id]) return;
    if (!byId[id]) byId[id] = [];
    // Saat penuh, buang yang paling lama — yang relevan adalah status terakhir.
    if (byId[id].length >= PO_LOG_MAX_PER_PO) byId[id].shift();
    byId[id].push({
      at: String(r[1] instanceof Date ? Utilities.formatDate(r[1], "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss") : r[1] || ""),
      status: String(r[2] || ""),
      by: String(r[3] || ""),
      role: String(r[4] || ""),
      note: String(r[5] || "")
    });
  });
  Object.keys(byId).forEach(function (id) {
    byId[id].sort(function (a, b) { return a.at < b.at ? -1 : (a.at > b.at ? 1 : 0); });
  });
  return byId;
}

/**
 * Supplier + template WA. Jarang berubah tapi dibaca tiap buka tab PO,
 * jadi disimpan terpisah di cache dengan TTL panjang. Cache dibuang saat
 * template disimpan atau supplier baru dipetakan ("Kirim ke Supplier").
 */
const PO_META_TTL = 600;

function _poMetaInvalidate_() {
  try { CacheService.getScriptCache().remove("g2_po_meta_v2"); } catch (e) {}
}

function _poReadMeta_(ss) {
  try {
    const c = CacheService.getScriptCache();
    const hit = c.get("g2_po_meta_v2");
    if (hit) {
      const out = JSON.parse(hit);
      if (out && out.suppliers && out.settings) return out;
    }
  } catch (e) {}

  const out = { suppliers: _poReadSuppliers_(ss), settings: _poReadSettings_(ss) };
  try { CacheService.getScriptCache().put("g2_po_meta_v2", JSON.stringify(out), PO_META_TTL); } catch (e) {}
  return out;
}

function _poReadSettings_(ss) {
  const sh = ss.getSheetByName(SHEET_PO_SETTINGS_NAME);
  const out = { template: PO_DEFAULT_TEMPLATE };
  if (!sh) return out;
  const last = sh.getLastRow();
  if (last >= 2) {
    const vals = sh.getRange(2, 1, last - 1, 2).getValues();
    vals.forEach(function (r) {
      const k = String(r[0] || "").trim().toLowerCase();
      if (k === "template" && String(r[1] || "").trim()) out.template = String(r[1]);
    });
  }
  return out;
}

function _poReadSuppliers_(ss) {
  const sh = ss.getSheetByName(SHEET_SUPPLIER_NAME);
  const rows = [];
  if (!sh) return rows;
  const last = sh.getLastRow();
  if (last >= 2) {
    const vals = sh.getRange(2, 1, last - 1, 3).getValues();
    vals.forEach(function (r) {
      const barang = String(r[0] || "").trim();
      const supplier = String(r[1] || "").trim();
      const wa = _poWaNorm_(r[2]);
      if (barang || supplier) rows.push({ item: barang, supplier: supplier, wa: wa });
    });
  }
  return rows;
}

function _poDateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, "Asia/Jakarta", "yyyy-MM-dd");
  return String(v || "").trim();
}

/**
 * Nomor WA supplier: sel angka di Sheets membuang 0 depan ("0812…" → 812…),
 * jadi simpan/balikkan selalu dalam bentuk 62… supaya link wa.me benar.
 */
function _poWaNorm_(v) {
  let d = String(v == null ? "" : v).replace(/\D/g, "");
  if (!d) return "";
  if (d.indexOf("62") === 0) return d;
  if (d.indexOf("0") === 0) return "62" + d.slice(1);
  if (d.length >= 9) return "62" + d;
  return d;
}

function _poNextId_(sh) {
  const ymd = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd");
  const prefix = "PO-" + ymd + "-";
  let max = 0;
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    ids.forEach(function (r) {
      const s = String(r[0] || "");
      if (s.indexOf(prefix) === 0) {
        const n = parseInt(s.slice(prefix.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
  }
  return prefix + ("0" + (max + 1)).slice(-2);
}

function _poAggStatus_(lines) {
  const st = lines.map(function (l) { return l.status; });
  if (!st.length) return "PENDING";
  function allIn(set) { return st.every(function (s) { return set.indexOf(s) !== -1; }); }
  if (allIn(["CANCELLED"])) return "CANCELLED";
  if (allIn(["RECEIVED", "CANCELLED"])) return "RECEIVED";
  if (allIn(["SENT", "RECEIVED", "CANCELLED"])) return "SENT";
  if (allIn(["APPROVED", "SENT", "RECEIVED", "CANCELLED"])) return "APPROVED";
  return "PENDING";
}

function _poItemPrice_(ss, itemName) {
  try {
    const now = new Date();
    const sh = getOrCreateMonthlySheet(ss, now.getFullYear(), now.getMonth() + 1);
    if (!sh) return 0;
    const last = sh.getLastRow();
    if (last < 4) return 0;
    const vals = sh.getRange(4, 1, last - 3, 4).getValues();
    const key = String(itemName || "").trim().toLowerCase();
    for (let i = 0; i < vals.length; i++) {
      if (String(vals[i][0] || "").trim().toLowerCase() === key) return Number(vals[i][3]) || 0;
    }
  } catch (e) {}
  return 0;
}

function _poLogSheet_(ss) {
  let logSheet = ss.getSheetByName(SHEET_LOG_NAME);
  if (!logSheet) {
    logSheet = ss.insertSheet(SHEET_LOG_NAME);
    logSheet.appendRow([
      "ID Transaksi", "Waktu Input", "Divisi", "Nama Staf", "ID Barang",
      "Nama Barang", "Satuan", "Tipe (IN/OUT)", "Qty", "Catatan",
      "Harga Satuan", "Total Nilai (Rp)"
    ]);
    logSheet.getRange(1, 1, 1, 12).setFontWeight("bold").setBackground("#2e7d32").setFontColor("#ffffff");
    logSheet.setFrozenRows(1);
  }
  return logSheet;
}

/** Timestamp ISO dari sel "yyyy-MM-dd HH:mm:ss" (WIB) → milidetik, atau 0 kalau tak terbaca. */
function _poTimeMs_(v) {
  if (v instanceof Date) return v.getTime();
  const s = String(v || "").trim();
  if (!s) return 0;
  const t = new Date(s.replace(" ", "T") + "+07:00").getTime();
  return isNaN(t) ? 0 : t;
}

function _poItemKey_(name, qty) {
  return String(name || "").trim().toLowerCase() + "|" + (Number(qty) || 0);
}

/**
 * Cegah PO dobel: submission identik (barang + qty sama, pemohon & divisi sama)
 * yang masih PENDING dan baru masuk dalam beberapa menit dianggap satu PO.
 * Dipakai karena tombol kirim di HP sering ditekan dua kali saat server lambat.
 */
const PO_DUPLICATE_WINDOW_MS = 3 * 60 * 1000;

function _poFindRecentDuplicate_(sh, requester, items) {
  const last = sh.getLastRow();
  if (last < 2) return null;
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const nowMs = new Date().getTime();
  const byId = {};

  vals.forEach(function (r) {
    if (!r[0]) return;
    if (String(r[3] || "") !== String(requester || "")) return;
    if (String(r[8] || "") !== "PENDING") return;
    const ts = _poTimeMs_(r[13]);
    if (!ts || nowMs - ts > PO_DUPLICATE_WINDOW_MS) return;
    const id = String(r[0]);
    if (!byId[id]) byId[id] = [];
    byId[id].push(_poItemKey_(r[4], r[5]));
  });

  const wanted = items.map(function (it) { return _poItemKey_(it.name, it.qty); }).sort().join(",");
  let found = null;
  Object.keys(byId).forEach(function (id) {
    if (byId[id].slice().sort().join(",") === wanted) found = id;
  });
  return found;
}

function _poCreate_(ss, body, user) {
  const sh = _poSheet_(ss);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return { success: false, message: "Keranjang PO kosong." };

  const allowed = (user.divisions || []).map(function (d) { return String(d).toUpperCase(); });
  const isPriv = _g2IsPrivileged(user.role);
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  const tanggal = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd");
  const notes = String(body.notes || "").slice(0, 300);
  const rows = [];
  const norm = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const name = toTitleCase(String(it.name || "").trim());
    const qty = parseFloat(String(it.qty || "0").replace(",", "."));
    const unit = String(it.unit || "-");
    const div = String(it.division || body.division || "-").toUpperCase();
    if (!name || !(qty > 0)) return { success: false, message: "Barang/qty tidak valid: " + name };
    if (!isPriv && allowed.length && allowed.indexOf(div) === -1) {
      return { success: false, message: "Divisi " + div + " bukan wewenang akun ini." };
    }
    norm.push({ name: name, qty: qty });
    rows.push([null, tanggal, div, user.name || user.username, name, qty, qty, unit,
      "PENDING", "", "", "", notes, now]);
  }

  const dupId = _poFindRecentDuplicate_(sh, user.name || user.username, norm);
  if (dupId) {
    return {
      success: true,
      duplicate: true,
      poId: dupId,
      message: dupId + " sudah terkirim sebelumnya — tidak dibuat PO baru."
    };
  }

  const poId = _poNextId_(sh);
  rows.forEach(function (r) { r[0] = poId; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, PO_HEADERS.length).setValues(rows);
  _poEvent_(ss, poId, "PENDING", user, "Permintaan dibuat (" + rows.length + " barang)");
  return { success: true, poId: poId, message: poId + " dibuat (" + rows.length + " barang)." };
}

function _poListCached_(ss, user) {
  const key = "g2_po_" + _poVer_() + "_" + _poVisKey_(user);
  try {
    const c = CacheService.getScriptCache();
    const hit = c.get(key);
    if (hit) {
      const out = JSON.parse(hit);
      if (out && out.success) return out;
    }
  } catch (e) {}
  const fresh = _poList_(ss, {}, user);
  try { CacheService.getScriptCache().put(key, JSON.stringify(fresh), PO_LIST_TTL); } catch (e) {}
  return fresh;
}

function _poList_(ss, body_unused, user) {
  const sh = _poSheet_(ss);
  const last = sh.getLastRow();
  const pos = [];
  const byId = {};
  // Hitungan status dikumpulkan di pass yang SAMA dengan pembacaan PO_APP.
  // Dulu _poCountRaw_ membaca ulang seluruh sheet → satu pembacaan penuh
  // terbuang tiap kali tab PO dibuka.
  const seen = {};

  if (last >= 2) {
    const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
    const allowed = (user.divisions || []).map(function (d) { return String(d).toUpperCase(); });
    const isPriv = _g2IsPrivileged(user.role);

    vals.forEach(function (r, i) {
      if (!r[0]) return;
      const div = String(r[2] || "").toUpperCase();
      if (!isPriv && allowed.length && allowed.indexOf(div) === -1) return;
      const id = String(r[0]);
      if (!byId[id]) {
        byId[id] = {
          poId: id,
          date: _poDateStr_(r[1]),
          division: div,
          requester: String(r[3] || ""),
          requestedDate: _poDateStr_(r[11]),
          notes: String(r[12] || ""),
          status: "PENDING",
          lines: []
        };
        pos.push(byId[id]);
      }
      const st = String(r[8] || "PENDING");
      byId[id].lines.push({
        row: i + 2,
        item: String(r[4] || ""),
        qty: Number(r[5]) || 0,
        qtyApproved: Number(r[6]) || 0,
        unit: String(r[7] || ""),
        status: st,
        supplier: String(r[9] || ""),
        wa: _poWaNorm_(r[10]),
        updatedAt: String(r[13] || "")
      });
      // counts: satu PO bisa punya banyak baris, ambil status "terkuat"
      if (!seen[id]) seen[id] = { pending: false, approved: false, sent: false };
      if (st === "PENDING") seen[id].pending = true;
      else if (st === "APPROVED") seen[id].approved = true;
      else if (st === "SENT") seen[id].sent = true;
    });
  }

  const counts = { pending: 0, approved: 0, sent: 0 };
  Object.keys(seen).forEach(function (id) {
    const s = seen[id];
    if (s.pending) counts.pending++;
    else if (s.approved) counts.approved++;
    else if (s.sent) counts.sent++;
  });
  pos.forEach(function (p) { p.status = _poAggStatus_(p.lines); });

  // Riwayat status: hanya untuk PO yang ada di daftar ini, dan hanya ekor
  // PO_LOG. Tanpa batas, PO_LOG tumbuh terus dan lama-lama jadi beban.
  const wanted = {};
  pos.forEach(function (p) { wanted[p.poId] = true; });
  const eventsById = _poReadEvents_(ss, wanted);

  pos.forEach(function (p) { p.events = eventsById[p.poId] || []; });
  pos.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.poId < b.poId ? 1 : -1;
  });

  // Supplier & template = kebutuhan admin. Staf tidak perlu, jangan dikirim.
  const isPriv = _g2IsPrivileged(user.role);
  const meta = isPriv ? _poReadMeta_(ss) : { suppliers: [], settings: {} };
  return {
    success: true,
    pos: pos,
    counts: counts,
    suppliers: meta.suppliers,
    settings: meta.settings
  };
}

/** Hitung PO per status untuk badge (dipakai juga oleh action pocount). */
function _poCountRaw_(ss, user) {
  const sh = ss.getSheetByName(SHEET_PO_NAME);
  const out = { pending: 0, approved: 0, sent: 0 };
  if (!sh) return out;
  const last = sh.getLastRow();
  if (last < 2) return out;
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const isPriv = _g2IsPrivileged(user.role);
  const allowed = (user.divisions || []).map(function (d) { return String(d).toUpperCase(); });
  const seen = {};
  vals.forEach(function (r) {
    const id = String(r[0] || "");
    if (!id) return;
    const div = String(r[2] || "").toUpperCase();
    if (!isPriv && allowed.length && allowed.indexOf(div) === -1) return;
    const st = String(r[8] || "");
    if (!seen[id]) seen[id] = { pending: false, approved: false, sent: false };
    if (st === "PENDING") seen[id].pending = true;
    if (st === "APPROVED") seen[id].approved = true;
    if (st === "SENT") seen[id].sent = true;
  });
  Object.keys(seen).forEach(function (id) {
    const s = seen[id];
    if (s.pending) out.pending++;
    else if (s.approved) out.approved++;
    else if (s.sent) out.sent++;
  });
  return out;
}

/**
 * Jumlah PO (bukan jumlah item) per status, untuk badge notifikasi.
 * Admin melihat semua PO; staf hanya divisinya sendiri.
 */
function _poCount_(ss, user) {
  const out = _poCountRaw_(ss, user);
  return { success: true, pending: out.pending, approved: out.approved, sent: out.sent };
}

function _poApprove_(ss, body, user) {
  const sh = _poSheet_(ss);
  const poId = String(body.poId || "");
  const lines = Array.isArray(body.lines) ? body.lines : [];
  const reqDate = String(body.requestedDate || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reqDate)) {
    return { success: false, message: "Tanggal kirim wajib diisi (format yyyy-mm-dd)." };
  }
  const today = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd");
  if (reqDate < today) {
    return { success: false, message: "Tanggal kirim tidak boleh sebelum hari ini." };
  }
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "PO tidak ditemukan." };
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  let updated = 0;

  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) !== poId) continue;
    if (String(vals[i][8]) !== "PENDING") continue;
    const row = i + 2;
    let qty = Number(vals[i][6]) || Number(vals[i][5]) || 0;
    for (let j = 0; j < lines.length; j++) {
      if (Number(lines[j].row) === row && lines[j].qtyApproved !== undefined) {
        qty = parseFloat(String(lines[j].qtyApproved).replace(",", "."));
      }
    }
    if (!(qty > 0)) return { success: false, message: "Qty disetujui harus lebih dari 0." };
    sh.getRange(row, 7).setValue(qty);
    sh.getRange(row, 9).setValue("APPROVED");
    sh.getRange(row, 12).setValue(reqDate);
    sh.getRange(row, 14).setValue(now);
    updated++;
  }

  if (!updated) return { success: false, message: "Tidak ada baris PENDING di PO ini." };
  _poEvent_(ss, poId, "APPROVED", user, "Disetujui " + updated + " barang · kirim " + reqDate);
  _poBumpVer_();
  return { success: true, message: poId + " disetujui (" + updated + " baris)." };
}

function _poCancel_(ss, body, user) {
  const sh = _poSheet_(ss);
  const poId = String(body.poId || "");
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "PO tidak ditemukan." };
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  const isPriv = _g2IsPrivileged(user.role);
  // Admin boleh membatalkan PENDING & APPROVED; staf hanya PENDING (belum disetujui).
  const cancellable = isPriv ? ["PENDING", "APPROVED"] : ["PENDING"];
  const allowedDivs = (user.divisions || []).map(function (d) { return String(d).toUpperCase(); });
  let updated = 0;

  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) !== poId) continue;
    const st = String(vals[i][8] || "");
    if (cancellable.indexOf(st) === -1) continue;
    const div = String(vals[i][2] || "").toUpperCase();
    if (!isPriv && allowedDivs.length && allowedDivs.indexOf(div) === -1) continue;
    sh.getRange(i + 2, 9).setValue("CANCELLED");
    sh.getRange(i + 2, 14).setValue(now);
    updated++;
  }

  if (!updated) return { success: false, message: "PO ini tidak bisa dibatalkan (status sudah lanjut)." };
  _poEvent_(ss, poId, "CANCELLED", user, "Dibatalkan (" + updated + " baris)");
  _poBumpVer_();
  return { success: true, message: poId + " dibatalkan." };
}

function _poUpsertSupplier_(ss, itemName, supplier, wa) {
  if (!supplier) return;
  _poMetaInvalidate_();
  const sh = _poSupplierSheet_(ss);
  const last = sh.getLastRow();
  const itemKey = String(itemName || "").trim().toLowerCase();
  const supKey = String(supplier || "").trim().toLowerCase();
  const waNorm = _poWaNorm_(wa);
  if (last >= 2) {
    const vals = sh.getRange(2, 1, last - 1, 3).getValues();
    for (let i = 0; i < vals.length; i++) {
      // Kunci = pasangan (barang, supplier). Satu barang boleh punya beberapa
      // supplier, jadi jangan menimpa baris supplier lain seperti versi lama.
      if (String(vals[i][0] || "").trim().toLowerCase() === itemKey &&
          String(vals[i][1] || "").trim().toLowerCase() === supKey) {
        if (waNorm) sh.getRange(i + 2, 3).setValue(waNorm);
        return;
      }
    }
  }
  sh.appendRow([toTitleCase(itemName), supplier, waNorm || ""]);
}

/**
 * Tambah / perbarui supplier beserta daftar barang yang dia pasok.
 * body: { supplier, wa, items: [nama barang] }. Satu barang boleh punya
 * beberapa supplier — disimpan sebagai baris per pasangan (barang, supplier).
 */
function _poAddSupplier_(ss, body, user) {
  const supplier = String(body.supplier || "").trim().slice(0, 80);
  const wa = _poWaNorm_(body.wa);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!supplier) return { success: false, message: "Nama supplier wajib diisi." };
  if (!items.length) return { success: false, message: "Pilih minimal satu barang untuk supplier ini." };
  let n = 0;
  items.forEach(function (raw) {
    const name = String(raw || "").trim();
    if (!name) return;
    _poUpsertSupplier_(ss, name, supplier, wa);
    n++;
  });
  _poMetaInvalidate_();
  _poBumpVer_();
  return {
    success: true,
    message: "Supplier " + supplier + " disimpan (" + n + " barang).",
    count: n
  };
}

/**
 * Hapus pemetaan supplier. body: { supplier, item? }
 *   - dengan item → hapus pasangan (barang, supplier) itu saja
 *   - tanpa item  → hapus semua barang milik supplier tersebut
 */
function _poDelSupplier_(ss, body, user) {
  const supplier = String(body.supplier || "").trim();
  const item = String(body.item || "").trim();
  if (!supplier) return { success: false, message: "Nama supplier wajib diisi." };
  const sh = ss.getSheetByName(SHEET_SUPPLIER_NAME);
  if (!sh) return { success: false, message: "Tab SUPPLIER belum ada." };
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "Belum ada data supplier." };
  const vals = sh.getRange(2, 1, last - 1, 3).getValues();
  const supKey = supplier.toLowerCase();
  const itemKey = item.toLowerCase();
  const kept = [];
  let removed = 0;
  vals.forEach(function (r) {
    const sameSup = String(r[1] || "").trim().toLowerCase() === supKey;
    const sameItem = !item || String(r[0] || "").trim().toLowerCase() === itemKey;
    if (sameSup && sameItem) { removed++; return; }
    kept.push(r);
  });
  if (!removed) return { success: false, message: "Pemetaan supplier tidak ditemukan." };
  sh.getRange(2, 1, vals.length, 3).clearContent();
  if (kept.length) sh.getRange(2, 1, kept.length, 3).setValues(kept);
  // Buang baris kosong sisa supaya getLastRow() tidak menghitung baris hampa.
  const extra = vals.length - kept.length;
  if (extra > 0) {
    try { sh.deleteRows(2 + kept.length, extra); } catch (e) { /* biarkan kosong */ }
  }
  _poMetaInvalidate_();
  _poBumpVer_();
  return { success: true, message: "Dihapus " + removed + " baris supplier." };
}


/**
 * Kirim gabungan: menandai baris APPROVED dari BEBERAPA PO sekaligus sebagai
 * SENT (satu pesan WA per supplier, lihat "Kirim semua ke supplier").
 * body.groups = [{ supplier, wa, rows: [nomor baris sheet] }]
 * Berbeda dari _poSent_ yang hanya menerima baris milik satu PO.
 */
function _poSentBatch_(ss, body, user) {
  const sh = _poSheet_(ss);
  const groups = Array.isArray(body.groups) ? body.groups : [];
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "Belum ada data PO." };
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  let updated = 0;
  const byPo = {};   // poId → { suppliers: {}, n }

  groups.forEach(function (g) {
    const supplier = String(g.supplier || "").trim();
    const wa = _poWaNorm_(g.wa);
    const rows = Array.isArray(g.rows) ? g.rows : [];
    if (!supplier) return;
    rows.forEach(function (rn) {
      const idx = Number(rn) - 2;
      if (idx < 0 || idx >= vals.length) return;
      if (String(vals[idx][8]) !== "APPROVED") return;
      sh.getRange(Number(rn), 10).setValue(supplier);
      sh.getRange(Number(rn), 11).setValue(wa);
      sh.getRange(Number(rn), 9).setValue("SENT");
      sh.getRange(Number(rn), 14).setValue(now);
      _poUpsertSupplier_(ss, String(vals[idx][4] || ""), supplier, wa);
      updated++;
      const poId = String(vals[idx][0] || "");
      if (!byPo[poId]) byPo[poId] = { suppliers: {}, n: 0 };
      byPo[poId].suppliers[supplier] = 1;
      byPo[poId].n++;
    });
  });

  if (!updated) return { success: false, message: "Tidak ada baris APPROVED yang dikirim." };
  const poIds = Object.keys(byPo);
  poIds.forEach(function (poId) {
    const names = Object.keys(byPo[poId].suppliers).join(", ");
    _poEvent_(ss, poId, "SENT", user,
      "Dikirim ke " + names + " (gabungan " + byPo[poId].n + " barang)");
  });
  _poBumpVer_();
  return {
    success: true,
    message: updated + " barang dari " + poIds.length + " PO ditandai terkirim.",
    rows: updated,
    pos: poIds.length
  };
}

function _poSent_(ss, body, user) {
  const sh = _poSheet_(ss);
  const poId = String(body.poId || "");
  const groups = Array.isArray(body.groups) ? body.groups : [];
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "PO tidak ditemukan." };
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  let updated = 0;

  groups.forEach(function (g) {
    const supplier = String(g.supplier || "").trim();
    const wa = _poWaNorm_(g.wa);
    const rows = Array.isArray(g.rows) ? g.rows : [];
    if (!supplier) return;
    rows.forEach(function (rn) {
      const idx = Number(rn) - 2;
      if (idx < 0 || idx >= vals.length) return;
      if (String(vals[idx][0]) !== poId) return;
      if (String(vals[idx][8]) !== "APPROVED") return;
      sh.getRange(Number(rn), 10).setValue(supplier);
      sh.getRange(Number(rn), 11).setValue(wa);
      sh.getRange(Number(rn), 9).setValue("SENT");
      sh.getRange(Number(rn), 14).setValue(now);
      _poUpsertSupplier_(ss, String(vals[idx][4] || ""), supplier, wa);
      updated++;
    });
  });

  if (!updated) return { success: false, message: "Tidak ada baris APPROVED yang dikirim." };
  const sentTo = groups
    .map(function (g) { return String(g.supplier || "").trim(); })
    .filter(function (s) { return !!s; })
    .join(", ");
  _poEvent_(ss, poId, "SENT", user, sentTo ? "Dikirim ke " + sentTo : "Ditandai terkirim");
  _poBumpVer_();
  return { success: true, message: poId + " ditandai terkirim (" + updated + " baris)." };
}

/**
 * Sel summary (JUMLAH IN / STOK AKHIR) kadang belum recalculate saat script
 * baru menulis sel harian — akibatnya aplikasi membaca stok lama (kasus
 * "sedotan +15 sudah masuk di sheet, aplikasi masih -9"). Helper ini memaksa
 * summary ikut ter-update: kalau selnya formula, formula ditulis ulang supaya
 * dihitung ulang; kalau selnya angka biasa, nilainya ditambah langsung.
 */
function _poRefreshSummary_(ss, itemName, qty, dateStr) {
  try {
    const parts = String(dateStr || "").split("-");
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    if (!year || !month) return;
    const sh = getOrCreateMonthlySheet(ss, year, month);
    if (!sh) return;
    const last = sh.getLastRow();
    if (last < 4) return;

    const names = sh.getRange(4, 1, last - 3, 1).getValues();
    const key = String(itemName || "").trim().toLowerCase();
    let row = -1;
    for (let i = 0; i < names.length; i++) {
      if (String(names[i][0] || "").trim().toLowerCase() === key) { row = i + 4; break; }
    }
    if (row < 0) return;

    const lastCol = sh.getLastColumn();
    const header = sh.getRange(4, 1, 1, lastCol).getValues()[0] || [];
    const add = parseFloat(String(qty).replace(",", ".")) || 0;

    for (let c = 5; c <= lastCol; c++) {
      const h = String(header[c - 1] || "").toUpperCase().replace(/\s+/g, " ");
      const isIn = h.indexOf("JUMLAH IN") !== -1;
      const isStock = h.indexOf("STOK AKHIR") !== -1 || h.indexOf("SISA STOK") !== -1;
      if (!isIn && !isStock) continue;
      const cell = sh.getRange(row, c);
      const formula = cell.getFormula();
      if (formula) {
        cell.setFormula(formula);            // paksa recalc formula yang sama
      } else {
        const cur = parseFloat(String(cell.getValue() || "0").replace(/,/g, ".")) || 0;
        cell.setValue(Math.round((cur + add) * 1000) / 1000);
      }
    }
  } catch (e) {
    console.warn("poRefreshSummary: " + e);
  }
}

function _poReceive_(ss, body, user) {
  const sh = _poSheet_(ss);
  const poId = String(body.poId || "");
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const last = sh.getLastRow();
  if (last < 2) return { success: false, message: "PO tidak ditemukan." };
  const vals = sh.getRange(2, 1, last - 1, PO_HEADERS.length).getValues();
  const now = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss");
  const today = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd");
  const logSheet = _poLogSheet_(ss);
  let updated = 0;
  const applied = [];

  const receiverName = String(body.receiver || "").trim();
  const actorName = user.name || user.username;
  const receiverLabel = receiverName ? receiverName : actorName;

  rows.forEach(function (rn) {
    const idx = Number(rn) - 2;
    if (idx < 0 || idx >= vals.length) return;
    const r = vals[idx];
    if (String(r[0]) !== poId) return;
    if (String(r[8]) !== "SENT") return;

    const item = String(r[4] || "");
    const qty = Number(r[6]) || Number(r[5]) || 0;
    const unit = String(r[7] || "-");
    const division = String(r[2] || "-");
    const price = _poItemPrice_(ss, item);

    sh.getRange(Number(rn), 9).setValue("RECEIVED");
    sh.getRange(Number(rn), 14).setValue(now);

    logSheet.appendRow([
      "RCV-" + poId + "-" + rn,
      now,
      division,
      receiverLabel,
      "-",
      item,
      unit,
      "IN",
      qty,
      receiverName ? "Penerimaan " + poId + " (diterima oleh " + receiverName + ")" : "Penerimaan " + poId,
      price,
      Math.round(qty * price)
    ]);

    updateMonthlyMatrixCell(ss, {
      date: today,
      itemName: item,
      type: "IN",
      qty: qty,
      isEdit: false,
      oldQty: 0
    });
    // Formula summary jangan sampai ketinggalan → stok di aplikasi langsung benar.
    _poRefreshSummary_(ss, item, qty, today);
    applied.push({ name: item, qty: qty, unit: unit, division: division });
    updated++;
  });

  if (!updated) return { success: false, message: "Tidak ada baris SENT yang bisa diterima." };
  _poEvent_(ss, poId, "RECEIVED", user, receiverName ? "Barang diterima oleh " + receiverName + " (" + updated + " barang masuk stok)" : "Barang diterima (" + updated + " barang masuk stok)");
  _poBumpVer_();
  try { SpreadsheetApp.flush(); } catch (e) {}
  return {
    success: true,
    message: "Barang " + poId + " diterima, stok masuk (" + updated + " baris).",
    items: applied
  };
}

function _poSaveTemplate_(ss, body) {
  const tpl = String(body.template || "");
  if (!tpl.trim()) return { success: false, message: "Template tidak boleh kosong." };
  const sh = _poSettingsSheet_(ss);
  const last = sh.getLastRow();
  let found = false;
  if (last >= 2) {
    const keys = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || "").trim().toLowerCase() === "template") {
        sh.getRange(i + 2, 2).setValue(tpl);
        found = true;
        break;
      }
    }
  }
  if (!found) sh.appendRow(["template", tpl]);
  _poMetaInvalidate_();
  return { success: true, message: "Template pesan disimpan." };
}

function handlePOAction_(action, body, user) {
  const ss = _ss_();
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) {
      return { success: false, message: "Server sibuk, coba sebentar lagi." };
    }
    if (action === "createpo") { const r = _poCreate_(ss, body, user); if (r.success) _poBumpVer_(); return r; }
    if (action === "listpo") return _poListCached_(ss, user);
    if (action === "pocount") {
      const key = "g2_poc_" + _poVer_() + "_" + _poVisKey_(user);
      try {
        const c = CacheService.getScriptCache();
        const hit = c.get(key);
        if (hit) {
          const out = JSON.parse(hit);
          if (out && out.success) return out;
        }
      } catch (e) {}
      const res = _poCount_(ss, user);
      try { CacheService.getScriptCache().put(key, JSON.stringify(res), PO_LIST_TTL); } catch (e) {}
      return res;
    }

    if (!_g2IsPrivileged(user.role)) {
      return { success: false, message: "Aksi ini hanya untuk Admin / Super Admin." };
    }
    if (action === "poapprove") return _poApprove_(ss, body, user);
    if (action === "pocancel") return _poCancel_(ss, body, user);
    if (action === "posent") return _poSent_(ss, body, user);
    if (action === "posentbatch") return _poSentBatch_(ss, body, user);
    if (action === "poreceive") return _poReceive_(ss, body, user);
    if (action === "posavetemplate") return _poSaveTemplate_(ss, body);
    if (action === "posupplieradd") return _poAddSupplier_(ss, body, user);
    if (action === "posupplierdel") return _poDelSupplier_(ss, body, user);

    return { success: false, message: "Aksi PO tidak dikenal." };
  } catch (err) {
    return { success: false, message: String(err && err.message ? err.message : err).slice(0, 300) };
  } finally {
    lock.releaseLock();
  }
}
