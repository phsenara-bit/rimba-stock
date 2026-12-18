
const fs=require("fs"), path=require("path"), {JSDOM,VirtualConsole}=require("jsdom");
const html=fs.readFileSync("/home/xellium/rimba-stock/index.html","utf8");
const SUPPS=[
 {item:"Air Kelapa",supplier:"MUNADI",wa:"6285218824087"},
 {item:"Angciu",supplier:"MUNADI",wa:"6285218824087"},
 {item:"Air Kelapa",supplier:"RAGIL",wa:"6285213061513"},
 {item:"Ayam Kampung",supplier:"JAPFA",wa:"6281297880019"}
];
function boot(session){
  const errors=[],calls=[];
  const vc=new VirtualConsole();
  vc.on("jsdomError",e=>errors.push("jsdomError: "+(e&&e.message)));
  vc.on("error",(...a)=>errors.push("console.error: "+a.map(String).join(" ")));
  const dom=new JSDOM(html,{url:"https://rimbastock.local/",runScripts:"dangerously",pretendToBeVisual:true,virtualConsole:vc,
    beforeParse(w){
      w.fetch=async(u,init)=>{let b={};try{b=JSON.parse((init&&init.body)||"{}")}catch(e){}
        calls.push(b.action);
        let p={success:true,transactions:[],data:[],items:[],users:[]};
        if(b.action==="listpo")p={success:true,pos:[],suppliers:SUPPS,settings:{},counts:{pending:0,approved:0,sent:0}};
        if(b.action==="pocount")p={success:true,pending:0,approved:0,sent:0};
        return {ok:true,status:200,json:async()=>p,text:async()=>""};
      };
      w.alert=()=>{};
      w.localStorage.setItem("rimba_alam_transactions_v8","[]");
      w.localStorage.setItem("rimba_alam_gas_url_v4","https://gas.local/exec");
      w.localStorage.setItem("rimba_alam_items_v8",JSON.stringify([
        {id:1,name:"Air Kelapa",division:"KITCHEN",unit:"kg",stock:5,price:1000},
        {id:2,name:"Angciu",division:"KITCHEN",unit:"botol",stock:2,price:2000},
        {id:3,name:"Ayam Kampung",division:"KITCHEN",unit:"kg",stock:1,price:3000}
      ]));
      w.sessionStorage.setItem("rimba_alam_session",JSON.stringify(session));
    }});
  return {w:dom.window,errors,calls};
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  let fail=0; const ok=(n,c,x)=>{if(c)console.log("ok   "+n);else{fail++;console.log("FAIL "+n+(x!==undefined?" -> "+JSON.stringify(x):""))}};
  const admin={username:"ragil",name:"Ragil",role:"admin",division:"ADMIN",divisions:["KITCHEN","BAR","PASTRY","LAINNYA"],loginAt:new Date().toISOString()};
  const staff={username:"chef",name:"Dedi",role:"staff",division:"KITCHEN",divisions:["KITCHEN","LAINNYA"],loginAt:new Date().toISOString()};

  // ADMIN
  let {w,errors,calls}=boot(admin);
  w.App.navigateTo("po"); await wait(200);
  let t=w.document.getElementById("poContent").textContent;
  ok("admin lihat tombol Buat PO baru", t.indexOf("Buat PO baru")!==-1, t.slice(0,120));
  ok("admin lihat Kelola Supplier", t.indexOf("Kelola Supplier")!==-1);
  admin && w.PO.openSuppliers(); await wait(80);
  let d=w.document.querySelector("#poDialog");
  let dt=(d&&d.textContent)||"";
  ok("dialog kelola supplier: field nama", /Nama supplier/.test(dt));
  ok("dialog kelola supplier: field No WA", /No WA/.test(dt));
  ok("dialog kelola supplier: checklist barang", /Barang yang dipasok/.test(dt));
  ok("supplier terdaftar tampil (MUNADI)", dt.indexOf("MUNADI")!==-1, dt.slice(0,200));
  // Regresi: daftar barang pernah menyusut jadi ~2px karena flex-shrink di .po-body.
  const form = w.document.querySelector("#poDialog .sup-form");
  ok("isi dialog dibungkus .sup-form (tidak menyusut)", !!form);
  ok("daftar barang ada di dalam .sup-form", !!form && !!form.querySelector("#supItemList"));
  const css = (w.document.getElementById("poStyles") || {}).textContent || "";
  ok("CSS mengunci .sup-form (flex:0 0 auto)", /\.sup-form\{flex:0 0 auto/.test(css), css.slice(0, 120));
  ok("CSS mengunci anak .sup-form", /\.sup-form > \*\{flex:0 0 auto;?\}/.test(css));
  ok("supplier RAGIL juga tampil", dt.indexOf("RAGIL")!==-1);
  ok("tanpa error konsol (admin)", errors.length===0, errors);

  // ── Pratinjau sebelum simpan supplier ─────────────────────────────
  const nm = w.document.getElementById("supName"); nm.value = "GUDANG BARU";
  const wIn = w.document.getElementById("supWa"); wIn.value = "0812-3456-7890";
  const boxes = [...w.document.querySelectorAll("#supItemList input[type=checkbox]")];
  boxes.slice(0, 2).forEach(el => { el.checked = true; w.PO.toggleSupItem(el); });
  w.PO.saveSupplier(); await wait(60);
  const conf = w.document.getElementById("confirmDialog");
  const cs = (w.document.getElementById("confirmSummary")||{}).textContent || "";
  ok("pratinjau terbuka sebelum menyimpan", !!conf && conf.classList.contains("show"));
  ok("pratinjau belum menulis ke server", calls.indexOf("posupplieradd") === -1, calls);
  ok("pratinjau menampilkan nama supplier", cs.indexOf("GUDANG BARU") !== -1, cs.slice(0, 120));
  ok("pratinjau menampilkan no WA (62…)", cs.indexOf("6281234567890") !== -1, cs.slice(0, 200));
  ok("pratinjau menampilkan jumlah barang (2)", /2 barang/.test(cs), cs.slice(0, 200));
  ok("pratinjau menampilkan daftar barang", cs.indexOf("Air Kelapa") !== -1 && cs.indexOf("Angciu") !== -1, cs.slice(0, 250));
  ok("pratinjau menyebut supplier baru", /Supplier baru/.test(cs), cs.slice(0, 300));
  ok("dialog konfirmasi di atas dialog supplier (z-index 300)", conf.style.zIndex === "300", conf.style.zIndex);
  w.document.getElementById("btnConfirmNo").onclick(); await wait(40);
  ok("Batal menutup pratinjau tanpa menyimpan", !conf.classList.contains("show") && calls.indexOf("posupplieradd") === -1, calls);
  ok("z-index dikembalikan setelah batal", conf.style.zIndex === "", conf.style.zIndex);
  w.PO.saveSupplier(); await wait(60);
  w.document.getElementById("btnConfirmYes").onclick(); await wait(120);
  ok("Ya, Simpan mengirim posupplieradd", calls.indexOf("posupplieradd") !== -1, calls);
  ok("setelah konfirmasi dialog pratinjau tertutup", !conf.classList.contains("show"));
  ok("tanpa error konsol (pratinjau)", errors.length===0, errors);

  // STAFF
  ({w,errors}=boot(staff));
  w.App.navigateTo("po"); await wait(200);
  t=w.document.getElementById("poContent").textContent;
  ok("staf tetap bisa Buat PO baru", t.indexOf("Buat PO baru")!==-1);
  ok("staf TIDAK lihat Kelola Supplier", t.indexOf("Kelola Supplier")===-1);
  ok("tanpa error konsol (staf)", errors.length===0, errors);

  console.log(fail?("\nADA "+fail+" GAGAL"):"\nSEMUA OK");
  process.exit(fail?1:0);
})();
