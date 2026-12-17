// Bina laman statik untuk GitHub Pages.
// - Salin fail laman (index.html, admin.html, img/, ...) ke _site/
// - Jana satu halaman untuk setiap listing: /hartanah/{slug}/
// - Jana /rumah-dijual/, /terjual/ dan halaman kawasan /rumah-dijual/{negeri}/{kawasan}/
// - Pra-isi kad listing di laman utama (untuk Google), jana sitemap.xml dan kemas kini llms.txt
//
// Dijalankan oleh .github/workflows/deploy.yml. Tiada pakej luar diperlukan (Node 20+).
// Uji di komputer: node scripts/build-site.mjs   (atau LISTINGS_JSON=fail.json untuk data contoh)

import { promises as fs } from "node:fs";
import path from "node:path";
import qrcode from "./vendor/qrcode.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "_site");
const SITE = "https://zackahmad.my";
const SB_URL = "https://ukblmuvaymkoszpcsxie.supabase.co";
const SB_KEY = "sb_publishable_cHiug_yiGs3kPzNvSrOyWg_UwbKMICU"; // kunci awam (dilindungi RLS)
const WA = "60196071970";
const EXCLUDE = new Set([".git", ".github", "scripts", "tests", "supabase", "data", "_site", "node_modules", "README.md", "sitemap.xml", "indexnow-urls.json"]);

// Kawasan tetap di laman utama (mesti sama dengan senarai AREAS dalam index.html)
const AREAS = [
  ["Shah Alam", "Selangor"], ["Petaling Jaya", "Selangor"], ["Subang Jaya", "Selangor"], ["Klang", "Selangor"],
  ["Puchong", "Selangor"], ["Cheras", "Kuala Lumpur"], ["Kajang", "Selangor"], ["Bangi", "Selangor"],
  ["Sungai Buloh", "Selangor"], ["Kota Damansara", "Selangor"], ["Rawang", "Selangor"], ["Selayang", "Selangor"],
  ["Gombak", "Selangor"], ["Ampang", "Selangor"], ["Setia Alam", "Selangor"], ["Puncak Alam", "Selangor"],
  ["Seri Kembangan", "Selangor"], ["Semenyih", "Selangor"], ["Cyberjaya", "Selangor"], ["Putrajaya", "Putrajaya"],
];
const BULAN = ["Januari", "Februari", "Mac", "April", "Mei", "Jun", "Julai", "Ogos", "September", "Oktober", "November", "Disember"];

