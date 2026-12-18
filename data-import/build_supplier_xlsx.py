"""
Bangun Excel SUPPLIER dari sheet sumber (1 supplier = 1 tab) menjadi tabel
datar siap import, sekaligus dicocokkan dengan katalog ORI (DAILY STOK RIMBA ALAM).

Sumber : https://docs.google.com/spreadsheets/d/1Ta53fdISxePnLOfZjaL0dzsN5lr8t9EwkFeSPE__8oA
Katalog: https://docs.google.com/spreadsheets/d/1c3MZCeH_lWR1ya948AGhhvQQznNN2J7lKTTnUsfKXws (Des 2026)
Hasil  : /home/xellium/rimba-stock/data-import/supplier-rimba-alam.xlsx

Tab hasil:
  SUPPLIER      tabel datar: No | Supplier | No WA | Barang | Satuan | Nama asli | Status
  PERLU DICEK   barang yang namanya beda dengan katalog — pilih nama yang benar
  KATALOG ORI   449 item dari sheet ORI (Item | Divisi | Stok | Satuan | Harga)
  RINGKASAN     supplier + jumlah barang + nomor WA
  ASLI          salinan apa adanya dari sumber
  CATATAN       temuan yang perlu dibetulkan manusia
"""
import json
import re
import urllib.parse
import urllib.request
import zipfile
from xml.etree import ElementTree as ET

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

SRC = "/tmp/sheet_target.xlsx"
OUT = "/home/xellium/rimba-stock/data-import/supplier-rimba-alam.xlsx"
SA = "/home/xellium/cfd/.sa.json"
ORI_ID = "1c3MZCeH_lWR1ya948AGhhvQQznNN2J7lKTTnUsfKXws"

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RELNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


# ── 1. baca sheet sumber (xlsx lama) ─────────────────────────────────────
def load_source(path):
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        ss = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in ss.iter(MAIN + "si"):
            shared.append("".join(t.text or "" for t in si.iter(MAIN + "t")))

    wbxml = ET.fromstring(z.read("xl/workbook.xml"))
    order = [(s.get("name"), s.get(RELNS + "id")) for s in wbxml.iter(MAIN + "sheet")]
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    relmap = {r.get("Id"): r.get("Target") for r in rels}

    def colnum(ref):
        letters = "".join(ch for ch in ref if ch.isalpha())
        n = 0
        for ch in letters:
            n = n * 26 + (ord(ch) - 64)
        return n

    def read(path_in):
        root = ET.fromstring(z.read("xl/" + path_in.replace("xl/", "")))
        rows = {}
        for row in root.iter(MAIN + "row"):
            r = int(row.get("r"))
            cells = {}
            for c in row.iter(MAIN + "c"):
                ref, t = c.get("r"), c.get("t")
                v, isel = c.find(MAIN + "v"), c.find(MAIN + "is")
                val = ""
                if t == "s" and v is not None:
                    val = shared[int(v.text)]
                elif t == "inlineStr" and isel is not None:
                    val = "".join(x.text or "" for x in isel.iter(MAIN + "t"))
                elif v is not None:
                    val = v.text
                if val not in (None, ""):
                    cells[colnum(ref)] = str(val).strip()
            if cells:
                rows[r] = cells
        return rows

    return {name: read(relmap[rid]) for name, rid in order}


# ── 2. baca katalog ORI ──────────────────────────────────────────────────
KATALOG_JSON = "/tmp/katalog_ori.json"


def load_catalog():
    """Katalog dibaca dari JSON hasil dump_katalog.py (venv ini tidak punya
    google-auth, jadi bagian Google dijalankan python sistem)."""
    with open(KATALOG_JSON, encoding="utf-8") as f:
        return json.load(f)


