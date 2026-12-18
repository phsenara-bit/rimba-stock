
import json, urllib.parse, urllib.request
from google.auth.transport.requests import Request
from google.oauth2 import service_account

SA="/home/xellium/cfd/.sa.json"
ORI="1c3MZCeH_lWR1ya948AGhhvQQznNN2J7lKTTnUsfKXws"
creds=service_account.Credentials.from_service_account_file(SA, scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"])
creds.refresh(Request())
u="https://sheets.googleapis.com/v4/spreadsheets/%s/values/%s?valueRenderOption=FORMATTED_VALUE"%(ORI, urllib.parse.quote("Des 2026!A1:D1200"))
req=urllib.request.Request(u, headers={"Authorization":"Bearer "+creds.token})
with urllib.request.urlopen(req, timeout=60) as r:
    rows=json.load(r).get("values",[])

cat=[]; div="KITCHEN"
for i,r in enumerate(rows,1):
    a=(r[0] if len(r)>0 else "").strip()
    if not a or i<=5: continue
    low=a.lower()
    if low in ("barista","bar"): div="BAR"; continue
    if low=="pastry": div="PASTRY"; continue
    if low.startswith(("devisi","divisi","total","grand","rekap","jumlah")): continue
    cat.append({"name":a,"div":div,
                "stok":(r[1] if len(r)>1 else "").strip(),
                "sat":(r[2] if len(r)>2 else "").strip(),
                "harga":(r[3] if len(r)>3 else "").strip()})
json.dump(cat, open("/tmp/katalog_ori.json","w"), ensure_ascii=False, indent=1)
print("katalog:", len(cat), "item ->", "/tmp/katalog_ori.json")
