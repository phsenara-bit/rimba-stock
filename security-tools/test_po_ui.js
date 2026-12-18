/**
 * Tes UI PO di DOM sungguhan (jsdom): badge notifikasi, kartu prioritas di
 * beranda, bottom sheet "Buat PO" yang ramah HP, dan pencegah PO dobel.
 *
 * Yang dijaga di sini (semuanya pernah rusak / diminta user):
 *  - Badge nav = jumlah PO, bukan jumlah item.
 *  - Kartu PO muncul di beranda (prioritas) dan bisa diklik.
 *  - Form Buat PO: input qty & tombol tambah besar (≥44px), tanpa kolom
 *    tanggal kirim (tanggal hanya diisi admin saat approve).
 *  - Tap "Kirim PO" dua kali hanya menghasilkan satu permintaan createpo.
 *
 * Jalankan: cd security-tools && npm install && node test_po_ui.js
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

const PO_ROW = ["PO-20261212-01", "2026-12-12", "KITCHEN", "Chef Rina", "Cabai Rawit", 2, 2, "kg",
  "PENDING", "", "", "", "", "2026-12-12 09:00:00"];

// PO contoh lengkap: satu baris + riwayat status (PO_LOG) untuk layar detail.
const PO_FULL = {
  poId: "PO-20261212-01", date: "2026-12-12", division: "KITCHEN", requester: "Chef Rina",
  requestedDate: "2026-12-14", notes: "buat weekend", status: "SENT",
  lines: [{ row: 2, item: "Cabai Rawit", qty: 2, qtyApproved: 2, unit: "kg", status: "SENT", supplier: "Pasar BSD", wa: "628123456789" }],
  events: [
    { at: "2026-12-12 09:00:00", status: "PENDING", by: "Chef Rina", role: "staff", note: "Permintaan dibuat (1 barang)" },
    { at: "2026-12-12 10:15:00", status: "APPROVED", by: "Ragil", role: "admin", note: "Disetujui 1 barang · kirim 2026-12-14" },
    { at: "2026-12-12 10:40:00", status: "SENT", by: "Ragil", role: "admin", note: "Dikirim ke Pasar BSD" },
  ],
};

function boot(opts) {
  const o = opts || {};
  const errors = [];
  const calls = [];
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
        calls.push(body.action);
        let payload = { success: true, transactions: [], data: [], items: [], users: [] };
        if (body.action === "pocount") payload = { success: true, pending: 3, approved: 1, sent: 0 };
        if (body.action === "listpo") payload = {
          success: true, pos: [], suppliers: o.suppliers || [], settings: {},
          // listpo sekarang membawa counts — frontend tidak lagi nembak pocount
          counts: { pending: 3, approved: 1, sent: 0 },
          ...(o.pos ? { pos: o.pos } : (o.withPO ? { pos: [o.po || PO_FULL] } : {})),
        };
        if (body.action === "createpo") payload = { success: true, poId: "PO-20261212-09", message: "PO-20261212-09 dibuat (1 barang)." };
        return { ok: true, status: 200, json: async () => payload, text: async () => "" };
      };
      window.alert = () => {};
      window.localStorage.setItem("rimba_alam_transactions_v8", JSON.stringify([]));
      window.localStorage.setItem("rimba_alam_gas_url_v4", "https://gas.local/exec");
      window.localStorage.setItem("rimba_alam_items_v8", JSON.stringify([
        { id: 1, name: "Cabai Rawit", division: "KITCHEN", unit: "kg", stock: 0, price: 25000 },
        { id: 2, name: "Bawang Merah", division: "KITCHEN", unit: "kg", stock: 1, price: 30000 },
      ]));
      window.sessionStorage.setItem("rimba_alam_session", JSON.stringify(o.session || {
        username: "ragil", name: "Ragil", role: "admin", division: "ADMIN",
        divisions: ["KITCHEN", "BAR", "PASTRY", "LAINNYA"], loginAt: new Date().toISOString(),
      }));
    },
  });
  dom.window.addEventListener("error", ev => errors.push("window.error: " + ev.message));
  return { window: dom.window, errors, calls };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // ── 1. Beranda: kartu prioritas + badge jumlah PO ────────────────────
  console.log("\n=== 1. Beranda: kartu PO & badge ===");
  {
    const { window, errors, calls } = boot();
    window.App.navigateTo("dashboard");
    await wait(120);
    const card = window.document.getElementById("poPriorityCard");
    ok("kartu prioritas PO ada di beranda", !!card && card.innerHTML.indexOf("Purchase Order") !== -1);
    // Spec 12 Des 2026: notif admin dipecah — berapa yang perlu disetujui & perlu dikirim
    ok("kartu memecah jumlah: perlu disetujui & perlu dikirim", !!card && card.textContent.indexOf("3 PO perlu disetujui") !== -1 && card.textContent.indexOf("1 PO perlu dikirim") !== -1, card && card.textContent.trim());
    ok("kartu mengarah ke halaman PO", !!card && card.innerHTML.indexOf("navigateTo('po')") !== -1);
    const badge = window.document.getElementById("poBadge");
    // Spec 12 Des 2026: badge admin = total yang belum terkirim (perlu disetujui + perlu dikirim)
    ok("badge nav PO tampil dengan angka total (3+1=4)", !!badge && badge.style.display === "block" && badge.textContent === "4", badge && badge.textContent);
    const navItems = [...window.document.querySelectorAll(".bottom-nav .nav-item")].map(b => b.getAttribute("data-page"));
    ok("PO ada di posisi kedua nav", navItems.indexOf("po") === 1, navItems);
    ok("beranda TIDAK menembak pocount terpisah", calls.indexOf("pocount") === -1, calls);
    ok("beranda cukup 1 request listpo untuk badge", calls.filter(c => c === "listpo").length === 1, calls);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 2. Dialog Buat PO ramah HP ───────────────────────────────────────
  console.log("\n=== 2. Dialog Buat PO: target sentuh & tanpa tanggal ===");
  {
    const { window, errors } = boot();
    window.PO.openCreate();
    const doc = window.document;
    const sheet = doc.querySelector("#poDialog .po-sheet");
    ok("sheet pakai layout flex (po-sheet)", !!sheet);
    ok("ada area scroll .po-body", !!doc.querySelector("#poDialog .po-body"));
    ok("kolom tanggal kirim TIDAK ada untuk staf", !doc.getElementById("poReqDate"));
    ok("keranjang inline lama sudah dihapus", !doc.getElementById("poCart"));
    ok("tombol keranjang di kanan atas ada", !!doc.querySelector("#poDialog .po-cartbtn"));
    ok("badge keranjang sembunyi saat kosong", (doc.getElementById("poCartCount") || {}).style.display === "none");
    ok("tidak ada nama supplier di layar staf", (doc.querySelector("#poDialog").textContent || "").toLowerCase().indexOf("supplier") === -1);
    const qty = doc.getElementById("poItemQty_0");
    ok("input qty ada", !!qty);
    const style = window.getComputedStyle(qty);
    ok("tinggi input qty ≥ 44px", parseFloat(style.height) >= 44, style.height);
    const add = doc.querySelector("#poItemDialog, #poDialog .po-add");
    ok("tombol tambah ≥ 44px", !!add && parseFloat(window.getComputedStyle(add).height) >= 44, add && window.getComputedStyle(add).height);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 3. Keranjang melayang + recap yang bisa diedit ───────────────────
  console.log("\n=== 3. Keranjang: badge, geter, recap ===");
  {
    const { window, calls, errors } = boot();
    window.PO.openCreate();
    window.PO.addToCart(0);
    ok("qty kosong ditolak", calls.indexOf("createpo") === -1);

    const doc = window.document;
    const input = doc.getElementById("poItemQty_0");
    input.value = "2";
    window.PO.addToCart(0);
    const badge = doc.getElementById("poCartCount");
    ok("badge keranjang jadi 1", badge && badge.style.display === "block" && badge.textContent === "1", badge && badge.textContent);
    ok("badge beranimasi geter", badge.classList.contains("shake"));

    window.PO.openCart();
    const rows = doc.querySelectorAll("#poCartBody .po-cartrow");
    ok("recap menampilkan 1 baris", rows.length === 1, rows.length);
    ok("recap punya tombol − / +", doc.querySelectorAll("#poCartBody .po-step").length === 2);
    ok("recap punya tombol hapus", !!doc.querySelector("#poCartBody .po-del"));
    ok("recap punya kolom catatan", !!doc.getElementById("poNotes"));

    window.PO.stepCart(0, 1);
    ok("tombol + menambah qty", doc.getElementById("poCartQty_0").value === "3", doc.getElementById("poCartQty_0").value);
    window.PO.stepCart(0, -1);
    ok("tombol − mengurangi qty", doc.getElementById("poCartQty_0").value === "2", doc.getElementById("poCartQty_0").value);

    const nol = calls.filter(c => c === "createpo").length;
    window.PO.submitCreate();
    window.PO.submitCreate();   // tap kedua saat request pertama belum balik
    await wait(150);
    const total = calls.filter(c => c === "createpo").length;
    ok("hanya satu createpo terkirim", total === nol + 1, { nol, total });
    ok("dialog tertutup setelah sukses", !window.document.getElementById("poDialog").classList.contains("show"));
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 3b. Stok lokal ikut naik setelah PO diterima ─────────────────────
  console.log("\n=== 3b. applyIncomingStock (bug stok -9) ===");
  {
    const { window, errors } = boot();
    const before = window.DataService.getAllItems("ALL").find(i => i.name === "Cabai Rawit").stock;
    const updated = window.DataService.applyIncomingStock("Cabai Rawit", 15);
    ok("stok bertambah 15", updated && updated.stock === before + 15, { before, after: updated && updated.stock });
    const reload = window.localStorage.getItem("rimba_alam_items_v8") || "";
    ok("perubahan tersimpan ke storage", reload.indexOf("Cabai Rawit") !== -1);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 4. Detail PO: riwayat status siapa & kapan ───────────────────────
  console.log("\n=== 4. Detail PO (riwayat status) ===");
  {
    const { window, errors } = boot({ withPO: true, po: PO_FULL });
    window.PO.renderPage();
    await wait(120);
    window.PO.setFilter("ALL");            // admin default filter = PENDING
    await wait(80);
    const card = window.document.querySelector("#poList .card");
    ok("kartu PO bisa diklik ke detail", !!card && card.getAttribute("onclick").indexOf("openDetail") !== -1);
    ok("kartu admin menampilkan supplier", !!card && card.textContent.indexOf("Pasar BSD") !== -1);
    ok("kartu merangkum status terakhir + pelakunya", !!card && /SENT|Dikirim/.test(card.textContent) && card.textContent.indexOf("Ragil") !== -1, card && card.textContent.trim());

    window.PO.openDetail("PO-20261212-01");
    const dlg = window.document.getElementById("poDialog");
    const txt = dlg.textContent;
    ok("detail memuat 3 langkah status", dlg.querySelectorAll(".po-body > div").length >= 3);
    ok("detail menyebut pembuat PO", txt.indexOf("Chef Rina") !== -1);
    ok("detail menyebut pelaku (nama saja, tanpa (Admin))", txt.indexOf("Ragil") !== -1 && txt.indexOf("(Admin)") === -1, txt.slice(0, 200));
    ok("detail memuat waktu perubahan", /12 Des 2026 \d{2}:\d{2}/.test(txt), txt.slice(0, 200));
    ok("detail menyebut pengiriman ke supplier", txt.indexOf("Dikirim ke Pasar BSD") !== -1);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 4b. Staf tidak melihat supplier + bisa batalkan PENDING ─────────
  console.log("\n=== 4b. Supplier tidak muncul untuk staf ===");
  {
    const { window, errors } = boot({
      withPO: true, po: PO_FULL,
      session: { username: "rina", name: "Chef Rina", role: "staff", division: "KITCHEN", divisions: ["KITCHEN"], loginAt: new Date().toISOString() },
    });
    window.PO.renderPage();
    await wait(120);
    const card = window.document.querySelector("#poList .card");
    ok("kartu staf tanpa nama supplier", !!card && card.textContent.indexOf("Pasar BSD") === -1, card && card.textContent.trim());
    window.PO.openDetail("PO-20261212-01");
    const txt = window.document.getElementById("poDialog").textContent;
    ok("detail staf tanpa supplier di daftar barang", txt.indexOf("Pasar BSD") === -1);
    ok("detail staf tetap menampilkan pelaku (nama saja, tanpa (Admin))", txt.indexOf("Ragil") !== -1 && txt.indexOf("(Admin)") === -1);
    ok("tidak ada error konsol", errors.length === 0, errors);

    // Staf bisa batalkan PO sendiri selama masih PENDING
    const pendingPO2 = { ...PO_FULL, status: "PENDING", lines: [{ ...PO_FULL.lines[0], status: "PENDING" }], events: [] };
    const { window: w2 } = boot({ withPO: true, po: pendingPO2, session: { username: "rina", name: "Chef Rina", role: "staff", division: "KITCHEN", divisions: ["KITCHEN"], loginAt: new Date().toISOString() } });
    w2.PO.renderPage();
    await wait(120);
    const card2 = w2.document.querySelector("#poList .card");
    ok("tombol Batalkan ada untuk staf (PENDING)", !!card2 && card2.textContent.indexOf("Batalkan") !== -1);
  }

  // ── 4c. Tombol Buat PO besar untuk staf ──────────────────────────────
  console.log("\n=== 4c. Tombol Buat PO besar ===");
  {
    const { window, errors } = boot({
      session: { username: "rina", name: "Chef Rina", role: "staff", division: "KITCHEN", divisions: ["KITCHEN"], loginAt: new Date().toISOString() },
    });
    window.PO.renderPage();
    await wait(120);
    const btn = [...window.document.querySelectorAll("#poContent button")].find(b => /Buat PO/i.test(b.textContent));
    ok("tombol Buat PO ada di halaman PO", !!btn);
    ok("tombol selebar layar", !!btn && /width:\s*100%/.test(btn.getAttribute("style") || ""), btn && btn.getAttribute("style"));
    ok("tulisan tombol besar (≥ .9rem)", !!btn && /\.9[05]rem/.test(btn.getAttribute("style") || ""));
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 5. Approve: tanggal wajib, qty admin bisa diubah ─────────────────
  console.log("\n=== 5. Dialog approve ===");
  {
    const pendingPO = {
      poId: "PO-20261212-01", date: "2026-12-12", division: "KITCHEN", requester: "Chef Rina",
      requestedDate: "", notes: "", status: "PENDING",
      lines: [{ row: 2, item: "Cabai Rawit", qty: 2, qtyApproved: 2, unit: "kg", status: "PENDING", supplier: "", wa: "" }],
      events: [{ at: "2026-12-12 09:00:00", status: "PENDING", by: "Chef Rina", role: "staff", note: "Permintaan dibuat (1 barang)" }],
    };
    const { window, calls, errors } = boot({ withPO: true, po: pendingPO });
    window.PO.renderPage();
    await wait(120);
    window.PO.openApprove("PO-20261212-01");
    const dateEl = window.document.getElementById("poApprDate");
    ok("kolom tanggal kirim ada saat approve", !!dateEl);
    ok("tanggal default = hari ini", !!dateEl && /^\d{4}-\d{2}-\d{2}$/.test(dateEl.value), dateEl && dateEl.value);
    ok("input qty approve ada", !!window.document.getElementById("poAppr_2"));
    const before = calls.filter(c => c === "poapprove").length;
    window.PO.submitApprove("PO-20261212-01");
    await wait(120);
    ok("approve mengirim poapprove", calls.filter(c => c === "poapprove").length === before + 1);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 6. Spec 12 Des 2026: tombol aksi berwarna/besar + dialog terima ───
  console.log("\n=== 6. Tombol aksi & dialog terima ===");
  {
    const approvedPO = {
      poId: "PO-20261212-02", date: "2026-12-12", division: "KITCHEN", requester: "Chef Rina",
      requestedDate: "", notes: "", status: "APPROVED",
      lines: [{ row: 2, item: "Cabai Rawit", qty: 2, qtyApproved: 2, unit: "kg", status: "APPROVED", supplier: "Pasar BSD", wa: "628123456789" }],
      events: [],
    };

    // Daftar SENT → tombol "Barang Datang" disamain dengan "Tandai Terkirim"
    const sentPO = { ...approvedPO, poId: "PO-20261212-03", status: "SENT",
      lines: [{ ...approvedPO.lines[0], status: "SENT" }] };
    const { window: w2 } = boot({ withPO: true, po: sentPO });
    w2.PO.setFilter("ALL");
    w2.PO.renderPage();
    await wait(120);
    const listHtml = w2.document.getElementById("poList").innerHTML;
    ok("tombol Barang Datang dirender", listHtml.indexOf("Barang Datang") !== -1);
    ok("Barang Datang berwarna (samain Tandai: biru #2563eb)", listHtml.indexOf("background:#2563eb") !== -1);
    // Spec 12 Des (rev): semua tombol PO = ukuran .btn dasar, TANPA override inline (biar seragam).
    const bdBtn = [...w2.document.querySelectorAll("#poList button")].find(b => b.textContent.indexOf("Barang Datang") !== -1);
    ok("Barang Datang pakai ukuran dasar (tanpa override inline)", !!bdBtn && !bdBtn.style.fontSize && !bdBtn.style.padding, bdBtn && bdBtn.getAttribute("style"));

    // Dialog kirim → "Tandai Terkirim" berwarna + besar
    const { window, errors } = boot({ withPO: true, po: approvedPO });
    window.PO.renderPage();
    await wait(120);
    window.PO.openSend("PO-20261212-02");
    await wait(80);
    const dlg = window.document.getElementById("poDialog");
    const dlgHtml = dlg ? dlg.innerHTML : "";
    ok("dialog kirim memuat tombol Tandai Terkirim", dlgHtml.indexOf("Tandai Terkirim") !== -1);
    ok("Tandai Terkirim berwarna biru", dlgHtml.indexOf("background:#2563eb") !== -1);
    const tdBtn = [...window.document.querySelectorAll("#poDialog button")].find(b => b.textContent.indexOf("Tandai Terkirim") !== -1);
    ok("Tandai Terkirim pakai ukuran dasar (tanpa override inline)", !!tdBtn && !tdBtn.style.fontSize && !tdBtn.style.padding, tdBtn && tdBtn.getAttribute("style"));
    ok("tidak ada error konsol (kirim)", errors.length === 0, errors);

    // Dialog terima → placeholder "Diterima oleh" + tombol universal "Terima Barang"
    const { window: w3 } = boot({ withPO: true, po: PO_FULL });
    w3.PO.renderPage();
    await wait(120);
    w3.PO.openReceive("PO-20261212-01");
    await wait(80);
    const dlg3 = w3.document.getElementById("poDialog");
    const html3 = dlg3 ? dlg3.innerHTML : "";
    ok("placeholder penerima = Diterima oleh", html3.indexOf('placeholder="Diterima oleh"') !== -1);
    ok("tidak ada teks lama 'Nama yang menerima barang'", html3.indexOf("Nama yang menerima barang") === -1);
    ok("tombol tidak lagi menyebut 'grup'", html3.indexOf("grup") === -1);
    ok("tombol Terima Barang ada & berwarna", html3.indexOf("Terima Barang") !== -1 && html3.indexOf("background:#16a34a") !== -1);
    const tbBtn = [...w3.document.querySelectorAll("#poDialog button")].find(b => b.textContent.indexOf("Terima Barang") !== -1);
    ok("Terima Barang pakai ukuran dasar (tanpa override inline)", !!tbBtn && !tbBtn.style.fontSize && !tbBtn.style.padding, tbBtn && tbBtn.getAttribute("style"));
  }

  // ── 7. Spec 12 Des (rev): tanggal di kartu = tanggal aksi status ─────
  console.log("\n=== 7. Tanggal kartu = tanggal aksi status ===");
  {
    // APPROVED: diajukan 10 Des, disetujui 11 Des 14:30 → kartu harus tampilkan 11 Des (bukan 10 Des)
    const approved = {
      poId: "PO-DATE-AP", date: "2026-12-10", division: "KITCHEN", requester: "Dedi",
      requestedDate: "2026-12-14", status: "APPROVED", notes: "",
      lines: [{ row: 2, item: "Ayam Utuh", qty: 5, qtyApproved: 5, unit: "EKOR", status: "APPROVED", supplier: "MARDI CILS" }],
      events: [
        { at: "2026-12-10 09:00:00", status: "PENDING", by: "Dedi", role: "staff", note: "" },
        { at: "2026-12-11 14:30:00", status: "APPROVED", by: "Angel", role: "admin", note: "" }
      ]
    };
    const { window, errors } = boot({ withPO: true, po: approved });
    window.PO.renderPage();
    await wait(120);
    window.PO.setFilter("ALL");
    await wait(80);
    const card = window.document.querySelector("#poList .card");
    const txt = card ? card.textContent : "";
    ok("kartu APPROVED = tanggal setujui (11 Des), bukan tanggal pengajuan (10 Des)",
       txt.indexOf("11 Des 2026") !== -1 && txt.indexOf("10 Des 2026") === -1, txt.trim().slice(0, 140));
    ok("tanggal kirim diminta (14 Des) tidak lagi ditampilkan di kartu", txt.indexOf("14 Des 2026") === -1, txt.trim().slice(0, 140));
    ok("tidak ada error konsol (approved)", errors.length === 0, errors);
  }
  {
    // PENDING: tanggal pengajuan tetap tampil (memang itu tanggal aksinya)
    const pending = {
      poId: "PO-DATE-PD", date: "2026-12-10", division: "BAR", requester: "Onad",
      status: "PENDING", notes: "", requestedDate: "",
      lines: [{ row: 2, item: "Sirup Marjan", qty: 2, qtyApproved: 0, unit: "BOTOL", status: "PENDING", supplier: "" }],
      events: []
    };
    const { window: w2 } = boot({ withPO: true, po: pending });
    w2.PO.renderPage();
    await wait(120);
    w2.PO.setFilter("ALL");
    await wait(80);
    const card2 = w2.document.querySelector("#poList .card");
    const txt2 = card2 ? card2.textContent : "";
    ok("kartu PENDING = tanggal pengajuan (10 Des)", txt2.indexOf("10 Des 2026") !== -1, txt2.trim().slice(0, 140));
  }

  // ── 8. Spec 12 Des: popup konfirmasi sebelum eksekusi "terima" ───────
  console.log("\n=== 8. Konfirmasi sebelum terima ===");
  {
    const { window, errors, calls } = boot({ withPO: true, po: PO_FULL }); // PO_FULL = SENT
    window.PO.renderPage();
    await wait(120);
    window.PO.setFilter("ALL");
    await wait(80);
    window.PO.openReceive("PO-20261212-01");
    await wait(80);
    ok("belum ada poreceive sebelum konfirmasi", calls.indexOf("poreceive") === -1, calls);

    window.PO.confirmReceive(0);
    await wait(50);
    const conf = window.document.getElementById("confirmDialog");
    ok("popup konfirmasi muncul (show)", !!conf && conf.classList.contains("show"), conf && conf.className);
    const yesBtn = window.document.getElementById("btnConfirmYes");
    ok("tombol ya berganti jadi 'Ya, Terima'", !!yesBtn && yesBtn.textContent.indexOf("Terima") !== -1, yesBtn && yesBtn.textContent);
    ok("z-index dialog konfirmasi diangkat di atas dialog terima", !!conf && parseInt(conf.style.zIndex || "0", 10) > 100, conf && conf.style.zIndex);
    ok("tetap belum eksekusi sebelum klik ya", calls.indexOf("poreceive") === -1, calls);

    // Batal → konfirmasi tutup, poreceive TIDAK jalan, dialog terima masih ada
    window.document.getElementById("btnConfirmNo").onclick();
    await wait(30);
    ok("batal: konfirmasi tertutup", !!conf && !conf.classList.contains("show"));
    ok("batal: poreceive tidak dipanggil", calls.indexOf("poreceive") === -1, calls);
    ok("batal: dialog terima masih terbuka", !!window.document.getElementById("poDialog") && window.document.getElementById("poDialog").classList.contains("show"));

    // Ulangi → konfirmasi → Ya → poreceive dieksekusi
    window.PO.openReceive("PO-20261212-01");
    await wait(80);
    window.PO.confirmReceive(0);
    await wait(50);
    window.document.getElementById("btnConfirmYes").onclick();
    await wait(100);
    ok("setelah 'Ya, Terima': poreceive dieksekusi", calls.indexOf("poreceive") !== -1, calls);
    ok("konfirmasi tertutup setelah ya", !!conf && !conf.classList.contains("show"));
    ok("z-index dialog konfirmasi dikembalikan", !!conf && !conf.style.zIndex, conf && conf.style.zIndex);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 9. Spec 12 Des: sesudah terima PO, riwayat disegarkan (refetch txn) ──
  console.log("\n=== 9. Riwayat disegarkan setelah terima PO ===");
  {
    const { window, errors } = boot({ withPO: true, po: PO_FULL }); // PO_FULL = SENT
    // Intip syncHistoryInBackground: submitReceive WAJIB memanggilnya dengan force=true
    // (melewati throttle 60 dtk) supaya _transactions lokal langsung ter-update.
    let shbForce = null;
    const origSHB = window.App.syncHistoryInBackground;
    ok("App.syncHistoryInBackground diekspor (public)", typeof origSHB === "function");
    window.App.syncHistoryInBackground = function (force) { shbForce = force; return origSHB.apply(this, arguments); };

    window.PO.renderPage();
    await wait(120);
    window.PO.setFilter("ALL");
    await wait(80);
    window.PO.openReceive("PO-20261212-01");
    await wait(80);
    window.PO.confirmReceive(0);
    await wait(50);
    window.document.getElementById("btnConfirmYes").onclick();
    // Poll rantai async (api(poreceive).then → syncHistoryInBackground(true)) — jangan asumsi timing.
    for (let t = 0; t < 40 && shbForce === null; t++) await wait(25);
    ok("terima PO memanggil syncHistoryInBackground dengan force=true", shbForce === true, shbForce);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 10. Barang dengan >1 supplier: admin pilih di langkah kirim ──
  console.log("\n=== 10. Pilih supplier untuk barang multi-supplier ===");
  {
    const SUPPS = [
      { item: "Cabai Rawit", supplier: "Pasar BSD", wa: "628111" },
      { item: "Cabai Rawit", supplier: "Pasar Modern", wa: "628222" },
    ];
    const po = {
      poId: "PO-20261215-01", date: "2026-12-15", division: "KITCHEN", requester: "Chef Rina",
      requestedDate: "2026-12-16", notes: "", status: "APPROVED",
      lines: [{ row: 2, item: "Cabai Rawit", qty: 2, qtyApproved: 2, unit: "kg", status: "APPROVED", supplier: "", wa: "" }],
      events: []
    };
    const { window, errors } = boot({ withPO: true, po: po, suppliers: SUPPS });
    window.PO.renderPage();
    await wait(150);
    window.PO.openSend("PO-20261215-01");
    await wait(100);
    const dlg = window.document.querySelector("#poDialog");
    const txt = (dlg && dlg.textContent) || "";
    ok("muncul kartu 'Pilih supplier'", /Pilih supplier/i.test(txt), txt.slice(0, 160));
    const sel = dlg.querySelector("select");
    ok("dropdown supplier berisi 2 pilihan + placeholder", !!sel && sel.options.length === 3, sel && sel.options.length);
    ok("pilihan memuat Pasar BSD & Pasar Modern",
      !!sel && /Pasar BSD/.test(sel.textContent) && /Pasar Modern/.test(sel.textContent), sel && sel.textContent);
    sel.value = "Pasar Modern";
    sel.dispatchEvent(new window.Event("change"));
    await wait(80);
    const dlg2 = window.document.querySelector("#poDialog");
    const t2 = (dlg2 && dlg2.textContent) || "";
    ok("setelah dipilih, kartu 'Pilih supplier' hilang", !/Pilih supplier/i.test(t2), t2.slice(0, 160));
    ok("grup supplier Pasar Modern muncul", /Pasar Modern/.test(t2), t2.slice(0, 160));
    const waInput = dlg2.querySelector("input[placeholder*='No WA']");
    ok("no WA terisi otomatis dari pemetaan", !!waInput && waInput.value === "628222", waInput && waInput.value);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 11. Pesan WA: akhiran "(Kitchen)" tidak ikut terkirim ──
  console.log("\n=== 11. Nama barang di pesan WA tanpa akhiran divisi ===");
  {
    const po = {
      poId: "PO-20261218-01", date: "2026-12-18", division: "KITCHEN", requester: "Dedi",
      requestedDate: "2026-12-19", notes: "", status: "APPROVED",
      lines: [{ row: 2, item: "Keju (Kitchen)", qty: 10, qtyApproved: 10, unit: "KG", status: "APPROVED", supplier: "MUNADI", wa: "6285218824087" }],
      events: []
    };
    const supps = [{ item: "Keju (Kitchen)", supplier: "MUNADI", wa: "6285218824087" }];
    const { window, errors } = boot({ withPO: true, po: po, suppliers: supps });
    window.PO.renderPage();
    await wait(150);
    window.PO.openSend("PO-20261218-01");
    await wait(120);
    const pre = window.document.querySelector("#poDialog pre");
    const msg = (pre && pre.textContent) || "";
    ok("pesan WA memuat Keju tanpa '(Kitchen)'", /- Keju — 10 KG/.test(msg), msg);
    ok("tidak ada '(Kitchen)' di pesan WA", msg.indexOf("(Kitchen)") === -1, msg);
    ok("tautan wa.me ikut bersih", (() => {
      const a = window.document.getElementById("poWaLink_0");
      return !!a && decodeURIComponent(a.href).indexOf("Keju (Kitchen)") === -1 && decodeURIComponent(a.href).indexOf("- Keju — ")!==-1;
    })());
    ok("nama asli di daftar barang layar tetap utuh", ((window.document.querySelector("#poDialog .dialog-body")||{}).textContent||"").indexOf("Keju (Kitchen)") !== -1);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  // ── 12. Kirim semua ke supplier: 2 PO, 1 supplier → 1 pesan ────────
  console.log("\n=== 12. Kirim semua (gabung lintas PO, satu WA per supplier) ===");
  {
    const poA = {
      poId: "PO-20261218-01", date: "2026-12-18", division: "KITCHEN", requester: "Dedi",
      requestedDate: "2026-12-19", notes: "", status: "APPROVED",
      lines: [{ row: 2, item: "Cabai Rawit", qty: 2, qtyApproved: 2, unit: "kg", status: "APPROVED", supplier: "Pasar BSD", wa: "628111" }],
      events: []
    };
    const poB = {
      poId: "PO-20261218-02", date: "2026-12-18", division: "KITCHEN", requester: "Dedi",
      requestedDate: "2026-12-19", notes: "", status: "APPROVED",
      lines: [{ row: 3, item: "Bawang Merah", qty: 3, qtyApproved: 3, unit: "kg", status: "APPROVED", supplier: "Pasar BSD", wa: "628111" }],
      events: []
    };
    const supps = [{ item: "Cabai Rawit", supplier: "Pasar BSD", wa: "628111" }];
    const { window, errors, calls } = boot({ pos: [poA, poB], suppliers: supps });
    window.PO.renderPage();
    await wait(150);
    ok("admin lihat tombol 'Kirim semua ke supplier'", (window.document.getElementById("poContent").textContent || "").indexOf("Kirim semua ke supplier") !== -1);
    window.PO.openSendAll();
    await wait(120);
    const dlg = window.document.querySelector("#poDialog");
    const txt = (dlg && dlg.textContent) || "";
    ok("dialog 'Kirim Semua ke Supplier' terbuka", /Kirim Semua ke Supplier/.test(txt), txt.slice(0, 120));
    ok("hanya SATU kartu supplier untuk dua PO", (txt.match(/Pasar BSD/g) || []).length >= 1 && (txt.match(/Buka WA/g) || []).length === 1, txt.slice(0, 200));
    const pre = dlg.querySelector("pre");
    const msg = (pre && pre.textContent) || "";
    ok("satu pesan memuat barang dari KEDUA PO", /Cabai Rawit/.test(msg) && /Bawang Merah/.test(msg), msg);
    ok("pesan memakai tanggal kirim hari ini", /Dikirim: \d{1,2} \w{3} \d{4}/.test(msg), msg);
    ok("kartu menyebut 2 PO", /2 PO: PO-20261218-01, PO-20261218-02/.test(txt), txt.slice(0, 300));
    window.PO.markSentAll(0);
    await wait(60);
    const cf = window.document.getElementById("confirmDialog");
    const cs = (window.document.getElementById("confirmSummary") || {}).textContent || "";
    ok("Tandai Terkirim minta konfirmasi dulu", !!cf && cf.classList.contains("show"));
    ok("belum mengirim sebelum dikonfirmasi", calls.indexOf("posentbatch") === -1, calls);
    ok("konfirmasi menyebut supplier + jumlah barang", cs.indexOf("Pasar BSD") !== -1 && /2 barang/.test(cs), cs);
    ok("konfirmasi menyebut kedua PO", /PO-20261218-01/.test(cs) && /PO-20261218-02/.test(cs), cs);
    ok("konfirmasi di atas dialog kirim (z 300)", cf.style.zIndex === "300", cf.style.zIndex);
    cf.querySelector("#btnConfirmNo").onclick(); await wait(40);
    ok("Batal tidak mengirim apa pun", calls.indexOf("posentbatch") === -1, calls);
    window.PO.markSentAll(0);
    await wait(60);
    window.document.getElementById("btnConfirmYes").onclick();
    await wait(150);
    ok("Ya, Tandai Terkirim memakai posentbatch", calls.indexOf("posentbatch") !== -1, calls);
    ok("tidak memanggil posent per-PO", calls.indexOf("posent") === -1, calls);
    ok("tidak ada error konsol", errors.length === 0, errors);
  }

  console.log("\n" + (fail ? "ADA YANG GAGAL" : "SEMUA LULUS") + ": " + pass + " lulus, " + fail + " gagal");
  process.exit(fail ? 1 : 0);
})();