# ── 3. ubah sumber jadi daftar datar ────────────────────────────────────
def flatten(raw):
    per_supplier, records = [], []
    for supplier, rows in raw.items():
        wa, items = "", []
        for r in sorted(rows):
            cells = rows[r]
            joined = " ".join(cells.values()).lower()
            if joined.startswith("tlpn"):
                for i in sorted(cells):
                    if re.search(r"\d", cells[i]) and "tlpn" not in cells[i].lower():
                        wa = cells[i]
                        break
                continue
            if "nama item" in joined:
                continue
            name = cells.get(2, "").strip()
            sat = cells.get(3, "").strip()
            if not name:
                continue
            items.append((name, sat))
        per_supplier.append({"supplier": supplier, "wa": wa, "items": items})
        for name, sat in items:
            records.append({"supplier": supplier, "wa": wa, "name": name, "sat": sat})
    return per_supplier, records


# ── 4. cocokkan dengan katalog ──────────────────────────────────────────
# Salah ketik yang sudah jelas: dipetakan manual, bukan ditebak algoritma.
OVERRIDES = {"sayam ayam": "Sayap Ayam"}


def _tokens(s):
    return [t for t in re.split(r"[\s/@_=]+", s.lower()) if t]


def match(records, catalog):
    byname = {c["name"].lower(): c for c in catalog}
    # "Master ..." = porsi menu matang, bukan bahan mentah. Jangan pernah
    # dijadikan kandidat untuk bahan mentah (dulu "Dada Fillet" nyocok ke
    # "Master Telur Dadar").
    pool = [c for c in catalog if not c["name"].lower().startswith("master ")]

    def take(rec, cand, status):
        rec["status"] = status
        rec["target"] = cand["name"]
        rec["kandidat"] = [cand["name"]]
        rec["div"] = cand["div"]
        rec["sat_kat"] = cand["sat"]

    for rec in records:
        key = rec["name"].lower().strip()

        if key in byname:
            take(rec, byname[key], "COCOK")
            continue

        if key in OVERRIDES:
            tgt = OVERRIDES[key]
            cand = byname.get(tgt.lower()) or next(c for c in pool if c["name"] == tgt)
            take(rec, cand, "MIRIP")
            rec["note"] = "Salah ketik di sumber: %r -> %r" % (rec["name"], cand["name"])
            continue

        # 1) nama katalog diawali kata yang sama
        prefix = [c for c in pool if c["name"].lower().startswith(key)]
        # 2) semua kata kueri ada di nama katalog
        qt = _tokens(key)
        tok = [c for c in pool if qt and all(t in _tokens(c["name"]) for t in qt)]
        # 3) cocokkan kata pertama saja (mis. "Lemak Sapi" -> "Lemak")
        first = qt[0] if qt else ""
        fpref = [c for c in pool if first and c["name"].lower().startswith(first)] if qt else []

        for group in (prefix, tok, fpref):
            if len(group) == 1:
                take(rec, group[0], "MIRIP")
                break
            if len(group) > 1:
                rec["status"] = "PILIH"
                rec["target"] = ""
                # yang paling pendek namanya biasanya yang paling tepat
                rec["kandidat"] = [c["name"] for c in sorted(group, key=lambda x: len(x["name"]))]
                rec["div"] = ""
                rec["sat_kat"] = ""
                break
        else:
            rec["status"] = "TIDAK ADA"
            rec["target"] = ""
            rec["kandidat"] = []
            rec["div"] = ""
            rec["sat_kat"] = ""
    return records


# ── 5. tulis workbook ───────────────────────────────────────────────────
HDR_FILL = PatternFill("solid", fgColor="0D47A1")
SUB_FILL = PatternFill("solid", fgColor="E8F5E9")
WARN_FILL = PatternFill("solid", fgColor="FFF3E0")
BAD_FILL = PatternFill("solid", fgColor="FFEBEE")
HDR_FONT = Font(bold=True, color="FFFFFF", size=10)
THIN = Side(style="thin", color="D0D0D0")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def head(ws, ncol, widths):
    for c in range(1, ncol + 1):
        cell = ws.cell(row=1, column=c)
        cell.fill = HDR_FILL
        cell.font = HDR_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 22
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w