/* ---------------- helpers ---------------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const slugify = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const num = (n) => (n === null || n === undefined || n === "" ? null : Number(n).toLocaleString("en-MY"));
const slugFor = (l) => l.slug || slugify([l.jenis, l.taman, l.kawasan, l.id].filter(Boolean).join(" "));
const listingPath = (l) => `/hartanah/${slugFor(l)}/`;
const areaPath = (kawasan, negeri) => `/rumah-dijual/${slugify(negeri || "Selangor")}/${slugify(kawasan)}/`;
// Saluran pautan pendek: /<kod>/lid<id>/ (laman listing + UTM) dan /<kod>/lid<id>/wa/ (WhatsApp terus, dikesan).
// Tambah saluran baru di sini dengan corak yang sama, contoh: tktk: ["tiktok", "TikTok"].
const SALURAN = { thrds: ["threads", "Threads"], fcbk: ["facebook", "Facebook"], ggl: ["gbp", "Google"], wsts: ["wa_status", "WhatsApp Status"], tgst: ["tg_story", "Telegram Story"] };
// Skrip kecil: rekod klik WhatsApp (tanpa cookie; ID pelawat rawak sama seperti tracker listing), kemudian buka WhatsApp.
// id/src/wa boleh jadi nilai tetap (rentetan JSON) atau ungkapan JS (untuk halaman 404).
const waTrack = (id, src, wa, js = false) => {
  const v = (x) => (js ? x : JSON.stringify(x));
  return `(function(){var go=function(){location.replace(${v(wa)})};try{if(localStorage.getItem('za_admin')==='1')return go();var p=localStorage.getItem('za_v');if(!p){p=Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem('za_v',p);}
fetch(${JSON.stringify(SB_URL + "/rest/v1/analitik_acara")},{method:'POST',keepalive:true,headers:{apikey:${JSON.stringify(SB_KEY)},'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify({listing_id:Number(${v(id)}),jenis:'whatsapp',pelawat:p.slice(0,24),sumber:${v(src)},peranti:/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)?'telefon':'komputer'})}).catch(function(){});}catch(e){}
setTimeout(go,350);})();`;
};
const titleOf = (l) => `${l.jenis} di ${tempatOf(l)}`;
// USP di pangkal tajuk (Zack, 17 Dis 2026): huruf besar pada paparan; Title Case dalam <title> (Google kerap tulis semula tajuk HURUF BESAR).
// Listing terjual tidak papar USP.
const uspOf = (l) => (l.status === "terjual" ? "" : String(l.usp || "").replace(/\s+/g, " ").trim().toUpperCase());
const uspTitleCase = (u) => u.toLowerCase().replace(/(^|[\s·\-/])([a-z])/g, (_, a, b) => a + b.toUpperCase());
const tajukUSP = (l) => (uspOf(l) ? uspOf(l) + " " : "") + titleOf(l);
// Label status (Zack, 16 Dis 2026): "Untuk Dijual" / "Telah Terjual (SOLD)"
const LABEL_DIJUAL = "Untuk Dijual", LABEL_TERJUAL = "Telah Terjual (SOLD)";
const tagStatus = (sold) => (sold ? LABEL_TERJUAL : LABEL_DIJUAL).toUpperCase();
const soldBulan = (l) => { if (!l.tarikh_terjual) return ""; const d = new Date(l.tarikh_terjual); return `${BULAN[d.getMonth()]} ${d.getFullYear()}`; };
const soldWhen = (l) => (soldBulan(l) ? `${LABEL_TERJUAL} · ${soldBulan(l)}` : LABEL_TERJUAL);
const fmtDate = (d) => { if (!d) return ""; const x = new Date(d); return `${x.getDate()} ${BULAN[x.getMonth()]} ${x.getFullYear()}`; };
const monthly = (harga) => {
  const loan = Number(harga) * 0.9, r = 0.042 / 12, n = 35 * 12;
  return Math.round((loan * r) / (1 - Math.pow(1 + r, -n)) / 10) * 10;
};
const lines = (t) => String(t || "").split(/\r?\n/).map((x) => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
function autoSummary(l) {
  const sold = l.status === "terjual";
  const perKps = l.harga && l.keluasan_kps ? num(Math.round(l.harga / l.keluasan_kps)) : null;
  const where = [tempatOf(l), l.negeri].filter(Boolean).join(", ");
  const head = `${l.jenis}${l.status_lot ? " lot " + l.status_lot : ""} di ${where}`;
  const specs = [l.bilik != null ? `${l.bilik} bilik` : "", l.bilik_air != null ? `${l.bilik_air} bilik air` : "",
    l.keluasan_kps != null ? `keluasan binaan ${num(l.keluasan_kps)} kps` : ""].filter(Boolean).join(", ");
  const extra = [l.keluasan_tanah ? `atas tanah ${l.keluasan_tanah}` : "", l.arah ? String(l.arah).toLowerCase() : ""].filter(Boolean).join(", ");
  const parts = [
    sold ? `${head}, telah terjual${soldBulan(l) ? ` pada ${soldBulan(l)}` : ""}.` : `${head}, untuk dijual pada RM ${num(l.harga)}${perKps ? ` (kira-kira RM ${perKps} sekaki persegi)` : ""}.`,
    specs ? `${specs.charAt(0).toUpperCase() + specs.slice(1)}${extra ? ", " + extra : ""}${l.pegangan ? `, ${String(l.pegangan).toLowerCase()}` : ""}.` : "",
    l.keadaan ? `Keadaan: ${String(l.keadaan).toLowerCase()}${l.perabot ? `, ${String(l.perabot).toLowerCase()}` : ""}.` : "",
    "Diuruskan oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121.",
  ];
  return parts.filter(Boolean).join(" ");
}
// Harga ringkas untuk tajuk: RM480K / RM1.25 juta
const hargaK = (h) => (Number(h) >= 1e6 ? `RM${(Number(h) / 1e6).toFixed(2).replace(/\.?0+$/, "")} juta` : `RM${Math.round(Number(h) / 1000)}K`);
const potong = (t, n = 158) => (t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t);
const median = (xs) => { const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
// Data kawasan sebuah listing (dari listing Zack sendiri): rekod jualan + harga DIMINTA (listing aktif sahaja, bukan harga transaksi).
function statKawasan(l, all) {
  const sama = all.filter((x) => slugify(x.kawasan) === slugify(l.kawasan));
  const terjual = sama.filter((x) => x.status === "terjual").sort((a, b) => String(b.tarikh_terjual || "").localeCompare(String(a.tarikh_terjual || "")));
  const aktif = sama.filter((x) => x.status === "dijual" && Number(x.harga) > 0 && slugify(x.jenis) === slugify(l.jenis));
  let harga = null;
  if (aktif.length >= 3) { // minimum 3 listing supaya angka bermakna
    const h = aktif.map((x) => Number(x.harga)), kps = aktif.filter((x) => Number(x.keluasan_kps) > 0).map((x) => Number(x.harga) / Number(x.keluasan_kps));
    harga = { n: aktif.length, min: Math.min(...h), max: Math.max(...h), kps: kps.length >= 3 ? Math.round(median(kps)) : null };
  }
  return { terjual, harga };
}
function faqFor(l, st = { terjual: [], harga: null }) {
  const sold = l.status === "terjual";
  const q = [];
  const nJual = st.terjual.length, tempat = l.taman || l.kawasan;
  const qJual = [`Saya nak jual rumah di ${tempat}. Boleh Zack bantu?`, `Boleh. Zack Ahmad (REN 36121) aktif menjual rumah di ${l.kawasan}${nJual >= 3 ? ` dengan ${nJual} rekod jualan diterbitkan di laman ini` : ""}. WhatsApp +6019-607 1970 dengan nama taman, jenis rumah dan keluasan untuk anggaran harga pasaran dan nilai bank, percuma tanpa ikatan.`];
  const qHarga = st.harga ? [`Berapa harga ${String(l.jenis).toLowerCase()} di ${l.kawasan} sekarang?`, `Berdasarkan ${st.harga.n} listing ${String(l.jenis).toLowerCase()} aktif Zack di ${l.kawasan}, harga diminta antara RM ${num(st.harga.min)} dan RM ${num(st.harga.max)}${st.harga.kps ? `, median kira-kira RM ${num(st.harga.kps)} sekaki persegi` : ""}. Ini harga diminta, bukan harga transaksi; harga sebenar bergantung pada keadaan, lot dan nilai bank.`] : null;
  if (sold) {
    q.push([`Ada rumah serupa untuk dijual di ${l.kawasan}?`, `Rumah ini sudah terjual. WhatsApp Zack Ahmad di +6019-607 1970 untuk senarai rumah terkini di ${l.kawasan}, atau lihat halaman rumah dijual di ${l.kawasan}.`]);
    q.push(qJual);
    if (qHarga) q.push(qHarga);
    return q;
  }
  const perKps = l.harga && l.keluasan_kps ? num(Math.round(l.harga / l.keluasan_kps)) : null;
  if (l.harga) q.push([`Berapa harga ${l.jenis.toLowerCase()} di ${l.taman} ini?`, `RM ${num(l.harga)}${perKps ? `, iaitu kira-kira RM ${perKps} sekaki persegi untuk keluasan binaan ${num(l.keluasan_kps)} kps` : ""}.`]);
  if (l.harga) q.push(["Berapa anggaran bayaran bulanan?", `Sekitar RM ${num(monthly(l.harga))} sebulan untuk pinjaman 90% selama 35 tahun pada kadar 4.2% setahun. Kadar sebenar bergantung pada bank dan kelayakan anda.`]);
  if (l.status_lot || l.pegangan) q.push(["Apakah status lot dan pegangan rumah ini?", (([l.status_lot ? `Lot ${l.status_lot}` : "", l.pegangan ? `pegangan ${String(l.pegangan).toLowerCase()}` : ""].filter(Boolean).join(", ")).replace(/^./, (c) => c.toUpperCase())) + "."]);
  if (l.yuran_penyelenggaraan) q.push(["Berapa yuran penyelenggaraan?", `RM ${num(l.yuran_penyelenggaraan)} sebulan.`]);
  q.push(["Bagaimana nak lawat atau buat tawaran?", `WhatsApp Zack Ahmad (REN 36121) di +6019-607 1970 dan sebut ID listing #${l.id} untuk tetapkan masa lawatan.`]);
  if (qHarga) q.push(qHarga);
  q.push(qJual);
  return q;
}
const waLink = (text) => `https://wa.me/${WA}?text=${encodeURIComponent(text)}`;
const photos = (l) => (Array.isArray(l.gambar) ? l.gambar : []).map((g) => g && g.url).filter(Boolean);

async function write(rel, content) {
  const file = path.join(OUT, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

// Poster Zack untuk halaman kawasan / taman: satu fail induk (data/poster/, tidak diterbitkan terus),
// disalin semasa bina sebagai /img/perunding-hartanah-{slug}.jpg. Halaman baharu dapat poster sendiri secara automatik.
// Untuk tukar poster: ganti data/poster/perunding-hartanah.jpg sahaja.
const POSTER_INDUK = path.join(ROOT, "data", "poster", "perunding-hartanah.jpg");
const POSTER_W = 864, POSTER_H = 1152;
const posterSiap = new Set();
async function posterUntuk(nama) {
  const rel = `img/perunding-hartanah-${slugify(nama)}.jpg`;
  if (!posterSiap.has(rel)) {
    await fs.mkdir(path.join(OUT, "img"), { recursive: true });
    await fs.copyFile(POSTER_INDUK, path.join(OUT, rel));
    posterSiap.add(rel);
  }
  return "/" + rel;
}

async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    if (EXCLUDE.has(entry.name) || entry.name.startsWith(".")) continue;
    const s = path.join(src, entry.name), d = path.join(dst, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else await fs.copyFile(s, d);
  }
}

/* ---------------- data ---------------- */
let REVIEWS = null;
const GUIDES = new Map(); // panduan kawasan: data/kawasan/{slug-kawasan}.json
// Ejaan rasmi kawasan & taman (data/alias.json): satu tempat = satu nama = satu halaman.
// Kawasan: alias = rentetan, atau { nama, taman_tambah } (cth. "Seksyen 22, Shah Alam" -> Shah Alam + taman "…, Seksyen 22").
// Taman: alias diganti dalam nama taman; "penuh": true = seluruh nama taman jadi nama rasmi; "kawasan" = pindah listing ke kawasan itu.
let ALIAS = { kawasan: [], taman: [] };
try { ALIAS = { kawasan: [], taman: [], ...JSON.parse(await fs.readFile(path.join(ROOT, "data", "alias.json"), "utf8")) }; } catch { /* tiada alias */ }
const aliasNama = (a) => (typeof a === "string" ? a : a.nama);
const KAW_RASMI = new Map(); // slug ejaan (rasmi atau alias) -> { k: rekod rasmi, a: rekod alias }
for (const k of ALIAS.kawasan) { KAW_RASMI.set(slugify(k.nama), { k }); for (const a of k.alias || []) KAW_RASMI.set(slugify(aliasNama(a)), { k, a }); }
const kawasanRasmi = (nama) => (nama && KAW_RASMI.get(slugify(nama))?.k) || null;
const kanonKawasan = (nama) => kawasanRasmi(nama)?.nama || nama;
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const kataRe = (x) => new RegExp(`(^|[^\\p{L}\\p{N}])${reEsc(x)}(?=$|[^\\p{L}\\p{N}])`, "iu");
// Pulangkan { taman, kawasan } selepas diselaraskan
function selaras(taman, kawasan) {
  taman = String(taman ?? ""); kawasan = String(kawasan ?? "");
  for (const t of ALIAS.taman) {
    const pola = t.penuh ? [t.nama, ...(t.alias || [])] : (t.alias || []);
    let kena = pola.some((x) => kataRe(x).test(taman));
    if (t.penuh) { if (kena) taman = t.nama; }
    else for (const x of t.alias || []) taman = taman.replace(new RegExp(kataRe(x).source, "giu"), (_, pre) => pre + t.nama);
    if (!kena && t.kawasan) kena = kataRe(t.nama).test(taman);
    if (kena && t.kawasan) kawasan = t.kawasan;
  }
  const r = KAW_RASMI.get(slugify(kawasan));
  if (r) {
    const tambah = r.a && typeof r.a === "object" && r.a.taman_tambah;
    if (tambah && !kataRe(tambah).test(taman)) taman = taman ? `${taman}, ${tambah}` : tambah;
    kawasan = r.k.nama;
  }
  return { taman, kawasan };
}
// "Taman, Kawasan" tanpa ulang nama yang sama (cth. taman = kawasan)
const tempatOf = (l, sep = ", ") => [l.taman, l.kawasan].filter(Boolean).filter((x, i, a) => i === 0 || slugify(x) !== slugify(a[0])).join(sep);
// Breadcrumb: Negeri › Induk (cth. Sungai Buloh) › Kawasan
const indukCrumb = (kawasan, negeri) => { const k = kawasanRasmi(kawasan); return k?.induk ? [[k.induk, areaPath(k.induk, negeri)]] : []; };
// _asas.json: bahagian servis/proses/FAQ yang sama untuk semua kawasan ({kawasan} diganti nama kawasan).
// Fail kawasan hanya perlu maklumat khusus kawasan; apa-apa medan dalam fail kawasan mengatasi asas.
let ASAS = {};
try { ASAS = JSON.parse(await fs.readFile(path.join(ROOT, "data", "kawasan", "_asas.json"), "utf8")); } catch { /* tiada asas */ }
const fill = (v, k) => JSON.parse(JSON.stringify(v).replaceAll("{kawasan}", String(k).replace(/["\\]/g, "")));
// Panduan automatik untuk kawasan baru (dari admin / listing) yang belum ada fail data/kawasan/*.json.
// Hanya teks umum tentang servis Zack: tiada fakta kawasan yang belum disemak.
// Soalan lazim istilah carian (ejen rumah/tanah, broker) – ditambah di hujung FAQ setiap kawasan, sekali sahaja
function gabungFaq(o) {
  const ada = o.faq || [];
  if (o.faq_istilah) o.faq = [...ada, ...o.faq_istilah.filter(([q]) => !ada.some(([x]) => x === q))];
  return o;
}
function autoGuide(k, negeri, tarikh) {
  return gabungFaq({
    ...fill(ASAS, k), kawasan: k, negeri: negeri || "Selangor", daerah: negeri || "Selangor", auto: true,
    dikemaskini: (tarikh || new Date().toISOString()).slice(0, 10),
    ringkasan: `Saya Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar (REN 36121). Saya aktif dan fokus membantu pemilik hartanah/rumah di ${k}, termasuk rumah teres, semi-D, banglo, flat, pangsapuri, kondominium, townhouse, tanah, kedai komersial dan kilang. Matlamat saya: hartanah anda terjual cepat pada harga yang munasabah, dan pembeli rasa berbaloi.`,
    tentang: { tajuk: `Menjual hartanah di ${k}`, perenggan: [
      `Setiap taman dan projek di ${k} ada pembeli dan julat harga tersendiri. Rumah di taman yang sama pun boleh berbeza harga ikut kedudukan lot, keadaan, ubah suai dan status pegangan. Sebab itu saya tidak menetapkan harga berdasarkan purata kawasan, tetapi berdasarkan transaksi sebenar yang paling hampir dengan hartanah anda.`,
      `Sebagai perunding hartanah berdaftar, saya menguruskan proses jualan dari awal hingga kunci diserahkan: kajian nilai bank dan harga pasaran, pemasaran, tapisan pembeli yang layak pinjaman, rundingan, serta penyelarasan dengan peguam dan bank. Anda tidak perlu melayan setiap pertanyaan sendiri.`,
    ] },
  });
}
try {
  for (const f of await fs.readdir(path.join(ROOT, "data", "kawasan"))) {
    if (!f.endsWith(".json") || f.startsWith("_")) continue;
    const g = JSON.parse(await fs.readFile(path.join(ROOT, "data", "kawasan", f), "utf8"));
    const merged = { ...fill(ASAS, g.kawasan), ...g };
    if (g.faq_tambahan) merged.faq = [...g.faq_tambahan, ...(merged.faq || [])];
    GUIDES.set(slugify(g.kawasan), gabungFaq(merged));
  }
} catch { /* tiada panduan */ }
export const INDEXNOW_KEY = "d79b637a3c99c35e28393fa9726a879a";
try { REVIEWS = JSON.parse(await fs.readFile(path.join(ROOT, "data", "reviews.json"), "utf8")); } catch { /* tiada ulasan */ }
async function loadKawasan() {
  if (process.env.KAWASAN_JSON) return JSON.parse(await fs.readFile(process.env.KAWASAN_JSON, "utf8"));
  if (process.env.LISTINGS_JSON) return [];
  try {
    const res = await fetch(`${SB_URL}/rest/v1/kawasan?select=*`, { headers: { apikey: SB_KEY } });
    if (!res.ok) { console.warn(`Amaran: jadual kawasan tidak dapat dibaca (${res.status}). Jalankan migration 004.`); return []; }
    return await res.json();
  } catch (e) { console.warn("Amaran: jadual kawasan:", e.message); return []; }
}
async function loadListings() {
  if (process.env.LISTINGS_JSON) return JSON.parse(await fs.readFile(process.env.LISTINGS_JSON, "utf8"));
  const url = `${SB_URL}/rest/v1/listings?select=*&status=in.(dijual,terjual)&order=urutan.asc,id.desc`;
  const res = await fetch(url, { headers: { apikey: SB_KEY } });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  return res.json();
}

/* ---------------- layout ---------------- */
const CSS = `
:root{--navy:#13203A;--navy-2:#1A2A4A;--line:#33456A;--cream:#F6F3EC;--cl:#E4DED0;--photo:#E9E4D8;--accent:#D9B26A;--brass:#8A6420;--muted:#D4DBE8;--muted-2:#A9B6CF;--ink:#3B4A66;--head:"Manrope",system-ui,sans-serif;--body:"Inter",system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--cream);color:var(--navy);font-family:var(--body);font-size:16px;line-height:1.6;-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}a{color:var(--brass)}h1,h2,h3{font-family:var(--head);margin:0;line-height:1.15}p{margin:0}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:6px}
.wrap{max-width:1200px;margin:0 auto;padding:0 24px}
.top{background:var(--navy);color:var(--cream);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:20}
.nav{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 16px;padding:16px 24px;max-width:1200px;margin:0 auto}
.brand{display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--cream)}.brand span{font:800 15px var(--head);letter-spacing:.14em;text-transform:uppercase}
.links{display:flex;flex-wrap:wrap;align-items:center;gap:6px 22px;font-size:15px;font-weight:500}.links a:not(.btn){color:var(--muted);text-decoration:none}.links a:not(.btn):hover{color:var(--cream)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;font:600 16px/1 var(--body);text-decoration:none;padding:15px 24px;min-height:50px;border-radius:999px;border:1px solid transparent}
.btn-accent{background:var(--accent);color:var(--navy)}.btn-ghost{border-color:var(--line);color:var(--cream)}.btn-navy{background:var(--navy);color:var(--cream)}
.links .btn{padding:11px 18px;min-height:44px}
.crumb{font-size:13px;color:var(--ink);padding:18px 0 6px}.crumb a{color:var(--ink)}
.eyebrow{font-size:13px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--brass)}
main{padding-bottom:72px}
.gallery{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.main-ph{position:relative;aspect-ratio:16/9;max-height:540px;width:100%;border-radius:20px;overflow:hidden;background:var(--photo);display:flex;align-items:center;justify-content:center;color:var(--ink)}
.main-ph img{width:100%;height:100%;object-fit:cover}
.thumbs{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
.thumbs button{flex:none;width:110px;height:78px;border-radius:12px;overflow:hidden;border:2px solid transparent;padding:0;background:var(--photo);cursor:pointer}
.thumbs button[aria-current="true"]{border-color:var(--navy)}.thumbs img{width:100%;height:100%;object-fit:cover}
.tag{position:absolute;top:16px;left:16px;background:var(--navy);color:var(--cream);font-size:12px;font-weight:600;letter-spacing:.12em;padding:6px 12px;border-radius:999px}.tag.sold{background:var(--brass);color:#fff}
h1 .usp,.card .t .usp{color:var(--brass)}
.cols{display:flex;flex-wrap:wrap;gap:32px;align-items:flex-start;margin-top:28px}
.detail{flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:24px}
.price{font:800 34px var(--head)}
.facts{display:flex;flex-wrap:wrap;gap:12px}.fact{flex:1 1 120px;background:#fff;border:1px solid var(--cl);border-radius:14px;padding:16px;display:flex;flex-direction:column}
.fact span{font-size:13px;color:var(--ink)}.fact b{font:800 22px var(--head)}
.desc{font-size:16px;line-height:1.7;color:var(--ink);white-space:pre-line}
table{border-collapse:collapse;font-size:15px;width:100%;max-width:560px}th,td{text-align:left;padding:10px 0;border-bottom:1px solid var(--cl)}th{font-weight:500;color:var(--ink);width:45%}
.agent{flex:1 1 320px;max-width:380px;background:var(--navy);color:var(--cream);border-radius:24px;padding:28px;display:flex;flex-direction:column;gap:16px;position:sticky;top:96px}
.agent img{width:72px;height:72px;border-radius:999px;object-fit:cover;object-position:center top;background:#fff}
.agent small{font-size:12px;color:var(--muted-2);text-align:center}
.section{padding-top:48px;display:flex;flex-direction:column;gap:18px}
.cards{display:flex;flex-wrap:wrap;gap:20px}
.card{flex:1 1 280px;max-width:390px;text-decoration:none;color:var(--navy);background:#fff;border:1px solid var(--cl);border-radius:18px;overflow:hidden;display:flex;flex-direction:column}
.card .ph{position:relative;aspect-ratio:4/3;background:var(--photo);display:flex;align-items:center;justify-content:center;color:var(--ink);font-size:13px}
.card .ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
[hidden]{display:none!important}
.cari{background:#fff;border:1px solid var(--cl);border-radius:20px;padding:18px;margin-top:18px;display:flex;flex-direction:column;gap:12px}
.cari .row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
.cari label{flex:1 1 130px;display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink)}
.cari label.q{flex:2 1 260px}.cari .qw{position:relative;display:block}.cari .qw svg{position:absolute;left:12px;top:50%;transform:translateY(-50%)}
.cari input,.cari select{width:100%;font:inherit;font-size:16px;font-weight:400;padding:10px 12px;min-height:48px;box-sizing:border-box;border:1px solid #CFC7B5;border-radius:12px;background:#fff;color:var(--navy)}
.cari input{padding-left:38px}.cari input:focus,.cari select:focus{outline:2px solid var(--accent);outline-offset:1px}
.cari .st{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:14px;color:var(--ink)}.cari .st b{color:var(--navy)}
.cari button,.cari-kosong button{font:inherit;font-size:14px;font-weight:600;background:transparent;color:var(--brass);border:0;padding:8px 4px;min-height:44px;cursor:pointer}
.cari-kosong{background:#fff;border:1px dashed #CFC7B5;border-radius:20px;padding:28px;margin-top:20px;display:flex;flex-direction:column;gap:12px;align-items:flex-start}
.cari-kosong h2{font:700 22px var(--head)}.cari-kosong p{color:var(--ink);line-height:1.5}
.cari-kosong .act{display:flex;flex-wrap:wrap;gap:12px}.cari-kosong .act button{border:1px solid #CFC7B5;border-radius:999px;padding:12px 20px;min-height:48px}
.card .b{padding:18px;display:flex;flex-direction:column;gap:6px}.card .p{font:800 20px var(--head)}.card .t{font-weight:600}.card .m{font-size:14px;color:var(--ink)}
.chips{display:flex;flex-wrap:wrap;gap:10px}.chip{color:var(--navy);background:#fff;border:1px solid var(--cl);border-radius:999px;padding:10px 16px;text-decoration:none;font-size:15px;min-height:44px;display:inline-flex;align-items:center}
.empty{padding:28px;border:2px dashed #CFC7B5;border-radius:16px;color:var(--ink)}
.foot{background:var(--navy);color:var(--muted-2);font-size:14px;margin-top:40px}.foot .in{display:flex;flex-wrap:wrap;gap:32px;padding:48px 24px 28px;max-width:1200px;margin:0 auto}
.foot a{color:var(--muted-2)}.foot strong{color:var(--cream)}.foot nav{display:flex;flex-wrap:wrap;gap:8px 16px}
.legal{border-top:1px solid var(--line);max-width:1200px;margin:0 auto;padding:18px 24px 28px;font-size:13px}
.meta{font-size:13px;color:var(--ink)}.meta a{color:var(--ink)}
.box{background:#fff;border:1px solid var(--cl);border-radius:16px;padding:20px 22px;display:flex;flex-direction:column;gap:8px}.box h2{font-size:18px}.box p{font-size:16px;line-height:1.7}
.pay{flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between}.pay div{display:flex;flex-direction:column;gap:4px}.pay b{font:800 28px var(--head)}
.nota{background:var(--navy);color:var(--cream);border-radius:20px;padding:24px;display:flex;gap:16px;align-items:flex-start}
.nota img{width:56px;height:56px;border-radius:999px;object-fit:cover;object-position:center top;background:#fff;flex:none}
.nota h2{font-size:18px;color:var(--accent);margin-bottom:6px}.nota p{color:var(--muted);line-height:1.7;white-space:pre-line}.nota span{display:block;margin-top:8px;font-size:13px;color:var(--muted-2)}
.revs{display:flex;flex-direction:column;gap:10px}.revs-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}.revs-h span{font-size:14px;color:var(--ink)}.revs-h b{font:800 18px var(--head);color:var(--navy)}.revs i{font-style:normal;color:var(--accent);letter-spacing:1px}
.revs-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}.revs figure{margin:0;background:#fff;border:1px solid var(--cl);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:6px}
.revs blockquote{margin:0;font-size:15px;line-height:1.6;white-space:pre-line}.revs figcaption{font-size:13px;color:var(--ink)}.revs-a{align-self:flex-start;color:var(--brass);font-weight:600;text-decoration:none;min-height:44px;display:inline-flex;align-items:center}
.near{margin:0;padding-left:20px;line-height:1.9;color:var(--ink)}
.faq{display:flex;flex-direction:column}.faq details{border-top:1px solid var(--cl);padding:14px 0}.faq details:last-child{border-bottom:1px solid var(--cl)}
.faq summary{font-weight:600;cursor:pointer}.faq p{margin-top:8px;color:var(--ink)}
.cap{position:absolute;left:16px;bottom:16px;background:rgba(19,32,58,.82);color:#fff;font-size:13px;padding:6px 12px;border-radius:999px}
.band{padding:64px 0}.band.tight{padding:0 0 64px}.band.dark{background:var(--navy);color:var(--cream)}.band.white{background:#fff}
.band-in{display:flex;flex-direction:column;gap:22px}
.pc{margin-top:8px;display:flex;flex-direction:column;gap:16px}.pc-h{font:700 22px var(--head)}
.pc-top{display:flex;align-items:center;justify-content:space-between;gap:12px}.pc-nav{display:flex;gap:8px}
.pc-nav button{width:40px;height:40px;border-radius:50%;border:1px solid #D9D2C3;background:#fff;color:#13203A;font:700 20px/1 var(--head);cursor:pointer;display:grid;place-items:center}.pc-nav button:disabled{opacity:.35;cursor:default}
@media (hover:none),(pointer:coarse){.pc-nav{display:none}}
.pc-g{display:flex;flex-wrap:nowrap;gap:14px;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x mandatory;scroll-padding-left:2px;padding:2px 2px 12px;-webkit-overflow-scrolling:touch;scrollbar-width:thin;scrollbar-color:#C9BFA8 transparent}
.pc-g::-webkit-scrollbar{height:6px}.pc-g::-webkit-scrollbar-thumb{background:#C9BFA8;border-radius:3px}.pc-g:focus-visible{outline:2px solid #D9B26A;outline-offset:4px}
.pc-item{position:relative;flex:0 0 auto;width:calc(var(--r) * 260px);height:260px;border-radius:16px;overflow:hidden;background:#E9E4D8;display:block;scroll-snap-align:start;min-width:190px}
.pc-item img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block;transition:transform .3s}.pc-item:hover img{transform:scale(1.03)}
.pc-cap{position:absolute;left:0;right:0;bottom:0;padding:28px 14px 12px;background:linear-gradient(transparent,rgba(19,32,58,.88));color:#F6F3EC;font-size:14px;font-weight:600;line-height:1.35}
.pc-ak{margin-top:20px}.pc-ak .pc-g{gap:10px}.pc-ak .pc-item{height:200px;width:calc(var(--r) * 200px);border-radius:14px}
@media (max-width:640px){.pc-g{gap:10px}.pc-item{height:200px;width:calc(var(--r) * 200px);max-width:82vw;min-width:150px}.pc-cap{font-size:12px;padding:22px 10px 8px}.pc-ak .pc-item{height:160px;width:calc(var(--r) * 160px)}}
.pc-anim .pc .pc-item{opacity:0;transform:translateY(28px) scale(.96);transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1);transition-delay:calc(min(var(--i,0),8) * 90ms)}
.pc-anim .pc.pc-on .pc-item{opacity:1;transform:none}
.pc-item{box-shadow:0 6px 18px rgba(19,32,58,.10)}
@media (prefers-reduced-motion:reduce){.pc-anim .pc .pc-item{opacity:1;transform:none;transition:none}}
.vj{display:flex;flex-direction:column;gap:12px}.vj-h{font:800 clamp(20px,2.2vw,24px)/1.3 var(--head);color:var(--cream)}
.vj-v{width:100%;aspect-ratio:16/9;border-radius:18px;overflow:hidden;background:#000}.vj-v iframe{width:100%;height:100%;border:0;display:block}
.tz-yt{position:relative;display:block;width:100%;height:100%}.tz-yt img{width:100%;height:100%;object-fit:cover;display:block}.tz-yt span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.g-hero{display:flex;flex-wrap:wrap;gap:40px;align-items:center;padding-bottom:16px}.g-hero-text{flex:1.5 1 480px;min-width:0;display:flex;flex-direction:column;gap:16px}
.g-h1{font-weight:800;font-size:clamp(32px,4.6vw,56px);line-height:1.08}
.g-photo{flex:1 1 260px;max-width:360px;margin:0 auto;aspect-ratio:3/4;border-radius:24px;overflow:hidden;background:var(--navy)}.g-photo img{width:100%;height:100%;object-fit:cover;object-position:center}
.row-btns{display:flex;flex-wrap:wrap;gap:12px}
.g-h2{font-weight:800;font-size:clamp(26px,3.4vw,40px);line-height:1.15}
.g-p{font-size:17px;line-height:1.75;color:var(--ink);max-width:820px}
.g-cards{display:flex;flex-wrap:wrap;gap:20px}.g-card{flex:1 1 340px;background:#fff;border:1px solid var(--cl);border-radius:20px;padding:28px;display:flex;flex-direction:column;gap:10px}.g-card h3{font-size:22px;font-weight:800}.g-card p{color:var(--ink);line-height:1.7}
.g-reasons{display:flex;flex-wrap:wrap;gap:28px}.g-reasons>div{flex:1 1 300px;border-top:2px solid var(--accent);padding-top:18px;display:flex;flex-direction:column;gap:8px}
.g-reasons b{font:800 15px var(--head);color:var(--accent)}.g-reasons h3{font-size:21px;font-weight:800}.g-reasons p{color:var(--muted);line-height:1.7}
.g-work{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:14px}.g-work li{flex:1 1 340px;background:#fff;border:1px solid var(--cl);border-radius:16px;padding:20px;display:flex;gap:14px}
.g-work b{font:800 18px var(--head);color:var(--brass);min-width:28px}.g-work strong{display:block;font:700 17px var(--head);margin-bottom:4px}.g-work span{font-size:15px;line-height:1.6;color:var(--ink)}
.g-cta{flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px;padding:32px}.g-cta>div{flex:1 1 420px;display:flex;flex-direction:column;gap:6px}
.g-steps{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:20px}.g-steps li{flex:1 1 200px;border-top:2px solid var(--brass);padding-top:18px;display:flex;flex-direction:column;gap:6px}
.g-steps b{font:800 15px var(--head);color:var(--brass)}.g-steps strong{font:700 18px var(--head)}.g-steps span{font-size:15px;line-height:1.6;color:var(--ink)}
.g-cols{display:flex;flex-wrap:wrap;gap:32px}.g-cols>div{flex:1 1 300px;display:flex;flex-direction:column;gap:8px}.g-cols h3{font-size:19px;font-weight:800}
.art-wrap{display:flex;flex-wrap:wrap;gap:40px;align-items:flex-start;padding-bottom:40px}
.art{flex:999 1 600px;min-width:0;max-width:760px;display:flex;flex-direction:column;gap:18px}
.art-h1{font-weight:800;font-size:clamp(30px,4.2vw,48px);line-height:1.12}
.byline{display:flex;align-items:center;gap:12px;font-size:14px;color:var(--ink)}.byline img{width:40px;height:40px;border-radius:999px;object-fit:cover;object-position:center top;background:#fff}.byline a{color:var(--navy);text-decoration:none}
.toc{background:#fff;border:1px solid var(--cl);border-radius:16px;padding:18px 22px}.toc strong{font:800 16px var(--head)}.toc ol{margin:8px 0 0;padding-left:0;list-style:none;line-height:1.9;font-size:15px}.toc a{color:var(--navy)}
.prose{display:flex;flex-direction:column;gap:16px;font-size:17px;line-height:1.8;color:var(--ink)}
.prose h2{font-size:28px;font-weight:800;color:var(--navy);margin-top:20px;scroll-margin-top:96px}.prose h3{font-size:21px;font-weight:800;color:var(--navy)}
.prose ul,.prose ol{margin:0;padding-left:22px}.prose li{margin:4px 0}.prose strong{color:var(--navy)}
.prose .tbl{overflow-x:auto;background:#fff;border:1px solid var(--cl);border-radius:14px}
.prose table{max-width:none;min-width:560px;font-size:15px}.prose th,.prose td{padding:12px 14px;vertical-align:top;border-bottom:1px solid var(--cl)}
.prose thead th{background:var(--navy);color:var(--cream);font-weight:600;width:auto}.prose tbody th{color:var(--navy);font-weight:600;width:28%}
.prose tbody tr:last-child th,.prose tbody tr:last-child td{border-bottom:0}
.prose .tip{background:#FBF4E6;border-radius:14px;padding:16px 18px;color:var(--navy)}
.art-cta{background:var(--navy);color:var(--cream);border-radius:20px;padding:28px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;margin-top:16px}
.art-cta>div{flex:1 1 360px;display:flex;flex-direction:column;gap:6px}.art-cta strong{font:800 22px var(--head)}.art-cta span{color:var(--muted)}
.art-side{flex:1 1 280px;max-width:340px;display:flex;flex-direction:column;gap:16px}
@media (max-width:720px){.agent{position:static;max-width:none}.price{font-size:28px}}
`;

const HOUSE = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#D9B26A" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>`;

function footer() {
  const areas = AREAS.map(([k, n]) => `<a href="${areaPath(k, n)}">${esc(k)}</a>`).join("");
  return `<footer class="foot"><div class="in">
  <div style="flex:1 1 260px;display:flex;flex-direction:column;gap:8px"><strong style="font:800 18px var(--head)">Zack Ahmad (Zakaria Ahmad)</strong>
  <span>Perunding Hartanah Berdaftar REN 36121<br>Legacy Real Property Sdn Bhd<br>No 38, Jalan Cemara 8, Bandar Saujana Utama,<br>47000 Sungai Buloh, Selangor<br><a href="tel:+60196071970">+6019-607 1970</a></span></div>
  <div style="flex:2 1 380px;display:flex;flex-direction:column;gap:10px"><strong>Rumah dijual mengikut kawasan</strong><nav aria-label="Kawasan">${areas}</nav></div>
  </div><div class="legal">© ${new Date().getFullYear()} Zack Ahmad (Zakaria Ahmad) · Legacy Real Property Sdn Bhd · <a href="/">Laman utama</a> · <a href="/rumah-dijual/">Rumah dijual</a> · <a href="/terjual/">Rekod jualan</a> · <a href="/tentang/">Tentang Zack</a> · <a href="/ulasan/">Ulasan klien</a></div></footer>`;
}

function page({ title, desc, canonical, image, jsonld, body, noindex, script = "" }) {
  return `<!doctype html>
<html lang="ms">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/img/favicon-96.png" type="image/png" sizes="96x96">
<link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${canonical}">
<meta name="robots" content="${noindex ? "noindex, follow" : "index, follow"}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Zack Ahmad – Perunding Hartanah">
<meta property="og:locale" content="ms_MY">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${canonical}">
<meta property="og:image" content="${esc(image || SITE + "/img/zack-ahmad.jpg")}">
<meta name="theme-color" content="#13203A">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Manrope:wght@600;700;800&display=swap">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, "\\u003c")}</script>` : ""}
<style>${CSS}</style>
</head>
<body>
<header class="top"><nav class="nav" aria-label="Utama">
<a href="/" class="brand">${HOUSE}<span>Legacy Real Property</span></a>
<div class="links"><a href="/">Utama</a><a href="/rumah-dijual/">Rumah Dijual</a><a href="/terjual/">Rekod Jualan</a><a href="/panduan/">Panduan</a><a href="/tentang/">Tentang</a><a href="/#hubungi">Hubungi</a>
<a href="https://wa.me/${WA}" class="btn btn-accent" target="_blank" rel="noopener">WhatsApp Sekarang</a></div>
</nav></header>
${body}
${footer()}
${script}
</body>
</html>
`;
}

const crumbLd = (items) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, href], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + href })),
});
const crumbHtml = (items) =>
  `<nav class="crumb" aria-label="Breadcrumb">${items.map(([n, h], i) => (i === items.length - 1 ? esc(n) : `<a href="${h}">${esc(n)}</a>`)).join(" › ")}</nav>`;

function card(l) {
  const sold = l.status === "terjual";
  const ph = photos(l)[0];
  const cariTeks = [l.jenis, l.taman, l.kawasan, l.negeri, l.pegangan, l.bilik != null ? `${l.bilik} bilik` : "", `#${l.id}`].filter(Boolean).join(" ").toLowerCase();
  return `<a class="card" href="${listingPath(l)}" data-q="${esc(cariTeks)}" data-j="${esc(l.jenis || "")}" data-k="${esc(l.kawasan || "")}" data-h="${num(l.harga) ? Number(l.harga) : ""}" data-s="${l.keluasan_kps != null ? Number(l.keluasan_kps) : ""}">
<div class="ph">${ph ? `<img src="${esc(ph)}" alt="${esc(titleOf(l))}" loading="lazy">` : "Gambar akan dikemas kini"}<span class="tag${sold ? " sold" : ""}">${tagStatus(sold)}</span></div>
<div class="b">${sold ? `<span class="m">${esc(soldWhen(l))}</span>` : `<span class="p">${num(l.harga) ? "RM " + num(l.harga) : "Harga: hubungi"}</span>`}
<span class="t">${esc(tajukUSP(l))}</span>
<span class="m">${[l.bilik != null ? l.bilik + " bilik" : "", l.keluasan_kps != null ? num(l.keluasan_kps) + " kps" : "", l.pegangan].filter(Boolean).map(esc).join(" · ")}</span></div></a>`;
}

/* ---------------- listing page ---------------- */
const HOUSE_TYPES = { Flat: "Apartment", Pangsapuri: "Apartment", Kondominium: "Apartment", Tanah: "Place", Komersial: "Place" };

function listingPage(l, all) {
  const sold = l.status === "terjual";
  const title = titleOf(l);
  const pics = photos(l);
  const p = listingPath(l);
  const areaHref = areaPath(l.kawasan, l.negeri);
  const crumbs = [["Utama", "/"], ["Rumah Dijual", "/rumah-dijual/"], [l.negeri || "Selangor", "/rumah-dijual/"], ...indukCrumb(l.kawasan, l.negeri), [l.kawasan || "Kawasan", areaHref], [`${l.jenis}, ${l.taman}`, p]];
  const harga = num(l.harga);
  const perKps = l.harga && l.keluasan_kps ? num(Math.round(l.harga / l.keluasan_kps)) : null;
  const specs = [l.bilik != null ? `${l.bilik} bilik` : "", l.bilik_air != null ? `${l.bilik_air} bilik air` : "", l.keluasan_kps != null ? `${num(l.keluasan_kps)} kps` : "", l.pegangan].filter(Boolean);
  const summary = (l.ringkasan && l.ringkasan.trim()) || autoSummary(l);
  const st = statKawasan(l, all), nJual = st.terjual.length, tempat = tempatOf(l), pemilikDi = l.taman || l.kawasan;
  // Meta description: fokus kawasan + bukti (rekod jualan) + ajakan untuk pemilik
  // Kiraan rekod kawasan hanya ditunjuk bila ≥3 (angka kecil tidak meyakinkan pemilik); jika tidak, kelayakan umum Zack.
  const bukti = nJual >= 3 ? `Zack Ahmad (REN 36121): ${nJual} rekod jualan di kawasan ini.` : "Zack Ahmad (REN 36121): 300+ unit terjual.";
  const specsMeta = [l.keluasan_kps != null ? `${num(l.keluasan_kps)} kps` : "", l.bilik != null ? `${l.bilik} bilik` : "", l.pegangan ? String(l.pegangan).toLowerCase() : ""].filter(Boolean).join(", ");
  const desc = potong(sold
    ? `${l.jenis} di ${tempat} – ${soldWhen(l)}. ${bukti} Nak jual? Dapatkan anggaran harga percuma.`
    : `${specsMeta ? specsMeta.charAt(0).toUpperCase() + specsMeta.slice(1) + " di " : `${l.jenis} di `}${tempat}. ${bukti} Pemilik rumah? Dapatkan nilai rumah anda.`, 175);
  const faq = faqFor(l, st);
  const caption = (g, i) => (g && g.kapsyen) || `gambar ${i + 1}`;
  const gam = Array.isArray(l.gambar) ? l.gambar.filter((g) => g && g.url) : [];
  const askText = sold
    ? `Salam Zack, saya nampak ${title} sudah terjual. Ada rumah serupa di ${l.kawasan}?`
    : `Salam Zack, saya berminat dengan ${title} (ID #${l.id}).`;
  // 2 ulasan Google (bergilir ikut ID listing) + pautan ke profil Google Business
  const revs = REVIEWS && Array.isArray(REVIEWS.reviews) ? REVIEWS.reviews.filter((r) => r && r.text && r.text.trim().length >= 40) : [];
  const pick = revs.length ? [revs[Number(l.id) % revs.length], revs[(Number(l.id) + 1) % revs.length]].filter((r, i, arr) => arr.indexOf(r) === i) : [];
  const reviewsBlock = REVIEWS && pick.length ? `<section class="revs" aria-label="Ulasan Google"><div class="revs-h"><h2 style="font-size:22px">Apa kata pelanggan Zack</h2><span><b>${REVIEWS.rating}</b> <i>★★★★★</i> · ${REVIEWS.count} ulasan Google</span></div><div class="revs-g">${pick.map((r) => `<figure><i>${"★".repeat(Number(r.stars) || 5)}</i><blockquote>“${esc(r.text.trim())}”</blockquote><figcaption>${esc(r.name)}${r.date ? " · " + esc(r.date) : ""} · Ulasan Google</figcaption></figure>`).join("")}</div><a class="revs-a" href="${REVIEWS.profile_url}" target="_blank" rel="noopener">Baca semua ulasan di Google ↗</a></section>` : "";
  const similar = all
    .filter((x) => x.id !== l.id && x.status === "dijual" && slugify(x.kawasan) === slugify(l.kawasan))
    .concat(all.filter((x) => x.id !== l.id && x.status === "dijual" && slugify(x.kawasan) !== slugify(l.kawasan) && x.negeri === l.negeri))
    .slice(0, 3);

  // Tentang kawasan (ringkas, dari panduan kawasan) + harga diminta + rekod jualan Zack di kawasan ini
  const g = GUIDES.get(slugify(l.kawasan));
  const ayat = (t, n) => (String(t || "").match(/[^.!?]+[.!?]+/g) || []).slice(0, n).join(" ").trim();
  const tentangTeks = g ? ayat(g.tentang?.perenggan?.[0] || (g.pengenalan || [])[0], 2) : "";
  const akses = g ? (g.pengangkutan || []).slice(0, 2) : [];
  const lainJual = st.terjual.filter((x) => x.id !== l.id).slice(0, 3);
  const kawasanBlok = [
    tentangTeks ? `<section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:22px">Tentang ${esc(l.kawasan)}</h2><p class="desc">${esc(tentangTeks)}</p>${akses.length ? `<ul class="near">${akses.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}<a href="${areaHref}">Panduan kawasan &amp; servis jual rumah di ${esc(l.kawasan)} →</a></section>` : "",
    st.harga ? `<section class="box"><h2>Harga ${esc(String(l.jenis).toLowerCase())} di ${esc(l.kawasan)}</h2><p>${st.harga.n} listing aktif Zack: harga diminta RM ${num(st.harga.min)} – RM ${num(st.harga.max)}${st.harga.kps ? ` · median ± RM ${num(st.harga.kps)} / kps` : ""}.${!sold && perKps && st.harga.kps ? ` Rumah ini: RM ${perKps} / kps.` : ""}</p><span class="meta">Harga diminta, bukan harga transaksi. Dikira automatik dari listing semasa.</span></section>` : "",
    lainJual.length ? `<section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:22px">Rekod jualan Zack di ${esc(l.kawasan)}</h2>${nJual >= 3 ? `<p class="meta">${nJual} unit terjual direkodkan di laman ini.</p>` : ""}<ul class="near">${lainJual.map((x) => `<li><a href="${listingPath(x)}">${esc(titleOf(x))}</a> · ${esc(soldWhen(x))}</li>`).join("")}</ul></section>` : "",
  ].filter(Boolean).join("\n");
  const jualWa = waLink(`Salam Zack, saya pemilik rumah di ${tempat}. Saya nak tahu anggaran harga pasaran rumah saya.`);
  // data-penjual: klik dicatat sebagai 'whatsapp' dengan nilai 1 (= dari kotak penjual) dalam analitik_acara
  const penjualBlok = `<section class="box" style="border-color:var(--accent)"><h2>Pemilik rumah di ${esc(pemilikDi)}?</h2><p>Saya aktif menjual rumah di ${esc(l.kawasan)}${nJual >= 3 ? `, dengan ${nJual} rekod jualan diterbitkan di laman ini` : ""}. WhatsApp nama taman dan jenis rumah anda; saya kongsi anggaran harga pasaran dan nilai bank, percuma tanpa ikatan.</p><div class="row-btns"><a class="btn btn-navy" data-penjual href="${jualWa}" target="_blank" rel="noopener">Dapatkan nilai rumah saya</a><a href="${areaHref}" style="align-self:center">Servis jual rumah di ${esc(l.kawasan)} →</a></div></section>`;

  const jsonld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "RealEstateListing",
        name: title,
        url: SITE + p,
        datePosted: l.created_at || undefined,
        dateModified: l.updated_at || undefined,
        image: pics.length ? pics : undefined,
        description: summary,
        offers: {
          "@type": "Offer",
          ...(sold || !l.harga ? {} : { price: Number(l.harga), priceCurrency: "MYR" }),
          availability: sold ? "https://schema.org/SoldOut" : "https://schema.org/InStock",
          seller: { "@type": "RealEstateAgent", "@id": SITE + "/#zack", name: "Zack Ahmad", telephone: "+60196071970" },
        },
        about: {
          "@type": HOUSE_TYPES[l.jenis] || "SingleFamilyResidence",
          name: title,
          ...(l.bilik != null ? { numberOfRooms: l.bilik } : {}),
          ...(l.bilik_air != null ? { numberOfBathroomsTotal: l.bilik_air } : {}),
          ...(l.keluasan_kps != null ? { floorSize: { "@type": "QuantitativeValue", value: l.keluasan_kps, unitCode: "FTK" } } : {}),
          address: { "@type": "PostalAddress", addressLocality: l.kawasan, addressRegion: l.negeri, addressCountry: "MY" },
          additionalProperty: [["Keluasan tanah", l.keluasan_tanah], ["Status lot", l.status_lot], ["Pegangan", l.pegangan], ["Arah hadapan", l.arah], ["Keadaan", l.keadaan], ["Perabot", l.perabot],
            ["Yuran penyelenggaraan (RM/bulan)", l.yuran_penyelenggaraan]].filter(([, v]) => v !== null && v !== undefined && v !== "")
            .map(([name, value]) => ({ "@type": "PropertyValue", name, value })),
        },
      },
      crumbLd(crumbs),
      { "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ],
  };

  const gallery = pics.length
    ? `<div class="gallery"><figure class="main-ph" style="margin:0"><img id="main-img" src="${esc(gam[0].url)}" alt="${esc(title)} – ${esc(caption(gam[0], 0))}" fetchpriority="high"><span class="tag${sold ? " sold" : ""}">${tagStatus(sold)}</span><figcaption id="main-cap" class="cap"${gam[0].kapsyen ? "" : " hidden"}>${esc(gam[0].kapsyen || "")}</figcaption></figure>
${gam.length > 1 ? `<div class="thumbs" role="list">${gam.map((g, i) => `<button type="button" role="listitem" data-src="${esc(g.url)}" data-cap="${esc(g.kapsyen || "")}" data-alt="${esc(title)} – ${esc(caption(g, i))}" aria-label="${esc(caption(g, i))}" aria-current="${i === 0}"><img src="${esc(g.url)}" alt="${esc(title)} – ${esc(caption(g, i))}" loading="lazy"></button>`).join("")}</div>` : ""}</div>`
    : `<div class="gallery"><div class="main-ph">Gambar akan dikemas kini<span class="tag${sold ? " sold" : ""}">${tagStatus(sold)}</span></div></div>`;

  const facts = [["Bilik", l.bilik], ["Bilik air", l.bilik_air], ["Keluasan", l.keluasan_kps != null ? num(l.keluasan_kps) + " kps" : null], ["Pegangan", l.pegangan]]
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `<div class="fact"><span>${k}</span><b>${esc(v)}</b></div>`).join("");

  const rows = [["Jenis", l.jenis], ["Taman / projek", l.taman], ["Kawasan", [l.kawasan, l.negeri].filter(Boolean).join(", ")],
    !sold && perKps ? ["Harga / kps", "RM " + perKps] : null, l.keluasan_tanah ? ["Keluasan tanah", l.keluasan_tanah] : null,
    l.status_lot ? ["Status lot", l.status_lot] : null, l.arah ? ["Arah hadapan", l.arah] : null, l.keadaan ? ["Keadaan", l.keadaan] : null,
    l.perabot ? ["Perabot", l.perabot] : null, l.yuran_penyelenggaraan ? ["Yuran penyelenggaraan", `RM ${num(l.yuran_penyelenggaraan)} / bulan`] : null,
    sold ? ["Status", soldWhen(l)] : null, ["ID listing", "#" + l.id]]
    .filter(Boolean).map(([k, v]) => `<tr><th scope="row">${k}</th><td>${esc(v)}</td></tr>`).join("");

  const body = `<main class="wrap">
${crumbHtml(crumbs)}
${gallery}
<div class="cols">
<article class="detail">
<div style="display:flex;flex-direction:column;gap:10px">
<span class="eyebrow">${sold ? "Rekod jualan" : "Rumah dijual"} · ${esc([l.kawasan, l.negeri].filter(Boolean).join(", "))}</span>
<h1 style="font-weight:800;font-size:clamp(28px,4vw,44px)">${sold ? `${LABEL_TERJUAL} – ` : ""}${uspOf(l) ? `<span class="usp">${esc(uspOf(l))}</span> ` : ""}${esc(title)}</h1>
${sold ? `<span class="price" style="font-size:24px;color:var(--brass)">${esc(soldWhen(l))}</span>` : `<span class="price">${harga ? "RM " + harga : "Harga: hubungi Zack"}</span>`}
<span class="meta">Diterbitkan <time datetime="${esc(l.created_at || "")}">${fmtDate(l.created_at)}</time> · Dikemas kini <time datetime="${esc(l.updated_at || "")}">${fmtDate(l.updated_at)}</time> · Oleh <a href="/">Zack Ahmad (Zakaria Ahmad)</a>, REN 36121</span>
</div>
<section class="box"><h2>Ringkasan</h2><p>${esc(summary)}</p></section>
${facts ? `<div class="facts">${facts}</div>` : ""}
${l.nota_zack && l.nota_zack.trim() ? `<section class="nota"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="56" height="56"><div><h2>Nota Zack</h2><p>${esc(l.nota_zack.trim())}</p><span>Zack Ahmad (Zakaria Ahmad) · Perunding Hartanah Berdaftar REN 36121</span></div></section>` : ""}
${l.penerangan ? `<section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:22px">Penerangan</h2><p class="desc">${esc(l.penerangan.trim())}</p></section>` : ""}
<section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:22px">Butiran</h2><table><tbody>${rows}</tbody></table></section>
${lines(l.kemudahan).length ? `<section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:22px">Lokasi &amp; kemudahan berdekatan</h2><ul class="near">${lines(l.kemudahan).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}
${kawasanBlok}
${!sold && l.harga ? `<section class="box pay"><div><h2>Anggaran bayaran bulanan</h2><b>± RM ${num(monthly(l.harga))} / bulan</b><span class="meta">Pinjaman 90% · 35 tahun · 4.2% setahun. Anggaran sahaja.</span></div><a href="/#kalkulator">Kira sendiri →</a></section>` : ""}
${penjualBlok}
${reviewsBlock}<section class="faq"><h2 style="font-size:22px">Soalan lazim tentang rumah ini</h2>${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</section>
<p><a href="${areaHref}">Lihat semua rumah di ${esc(l.kawasan)} →</a></p>
</article>
<aside class="agent" aria-label="Hubungi ejen">
<div style="display:flex;align-items:center;gap:14px"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="72" height="72">
<div style="display:flex;flex-direction:column"><strong style="font:800 20px var(--head)">Zack Ahmad (Zakaria Ahmad)</strong><span style="font-size:13px;color:var(--muted-2)">Perunding Hartanah Berdaftar · REN 36121</span></div></div>
<p style="font-size:15px;color:var(--muted)">Hampir 10 tahun pengalaman · 300+ unit rumah terjual.</p>
${REVIEWS ? `<a href="${REVIEWS.profile_url}" target="_blank" rel="noopener" style="display:flex;align-items:center;gap:8px;color:var(--cream);text-decoration:none;font-size:14px"><b style="font:800 18px var(--head)">${REVIEWS.rating}</b><span style="color:var(--accent);letter-spacing:1px">★★★★★</span><span style="color:var(--muted-2)">${REVIEWS.count} ulasan Google</span></a>` : ""}
<a class="btn btn-accent" href="${waLink(askText)}" target="_blank" rel="noopener">${sold ? "Cari rumah serupa" : "Tanya tentang rumah ini"}</a>
<a class="btn btn-ghost" href="tel:+60196071970">Telefon +6019-607 1970</a>
<small>${sold ? "Nak jual rumah anda di kawasan ini? WhatsApp Zack." : "Mesej WhatsApp sudah ada nama rumah dan ID listing."}</small>
</aside>
</div>
${similar.length ? `<section class="section"><h2 style="font-size:26px;font-weight:800">Rumah lain dijual berdekatan</h2><div class="cards">${similar.map(card).join("")}</div></section>` : ""}
</main>`;

  const script = pics.length > 1
    ? `<script>document.querySelectorAll('.thumbs button').forEach(function(b){b.addEventListener('click',function(){var m=document.getElementById('main-img'),c=document.getElementById('main-cap');m.src=b.getAttribute('data-src');m.alt=b.getAttribute('data-alt');c.textContent=b.getAttribute('data-cap');c.hidden=!b.getAttribute('data-cap');document.querySelectorAll('.thumbs button').forEach(function(x){x.setAttribute('aria-current',String(x===b));});});});</script>`
    : "";

  // Analitik ringkas (tanpa cookie): ID pelawat rawak di localStorage, acara dihantar ke Supabase (analitik_acara).
  const tracker = `<script>(function(){try{if(navigator.webdriver||localStorage.getItem('za_admin')==='1')return;}catch(e){}
var L=${Number(l.id)},U=${JSON.stringify(SB_URL + "/rest/v1/analitik_acara")},K=${JSON.stringify(SB_KEY)},v,s,d,ua=navigator.userAgent,sent={};
try{v=localStorage.getItem('za_v');if(!v){v=((window.crypto&&crypto.randomUUID)?crypto.randomUUID().replace(/-/g,''):(Math.random().toString(36).slice(2)+Date.now().toString(36))).slice(0,24);localStorage.setItem('za_v',v);}}catch(e){v='s'+Math.random().toString(36).slice(2,14);}
try{s=sessionStorage.getItem('za_s'+L);}catch(e){}
if(!s){var q=new URLSearchParams(location.search),u=(q.get('utm_source')||'').toLowerCase(),h='';try{h=document.referrer?new URL(document.referrer).hostname:'';}catch(e){}
s=u?u.slice(0,20):!h?'terus':/google\\./.test(h)?'google':/bing\\.|duckduckgo|yahoo/.test(h)?'carian_lain':/t\\.me|telegram/.test(h)?'telegram':/whatsapp|wa\\.me/.test(h)?'whatsapp':/facebook|fb\\.|instagram|threads/.test(h)?'facebook':/tiktok/.test(h)?'tiktok':/chatgpt|openai|perplexity|claude|gemini|copilot/.test(h)?'ai':h===location.hostname?'dalaman':'lain';
try{sessionStorage.setItem('za_s'+L,s);}catch(e){}}
d=/iPad|Tablet/i.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)?'tablet':/Mobi|Android|iPhone/i.test(ua)?'telefon':'komputer';
function send(j,n,once){if(once){if(sent[j])return;sent[j]=1;}try{fetch(U,{method:'POST',keepalive:true,headers:{apikey:K,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify({listing_id:L,jenis:j,pelawat:v,sumber:s,peranti:d,nilai:n==null?null:n})}).catch(function(){});}catch(e){}}
send('lihat');
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a,button');if(!a)return;var hr=a.getAttribute('href')||'';
if(/wa\\.me|whatsapp/i.test(hr))send('whatsapp',a.hasAttribute('data-penjual')?1:null,1);else if(/^tel:/.test(hr))send('telefon',null,1);else if(/#kalkulator/.test(hr))send('kalkulator',null,1);else if(a.closest('.thumbs'))send('gambar');},true);
var t0=Date.now(),act=0,vis=Date.now();
function sc(){var r=(scrollY+innerHeight)/Math.max(document.documentElement.scrollHeight,1);if(r>=.5)send('skrol50',null,1);if(r>=.9)send('skrol90',null,1);}
addEventListener('scroll',sc,{passive:true});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden'){act+=Date.now()-vis;var sec=Math.min(Math.round(act/1000),1800);if(sec>=2&&!sent.masa){send('masa',sec,1);}}else{vis=Date.now();}});
})();</script>`;

  return page({
    title: (() => { // Dijual: {Jenis} {Taman}, {Kawasan} – RM480K · Terjual: SOLD: {Jenis} {Taman}, {Kawasan}
      const asas = sold ? `SOLD: ${l.jenis} ${tempat}` : `${uspOf(l) ? uspTitleCase(uspOf(l)) + " " : ""}${l.jenis} ${tempat}${l.harga ? " – " + hargaK(l.harga) : ""}`;
      return asas.length <= 52 ? `${asas} | Zack Ahmad` : asas;
    })(),
    desc, canonical: p, image: pics[0], jsonld, body, script: script + tracker,
  });
}

/* ---------------- list pages ---------------- */
// Bar carian pembeli (/rumah-dijual/): tapis kad statik di pelayar; ?q=&jenis=&kawasan=&bajet=&susun= boleh dikongsi
function cariHtml(items) {
  const uniq = (k) => [...new Set(items.map((l) => l[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ms"));
  const opt = (v, t) => `<option value="${esc(v)}">${esc(t)}</option>`;
  const ikon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#3B4A66" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>`;
  return `<section class="cari" id="cari" aria-label="Cari rumah" hidden>
<div class="row">
<label class="q">Cari<span class="qw">${ikon}<input id="c-q" type="search" placeholder="Taman, kawasan atau jenis rumah…" autocomplete="off" enterkeyhint="search"></span></label>
<label>Jenis<select id="c-jenis"><option value="">Semua jenis</option>${uniq("jenis").map((v) => opt(v, v)).join("")}</select></label>
<label>Kawasan<select id="c-kawasan"><option value="">Semua kawasan</option>${uniq("kawasan").map((v) => opt(v, v)).join("")}</select></label>
<label>Bajet<select id="c-bajet"><option value="">Semua harga</option>${opt("0-300000", "Bawah RM300k")}${opt("300000-500000", "RM300k – RM500k")}${opt("500000-800000", "RM500k – RM800k")}${opt("800000-", "Melebihi RM800k")}</select></label>
<label>Susun ikut<select id="c-susun"><option value="">Terbaru</option>${opt("harga-asc", "Harga: rendah → tinggi")}${opt("harga-desc", "Harga: tinggi → rendah")}${opt("kps-desc", "Keluasan: besar → kecil")}</select></label>
</div>
<div class="st"><span aria-live="polite"><b id="c-n">${items.length}</b> rumah dijumpai</span><button type="button" id="c-clear" hidden>Kosongkan carian</button></div>
</section>`;
}
const cariKosong = () => `<div class="cari-kosong" id="c-kosong" hidden><h2>Tiada rumah yang sepadan buat masa ini</h2>
<p>Cuba kosongkan sebahagian carian, atau beritahu Zack bajet dan kawasan anda. Ada unit yang belum disenaraikan di laman.</p>
<div class="act"><a class="btn btn-accent" href="${waLink("Salam Zack, saya sedang cari rumah. Bajet saya: ... Kawasan: ...")}" target="_blank" rel="noopener">WhatsApp Zack: cari ikut bajet</a><button type="button" id="c-clear2">Kosongkan carian</button></div></div>`;
const cariScript = `<script>(function(){
var box=document.getElementById("cari"),wrap=document.querySelector(".cards");if(!box||!wrap)return;box.hidden=false;
var cards=[].slice.call(wrap.querySelectorAll(".card"));cards.forEach(function(c,i){c._i=i});
var el=function(id){return document.getElementById(id)},f={q:el("c-q"),jenis:el("c-jenis"),kawasan:el("c-kawasan"),bajet:el("c-bajet"),susun:el("c-susun")};
var P=new URLSearchParams(location.search);Object.keys(f).forEach(function(k){var v=P.get(k);if(v!=null){if(f[k].tagName==="SELECT"&&![].some.call(f[k].options,function(o){return o.value===v}))return;f[k].value=v}});
function norm(s){return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")}
function run(){
var w=norm(f.q.value).trim().split(/\s+/).filter(Boolean),j=f.jenis.value,k=f.kawasan.value,b=f.bajet.value.split("-"),min=b[0]?+b[0]:null,max=b[1]?+b[1]:null,n=0;
var vis=cards.filter(function(c){var d=c.dataset,h=d.h?+d.h:null,hay=norm(d.q);
var ok=w.every(function(x){return hay.indexOf(x)>=0||(x.replace(/[^0-9]/g,"")&&String(d.h).indexOf(x.replace(/[^0-9]/g,""))===0)})&&(!j||d.j===j)&&(!k||d.k===k)&&(min==null||(h!=null&&h>=min))&&(max==null||(h!=null&&h<max));
c.hidden=!ok;return ok});
var s=f.susun.value,key=function(c){return c.dataset.h?+c.dataset.h:Infinity};
var urut=cards.slice().sort(function(a,c){if(s==="harga-asc")return key(a)-key(c)||a._i-c._i;if(s==="harga-desc")return (c.dataset.h?+c.dataset.h:-1)-(a.dataset.h?+a.dataset.h:-1)||a._i-c._i;if(s==="kps-desc")return (+c.dataset.s||0)-(+a.dataset.s||0)||a._i-c._i;return a._i-c._i});
urut.forEach(function(c){wrap.appendChild(c)});
el("c-n").textContent=vis.length;var ada=w.length||j||k||f.bajet.value||s;el("c-clear").hidden=!ada;el("c-kosong").hidden=vis.length>0;
var q=new URLSearchParams();Object.keys(f).forEach(function(x){if(f[x].value.trim())q.set(x,f[x].value.trim())});
try{history.replaceState(null,"",location.pathname+(q.toString()?"?"+q:"")+location.hash)}catch(e){}}
var t;f.q.addEventListener("input",function(){clearTimeout(t);t=setTimeout(run,120)});
["jenis","kawasan","bajet","susun"].forEach(function(x){f[x].addEventListener("change",run)});
function clear(){Object.keys(f).forEach(function(x){f[x].value=""});run();f.q.focus()}
el("c-clear").addEventListener("click",clear);el("c-clear2").addEventListener("click",clear);
run();})();</script>`;

function listPage({ canonical, title, h1, intro, items, crumbs, extra = "", noindex = false, emptyText, cari = false }) {
  const body = `<main class="wrap">
${crumbHtml(crumbs)}
<div style="display:flex;flex-direction:column;gap:12px;padding:12px 0 8px;max-width:760px">
<h1 style="font-weight:800;font-size:clamp(30px,4vw,46px)">${esc(h1)}</h1>
<p style="font-size:18px;color:var(--ink)">${esc(intro)}</p>
</div>
${cari && items.length > 1 ? cariHtml(items) : ""}
${items.length ? `<div class="cards" style="margin-top:20px">${items.map(card).join("")}</div>` : `<p class="empty" style="margin-top:20px">${emptyText}</p>`}
${cari && items.length > 1 ? cariKosong() : ""}
${extra}
</main>`;
  return page({
    title, desc: intro, canonical, noindex, body, script: cari && items.length > 1 ? cariScript : "",
    jsonld: { "@context": "https://schema.org", "@graph": [crumbLd(crumbs), { "@type": "ItemList", itemListElement: items.map((l, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + listingPath(l), name: titleOf(l) })) }] },
  });
}

function areaChips(dijual) {
  const counts = new Map();
  for (const [k, n] of AREAS) counts.set(areaPath(k, n), { name: k, n: 0 });
  for (const l of dijual) {
    const key = areaPath(l.kawasan, l.negeri);
    if (!counts.has(key)) counts.set(key, { name: l.kawasan, n: 0 });
    counts.get(key).n++;
  }
  return `<section class="section"><h2 style="font-size:24px;font-weight:800">Cari mengikut kawasan</h2><div class="chips">${[...counts.entries()]
    .map(([href, v]) => `<a class="chip" href="${href}">${esc(v.name)}${v.n ? ` · ${v.n}` : ""}</a>`).join("")}</div></section>`;
}

/* ---------------- area guide page ---------------- */
// Galeri pencapaian & aktiviti hartanah: diambil terus dari index.html (satu sumber; tambah gambar di laman utama sahaja).
const GALERI = await fs.readFile(path.join(ROOT, "index.html"), "utf8").then((h) => {
  const blok = (re) => { const m = h.match(re); return m ? m[1].replace(/(href|src)="img\//g, '$1="/img/') : ""; };
  return {
    pencapaian: blok(/<div class="pc">\s*<h3 class="pc-h">Pencapaian<\/h3>\s*<div class="pc-g">([\s\S]*?)<\/div>\s*<\/div>/),
    aktiviti: blok(/<div class="pc pc-ak">[\s\S]*?<div class="pc-g">([\s\S]*?)<\/div>\s*<\/div>/)
      .replace(/alt="Aktiviti hartanah: Zack Ahmad/g, 'alt="Aktiviti hartanah Zack Ahmad, perunding hartanah berdaftar (property agent):'),
  };
}).catch(() => ({ pencapaian: "", aktiviti: "" }));

function galeriKawasan(nama) {
  if (!GALERI.pencapaian && !GALERI.aktiviti) return "";
  return `<section class="band white"><div class="wrap band-in"><span class="eyebrow">Terbukti &amp; berpengalaman</span><h2 class="g-h2">Perunding hartanah berdaftar (property agent) untuk pemilik rumah di ${esc(nama)}</h2>
<p class="g-p">Pencapaian dan aktiviti sebenar Zack Ahmad (REN 36121) sepanjang hampir 10 tahun, dari Azmi &amp; Co hingga Legacy Real Property. Gambar aktiviti diambil di pelbagai lokasi hartanah.</p>
${GALERI.pencapaian ? `<div class="pc"><h3 class="pc-h">Pencapaian</h3><div class="pc-g">${GALERI.pencapaian}</div></div>` : ""}
${GALERI.aktiviti ? `<div class="pc pc-ak"><h3 class="pc-h">Aktiviti hartanah</h3><div class="pc-g">${GALERI.aktiviti}</div></div>` : ""}
</div></section>`;
}

function guidePage(g, href, d, t, poster = "/img/zack-ahmad.jpg") {
  const crumbs = [["Utama", "/"], ["Rumah Dijual", "/rumah-dijual/"], [g.negeri, "/rumah-dijual/"], ...indukCrumb(g.kawasan, g.negeri), [g.kawasan, href]];
  const ul = (xs) => `<ul class="near">${(xs || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const band = (inner, cls = "") => `<section class="band ${cls}"><div class="wrap band-in">${inner}</div></section>`;
  const eb = (x) => `<span class="eyebrow">${x}</span>`;
  const h2 = (x) => `<h2 class="g-h2">${x}</h2>`;
  const para = (xs) => (xs || []).map((x) => `<p class="g-p">${esc(x)}</p>`).join("");
  const updated = g.dikemaskini ? fmtDate(g.dikemaskini) : "";
  const sellWa = waLink(`Salam Zack, saya nak jual rumah di ${g.kawasan}. Boleh bantu kaji harga?`);
  const askWa = waLink(`Salam Zack, saya nak tahu harga munasabah untuk rumah saya di ${g.kawasan}. Taman: `);

  const hero = `<section class="band dark"><div class="wrap">
${crumbHtml(crumbs).replace('class="crumb"', 'class="crumb" style="color:var(--muted-2)"').replace(/<a /g, '<a style="color:var(--muted-2)" ')}
<div class="g-hero">
<div class="g-photo"><img src="${esc(poster)}" alt="Poster Zack Ahmad (Zakaria Ahmad), perunding hartanah berdaftar ${esc(g.kawasan)}, REN 36121, Legacy Real Property Sdn Bhd. Khidmat jual, beli dan sewa, semak nilai pasaran percuma, lebih 300 hartanah terjual. WhatsApp 019-607 1970" width="${POSTER_W}" height="${POSTER_H}" fetchpriority="high"></div>
<div class="g-hero-text">
<span class="eyebrow" style="color:var(--accent)">${esc(g.eyebrow || "Panduan kawasan")}</span>
<h1 class="g-h1">${esc(g.h1 || `Rumah untuk dijual di ${g.kawasan}`)}</h1>
<p style="font-size:18px;line-height:1.7;color:var(--muted)">${esc(g.ringkasan)}</p>
${videoJual(g.kawasan)}
<div class="row-btns"><a class="btn btn-accent" href="${sellWa}" target="_blank" rel="noopener">${esc(g.cta_utama || "WhatsApp Zack")}</a><a class="btn btn-ghost" href="#senarai">Lihat rumah dijual</a></div>
<div class="chips">${(g.sorotan || []).map((x) => `<span class="chip" style="background:transparent;color:var(--cream);border-color:var(--line)">${esc(x)}</span>`).join("")}</div>
<span class="meta" style="color:var(--muted-2)">${updated ? `Dikemas kini <time datetime="${esc(g.dikemaskini)}">${updated}</time> · ` : ""}Oleh <a href="/" style="color:var(--muted-2)">Zack Ahmad (Zakaria Ahmad)</a>, REN 36121</span>
</div>
</div>
</div></section>`;

  const m = g.matlamat;
  const matlamat = m ? band(eb("Matlamat") + h2(esc(m.tajuk)) + para(m.perenggan)) : "";

  const k = g.kajian_harga;
  const kajian = k ? band(eb("Langkah pertama") + h2(esc(k.tajuk)) + `<p class="g-p">${esc(k.pengenalan)}</p>` +
    `<div class="g-cards">${k.perkara.map(([a, b]) => `<div class="g-card"><h3>${esc(a)}</h3><p>${esc(b)}</p></div>`).join("")}</div>` +
    `<p class="g-p" style="color:var(--navy);font-weight:600">${esc(k.penutup)}</p>`, "tight") : "";

  const hk = g.harga_kompetitif;
  const kompetitif = hk ? band(`<span class="eyebrow" style="color:var(--accent)">Strategi harga</span>` + `<h2 class="g-h2" style="color:var(--cream)">${esc(hk.tajuk)}</h2>` +
    `<p class="g-p" style="color:var(--muted)">${esc(hk.pengenalan)}</p>` +
    `<div class="g-reasons">${hk.sebab.map(([a, b], i) => `<div><b>0${i + 1}</b><h3>${esc(a)}</h3><p>${esc(b)}</p></div>`).join("")}</div>`, "dark") : "";

  const kj = g.kerja;
  const kerja = kj ? band(eb("Servis lengkap") + h2(esc(kj.tajuk)) +
    `<ol class="g-work">${kj.senarai.map(([a, b], i) => `<li><b>${String(i + 1).padStart(2, "0")}</b><div><strong>${esc(a)}</strong><span>${esc(b)}</span></div></li>`).join("")}</ol>`) : "";

  const cta = band(`<div class="box g-cta"><div><h2 style="font-size:28px;font-weight:800">Nak tahu harga munasabah untuk rumah anda di ${esc(g.kawasan)}?</h2><p class="meta" style="font-size:16px">WhatsApp saya nama taman dan jenis rumah. Saya akan kongsi gambaran nilai bank dan harga pasaran semasa.</p></div><a class="btn btn-navy" href="${askWa}" target="_blank" rel="noopener">WhatsApp Zack</a></div>`, "tight");

  const listings = `<section class="band" id="senarai"><div class="wrap band-in">${eb("Senarai semasa")}${h2(`Rumah dijual di ${esc(g.kawasan)}`)}
${d.length || t.length ? `<p class="meta">${d.length} dijual · ${t.length} rekod jualan Zack di ${esc(g.kawasan)}</p>` : ""}
${d.length ? `<div class="cards">${d.map(card).join("")}</div>` : `<p class="empty">Tiada listing aktif di ${esc(g.kawasan)} buat masa ini. <a href="${waLink(`Salam Zack, saya cari rumah di ${g.kawasan}.`)}">WhatsApp Zack, saya bantu carikan →</a></p>`}
${t.length ? `<h3 style="font:800 22px var(--head);margin-top:12px">Rekod jualan di ${esc(g.kawasan)}</h3><div class="cards">${t.slice(0, 6).map(card).join("")}</div>` : ""}
${g.pembeli ? `<div class="nota" style="margin-top:8px"><div><h2>Untuk pembeli</h2><p>${esc(g.pembeli)}</p></div></div>` : ""}
</div></section>`;

  const harga = (g.harga || g.nota_zack) ? band(
    (g.harga ? `<div class="box"><h2 style="font-size:24px">Gambaran harga pasaran di ${esc(g.kawasan)}</h2><p>${esc(g.harga.teks)}</p>${g.harga.sumber_url ? `<span class="meta">Sumber: <a href="${esc(g.harga.sumber_url)}" rel="nofollow noopener" target="_blank">${esc(g.harga.sumber_nama)}</a></span>` : ""}</div>` : "") +
    (g.nota_zack ? `<div class="nota"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="56" height="56"><div><h2>Nota Zack tentang ${esc(g.kawasan)}</h2><p>${esc(g.nota_zack)}</p><span>Zack Ahmad (Zakaria Ahmad) · Perunding Hartanah Berdaftar REN 36121</span></div></div>` : ""), "tight") : "";

  const tg = g.tentang || { tajuk: `Tentang ${g.kawasan}`, perenggan: g.pengenalan || [] };
  const tentang = band(eb("Kawasan") + h2(esc(tg.tajuk)) + para(tg.perenggan) +
    (g.taman && g.taman.length ? `<div class="chips">${g.taman.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>` : "") +
    `<div class="g-cols">${[["Pengangkutan", g.pengangkutan], ["Sekolah &amp; universiti", g.pendidikan], ["Kemudahan", g.kemudahan]]
      .filter(([, xs]) => xs && xs.length).map(([h, xs]) => `<div><h3>${h}</h3>${ul(xs)}</div>`).join("")}</div>`, "white");

  const faq = g.faq && g.faq.length ? band(eb("Soalan lazim") + h2(`Soalan pemilik rumah di ${esc(g.kawasan)}`) +
    `<div class="faq" style="max-width:900px">${g.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div>` +
    (g.sumber && g.sumber.length ? `<div style="font-size:13px;color:var(--ink)"><strong>Sumber maklumat kawasan</strong><ul style="margin:6px 0 0;padding-left:18px;line-height:1.8">${g.sumber.map(([n, u]) => `<li><a href="${esc(u)}" rel="nofollow noopener" target="_blank">${esc(n)}</a></li>`).join("")}</ul></div>` : "")) : "";

  const body = hero + matlamat + kajian + kompetitif + kerja + cta + galeriKawasan(g.kawasan) + listings + harga + tentang + faq;

  const jsonld = { "@context": "https://schema.org", "@graph": [
    { "@type": "WebPage", name: g.h1 || `Rumah untuk dijual di ${g.kawasan}`, url: SITE + href, description: g.ringkasan, dateModified: g.dikemaskini, inLanguage: "ms-MY",
      about: { "@type": "Place", name: g.kawasan, alternateName: [...new Set([...(g.nama_lain || []), ...(kawasanRasmi(g.kawasan)?.alias || []).map(aliasNama)])].filter((x) => slugify(x) !== slugify(g.kawasan)).slice(0, 8), address: { "@type": "PostalAddress", addressLocality: g.kawasan, addressRegion: g.negeri, addressCountry: "MY" } },
      author: { "@id": SITE + "/#zack" }, mainEntity: { "@id": SITE + "/#zack" } },
    { "@type": "RealEstateAgent", "@id": SITE + "/#zack", name: "Zack Ahmad", telephone: "+60196071970", url: SITE + "/",
      disambiguatingDescription: `Property agent in ${g.kawasan} (perunding hartanah berdaftar, Registered Estate Negotiator REN 36121, Legacy Real Property Sdn Bhd).`,
      knowsLanguage: ["ms", "en"],
      keywords: `ejen hartanah ${g.kawasan}, perunding hartanah ${g.kawasan}, ejen rumah ${g.kawasan}, ejen tanah ${g.kawasan}, agen rumah, agen tanah, ejen jual rumah, ejen jual tanah, property agent ${g.kawasan}, real estate agent, realtor, property consultant`,
      areaServed: { "@type": "Place", name: `${g.kawasan}, ${g.daerah || g.negeri}` },
      hasOfferCatalog: kj ? { "@type": "OfferCatalog", name: `Servis jual rumah di ${g.kawasan}`, itemListElement: kj.senarai.map(([a, b]) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: a, description: b } })) } : undefined },
    crumbLd(crumbs),
    { "@type": "ItemList", itemListElement: d.map((l, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + listingPath(l), name: titleOf(l) })) },
    ...(g.faq && g.faq.length ? [{ "@type": "FAQPage", mainEntity: g.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) }] : []),
  ] };
  // Meta description: sebutan pertama "Perunding Hartanah Berdaftar" + "(Property Agent)" untuk carian Inggeris
  const ringkasDesc = /Perunding Hartanah(?: Berdaftar)?\s*\(REN \d+\)/i.test(g.ringkasan)
    ? g.ringkasan.replace(/(Perunding Hartanah(?: Berdaftar)?)\s*\((REN \d+)\)/i, "$1 (Property Agent, $2)")
    : g.ringkasan.replace(/(Perunding Hartanah(?: Berdaftar)?)(?! \(Property Agent)/i, "$1 (Property Agent)");
  const desc = ringkasDesc.length > 158 ? ringkasDesc.slice(0, 155).replace(/\s+\S*$/, "") + "…" : ringkasDesc;
  return page({ title: g.tajuk_seo || `Rumah Untuk Dijual di ${g.kawasan} | Zack Ahmad`, desc, canonical: href, image: SITE + poster, jsonld, body, script: ytScript + (GALERI.pencapaian || GALERI.aktiviti ? galeriScript : "") });
}

/* ---------------- articles (panduan) ---------------- */
const ARTICLES = [];
try {
  for (const f of await fs.readdir(path.join(ROOT, "data", "panduan"))) {
    if (!f.endsWith(".md")) continue;
    const raw = await fs.readFile(path.join(ROOT, "data", "panduan", f), "utf8");
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) continue;
    const meta = Object.fromEntries(m[1].split("\n").filter((l) => l.includes(": ")).map((l) => [l.slice(0, l.indexOf(": ")).trim(), l.slice(l.indexOf(": ") + 2).trim()]));
    // Draf AI yang belum disemak Zack (masih ada penanda [[ZACK: ...]]) tidak diterbitkan.
    if (m[2].includes("[[ZACK:")) { console.warn(`Langkau draf belum disemak: ${f}`); continue; }
    ARTICLES.push({ ...meta, slug: meta.slug || f.replace(/\.md$/, ""), body: m[2].trim() });
  }
  ARTICLES.sort((a, b) => String(b.tarikh).localeCompare(String(a.tarikh)));
} catch { /* tiada artikel */ }

function mdInline(t) {
  return esc(t)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
}
function mdToHtml(md) {
  const toc = [];
  const html = md.split(/\n\s*\n/).map((block) => {
    const lines = block.split("\n");
    if (/^##\s/.test(lines[0])) {
      const t = lines[0].replace(/^##\s+/, "");
      const id = slugify(t);
      toc.push([t, id]);
      return `<h2 id="${id}">${mdInline(t)}</h2>`;
    }
    if (/^###\s/.test(lines[0])) return `<h3>${mdInline(lines[0].replace(/^###\s+/, ""))}</h3>`;
    if (lines.length > 1 && lines.every((l) => /^\s*\|/.test(l))) {
      const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const rows = lines.filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l)).map(cells);
      const [head, ...rest] = rows;
      return `<div class="tbl"><table><thead><tr>${head.map((c) => `<th scope="col">${mdInline(c)}</th>`).join("")}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${mdInline(c)}</th>` : `<td>${mdInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    if (lines.every((l) => /^[*-]\s/.test(l))) return `<ul>${lines.map((l) => `<li>${mdInline(l.replace(/^[*-]\s+/, ""))}</li>`).join("")}</ul>`;
    if (lines.every((l) => /^\d+\.\s/.test(l))) return `<ol>${lines.map((l) => `<li>${mdInline(l.replace(/^\d+\.\s+/, ""))}</li>`).join("")}</ol>`;
    const text = lines.join(" ");
    const nota = text.match(/^Nota Zack:\s*/i);
    if (nota) return `<div class="nota"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="56" height="56" loading="lazy"><div><strong style="display:block;font:800 18px/1.3 var(--head);color:var(--accent);margin-bottom:6px">Nota Zack</strong><p>${mdInline(text.slice(nota[0].length))}</p><span>Zack Ahmad (Zakaria Ahmad) · Perunding Hartanah Berdaftar REN 36121</span></div></div>`;
    const box = text.match(/^(Tip|Penting):\s*/i);
    if (box) return `<p class="tip"><strong>${box[1][0].toUpperCase() + box[1].slice(1).toLowerCase()}:</strong> ${mdInline(text.slice(box[0].length))}</p>`;
    return `<p>${mdInline(text)}</p>`;
  }).join("\n");
  return { html, toc };
}
const readMins = (md) => Math.max(1, Math.round(md.split(/\s+/).length / 200));
const articlePath = (a) => `/panduan/${a.slug}/`;

function articleCard(a) {
  return `<a class="card" href="${articlePath(a)}" style="padding:24px;gap:10px">
<span class="eyebrow">${esc(a.kategori || "Panduan")} · ${readMins(a.body)} minit bacaan</span>
<span style="font:800 20px/1.35 var(--head)">${esc(a.tajuk)}</span>
<span class="m" style="line-height:1.6">${esc(a.ringkasan)}</span>
<span style="color:var(--brass);font-weight:600">Baca artikel →</span></a>`;
}

function articlePage(a) {
  const { html, toc } = mdToHtml(a.body);
  const p = articlePath(a);
  const crumbs = [["Utama", "/"], ["Panduan", "/panduan/"], [a.tajuk, p]];
  const others = ARTICLES.filter((x) => x.slug !== a.slug).slice(0, 3);
  const guides = [...GUIDES.values()];
  const askWa = waLink(`Salam Zack, saya baca artikel "${a.tajuk}". Saya nak tanya tentang jual rumah.`);
  const body = `<main class="wrap art-wrap">
<article class="art">
${crumbHtml([["Utama", "/"], ["Panduan", "/panduan/"], [a.kategori || "Artikel", p]])}
<span class="eyebrow">Panduan ${esc((a.kategori || "").toLowerCase())}</span>
<h1 class="art-h1">${esc(a.tajuk)}</h1>
<div class="byline"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="40" height="40"><span><a href="/"><strong>Zack Ahmad (Zakaria Ahmad)</strong></a> · Perunding Hartanah Berdaftar REN 36121<br><time datetime="${esc(a.tarikh)}">${fmtDate(a.tarikh)}</time>${a.kemaskini && a.kemaskini !== a.tarikh ? ` · Dikemas kini <time datetime="${esc(a.kemaskini)}">${fmtDate(a.kemaskini)}</time>` : ""} · ${readMins(a.body)} minit bacaan</span></div>
${toc.length > 2 ? `<nav class="toc" aria-label="Kandungan"><strong>Kandungan</strong><ol>${toc.map(([t, id]) => `<li><a href="#${id}">${esc(t)}</a></li>`).join("")}</ol></nav>` : ""}
<div class="prose">${html}</div>
<div class="art-cta"><div><strong>Nak jual rumah dengan harga yang munasabah?</strong><span>Saya bantu kaji nilai bank dan harga pasaran, dan uruskan jualan sehingga serahan kunci.</span></div><a class="btn btn-accent" href="${askWa}" target="_blank" rel="noopener">WhatsApp Zack</a></div>
</article>
<aside class="art-side">
<div class="agent" style="position:static;max-width:none"><img src="/img/zack-ahmad.jpg" alt="Zack Ahmad" width="64" height="64"><strong style="font:800 19px var(--head)">Tentang penulis</strong>
<span style="font-size:14px;line-height:1.6;color:var(--muted)">Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121 di Legacy Real Property Sdn Bhd. Hampir 10 tahun pengalaman, 300+ unit rumah terjual.</span>
${REVIEWS ? `<a href="${REVIEWS.profile_url}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none;font-size:14px">${REVIEWS.rating} ★★★★★ · ${REVIEWS.count} ulasan Google</a>` : ""}</div>
<div class="box" style="gap:8px;font-size:15px"><strong style="font:800 16px var(--head)">Baca juga</strong>
${guides.map((g) => `<a href="${areaPath(g.kawasan, g.negeri)}">Ejen hartanah ${esc(g.kawasan)} →</a>`).join("")}
${others.map((x) => `<a href="${articlePath(x)}">${esc(x.tajuk)} →</a>`).join("")}
<a href="/rumah-dijual/">Semua rumah dijual →</a></div>
</aside>
</main>`;
  const jsonld = { "@context": "https://schema.org", "@graph": [
    { "@type": "Article", headline: a.tajuk, description: a.ringkasan, url: SITE + p, mainEntityOfPage: SITE + p, inLanguage: "ms-MY",
      datePublished: a.tarikh, dateModified: a.kemaskini || a.tarikh, image: SITE + "/img/zack-ahmad.jpg",
      author: { "@type": "Person", name: "Zack Ahmad", jobTitle: "Perunding Hartanah Berdaftar (REN 36121)", url: SITE + "/", worksFor: { "@type": "Organization", name: "Legacy Real Property Sdn Bhd" } },
      publisher: { "@id": SITE + "/#zack" }, articleSection: a.kategori, wordCount: a.body.split(/\s+/).length },
    crumbLd(crumbs),
  ] };
  return page({ title: a.tajuk_seo || `${a.tajuk} | Zack Ahmad`, desc: a.ringkasan.length > 158 ? a.ringkasan.slice(0, 155).replace(/\s+\S*$/, "") + "…" : a.ringkasan, canonical: p, jsonld, body });
}

function articlesIndex() {
  const crumbs = [["Utama", "/"], ["Panduan", "/panduan/"]];
  const body = `<main class="wrap">
${crumbHtml(crumbs)}
<div style="display:flex;flex-direction:column;gap:12px;padding:12px 0 8px;max-width:760px">
<h1 style="font-weight:800;font-size:clamp(30px,4vw,46px)">Panduan hartanah</h1>
<p style="font-size:18px;color:var(--ink)">Tip dan panduan jual beli rumah oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121.</p>
</div>
<div class="cards" style="margin-top:20px">${ARTICLES.map(articleCard).join("")}</div>
</main>`;
  return page({ title: "Panduan Hartanah – Tip Jual & Beli Rumah | Zack Ahmad, REN 36121", desc: "Tip dan panduan jual beli rumah oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar (Property Agent) REN 36121.", canonical: "/panduan/", body,
    jsonld: { "@context": "https://schema.org", "@graph": [crumbLd(crumbs), { "@type": "ItemList", itemListElement: ARTICLES.map((a, i) => ({ "@type": "ListItem", position: i + 1, url: SITE + articlePath(a), name: a.tajuk })) }] } });
}

/* ---------------- Tentang Zack & Ulasan klien ---------------- */
// Profil rasmi (sumber: brief/zack-ahmad-profil.md + Linktree Zack). Tambah Mudah / PropertyGuru / iProperty bila URL disahkan.
const PROFIL = [
  ["Google Business Profile", "https://maps.app.goo.gl/tbTeGyfb98bCn36V9", "ulasan klien"],
  ["EdgeProp", "https://www.edgeprop.my/agent/97607/zack-ahmad", "profil ejen"],
  ["Facebook", "https://www.facebook.com/zackahmad1991", "zackahmad1991"],
  ["TikTok", "https://www.tiktok.com/@zackahmad91", "@zackahmad91"],
  ["Threads", "https://www.threads.com/@zex_amad", "@zex_amad"],
  ["Linktree", "https://linktr.ee/zackahmad", "linktr.ee/zackahmad"],
];
const LPPEH_CARIAN = "https://search.lppeh.gov.my/";
// Video untuk penjual di setiap halaman kawasan (dan halaman taman bila dibina): kapsyen ikut nama tempat
const VIDEO_JUAL = "Ib-stW6cCcM";
function videoJual(nama) {
  const tajuk = `Anda nak jual rumah di ${nama}? Tonton di sini`;
  return `<div class="vj"><h2 class="vj-h">${esc(tajuk)}</h2><div class="vj-v">${ytFacade(VIDEO_JUAL, tajuk)}</div></div>`;
}
const VIDEO_PENGENALAN = "tiUk4ae-2EA"; // YouTube: video pengenalan Zack (juga di index.html #video + VideoObject)
const VIDEO_TAJUK = "Servis Jual Beli Hartanah bersama Zack Ahmad (REN 36121)";
// Gambar kecil dahulu; iframe YouTube hanya dimuat bila ditekan
const ytFacade = (id, tajuk) => `<a class="tz-yt" href="https://youtu.be/${id}" data-yt="${id}" target="_blank" rel="noopener" aria-label="Main video: ${esc(tajuk)}"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="${esc(tajuk)}" loading="lazy" width="480" height="360"><span aria-hidden="true"><svg width="68" height="48" viewBox="0 0 68 48"><path d="M66.5 7.7A8.5 8.5 0 0 0 60.5 1.6C55.2.2 34 .2 34 .2s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6.1C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6.1C12.8 47.8 34 47.8 34 47.8s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6.1C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3z" fill="#D9B26A"/><path d="M45 24 27 14v20z" fill="#13203A"/></svg></span></a>`;
// Galeri pencapaian & aktiviti: skrol mendatar + butang ‹ › (sama seperti laman utama)
const galeriScript = `<script>
/* Galeri Pencapaian & Aktiviti: butang ‹ ›, muncul berperingkat bila masuk skrin, dan auto-skrol perlahan.
   Auto-skrol berhenti bila disentuh/hover/ditekan, sambung selepas beberapa saat; dimatikan jika "kurangkan gerakan". */
(function(){
var kurang=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
if(!kurang)document.documentElement.classList.add("pc-anim");
document.querySelectorAll(".pc").forEach(function(pc,n){var g=pc.querySelector(".pc-g"),h=pc.querySelector(".pc-h");if(!g||!h||pc.querySelector(".pc-nav"))return;
g.tabIndex=0;g.setAttribute("role","region");g.setAttribute("aria-label",h.textContent+" (leret untuk lihat lagi)");
[].forEach.call(g.children,function(c,i){c.style.setProperty("--i",i)});
var top=document.createElement("div");top.className="pc-top";h.parentNode.insertBefore(top,h);top.appendChild(h);
var nav=document.createElement("div");nav.className="pc-nav";nav.innerHTML='<button type="button" aria-label="Sebelum">‹</button><button type="button" aria-label="Seterusnya">›</button>';top.appendChild(nav);
var b=nav.querySelectorAll("button");
function kemas(){b[0].disabled=g.scrollLeft<4;b[1].disabled=g.scrollLeft+g.clientWidth>=g.scrollWidth-4}
g.addEventListener("scroll",kemas,{passive:true});addEventListener("resize",kemas);kemas();
/* Auto-skrol */
var laju=n%2?22:30,pos=0,akhir=0,jalan=false,nampak=false,tahan=0,rehat=null;
function henti(ms){tahan=Date.now()+(ms||4000);g.style.scrollSnapType=""}
function langkah(d){henti(6000);g.scrollBy({left:d*Math.max(g.clientWidth*.8,240),behavior:"smooth"})}
b[0].onclick=function(){langkah(-1)};b[1].onclick=function(){langkah(1)};
function gerak(t){if(!jalan)return;var dt=Math.min((t-(akhir||t))/1000,.1);akhir=t;
 if(nampak&&!document.hidden&&Date.now()>tahan&&g.scrollWidth>g.clientWidth+8){
  if(g.style.scrollSnapType!=="none"){g.style.scrollSnapType="none";pos=g.scrollLeft}
  if(Math.abs(g.scrollLeft-pos)>3)pos=g.scrollLeft;
  pos+=laju*dt;
  if(pos>=g.scrollWidth-g.clientWidth-1){henti(1800);clearTimeout(rehat);rehat=setTimeout(function(){g.scrollTo({left:0,behavior:"smooth"});henti(1500)},1500)}
  else g.scrollLeft=pos}
 requestAnimationFrame(gerak)}
["pointerdown","touchstart","wheel","focusin"].forEach(function(e){g.addEventListener(e,function(){henti(5000)},{passive:true})});
g.addEventListener("mouseenter",function(){henti(864e5)});g.addEventListener("mouseleave",function(){henti(1200)});
if("IntersectionObserver"in window){new IntersectionObserver(function(es){es.forEach(function(e){nampak=e.isIntersecting;if(e.isIntersecting){pc.classList.add("pc-on");if(!kurang&&!jalan){jalan=true;henti(2200);requestAnimationFrame(gerak)}}})},{threshold:.2}).observe(pc)}
else pc.classList.add("pc-on");
});})();
</script>`;
const ytScript = `<script>document.querySelectorAll("a.tz-yt[data-yt]").forEach(function(a){a.addEventListener("click",function(e){e.preventDefault();var f=document.createElement("iframe");f.src="https://www.youtube-nocookie.com/embed/"+a.dataset.yt+"?autoplay=1&rel=0";f.title=a.getAttribute("aria-label");f.allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share";f.allowFullscreen=true;a.replaceWith(f)})});</script>`;
const ULASAN_TULIS = "/ulasan/tulis/"; // pautan tetap untuk kod QR; destinasi = reviews.json write_review_url

const TENTANG_CSS = `<style>
.tz{display:flex;flex-direction:column;gap:28px;padding-bottom:64px}
.tz-hero{display:flex;flex-wrap:wrap;gap:32px;align-items:center}
.tz-hero img{flex:0 0 260px;width:260px;height:260px;object-fit:cover;object-position:top;border-radius:24px;background:var(--photo)}
.tz-hero>div{flex:1 1 380px;display:flex;flex-direction:column;gap:14px}
.tz-eb{font-size:13px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--brass)}
.tz h1{font:800 clamp(32px,4vw,48px)/1.1 var(--head)}.tz h1 span{font-weight:600;color:var(--ink)}
.tz-lead{font-size:18px;line-height:1.6;color:var(--ink)}
.tz-act{display:flex;flex-wrap:wrap;gap:12px}
.tz-stats{display:flex;flex-wrap:wrap;gap:14px}.tz-stats div{flex:1 1 180px;background:#fff;border:1px solid var(--cl);border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:4px}
.tz-stats b{font:800 30px var(--head)}.tz-stats span{font-size:14px;color:var(--ink)}.tz-stats a{color:inherit;text-decoration:none;display:flex;flex-direction:column;gap:4px}
.tz-box{background:#fff;border:1px solid var(--cl);border-radius:20px;padding:28px;display:flex;flex-direction:column;gap:14px}
.tz-box.gold{border:2px solid var(--accent)}.tz-box h2{font:800 26px var(--head)}.tz-box p{font-size:16px;line-height:1.6;color:var(--ink)}
.tz-box ol{padding-left:22px;display:flex;flex-direction:column;gap:8px;line-height:1.5}
.tz-prof a{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 0;border-bottom:1px solid var(--cl);color:var(--navy);text-decoration:none;min-height:44px}
.tz-prof a span{font-size:14px;color:var(--brass)}
.tz-cta{background:var(--navy);color:var(--cream);border-radius:24px;padding:32px;display:flex;flex-wrap:wrap;gap:20px;justify-content:space-between;align-items:center}
.tz-cta h2{font:800 26px var(--head)}.tz-cta span{color:var(--muted)}.tz-cta a{color:var(--cream)}
.btn-navy{background:var(--navy);color:var(--cream)}
.tz-vid{aspect-ratio:16/9;border-radius:20px;overflow:hidden;background:#000;max-width:860px}
.tz-yt{position:relative;display:block;width:100%;height:100%}.tz-yt img{width:100%;height:100%;object-fit:cover;display:block}
.tz-yt span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}.tz-vid iframe{width:100%;height:100%;border:0}
.rv-top{display:flex;flex-wrap:wrap;gap:28px;align-items:stretch}.rv-top>div:first-child{flex:1 1 420px;display:flex;flex-direction:column;gap:14px;justify-content:center}
.rv-score{display:flex;flex-wrap:wrap;align-items:baseline;gap:12px}.rv-score b{font:800 44px var(--head)}.rv-score i{color:var(--accent);font-style:normal;font-size:22px;letter-spacing:2px}.rv-score span{color:var(--ink)}
.rv-qr{flex:0 1 300px;background:var(--navy);color:var(--cream);border-radius:24px;padding:24px;display:flex;flex-direction:column;gap:12px;align-items:center;text-align:center}
.rv-qr .qr{width:200px;height:200px;background:#fff;border-radius:12px;padding:10px;box-sizing:border-box}.rv-qr .qr svg{width:100%;height:100%;display:block}
.rv-qr strong{font:700 18px var(--head)}.rv-qr span{font-size:14px;color:var(--muted)}.rv-qr a{color:var(--accent);font-weight:600;font-size:14px}
.rv-g{display:flex;flex-wrap:wrap;gap:18px}.rv-g figure{margin:0;flex:1 1 300px;background:#fff;border:1px solid var(--cl);border-radius:18px;padding:22px;display:flex;flex-direction:column;gap:10px}
.rv-g i{color:var(--accent);font-style:normal;letter-spacing:2px}.rv-g blockquote{margin:0;font-size:16px;line-height:1.55;white-space:pre-line}.rv-g figcaption{font-size:14px;color:var(--ink)}
@media print{header.top,.foot,.crumb,.rv-g,.tz-box,.rv-top>div:first-child{display:none!important}.rv-qr{background:#fff;color:#000;margin:40px auto}.rv-qr span,.rv-qr a{color:#000}}
</style>`;

function qrSvg(teks) {
  const q = qrcode(0, "M"); q.addData(teks); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }).replace("<svg ", `<svg role="img" aria-label="Kod QR ke ${esc(teks)}" `);
}

function tentangPage(dijual, terjual) {
  const href = "/tentang/";
  const crumbs = [["Utama", "/"], ["Tentang Zack Ahmad", href]];
  const panduan = [...GUIDES.values()].map((g) => `<a class="chip" href="${areaPath(g.kawasan, g.negeri)}">${esc(g.kawasan)}</a>`).join("");
  const body = `${TENTANG_CSS}<main class="wrap tz">
${crumbHtml(crumbs)}
<section class="tz-hero">
<img src="/img/zack-ahmad.jpg" alt="Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121" width="260" height="260">
<div><span class="tz-eb">Perunding Hartanah Berdaftar · REN 36121</span>
<h1>Zack Ahmad <span>(Zakaria Ahmad)</span></h1>
<p class="tz-lead">Perunding Hartanah Berdaftar (Property Agent) di bawah Legacy Real Property Sdn Bhd, dengan hampir 10 tahun pengalaman dan lebih 300 unit rumah terjual. Pejabat di Bandar Saujana Utama, Sungai Buloh, Selangor.</p>
<div class="tz-act"><a class="btn btn-accent" href="${waLink("Salam Zack, saya nak tanya tentang jual beli rumah.")}" target="_blank" rel="noopener">WhatsApp Zack</a><a class="btn btn-navy" href="#sahkan">Sahkan REN saya</a></div></div>
</section>
<div class="tz-stats">
<div><a href="/rumah-dijual/"><b>${dijual.length}</b><span>rumah sedang dijual di laman →</span></a></div>
${terjual.length ? `<div><a href="/terjual/"><b>${terjual.length}</b><span>rekod jualan diterbitkan →</span></a></div>` : ""}
${REVIEWS ? `<div><a href="/ulasan/"><b>${REVIEWS.rating} ★</b><span>${REVIEWS.count} ulasan Google →</span></a></div>` : ""}
<div><b>~10 thn</b><span>pengalaman industri hartanah</span></div>
</div>
<section class="tz-box"><h2>${esc(VIDEO_TAJUK)}</h2><div class="tz-vid">${ytFacade(VIDEO_PENGENALAN, VIDEO_TAJUK)}</div><p>Nak jual atau beli hartanah? Saya bantu penjual jual hartanah dengan cepat dan selamat, dengan pengalaman hampir 10 tahun dan lebih 300 unit hartanah telah terjual. Saya juga sediakan senarai rumah untuk dijual serta panduan percuma untuk penjual dan pembeli.</p></section>
<section class="tz-box gold" id="sahkan">
<h2>Sahkan pendaftaran saya sendiri</h2>
<p>Perunding hartanah yang sah berdaftar dengan Lembaga Penilai, Pentaksir, Ejen Harta Tanah dan Pengurus Harta (LPPEH). Jangan percaya kata-kata saya sahaja. Semak di daftar rasmi LPPEH:</p>
<ol><li>Buka laman carian rasmi LPPEH (pautan di bawah).</li><li>Cari dengan nombor <strong>REN 36121</strong>.</li><li>Pastikan nama dan firma <strong>Legacy Real Property Sdn Bhd</strong> sepadan.</li></ol>
<a class="btn btn-navy" style="align-self:flex-start" href="${LPPEH_CARIAN}" target="_blank" rel="noopener">Semak di search.lppeh.gov.my ↗</a>
</section>
<section class="tz-box">
<h2>Profil rasmi saya</h2>
<p>Semua akaun di bawah adalah milik saya. Jika anda jumpa akaun lain yang guna nama atau gambar saya untuk urusan hartanah, sila maklumkan kepada saya.</p>
<div class="tz-prof">${PROFIL.map(([n, u, h]) => `<a href="${u}" target="_blank" rel="noopener me">${esc(n)}<span>${esc(h)} ↗</span></a>`).join("")}</div>
</section>
${panduan ? `<section class="tz-box"><h2>Panduan kawasan</h2><p>Fakta kawasan, akses dan kemudahan untuk pembeli dan penjual.</p><div class="chips">${panduan}</div></section>` : ""}
<section class="tz-cta"><div style="display:flex;flex-direction:column;gap:6px"><h2>Nak jual atau beli rumah?</h2><span><a href="tel:+60196071970">+6019-607 1970</a> · <a href="mailto:zakariaahmad@legacyrealty.my">zakariaahmad@legacyrealty.my</a></span></div>
<a class="btn btn-accent" href="${waLink("Salam Zack, saya nak tanya tentang jual beli rumah.")}" target="_blank" rel="noopener">WhatsApp Sekarang</a></section>
</main>`;
  const person = {
    "@type": "Person", "@id": SITE + "/#person", name: "Zack Ahmad", alternateName: "Zakaria Ahmad",
    jobTitle: "Perunding Hartanah Berdaftar", image: SITE + "/img/zack-ahmad.jpg", url: SITE + href,
    hasOccupation: { "@type": "Occupation", name: "Property Agent", alternateName: ["Perunding Hartanah Berdaftar", "Ejen Hartanah", "Ejen Rumah", "Real Estate Negotiator", "Real Estate Agent"],
      occupationLocation: [{ "@type": "State", name: "Selangor" }, { "@type": "City", name: "Kuala Lumpur" }] },
    telephone: "+60196071970", email: "zakariaahmad@legacyrealty.my",
    identifier: { "@type": "PropertyValue", propertyID: "REN", value: "36121" },
    worksFor: { "@type": "Organization", name: "Legacy Real Property Sdn Bhd" },
    knowsLanguage: ["ms", "en"], knowsAbout: ["Jual beli rumah", "Hartanah Selangor", "Hartanah Kuala Lumpur", "Pinjaman perumahan"],
    sameAs: PROFIL.map(([, u]) => u),
  };
  return page({
    title: "Tentang Zack Ahmad (Zakaria Ahmad) – Perunding Hartanah (Property Agent) REN 36121",
    desc: "Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar (Property Agent) REN 36121, Legacy Real Property Sdn Bhd. Sahkan pendaftaran di LPPEH, profil rasmi dan rekod jualan.",
    canonical: href, body, script: ytScript,
    jsonld: { "@context": "https://schema.org", "@graph": [crumbLd(crumbs), { "@type": "ProfilePage", "@id": SITE + href, url: SITE + href, name: "Tentang Zack Ahmad", mainEntity: { "@id": SITE + "/#person" }, video: { "@id": SITE + "/#video-pengenalan" } }, person,
      { "@type": "VideoObject", "@id": SITE + "/#video-pengenalan", name: VIDEO_TAJUK, description: "Nak jual atau beli hartanah? Saya bantu penjual jual hartanah dengan cepat dan selamat, dengan pengalaman hampir 10 tahun dan lebih 300 unit hartanah telah terjual. Saya juga sediakan senarai rumah untuk dijual serta panduan percuma untuk penjual dan pembeli.", thumbnailUrl: [`https://i.ytimg.com/vi/${VIDEO_PENGENALAN}/hqdefault.jpg`], uploadDate: "2026-12-04T00:00:00+08:00", embedUrl: `https://www.youtube.com/embed/${VIDEO_PENGENALAN}`, url: `https://www.youtube.com/watch?v=${VIDEO_PENGENALAN}`, inLanguage: "ms", author: { "@id": SITE + "/#person" } }] },
  });
}

function ulasanPage() {
  const href = "/ulasan/";
  const crumbs = [["Utama", "/"], ["Ulasan klien", href]];
  const revs = (REVIEWS?.reviews || []).filter((r) => r && r.text && r.text.trim());
  const qr = qrSvg(SITE + ULASAN_TULIS);
  const body = `${TENTANG_CSS}<main class="wrap tz">
${crumbHtml(crumbs)}
<section class="rv-top">
<div><h1>Ulasan klien Zack Ahmad</h1>
${REVIEWS ? `<div class="rv-score"><b>${REVIEWS.rating}</b><i>★★★★★</i><span>daripada ${REVIEWS.count} ulasan Google</span></div>` : ""}
<p class="tz-lead">Ulasan di bawah ditulis oleh klien di Google Business Profile Zack Ahmad dan disalin tepat tanpa suntingan${REVIEWS && revs.length < REVIEWS.count ? ` (${revs.length} daripada ${REVIEWS.count} ulasan)` : ""}. Semua ulasan boleh dibaca terus di Google.</p>
<div class="tz-act"><a class="btn btn-accent" href="${ULASAN_TULIS}">Tulis ulasan di Google</a>${REVIEWS ? `<a class="btn btn-navy" href="${REVIEWS.profile_url}" target="_blank" rel="noopener">Baca semua di Google ↗</a>` : ""}</div></div>
<div class="rv-qr"><div class="qr">${qr}</div><strong>Klien saya? Imbas untuk tulis ulasan</strong><span>Ambil masa 1 minit sahaja. Terima kasih!</span><a href="#" onclick="window.print();return false">Cetak kod QR</a></div>
</section>
${revs.length ? `<div class="rv-g">${revs.map((r) => `<figure><i>${"★".repeat(Number(r.stars) || 5)}${"☆".repeat(5 - (Number(r.stars) || 5))}</i><blockquote>“${esc(r.text.trim())}”</blockquote><figcaption>${esc(r.name)}${r.date ? " · " + esc(r.date) : ""} · Google</figcaption></figure>`).join("")}</div>` : ""}
<section class="tz-box"><h2>Cara tulis ulasan (untuk klien)</h2>
<ol><li>Tekan “Tulis ulasan di Google” atau imbas kod QR.</li><li>Log masuk akaun Google anda.</li><li>Pilih bintang dan ceritakan pengalaman anda: kawasan, jual atau beli, dan apa yang paling membantu.</li></ol></section>
</main>`;
  return page({
    title: "Ulasan Klien Zack Ahmad, Perunding Hartanah (Property Agent) REN 36121",
    desc: REVIEWS ? `${REVIEWS.rating} bintang daripada ${REVIEWS.count} ulasan Google untuk Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121.` : "Ulasan klien Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121.",
    canonical: href, body, jsonld: { "@context": "https://schema.org", "@graph": [crumbLd(crumbs)] },
  });
}

// /ulasan/tulis/ : pautan tetap dalam kod QR -> borang ulasan Google (tukar destinasi di data/reviews.json)
function ulasanTulisPage() {
  const dest = REVIEWS?.write_review_url || REVIEWS?.profile_url || "https://maps.app.goo.gl/tbTeGyfb98bCn36V9";
  return `<!doctype html><html lang="ms"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tulis ulasan – Zack Ahmad</title><meta http-equiv="refresh" content="0;url=${esc(dest)}"><link rel="canonical" href="${SITE}/ulasan/"></head>
<body style="font-family:system-ui,sans-serif;padding:32px"><p>Membuka borang ulasan Google… <a href="${esc(dest)}">Tekan di sini jika tidak dibuka.</a></p>
<script>location.replace(${JSON.stringify(dest)})</script></body></html>`;
}

/* ---------------- halaman statik (dasar privasi, penafian) ---------------- */
// Kandungan: data/halaman/{slug}.md (frontmatter: tajuk, ringkasan, dikemaskini).
async function legalPages() {
  const dir = path.join(ROOT, "data", "halaman");
  const out = [];
  for (const f of await fs.readdir(dir).catch(() => [])) {
    if (!f.endsWith(".md")) continue;
    const raw = await fs.readFile(path.join(dir, f), "utf8");
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) continue;
    const meta = Object.fromEntries(m[1].split("\n").filter((l) => l.includes(": ")).map((l) => [l.slice(0, l.indexOf(": ")).trim(), l.slice(l.indexOf(": ") + 2).trim()]));
    const slug = f.replace(/\.md$/, ""), href = `/${slug}/`;
    const { html } = mdToHtml(m[2].trim());
    const crumbs = [["Utama", "/"], [meta.tajuk, href]];
    const body = `<main class="wrap art-wrap"><article class="art">
${crumbHtml(crumbs)}
<h1 class="art-h1">${esc(meta.tajuk)}</h1>
${meta.dikemaskini ? `<p style="color:var(--muted);font-size:14px">Dikemas kini <time datetime="${esc(meta.dikemaskini)}">${fmtDate(meta.dikemaskini)}</time></p>` : ""}
<div class="prose">${html}</div>
</article></main>`;
    out.push({ rel: path.join(slug, "index.html"), href, html: page({ title: `${meta.tajuk} | Zack Ahmad`, desc: meta.ringkasan || meta.tajuk, canonical: href, body, jsonld: { "@context": "https://schema.org", "@graph": [crumbLd(crumbs)] } }) });
  }
  return out;
}

/* ---------------- homepage prerender ---------------- */
function homeCard(l) {
  const title = titleOf(l);
  const sold = l.status === "terjual";
  const ph = photos(l)[0];
  const img = `<div class="img">${ph ? `<img src="${esc(ph)}" alt="${esc(title)}" loading="lazy">` : "Gambar akan dikemas kini"}<span class="tag${sold ? " sold" : ""}">${tagStatus(sold)}</span></div>`;
  if (sold) {
    return `<article class="listing">${img}<div class="body"><h3><a href="${listingPath(l)}" style="color:inherit;text-decoration:none">${esc(title)}</a></h3><span class="note">${esc(soldWhen(l))}</span><a href="${areaPath(l.kawasan, l.negeri)}">Cari rumah serupa di ${esc(l.kawasan)} →</a></div></article>`;
  }
  const specs = [l.bilik != null ? l.bilik + " bilik" : "", l.bilik_air != null ? l.bilik_air + " bilik air" : "", l.keluasan_kps != null ? num(l.keluasan_kps) + " kps" : "", l.pegangan || ""].filter(Boolean);
  return `<article class="listing" id="hartanah-${l.id}">${img}<div class="body"><span class="price">${num(l.harga) ? "RM " + num(l.harga) : "Harga: hubungi"}</span><h3><a href="${listingPath(l)}" style="color:inherit;text-decoration:none">${esc(tajukUSP(l))}</a></h3><div class="specs">${specs.map((x) => `<span>${esc(x)}</span>`).join("")}</div><a href="${listingPath(l)}">Lihat butiran →</a></div></article>`;
}

/* ---------------- build ---------------- */
async function main() {
  const all = await loadListings();
  // Ejaan rasmi: kunci URL listing sedia ada dahulu (slug tidak berubah), kemudian selaraskan kawasan & taman.
  let diselaras = 0;
  for (const l of all) {
    l.slug = slugFor(l);
    const r = selaras(l.taman, l.kawasan);
    if (r.kawasan !== String(l.kawasan ?? "")) { l.kawasan = r.kawasan; l.negeri = l.negeri || kawasanRasmi(r.kawasan)?.negeri; diselaras++; }
    if (r.taman !== String(l.taman ?? "")) { l.taman = r.taman; diselaras++; }
  }
  console.log(`ALIAS: ${diselaras} medan kawasan/taman diselaraskan kepada ejaan rasmi.`);
  const dijual = all.filter((l) => l.status === "dijual");
  const terjual = all.filter((l) => l.status === "terjual").sort((a, b) => String(b.tarikh_terjual || "").localeCompare(String(a.tarikh_terjual || "")));

  await fs.rm(OUT, { recursive: true, force: true });
  await copyDir(ROOT, OUT);

  // Gambar laman utama (poster, galeri pencapaian, dll.) untuk sitemap gambar: diambil terus dari index.html
  const imgUtama = await fs.readFile(path.join(ROOT, "index.html"), "utf8").then((h) =>
    [...new Set([...h.matchAll(/<img[^>]+src="(?:\/)?(img\/[^"?#]+\.(?:jpe?g|png|webp))/gi)].map((m) => `${SITE}/${m[1]}`))]).catch(() => []);
  const urls = [{ loc: "/", pri: "1.0", imgs: imgUtama }, { loc: "/rumah-dijual/", pri: "0.9" }, { loc: "/terjual/", pri: "0.6" }];
  // IndexNow: listing yang berubah dalam 3 jam lepas (bina setiap jam), atau semua URL bila INDEXNOW_ALL=1
  const recent = Date.now() - 3 * 60 * 60 * 1000;
  const changed = { listings: all.filter((l) => new Date(l.updated_at || 0).getTime() > recent), areas: new Set() };

  for (const l of all) {
    await write(path.join(listingPath(l), "index.html"), listingPage(l, all));
    urls.push({ loc: listingPath(l), lastmod: (l.updated_at || "").slice(0, 10), pri: l.status === "dijual" ? "0.8" : "0.5",
      imgs: (Array.isArray(l.gambar) ? l.gambar : []).map((g) => g && g.url).filter(Boolean).slice(0, 20) });
  }

  // Pautan lama listing (tajuk ditukar -> slug berubah): jana halaman redirect ke pautan baru ikut ID.
  // Sejarah pautan lama dibaca dari laman yang sedang live (/pautan-lama.json + sitemap.xml) dan diterbitkan semula.
  {
    const now = new Map(all.map((l) => [String(l.id), listingPath(l)]));
    const lama = new Set();
    if (process.env.PAUTAN_LAMA_JSON) for (const x of JSON.parse(await fs.readFile(process.env.PAUTAN_LAMA_JSON, "utf8"))) lama.add(x);
    if (!process.env.LISTINGS_JSON) {
      const get = async (u) => { try { const r = await fetch(SITE + u, { headers: { "user-agent": "zackahmad-build" } }); return r.ok ? await r.text() : ""; } catch (e) { console.warn("PAUTAN_LAMA: gagal baca " + u); return ""; } };
      try { for (const x of JSON.parse((await get("/pautan-lama.json")) || "[]")) lama.add(x); } catch {}
      for (const m of (await get("/sitemap.xml")).matchAll(/<loc>https:\/\/zackahmad\.my(\/hartanah\/[^<]+)<\/loc>/g)) lama.add(m[1]);
    }
    const simpan = [];
    for (const old of lama) {
      const m = old.match(/^\/hartanah\/([a-z0-9-]+)-(\d+)\/$/);
      if (!m) continue;
      const to = now.get(m[2]);
      if (!to || to === old) continue; // listing dipadam (404 betul) atau pautan masih sama
      simpan.push(old);
      await write(path.join(old, "index.html"), `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>Listing telah dipindahkan | Zack Ahmad</title><link rel="canonical" href="${SITE}${to}"><meta name="robots" content="noindex,follow"><meta http-equiv="refresh" content="0; url=${to}"><script>location.replace(${JSON.stringify(to)}+location.search+location.hash)</script></head><body><p>Listing ini telah dipindahkan ke <a href="${to}">${SITE}${to}</a>.</p></body></html>`);
    }
    await write("pautan-lama.json", JSON.stringify(simpan.sort(), null, 1));
    console.log(`PAUTAN_LAMA: ${simpan.length} pautan lama listing dihalakan ke pautan baru.`);
  }

  // Pautan pendek media sosial (lihat SALURAN): /thrds/lid18/ -> listing dengan UTM; /thrds/lid18/wa/ -> rekod klik
  // WhatsApp dalam analitik_acara (sumber = saluran) dan buka WhatsApp dengan mesej siap (nama listing + ID + saluran).
  {
    // Tag OG supaya Threads/Facebook boleh jana pratonton pautan (tajuk, harga, gambar) untuk pautan pendek.
    const redir = (to, tajuk, l) => {
      const img = (l.gambar ?? []).map((g) => g.url).find(Boolean) || SITE + "/img/zack-ahmad.jpg";
      // Tanpa harga: pratonton pautan pendek tidak dedahkan harga (pilihan "Sorok harga" di Threads/Facebook).
      const desc = [l.bilik != null ? l.bilik + " bilik" : "", l.keluasan_kps != null ? num(l.keluasan_kps) + " kps" : "", "Gambar penuh & detail · Zack Ahmad, REN 36121"].filter(Boolean).join(" · ");
      return `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>${esc(tajuk)} | Zack Ahmad</title><meta name="robots" content="noindex,follow"><link rel="canonical" href="${SITE}${listingPath(l)}"><meta name="description" content="${esc(desc)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Zack Ahmad · Perunding Hartanah"><meta property="og:title" content="${esc(tajuk)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${SITE}${listingPath(l)}"><meta property="og:image" content="${esc(img)}"><meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0; url=${to}"><script>location.replace(${JSON.stringify(to)})</script></head><body><p><a href="${to}">${esc(tajuk)}</a></p></body></html>`;
    };
    let n = 0;
    for (const l of all) {
      for (const [kod, [src, nama]] of Object.entries(SALURAN)) {
        await write(`${kod}/lid${l.id}/index.html`, redir(`${listingPath(l)}?utm_source=${src}&utm_medium=post`, titleOf(l), l));
        const wa = `https://wa.me/${WA}?text=${encodeURIComponent(`Salam Zack, saya berminat dengan ${titleOf(l)} (ID #${l.id}). Saya nampak di ${nama}.`)}`;
        await write(`${kod}/lid${l.id}/wa/index.html`, `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>WhatsApp Zack Ahmad</title><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:40px 16px"><p>Membuka WhatsApp…</p><p><a href="${esc(wa)}">Tekan di sini jika WhatsApp tidak terbuka</a></p>
<script>${waTrack(l.id, src, wa)}</script></body></html>`);
        n += 2;
      }
    }
    console.log(`PAUTAN_PENDEK: ${n} pautan pendek (${Object.keys(SALURAN).map((k) => "/" + k + "/lid…").join(", ")} + /wa) dijana.`);
  }

  await write("rumah-dijual/index.html", listPage({
    canonical: "/rumah-dijual/", title: "Rumah Untuk Dijual di Selangor & Kuala Lumpur | Zack Ahmad (Zakaria Ahmad), REN 36121",
    h1: "Rumah untuk dijual", intro: `Senarai terkini ${dijual.length} rumah untuk dijual oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121, di Selangor dan Kuala Lumpur.`,
    items: dijual, crumbs: [["Utama", "/"], ["Rumah Dijual", "/rumah-dijual/"]], extra: areaChips(dijual), cari: true,
    emptyText: `Senarai terkini sedang dikemas kini. <a href="${waLink("Salam Zack, boleh kongsi senarai rumah dijual terkini?")}">WhatsApp Zack untuk senarai terkini →</a>`,
  }));
  await write("terjual/index.html", listPage({
    canonical: "/terjual/", title: "Rekod Jualan – Rumah Telah Terjual (SOLD) | Zack Ahmad, REN 36121",
    h1: "Rekod jualan", intro: "Antara rumah yang telah dijual oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121. Lebih 300 unit terjual dalam hampir 10 tahun.",
    items: terjual, crumbs: [["Utama", "/"], ["Rekod Jualan", "/terjual/"]],
    emptyText: "Rekod jualan akan dikemas kini.", noindex: terjual.length === 0,
  }));

  // Halaman kawasan
  const areas = new Map();
  for (const [k, n] of AREAS) areas.set(areaPath(k, n), { kawasan: k, negeri: n });
  for (const l of all) if (l.kawasan) { const key = areaPath(l.kawasan, l.negeri); if (!areas.has(key)) areas.set(key, { kawasan: l.kawasan, negeri: l.negeri || "Selangor" }); }
  for (const g of GUIDES.values()) { const key = areaPath(g.kawasan, g.negeri); if (!areas.has(key)) areas.set(key, { kawasan: g.kawasan, negeri: g.negeri || "Selangor" }); }
  const KW = [];
  for (const r of await loadKawasan()) {
    const nama = kanonKawasan(r.nama), ada = KW.find((x) => slugify(x.nama) === slugify(nama));
    if (!ada) { KW.push({ ...r, nama }); continue; }
    // Nota Zack: utamakan baris rasmi; jika kosong, guna nota dari baris ejaan lain
    if (!String(ada.nota_zack || "").trim() || slugify(r.nama) === slugify(nama)) {
      if (String(r.nota_zack || "").trim()) Object.assign(ada, { nota_zack: r.nota_zack, dikemaskini: r.dikemaskini });
    }
  }
  const tanpaFakta = (globalThis.__tanpaFakta = []);
  const kwBySlug = new Map(KW.map((r) => [slugify(r.nama), r]));
  for (const r of KW) { const key = areaPath(r.nama, r.negeri); if (!areas.has(key)) areas.set(key, { kawasan: r.nama, negeri: r.negeri || "Selangor", tarikh: r.dicipta }); }
  for (const [href, a] of areas) {
    const inArea = (l) => slugify(l.kawasan) === slugify(a.kawasan) && slugify(l.negeri || "Selangor") === slugify(a.negeri);
    const d = dijual.filter(inArea), t = terjual.filter(inArea);
    const kw = kwBySlug.get(slugify(a.kawasan));
    if (!GUIDES.has(slugify(a.kawasan))) tanpaFakta.push(`${a.kawasan}|${a.negeri}`);
    let guide = GUIDES.get(slugify(a.kawasan)) || autoGuide(a.kawasan, a.negeri, a.tarikh || (kw && kw.dicipta));
    if (kw && String(kw.nota_zack || "").trim()) {
      guide = { ...guide, nota_zack: kw.nota_zack.trim() };
      if (kw.dikemaskini && String(kw.dikemaskini).slice(0, 10) > String(guide.dikemaskini || "")) guide.dikemaskini = String(kw.dikemaskini).slice(0, 10);
    }
    if (guide) {
      await write(path.join(href, "index.html"), guidePage(guide, href, d, t, await posterUntuk(guide.kawasan)));
      urls.push({ loc: href, lastmod: guide.dikemaskini, pri: "0.8" });
      changed.areas.add(href);
      continue;
    }
    const soldBlock = t.length ? `<section class="section"><h2 style="font-size:26px;font-weight:800">Rekod jualan di ${esc(a.kawasan)}</h2><div class="cards">${t.slice(0, 6).map(card).join("")}</div></section>` : "";
    await write(path.join(href, "index.html"), listPage({
      canonical: href, title: `Rumah Untuk Dijual di ${a.kawasan}, ${a.negeri} | Zack Ahmad, REN 36121`,
      h1: `Rumah untuk dijual di ${a.kawasan}`,
      intro: `Senarai rumah untuk dijual di ${a.kawasan}, ${a.negeri} oleh Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121 dengan hampir 10 tahun pengalaman.`,
      items: d, crumbs: [["Utama", "/"], ["Rumah Dijual", "/rumah-dijual/"], [a.negeri, "/rumah-dijual/"], ...indukCrumb(a.kawasan, a.negeri), [a.kawasan, href]],
      extra: soldBlock, noindex: d.length === 0 && t.length === 0,
      emptyText: `Tiada listing aktif di ${esc(a.kawasan)} buat masa ini. <a href="${waLink(`Salam Zack, saya cari rumah di ${a.kawasan}.`)}">WhatsApp Zack, saya bantu carikan →</a>`,
    }));
    if (d.length || t.length) urls.push({ loc: href, pri: "0.7" });
  }

  // URL lama kawasan (ejaan lain) -> halaman kawasan rasmi. Tidak masuk sitemap.
  {
    let n = 0;
    for (const k of ALIAS.kawasan) {
      const to = areaPath(k.nama, k.negeri);
      for (const a of k.alias || []) {
        const old = areaPath(aliasNama(a), k.negeri);
        if (old === to || areas.has(old)) continue;
        await write(path.join(old, "index.html"), `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>${esc(k.nama)} | Zack Ahmad</title><link rel="canonical" href="${SITE}${to}"><meta name="robots" content="noindex,follow"><meta http-equiv="refresh" content="0; url=${to}"><script>location.replace(${JSON.stringify(to)}+location.search+location.hash)</script></head><body><p>Halaman ini telah dipindahkan ke <a href="${to}">${esc(k.nama)}</a>.</p></body></html>`);
        n++;
      }
    }
    console.log(`ALIAS: ${n} URL kawasan lama dihalakan ke halaman rasmi.`);
  }
  // Untuk admin.html: senarai ejaan rasmi (bukan rahsia)
  await write("alias.json", JSON.stringify({ kawasan: ALIAS.kawasan, taman: ALIAS.taman }));

  // Tentang Zack, Ulasan klien (+ /ulasan/tulis/ untuk kod QR)
  await write("tentang/index.html", tentangPage(dijual, terjual)); urls.push({ loc: "/tentang/", pri: "0.7", imgs: [`${SITE}/img/zack-ahmad.jpg`] });
  await write("ulasan/index.html", ulasanPage()); urls.push({ loc: "/ulasan/", pri: "0.6" });
  await write("ulasan/tulis/index.html", ulasanTulisPage());

  // Dasar privasi, penafian
  for (const lp of await legalPages()) { await write(lp.rel, lp.html); urls.push({ loc: lp.href, pri: "0.2" }); }

  // Panduan (artikel)
  if (ARTICLES.length) {
    await write("panduan/index.html", articlesIndex());
    urls.push({ loc: "/panduan/", pri: "0.7" });
    for (const a of ARTICLES) {
      await write(path.join(articlePath(a), "index.html"), articlePage(a));
      urls.push({ loc: articlePath(a), lastmod: a.kemaskini || a.tarikh, pri: "0.7" });
      // Pautan lama (slug_lama: a, b) -> redirect ke pautan baru
      for (const old of String(a.slug_lama || "").split(",").map((x) => x.trim()).filter(Boolean)) {
        const to = `${SITE}${articlePath(a)}`;
        await write(path.join("panduan", old, "index.html"), `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>${esc(a.tajuk)}</title><link rel="canonical" href="${to}"><meta name="robots" content="noindex,follow"><meta http-equiv="refresh" content="0; url=${articlePath(a)}"><script>location.replace(${JSON.stringify(articlePath(a))}+location.hash)</script></head><body><p>Artikel ini telah dipindahkan ke <a href="${articlePath(a)}">${esc(a.tajuk)}</a>.</p></body></html>`);
      }
    }
  }

  // Senarai URL untuk IndexNow (dibaca oleh scripts/indexnow.mjs selepas deploy)
  let notify;
  if (process.env.INDEXNOW_ALL === "1") notify = urls.map((u) => SITE + u.loc);
  else {
    const set = new Set();
    for (const l of changed.listings) { set.add(SITE + listingPath(l)); set.add(SITE + areaPath(l.kawasan, l.negeri)); }
    if (set.size) { set.add(SITE + "/"); set.add(SITE + "/rumah-dijual/"); set.add(SITE + "/terjual/"); }
    notify = [...set];
  }
  await fs.writeFile(path.join(ROOT, "indexnow-urls.json"), JSON.stringify(notify, null, 2));

  // 404
  await write("404.html", page({ title: "Halaman tidak dijumpai | Zack Ahmad", desc: "Halaman tidak dijumpai.", canonical: "/404.html", noindex: true,
    body: `<main class="wrap" style="padding-top:64px"><h1 id="nf-h" style="font-size:40px;font-weight:800">Halaman tidak dijumpai</h1><p id="nf-p" style="margin-top:12px;color:var(--ink)">Listing ini mungkin sudah dikeluarkan. <a href="/rumah-dijual/">Lihat rumah yang masih dijual →</a></p></main>
<script>
// Listing baru diterbitkan tetapi halamannya belum siap dijana: semak Supabase, papar maklumat ringkas & muat semula automatik.
(function () {
  var seg = location.pathname.split("/").filter(Boolean);
  // Pautan pendek (/thrds/lid18, /fcbk/lid18/wa …) untuk listing yang belum siap dijana: cari di Supabase.
  var SAL = ${JSON.stringify(SALURAN)}, sp = SAL[seg[0]] && seg[1] && seg[1].match(/^lid([0-9]+)$/);
  if (sp) {
    fetch(${JSON.stringify(SB_URL)} + "/rest/v1/listings?select=id,jenis,taman,kawasan,slug&status=neq.draf&id=eq." + sp[1], { headers: { apikey: ${JSON.stringify(SB_KEY)} } })
      .then(function (r) { return r.json(); })
      .then(function (rows) {
        var l = rows && rows[0]; if (!l) return;
        var t = [l.jenis, l.taman].filter(Boolean).join(" di ") + (l.kawasan ? ", " + l.kawasan : ""), src = SAL[seg[0]][0];
        if (seg[2] === "wa") {
          var wa = "https://wa.me/${WA}?text=" + encodeURIComponent("Salam Zack, saya berminat dengan " + t + " (ID #" + l.id + "). Saya nampak di " + SAL[seg[0]][1] + ".");
          ${waTrack("l.id", "src", "wa", true)}
        } else {
          var slug = l.slug || [l.jenis, l.taman, l.kawasan, l.id].filter(Boolean).join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          location.replace("/hartanah/" + slug + "/?utm_source=" + src + "&utm_medium=post");
        }
      }).catch(function () {});
    return;
  }
  var m = seg[0] === "hartanah" && seg.length === 2 && seg[1].match(/-([0-9]+)$/);
  if (!m) return;
  var map = ${JSON.stringify(Object.fromEntries(all.map((l) => [l.id, listingPath(l)])))};
  if (map[m[1]] && map[m[1]] !== (location.pathname.slice(-1) === "/" ? location.pathname : location.pathname + "/")) { location.replace(map[m[1]] + location.search + location.hash); return; }
  fetch(${JSON.stringify(SB_URL)} + "/rest/v1/listings?select=id,jenis,taman,kawasan,harga,status&status=neq.draf&id=eq." + m[1], { headers: { apikey: ${JSON.stringify(SB_KEY)} } })
    .then(function (r) { return r.json(); })
    .then(function (rows) {
      var l = rows && rows[0]; if (!l) return;
      var t = [l.jenis, l.taman].filter(Boolean).join(" di ") + (l.kawasan ? ", " + l.kawasan : "");
      var esc = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
      document.title = t + " | Zack Ahmad";
      document.getElementById("nf-h").textContent = t;
      var wa = "https://wa.me/${WA}?text=" + encodeURIComponent("Salam Zack, saya berminat dengan " + t + " (ID #" + l.id + ").");
      document.getElementById("nf-p").innerHTML = (l.harga ? "<strong style='font-size:22px'>RM " + Number(l.harga).toLocaleString("en-MY") + "</strong><br>" : "") +
        "Listing ini baru diterbitkan dan halamannya sedang disediakan. Halaman ini akan dimuat semula secara automatik dalam beberapa saat." +
        "<br><br><a class='btn btn-navy' href='" + esc(wa) + "' target='_blank' rel='noopener'>WhatsApp Zack sekarang</a> &nbsp; <a href='/#hartanah-" + l.id + "'>Lihat di laman utama →</a>";
      var n = +(sessionStorage.getItem("nf-" + l.id) || 0);
      if (n < 12) { sessionStorage.setItem("nf-" + l.id, n + 1); setTimeout(function () { location.reload(); }, 20000); }
    }).catch(function () {});
})();
</script>` }));

  // Laman utama: pra-isi kad listing supaya Google nampak tanpa JavaScript
  const homeFile = path.join(OUT, "index.html");
  let home = await fs.readFile(homeFile, "utf8");
  home = home.replace('<div class="row cards" id="listings"></div>', `<div class="row cards" id="listings">${dijual.slice(0, 6).map(homeCard).join("")}</div>`);
  home = home.replace('<div class="row cards" id="sold"></div>', `<div class="row cards" id="sold"${terjual.length ? "" : " hidden"}>${terjual.slice(0, 6).map(homeCard).join("")}</div>`);
  home = home.replace('<div class="row cards" id="panduan-list"><!-- diisi semasa bina laman dari data/panduan/ --></div>',
    `<div class="row cards" id="panduan-list">${ARTICLES.slice(0, 3).map((a) => `<a class="guide" href="${articlePath(a)}"><small>${esc(a.kategori || "Panduan")} · ${readMins(a.body)} minit bacaan</small><strong>${esc(a.tajuk)}</strong><span>${esc(a.ringkasan)}</span><em>Baca artikel →</em></a>`).join("")}</div>`);
  await fs.writeFile(homeFile, home);

  // llms.txt: tambah senarai listing terkini
  const llmsFile = path.join(OUT, "llms.txt");
  try {
    let llms = await fs.readFile(llmsFile, "utf8");
    const lines = dijual.map((l) => `- [${titleOf(l)}](${SITE}${listingPath(l)}): ${num(l.harga) ? "RM " + num(l.harga) + ", " : ""}${[l.bilik != null ? l.bilik + " bilik" : "", l.keluasan_kps != null ? num(l.keluasan_kps) + " kps" : "", l.pegangan].filter(Boolean).join(", ")}`);
    const block = `\n## Rumah untuk dijual (dikemas kini ${new Date().toISOString().slice(0, 10)})\n\n${lines.length ? lines.join("\n") : "- Tiada listing aktif buat masa ini."}\n- [Semua rumah dijual](${SITE}/rumah-dijual/)\n${[...GUIDES.values()].map((g) => `- [Panduan kawasan: ${g.kawasan}](${SITE}${areaPath(g.kawasan, g.negeri)})\n`).join("")}- [Rekod jualan](${SITE}/terjual/)\n${ARTICLES.map((a) => `- [Panduan: ${a.tajuk}](${SITE}${articlePath(a)}): ${a.ringkasan}\n`).join("")}`;
    llms = llms.replace(/\n## Optional/, block + "\n## Optional");
    await fs.writeFile(llmsFile, llms);
  } catch { /* tiada llms.txt */ }

  // sitemap.xml
  const today = new Date().toISOString().slice(0, 10);
  // Sitemap gambar: gambar listing disenaraikan bersama halamannya supaya Google Images menjumpainya
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls
    .map((u) => `  <url><loc>${SITE}${u.loc}</loc><lastmod>${u.lastmod || today}</lastmod><priority>${u.pri}</priority>${(u.imgs || []).map((i) => `<image:image><image:loc>${esc(i)}</image:loc></image:image>`).join("")}</url>`).join("\n")}\n</urlset>\n`;
  await write("sitemap.xml", sitemap);

  console.log(`KAWASAN_TANPA_FAKTA: ${JSON.stringify(globalThis.__tanpaFakta || [])}`);
  console.log(`Siap: ${all.length} listing (${dijual.length} dijual, ${terjual.length} terjual), ${areas.size} halaman kawasan, ${urls.length} URL dalam sitemap.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