def frame(ws, ncol, wrap_cols=()):
    for row in ws.iter_rows(min_row=2, max_row=ws.max_row, max_col=ncol):
        for cell in row:
            cell.border = BORDER
            cell.alignment = Alignment(vertical="top",
                                       wrap_text=cell.column in wrap_cols)


def main():
    raw = load_source(SRC)
    catalog = load_catalog()
    per_supplier, records = flatten(raw)
    match(records, catalog)
    records.sort(key=lambda x: (x["supplier"].lower(), x["name"].lower()))

    wb = Workbook()

    # SUPPLIER
    ws = wb.active
    ws.title = "SUPPLIER"
    ws.append(["No", "SUPPLIER", "NO WA", "BARANG (untuk app)",
               "SATUAN", "NAMA ASLI (sumber)", "STATUS"])
    for i, rec in enumerate(records, 1):
        ws.append([i, rec["supplier"], rec["wa"],
                   rec["target"], rec["sat_kat"] or rec["sat"],
                   rec["name"], rec["status"]])
    head(ws, 7, [6, 24, 17, 30, 11, 26, 13])
    frame(ws, 7)
    for row in ws.iter_rows(min_row=2, max_row=ws.max_row, max_col=7):
        st = row[6].value
        if st == "COCOK":
            row[6].fill = SUB_FILL
        elif st in ("MIRIP", "PILIH"):
            row[6].fill = WARN_FILL
        elif st == "TIDAK ADA":
            row[6].fill = BAD_FILL
        row[3].font = Font(bold=True, size=10)
    ws.auto_filter.ref = "A1:G%d" % ws.max_row

    # PERLU DICEK
    ws2 = wb.create_sheet("PERLU DICEK")
    ws2.append(["SUPPLIER", "BARANG DI SUMBER", "KANDIDAT DI KATALOG ORI",
                "HARUS DIPILIH / DIBETULKAN", "CATATAN"])
    need = [r for r in records if r["status"] != "COCOK"]
    for rec in need:
        kad = "\n".join(rec["kandidat"]) if rec["kandidat"] else "(tidak ada yang mirip)"
        if rec["status"] == "PILIH":
            act = "Pilih salah satu kandidat, tulis persis di kolom BARANG sheet SUPPLIER."
        elif rec["status"] == "MIRIP":
            act = "Dicek: pakai '{}' kalau memang barang yang sama.".format(rec["target"])
        else:
            act = "Belum ada di katalog. Buat barang baru dulu di app, atau betulkan nama."
        ws2.append([rec["supplier"], rec["name"], kad, act, rec.get("note", "")])
    head(ws2, 5, [24, 24, 38, 54, 42])
    frame(ws2, 5, wrap_cols=(3, 4, 5))
    for row in ws2.iter_rows(min_row=2, max_row=ws2.max_row, max_col=5):
        row[1].font = Font(bold=True, size=10)
        row[0].fill = WARN_FILL

    # KATALOG ORI
    ws3 = wb.create_sheet("KATALOG ORI")
    ws3.append(["NO", "ITEM", "DIVISI", "STOK AKHIR", "SATUAN", "RP/COST"])
    for i, c in enumerate(catalog, 1):
        ws3.append([i, c["name"], c["div"], c["stok"], c["sat"], c["harga"]])
    head(ws3, 6, [6, 36, 10, 12, 10, 14])
    frame(ws3, 6)
    ws3.auto_filter.ref = "A1:F%d" % ws3.max_row

    # RINGKASAN
    ws4 = wb.create_sheet("RINGKASAN")
    ws4.append(["SUPPLIER", "NO WA", "JUMLAH BARANG", "SUDAH COCOK", "PERLU DICEK", "DAFTAR BARANG"])
    for s in sorted(per_supplier, key=lambda x: x["supplier"].lower()):
        mine = [r for r in records if r["supplier"] == s["supplier"]]
        okn = len([r for r in mine if r["status"] == "COCOK"])
        ws4.append([
            s["supplier"], s["wa"], len(mine), okn, len(mine) - okn,
            ", ".join(r["name"] for r in mine) or "-",
        ])
    head(ws4, 6, [24, 17, 15, 13, 13, 66])
    frame(ws4, 6, wrap_cols=(6,))

    # ASLI
    ws5 = wb.create_sheet("ASLI")
    ws5.append(["SUPPLIER (tab sumber)", "NO", "NAMA ITEM", "SAT"])
    r_out = 2
    for s in sorted(per_supplier, key=lambda x: x["supplier"].lower()):
        for n, (name, sat) in enumerate(s["items"], 1):
            ws5.cell(row=r_out, column=1, value=s["supplier"])
            ws5.cell(row=r_out, column=2, value=n)
            ws5.cell(row=r_out, column=3, value=name)
            ws5.cell(row=r_out, column=4, value=sat)
            r_out += 1
    head(ws5, 4, [24, 6, 30, 11])
    frame(ws5, 4)

    # CATATAN
    ws6 = wb.create_sheet("CATATAN")
    ws6.append(["#", "TEMUAN", "DAMPAK", "SARAN"])
    by_wa = {}
    for s in per_supplier:
        if s["wa"]:
            by_wa.setdefault(s["wa"], []).append(s["supplier"])
    notes = []
    for wa, sups in sorted(by_wa.items(), key=lambda x: -len(x[1])):
        if len(sups) > 1:
            notes.append([
                "Nomor WA %s dipakai %d supplier berbeda: %s." % (wa, len(sups), ", ".join(sups)),
                "Pesan WA PO untuk barang dari supplier lain bisa nyasar ke nomor yang sama.",
                "Ganti nomor per supplier di kolom NO WA sebelum dipakai produksi.",
            ])
    kosong = [s["supplier"] for s in per_supplier if not s["wa"]]
    if kosong:
        notes.append(["Supplier tanpa nomor WA: %s." % ", ".join(kosong),
                      "Pesan WA tidak bisa dibuat otomatis.", "Lengkapi nomornya."])
    kosong_tab = [s["supplier"] for s in per_supplier if not s["items"]]
    if kosong_tab:
        notes.append(["Tab tanpa isi: %s." % ", ".join(kosong_tab),
                      "Tidak ada yang bisa diimport dari tab ini.", "Isi atau abaikan."])
    maju = {}
    for s in per_supplier:
        for n, u in s["items"]:
            if u:
                maju.setdefault(u.lower(), set()).add(u)
    for k, v in sorted(maju.items()):
        if len(v) > 1:
            notes.append(["Satuan %r ditulis beda huruf besar/kecil: %s." % (k, ", ".join(sorted(v))),
                          "Tidak fatal (satuan aplikasi ambil dari katalog), tapi tidak rapi.",
                          "Seragamkan."])
    if not notes:
        notes.append(["Tidak ada temuan.", "-", "-"])
    for i, n in enumerate(notes, 1):
        ws6.append([i] + n)
    head(ws6, 4, [5, 58, 46, 44])
    frame(ws6, 4, wrap_cols=(2, 3, 4))
    for row in ws6.iter_rows(min_row=2, max_row=ws6.max_row, max_col=4):
        row[0].fill = WARN_FILL

    wb.save(OUT)

    print("SIMPAN :", OUT)
    print("baris  :", len(records), "| cocok:", len([r for r in records if r["status"] == "COCOK"]),
          "| perlu dicek:", len(need))
    print("katalog:", len(catalog), "item")
    print("\nPERLU DICEK:")
    for rec in need:
        print("  %-22s %-22s -> %s" % (rec["supplier"], rec["name"],
                                        rec["target"] or "; ".join(rec["kandidat"]) or "(kosong)"))


if __name__ == "__main__":
    main()
