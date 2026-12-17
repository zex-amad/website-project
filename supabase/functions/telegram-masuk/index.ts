// Edge Function: telegram-masuk
// Post baharu di channel ATAU group Telegram SUMBER (channel lain, bukan "Zack Ahmad @ Property Listings")
// -> listing DRAF di admin.html. Bila Zack terbitkan, telegram-post hantar ke channel listing seperti biasa.
//
// Aliran: Telegram (webhook) -> function ini -> semak rahsia + chat -> baca kapsyen
// -> muat turun gambar -> simpan ke Storage -> masukkan/kemas kini baris `listings`.
//
// Tetapan di Supabase:
// - Verify JWT: MATIKAN (Telegram tidak hantar JWT; function semak rahsia webhook sendiri).
// - Secrets: TELEGRAM_BOT_TOKEN (sedia ada), TELEGRAM_WEBHOOK_SECRET (baharu),
// TELEGRAM_SUMBER_CHAT_ID (baharu: ID channel sumber, cth -1001234567890; boleh beberapa, pisah koma).
// Bot mesti dijadikan ADMIN di channel sumber supaya Telegram hantar post kepadanya.
// Pilihan: ANTHROPIC_API_KEY (Claude: terjemah BM + isi butiran; ANTHROPIC_MODEL lalai claude-haiku-5-5),
// GEMINI_API_KEY (sandaran), STORAGE_BUCKET (lalai "listings").
// - SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY diberi automatik oleh Supabase. JANGAN simpan di repo.
//
// Peraturan:
// - Hanya post dari channel dalam TELEGRAM_SUMBER_CHAT_ID diterima. Channel listing sendiri (TELEGRAM_CHAT_ID)
// sentiasa ditolak supaya tiada gelung.
// - Post tanpa harga dan tanpa gambar = pengumuman, diabaikan.
// - Post mengandungi #abaikan diabaikan. Post mengandungi #terjual / SOLD = status terjual (tetap draf untuk semakan).
// - Album (beberapa gambar) dicantum ke satu listing melalui media_group_id.
// - Listing import BELUM dihantar ke channel listing; ia dihantar bila Zack "Simpan & terbitkan".

declare const Deno: any;

const env = (k: string, d = "") => (typeof Deno !== "undefined" ? Deno.env.get(k) ?? d : d);

// ---------- Pembaca kapsyen (tanpa AI) ----------

export type Hasil = {
  status: "dijual" | "terjual";
  jenis: string | null;
  taman: string | null;
  kawasan: string | null;
  negeri: string | null;
  harga: number | null;
  bilik: number | null;
  bilik_air: number | null;
  keluasan_kps: number | null;
  keluasan_tanah: string | null;
  pegangan: string | null;
  status_lot: string | null;
  perabot: string | null;
  arah?: string | null;
  keadaan?: string | null;
  yuran_penyelenggaraan?: number | null;
  kemudahan?: string | null; // satu setiap baris
  ringkasan?: string | null;
  penerangan?: string | null; // diterjemah ke BM jika Gemini ada
};

const NEGERI = [
  "Selangor", "Kuala Lumpur", "Putrajaya", "Negeri Sembilan", "Melaka", "Johor",
  "Perak", "Pahang", "Pulau Pinang", "Kedah", "Kelantan", "Terengganu", "Perlis",
];

const JENIS: [RegExp, string][] = [
  [/residential\s*land|building\s*land|bungalow\s*land|vacant\s*land|\btanah\s*lot|\blot\s*banglo/i, "Tanah"],
  [/semi[\s-]?d|berkembar/i, "Semi-D"],
  [/banglo|bungalow/i, "Banglo"],
  [/town\s?house/i, "Townhouse"],
  [/kondo|condo/i, "Kondominium"],
  [/service[d]?\s*(apartment|residence)|servis/i, "Servis Apartment"],
  [/pangsapuri/i, "Flat"], // pangsapuri: Flat < 700 kps, Apartment >= 700 kps (jenisPangsapuri)
  [/apartment|apartmen|\bresidensi\b/i, "Apartment"],
  [/flat|pangsa/i, "Flat"],
  [/\bcluster|kluster/i, "Cluster"],
  [/(3|tiga)\s*tingkat|triple[\s-]*stor|three[\s-]*stor|(?<![\d.])3[\s-]*(sty|stor)/i, "Teres 3 Tingkat"],
  [/(2|dua)\s*tingkat|double[\s-]*stor|two[\s-]*stor|(?<![\d.])2[\s-]*(sty|stor)/i, "Teres 2 Tingkat"],
  [/(1|satu|se)\s*tingkat|single[\s-]*stor|one[\s-]*stor|(?<![\d.])1[\s-]*(sty|stor)/i, "Teres 1 Tingkat"],
  [/teres|terrace/i, "Teres"],
  [/tanah|land\b|lot\s*banglo/i, "Tanah"],
  [/kedai|shop\s?lot|shophouse/i, "Kedai"],
];

const NAMA_TAMAN = "(?:Taman|Tmn|Bandar|Bdr|Desa|Residensi|Pangsapuri|Kampung|Kg|Saujana|Puncak|Bukit|Seksyen|Presint)";
const PREFIKS_TAMAN = new RegExp(`^${NAMA_TAMAN}\\b`);

function nombor(s: string): number {
  return Number(s.replace(/[,\s]/g, ""));
}

const POLA_HARGA_RM = /rm\s*([\d.,]+)\s*(juta|mil|million|m|k|ribu)?\b/gi;
const HARGA_TURUN = /turun|price\s*(drop|go(es)?\s*down)|go(es)?\s*down|\bnow\b|harga\s*baru|➡|→|\(new\)/i;
function cariHarga(asal: string): number | null {
  const t = asal.replace(/(\d),\s+(\d{3})\b/g, "$1,$2"); // "RM325, 000" -> "RM325,000"
  if (HARGA_TURUN.test(t)) {
    // Harga diturunkan ("RM520K -> RM500K -> NOW RM460k"): ambil harga terendah yang disebut
    const semua: number[] = [];
    for (const m of t.matchAll(POLA_HARGA_RM)) {
      let n = nombor(m[1].replace(/[.,]$/, ""));
      const u = (m[2] || "").toLowerCase();
      if (["juta", "mil", "million", "m"].includes(u)) n *= 1_000_000; else if (["k", "ribu"].includes(u)) n *= 1_000;
      if (n >= 10_000 && n < 100_000_000) semua.push(Math.round(n));
    }
    for (const m of t.matchAll(/(?:now|turun|➡️?|→)\s*(?:rm\s*)?([\d.,]+)\s*k\b/gi)) { const n = nombor(m[1]) * 1000; if (n >= 10_000) semua.push(n); }
    if (semua.length) return Math.min(...semua);
  }
  // "RM 450,000", "RM450k", "RM 1.2 juta", "Harga: 450,000", "450K"
  const pola = [
    /rm\s*([\d.,]+)\s*(juta|mil|million|m)\b/i,
    /rm\s*([\d.,]+)\s*(k|ribu)\b/i,
    /rm\s*([\d][\d,]{3,}(?:\.\d+)?)/i,
    /harga[^\d\n]{0,15}([\d][\d,]{3,})/i,
    /(?:^|\s)([\d.,]+)\s*(k)\b(?!\s*(kps|sf|sqft))/i,
  ];
  for (const p of pola) {
    const m = t.match(p);
    if (!m) continue;
    let n = nombor(m[1]);
    const u = (m[2] || "").toLowerCase();
    if (["juta", "mil", "million", "m"].includes(u)) n *= 1_000_000;
    else if (["k", "ribu"].includes(u)) n *= 1_000;
    if (n >= 10_000 && n < 100_000_000) return Math.round(n);
  }
  return null;
}

function cariBilik(t: string): { bilik: number | null; bilik_air: number | null } {
  let bilik: number | null = null;
  let bilik_air: number | null = null;
  const ringkas = t.match(/\b(\d)\s*r\s*(\d)\s*b\b/i) || t.match(/\b(\d)\s*\+\s*\d?\s*r?\s*\/\s*(\d)\s*b/i);
  if (ringkas) { bilik = +ringkas[1]; bilik_air = +ringkas[2]; }
  // "3b & 2br", "3 bed / 2 bath", "3br + 2ba"
  const pasang = t.match(/\b(\d)\s*(?:b|br|bed|bedrooms?|r|rooms?)\s*(?:&|and|dan|\+|\/|,)\s*(\d)\s*(?:b|br|ba|bath|bathrooms?|t|toilets?)\b/i);
  if (pasang) { bilik = +pasang[1]; bilik_air = +pasang[2]; }
  const ba = t.match(/(\d)\s*(bilik\s*air|bathroom|bath|toilet|tandas)/i);
  if (ba) bilik_air = +ba[1];
  const bt = t.match(/(\d)\s*(bilik(?!\s*air)|bedroom|bed\b|rooms?\b)/i);
  if (bt) bilik = +bt[1];
  // Berlabel: "Bedrooms : 6", "Beds: 4", "Bathroom : 3" – paling jelas, diutamakan
  const lb = t.match(/(?:bilik\s*tidur|bedrooms?|beds?)\s*[:：]\s*(\d{1,2})\b/i);
  if (lb) bilik = +lb[1];
  const lba = t.match(/(?:bilik\s*air|bathrooms?|baths?|toilets?|tandas)\s*[:：]\s*(\d{1,2})\b/i);
  if (lba) bilik_air = +lba[1];
  return { bilik, bilik_air };
}

function cariLuas(t: string): { kps: number | null; tanah: string | null } {
  const barisTanah = t.split("\n").filter((b) => /tanah|land|\blot\b|plot/i.test(b));
  const tanah = barisTanah.map((b) => b.match(/(\d{2,3})\s*['’′]?\s*(?:ft|kaki)?\s*[x×]\s*['’′]?\s*(\d{2,3})/i)).find(Boolean)
    ?? t.match(/(?:tanah|land|lot)[^\d\n]{0,15}(\d+)\s*['’′]?\s*[x×]\s*['’′]?\s*(\d+)/i);
  const tanahUmum = !tanah ? t.match(/(?:^|[\s•\-*])(\d{2})\s*'?\s*[x×]\s*(\d{2,3})\s*'?\s*(?:ft|kaki|sq\.?\s*ft|sf|sqft)?\b/i) : null;
  const tanahKps = !tanah && !tanahUmum ? barisTanah.map((b) => b.match(/([\d][\d,]{2,})\s*(?:kps|sf|sqft|sq\.?\s?ft|kaki\s*persegi)/i)).find(Boolean) : null;
  // Keluasan binaan: utamakan baris "Built up"; abaikan baris keluasan TANAH (Land area / tanah / lot)
  const KPS = /([\d][\d,]{2,})\s*\+*\s*(kps|sf|sqft|sq\.?\s?ft|kaki\s*persegi)/i;
  const barisT = t.split("\n");
  const bu = barisT.find((b) => /built[\s-]?up|\bbu\b|binaan|floor\s*area|keluasan\s*rumah/i.test(b) && KPS.test(b));
  const lain = barisT.find((b) => KPS.test(b) && !/land|tanah|\blot\b|plot/i.test(b));
  const kps = (bu ?? lain)?.match(KPS) ?? null;
  return {
    kps: kps ? nombor(kps[1]) : null,
    // ikut format admin.html, cth "22 × 75 kaki"; jika hanya kps diberi -> "2,292 kps"
    tanah: tanah ? `${tanah[1]} × ${tanah[2]} kaki` : tanahUmum ? `${tanahUmum[1]} × ${tanahUmum[2]} kaki` : tanahKps ? `${nombor(tanahKps[1]).toLocaleString("en-US")} kps` : null,
  };
}

function cariLabel(t: string, label: RegExp, barisSeterusnya = false): string | null {
  const m = t.match(new RegExp(`(?:^|\\n)\\s*[^\\w\\n]*\\s*(?:${label.source})\\s*[:：\\-–]\\s*(.+)`, "i"));
  if (m) return m[1].trim().replace(/[*_]+/g, "").slice(0, 80);
  if (!barisSeterusnya) return null;
  // "LOCATION:\nSungai Buloh Country Resort, Saujana Utama" -> nilai pada baris seterusnya
  const n = t.match(new RegExp(`(?:^|\\n)\\s*[^\\w\\n]*\\s*(?:${label.source})\\s*[:：]?\\s*\\n\\s*([^\\n]+)`, "i"));
  return n ? n[1].trim().replace(/[*_•\-]+/g, " ").trim().slice(0, 80) : null;
}

// ---------- Tempat: kawasan & taman yang dikenali ----------
// Kawasan laman (data/kawasan + data/alias.json). [ejaan dalam teks, nama rasmi]. Ejaan lebih panjang didahulukan.
const KAWASAN_DIKENAL: [string, string][] = ([
  ["Bandar Saujana Utama", "Bandar Saujana Utama"], ["Bdr Saujana Utama", "Bandar Saujana Utama"], ["Saujana Utama", "Bandar Saujana Utama"],
  ["Bandar Puncak Alam", "Puncak Alam"], ["Puncak Alam", "Puncak Alam"],
  ["Bandar Tasik Puteri", "Bandar Tasik Puteri"], ["Bdr Tasik Puteri", "Bandar Tasik Puteri"], ["Tasik Puteri", "Bandar Tasik Puteri"],
  ["Meru, Klang", "Meru, Klang"], ["Meru Klang", "Meru, Klang"], ["Meru, Kelang", "Meru, Klang"],
  ["Sungai Buloh", "Sungai Buloh"], ["Sg. Buloh", "Sungai Buloh"], ["Sg Buloh", "Sungai Buloh"],
  ["Bukit Rahman Putra", "Bukit Rahman Putra"], ["Jalan Kebun Bharu", "Jalan Kebun Bharu"], ["Damansara Damai", "Damansara Damai"],
  ["Kota Damansara", "Kota Damansara"], ["Subang Bestari", "Subang Bestari"], ["Subang Jaya", "Subang Jaya"], ["Seri Kembangan", "Seri Kembangan"],
  ["Petaling Jaya", "Petaling Jaya"], ["Wangsa Melawati", "Wangsa Melawati"], ["Wangsa Maju", "Wangsa Maju"], ["Kuala Selangor", "Kuala Selangor"],
  ["Salak Tinggi", "Salak Tinggi"], ["Setia Alam", "Setia Alam"], ["Shah Alam", "Shah Alam"], ["Batu Caves", "Batu Caves"],
  ["Bestari Jaya", "Bestari Jaya"], ["Olak Lempit", "Olak Lempit, Banting"], ["Cyberjaya", "Cyberjaya"], ["Putrajaya", "Putrajaya"],
  ["Ampang", "Ampang"], ["Bangi", "Bangi"], ["Cheras", "Cheras"], ["Dengkil", "Dengkil"], ["Gombak", "Gombak"], ["Kajang", "Kajang"],
  ["Kepong", "Kepong"], ["Kundang", "Kundang"], ["Mantin", "Mantin"], ["Puchong", "Puchong"], ["Rawang", "Rawang"], ["Selayang", "Selayang"],
  ["Semenyih", "Semenyih"], ["Sentul", "Sentul"], ["Serendah", "Serendah"], ["Setapak", "Setapak"], ["Banting", "Banting"], ["Klang", "Klang"],
] as [string, string][]).sort((a, b) => b[0].length - a[0].length);

// Taman/projek yang dikenali di mana-mana dalam teks -> [pola, nama rasmi (data/alias.json), kawasan]
const TAMAN_DIKENAL: [RegExp, string, string][] = [
  [/sungai\s*buloh\s*country\s*resort|\bsg\.?\s*buloh\s*country\s*resort|\bSBCR\b/i, "Sungai Buloh Country Resort (SBCR)", "Bandar Saujana Utama"],
  [/\bs(?:e)?ri\s*pristana\b/i, "Seri Pristana", "Bandar Saujana Utama"],
];

const lariRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const reKawasan = (v: string) => new RegExp(`(?<![\\p{L}\\p{N}])${lariRe(v).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])${v === "Klang" ? "(?!\\s*valley)" : ""}`, "iu");

// Baris yang HURUF BESAR sepenuhnya -> Huruf Awal, supaya pengesan nama (Taman X, kawasan) berfungsi
function hurufAwal(t: string): string {
  return t.split("\n").map((b) => {
    const huruf = b.replace(/[^\p{L}]/gu, "");
    if (huruf.length < 4 || huruf !== huruf.toUpperCase()) return b;
    return b.toLowerCase().replace(/(^|[^\p{L}'’])(\p{L})/gu, (_, a, c) => a + c.toUpperCase());
  }).join("\n");
}

function kanonKawasan(s: string | null): string | null {
  if (!s) return null;
  const x = s.trim().replace(/[.]+$/, "");
  return KAWASAN_DIKENAL.find(([v]) => v.toLowerCase() === x.toLowerCase())?.[1] ?? x;
}

// Kawasan dikenali dalam teks. tepat=true: teks mesti SAMA dengan satu ejaan (untuk bahagian lokasi "a, b, c").
function kawasanDalam(s: string, tepat = false): string | null {
  if (!s) return null;
  let x = s;
  for (const [re] of TAMAN_DIKENAL) x = x.replace(new RegExp(re.source, "gi"), " | ");
  if (tepat) {
    const y = x.trim().replace(/[.]+$/, "").toLowerCase();
    return KAWASAN_DIKENAL.find(([v]) => v.toLowerCase() === y)?.[1] ?? null;
  }
  let terbaik: { i: number; n: string } | null = null;
  for (const [v, n] of KAWASAN_DIKENAL) {
    for (const m of x.matchAll(new RegExp(reKawasan(v).source, "giu"))) {
      const sebelum = x.slice(Math.max(0, m.index! - 25), m.index!);
      // "Taman Selayang Mulia" (nama taman) dan "Majlis Perbandaran Selayang" (PBT) bukan lokasi hartanah
      if (new RegExp(`\\b${NAMA_TAMAN}\\s+$`, "i").test(sebelum) && !/^(bandar|bdr)\b/i.test(v)) continue;
      if (/(perbandaran|bandaraya|daerah|\bmp|\bmb)\s+$/i.test(sebelum)) continue;
      if (terbaik === null || m.index! < terbaik.i) terbaik = { i: m.index!, n };
      break;
    }
  }
  return terbaik?.n ?? null;
}

// "Taman Seri Alam Saujana" (dari "...Taman Seri Alam Saujana Utama") -> "Taman Seri Alam":
// potong nama taman di tempat nama kawasan bermula jika kawasan itu melepasi hujung padanan.
function potongKawasan(taman: string, baki: string): string {
  let hasil = taman;
  for (const [v] of KAWASAN_DIKENAL) {
    const m = baki.match(reKawasan(v));
    if (!m || m.index! <= 0 || m.index! >= taman.length) continue;
    if (m.index! + m[0].length >= taman.length) {
      const calon = taman.slice(0, m.index!).trim().replace(/[,\s]+$/, "");
      if (calon.split(/\s+/).length >= 2 && calon.length < hasil.length) hasil = calon;
    }
  }
  return hasil;
}

// Baris pengumuman / harga / pengepala yang bukan tajuk listing
const BARIS_BISING = /new\s*listing|^\W*(wts|for\s*sale|dijual|untuk\s*dijual)\W*(\(.*\))?\W*$|below\s*market|price\s*(go(es)?\s*)?down|price\s*drop|asking\s*price|harga|^\W*rm\s*\d|^[=\-_*~.➖\s]+$|^\W*(details?|butiran|property\s*details?)\W*$/i;
function barisAwal(t: string, n = 4): string {
  return t.split("\n").map((b) => b.trim()).filter((b) => b.replace(/[^\p{L}]/gu, "").length >= 3 && !BARIS_BISING.test(b)).slice(0, n).join("\n");
}

// Baris yang jelas BUKAN nama tempat (untuk elak "Malay Reserve" / "Freehold" dibaca sebagai kawasan)
const BUKAN_TEMPAT = /malay\s*reserve|rizab|bumi|\blot\b|freehold|leasehold|pajakan|pegangan|harga|\brm\s*\d|bilik|rooms?\b|bed|bath|sqft|kps|renovat|furnish|perabot|facing|menghadap/i;

// Nama projek dari tajuk, cth "BIG LAND | 1.5 Storey Bungalow, Anggerik Garden, Saujana Utama" -> "Anggerik Garden"
const ISI_TAJUK = /\b(?:for\s*sale|wts|untuk\s*dijual|dijual|termurah(?:\s*dalam\s*pasaran)?|murah|below\s*market|new\s*listing|hot\s*deal|big\s*land|near(?:by)?\s+\p{L}+|berhampiran\s+\p{L}+|(?:\d(?:\.\d)?|single|double|triple|one|two|three|satu|dua|tiga)[\s-]*(?:and\s*half\s*)?(?:stor(?:e)?y(?:s)?|tingkat)|setingkat|terrace(?:\s*house)?|teres|house|rumah|bungalows?|banglo|semi[\s-]*d|cluster|town\s*house|apartment|apartmen|pangsapuri|flat|kondo(?:minium)?|condo(?:minium)?|service[d]?\s*(?:apartment|residence)|residential(?:\s*land)?|building\s*land|land|tanah|corner\s*lot|end\s*lot|intermediate|lot|renovated|renovate|reno|extend(?:ed)?|fully|furnished|unit|with\s*\d+\s*rooms?|\d+\s*rooms?|freehold|leasehold|[\d,]+\s*(?:sqft|sq\.?\s*ft|sf|kps)|sale|for|the\s*best)\b/giu;
function tamanDariTajuk(t: string): string | null {
  for (const baris of barisAwal(t).split("\n")) {
    let s = baris.replace(/[^\p{L}\p{N}\s,|@()&'’.\-–]/gu, " ");
    for (const [v] of KAWASAN_DIKENAL) s = s.replace(new RegExp(reKawasan(v).source, "giu"), " | ");
    for (const n of NEGERI) s = s.replace(new RegExp(`\\b${n}\\b`, "gi"), " | ");
    s = s.replace(ISI_TAJUK, " | ").replace(/&/g, " | ");
    const cebisan = s.split(/[|,@()\-–]+/).map((x) => x.replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").trim());
    const pilih = cebisan.find((x) => x.length >= 3 && /^[\p{Lu}\d]/u.test(x) && x.split(" ").length <= 5 && /\p{L}{3,}/u.test(x));
    if (pilih) return pilih;
  }
  return null;
}

export function bacaKapsyen(t: string): Hasil {
  const { bilik, bilik_air } = cariBilik(t);
  const luas = cariLuas(t);
  let jenis: string | null = null;
  for (const [p, n] of JENIS) if (p.test(t)) { jenis = n; break; }

  let negeri: string | null = null;
  for (const n of NEGERI) if (new RegExp(`\\b${n}\\b`, "i").test(t)) { negeri = n; break; }
  if (!negeri && /\bKL\b/.test(t)) negeri = "Kuala Lumpur";
  if (!negeri && /\bN\.?\s?9\b|\bNS\b/i.test(t)) negeri = "Negeri Sembilan";

  // Teks untuk mengesan tempat: baris HURUF BESAR ditukar ke Huruf Awal ("TAMAN SUNWAY" -> "Taman Sunway").
  const tt = hurufAwal(t);
  let taman = cariLabel(tt, /taman|projek|nama\s*projek|project/);
  let kawasan = kanonKawasan(cariLabel(tt, /kawasan|area/));
  // Taman/projek yang dikenali (cth SBCR, Seri Pristana) – di mana-mana dalam teks; ada kawasan tetapnya.
  const dikenal = TAMAN_DIKENAL.find(([re]) => re.test(t));
  let kawasanTaman: string | null = null;
  if (dikenal) { if (!taman) taman = dikenal[1]; kawasanTaman = dikenal[2]; }
  // Lokasi: label (nilai pada baris sama atau baris seterusnya) dan semua baris 📍 – pilih yang paling terperinci
  const calonLokasi = [cariLabel(tt, /lokasi|alamat|location/, true), ...[...tt.matchAll(/📍\s*(.+)/g)].map((m) => m[1].trim())].filter(Boolean) as string[];
  const lokasi = calonLokasi.sort((a, b) => b.split(/[,|]/).length - a.split(/[,|]/).length)[0] ?? null;
  if (lokasi) {
    // "Taman Mawar, Salak Tinggi, Selangor" -> taman, kawasan (negeri dibuang)
    const bahagian = lokasi.split(/[,|]/).map((s) => s.trim().replace(/[.]+$/, "")).filter((s) => s && !NEGERI.some((n) => n.toLowerCase() === s.toLowerCase()));
    const iKawasan = bahagian.findIndex((s) => !!kawasanDalam(s, true));
    const iTaman = bahagian.findIndex((s, i) => i !== iKawasan && PREFIKS_TAMAN.test(s) && !kawasanDalam(s, true));
    if (!taman && iTaman >= 0) taman = bahagian[iTaman];
    if (!kawasan && iKawasan >= 0) kawasan = kawasanDalam(bahagian[iKawasan], true);
    // "Country Homes, Rawang" -> taman = bahagian pertama yang bukan kawasan
    if (!taman && iKawasan > 0 && !/^(jalan|jln|lorong|persiaran)\b/i.test(bahagian[0])) taman = bahagian[0];
    if (!kawasan) kawasan = bahagian.find((_, i) => i !== iTaman) ?? (bahagian.length ? null : lokasi);
  }
  if (!taman) {
    // "Taman X" / "Residensi X" – langkau padanan yang sebenarnya nama kawasan ("Bandar Puncak Alam", "Saujana Utama")
    for (const m of tt.matchAll(new RegExp(`\\b${NAMA_TAMAN}[ \\t]+[A-Z][a-z'][\\w']*(?:[ \\t]+(?:[A-Z][a-z'][\\w']*|\\d+\\b)){0,3}`, "g"))) {
      const calon = potongKawasan(m[0], tt.slice(m.index!));
      if (kawasanDalam(calon, true) || kawasanDalam(calon) === kanonKawasan(calon)) continue;
      if (KAWASAN_DIKENAL.some(([v]) => calon.toLowerCase().startsWith(v.toLowerCase()))) continue;
      taman = calon; break;
    }
  }
  // Kawasan dari tajuk / baris awal (nama kawasan yang dikenali), kemudian seluruh teks
  if (!kawasan) kawasan = kawasanDalam(barisAwal(tt)) ?? null;
  if (taman && !kawasan) {
    // "Taman Amansari\nBukit Rahman Putra\nSg. Buloh" -> kawasan = baris selepas taman
    const baris = tt.split("\n").map((b) => b.trim());
    const i = baris.findIndex((b) => b.startsWith(taman!));
    const seterusnya = i >= 0 ? baris[i + 1] : "";
    if (seterusnya && /^[\p{L}][\p{L} .'-]{2,30}$/u.test(seterusnya) && !NEGERI.some((n) => n.toLowerCase() === seterusnya.toLowerCase()) && !BUKAN_TEMPAT.test(seterusnya)) kawasan = seterusnya.replace(/[.]+$/, "");
  }
  if (taman && !kawasan) {
    // "Bandar Tasik Puteri, Rawang" -> kawasan "Rawang"
    const m = tt.match(new RegExp(`${taman.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*,\\s*([A-Z][\\w' ]{2,30})`));
    if (m && !NEGERI.some((n) => n.toLowerCase() === m[1].trim().toLowerCase()) && !BUKAN_TEMPAT.test(m[1])) kawasan = m[1].trim();
  }
  if (!kawasan) kawasan = kawasanDalam(tt.replace(/(?:SK|SMK|SJK|SRA|KTM|LRT|MRT|stesen|station|hospital|uitm|masjid|surau)\s+[\p{L} ()]*/giu, " ")) ?? null;
  // Taman dikenali menentukan kawasan (cth SBCR -> Bandar Saujana Utama walaupun 📍 sebut Sungai Buloh)
  if (kawasanTaman) kawasan = kawasanTaman;
  if (taman && kawasan && taman.toLowerCase() === kawasan.toLowerCase()) kawasan = null;
  if (!taman) taman = tamanDariTajuk(tt);
  if (!taman) {
    // "For Sale: Condominium Seasons Garden Residences" -> "Seasons Garden Residences"
    let baris = (tt.split("\n").find((l) => l.trim()) || "")
      .replace(/[^\p{L}\p{N}\s&'.,-]/gu, " ")
      .replace(/\b(for\s*sale|dijual|untuk\s*dijual|sold|terjual|hot\s*deal|murah|new|baru)\b\s*:?/gi, " ");
    for (const [p] of JENIS) baris = baris.replace(new RegExp(`(?:${p.source})\\w*`, "gi"), " ");
    const [depan, ...lain] = baris.replace(/rm\s*[\d.,]+\s*\w*/gi, " ").split(/[,|]/).map((x) => x.replace(/\s+/g, " ").trim());
    if (depan.length >= 3 && depan.length <= 60) taman = depan;
    // "..., Seksyen 10 Wangsa Maju" -> kawasan "Wangsa Maju"
    const k = lain.map((x) => x.replace(/^(seksyen|presint|jalan|jln)\s*\d*\s*/i, "").trim()).find((x) => x.length >= 3 && !NEGERI.some((n) => n.toLowerCase() === x.toLowerCase()));
    if (!kawasan && k) kawasan = k;
  }
  let pegangan: string | null = null;
  if (/freehold|pegangan\s*bebas|hak\s*milik\s*kekal/i.test(t)) pegangan = "Pegangan bebas";
  else if (/leasehold|pajakan/i.test(t)) pegangan = "Pajakan";

  // Status lot di admin.html: Bumi / Bukan Bumi / Malay Reserve
  let status_lot: string | null = null;
  if (/malay\s*reserve|rizab\s*melayu|\bMR\b/i.test(t)) status_lot = "Malay Reserve";
  else if (/non[\s-]*bumi|bukan\s*bumi|\bNB\s*lot/i.test(t)) status_lot = "Bukan Bumi";
  else if (/\bbumi(putera)?\s*lot|\blot\s*bumi|\bbumi\b/i.test(t)) status_lot = "Bumi";

  let perabot: string | null = null;
  if (/fully\s*furnish|perabot\s*penuh|berperabot\s*penuh/i.test(t)) perabot = "Berperabot penuh";
  else if (/partial(ly)?\s*furnish|partly\s*furnish|separa\s*perabot|semi[\s-]*furnish/i.test(t)) perabot = "Separa perabot";
  else if (/unfurnish|tanpa\s*perabot|tiada\s*perabot/i.test(t)) perabot = "Tiada perabot";

  let keadaan: string | null = null;
  if (/fully\s*(extended\s*(&|and)\s*)?renovat|ubah\s*suai\s*penuh|full\s*reno/i.test(t)) keadaan = "Diubah suai penuh";
  else if (/renovat|ubah\s*suai|extended|extend/i.test(t)) keadaan = "Diubah suai sebahagian";
  else if (/basic\s*unit|asal|original\s*condition/i.test(t)) keadaan = "Asal";
  else if (/brand\s*new|baru\b|new\s*unit/i.test(t)) keadaan = "Baru";

  // "Not facing other house" / "tak menghadap rumah lain" BUKAN arah
  const arahM = [...t.matchAll(/(not\s+|tak\s+|tidak\s+)?(?:facing|menghadap|face)\s*[:\-]?\s*([^\n,.]{3,40})/gi)].find((m) => !m[1])?.[2]?.trim()
    ?? t.match(/arah(?:\s*hadapan)?(?:\s*rumah)?\s*[:：]\s*([^\n,.]{3,30})/i)?.[1]?.trim();
  const arahBersih = arahM?.replace(/[^\p{L}\p{N}\s-]/gu, "").trim();
  const ARAH: [RegExp, string][] = [[/^open|lapang/i, "kawasan lapang"], [/playground|taman\s*permainan/i, "taman permainan"], [/field|padang/i, "padang"], [/main\s*road|jalan\s*besar|jalan\s*utama/i, "jalan utama"], [/lake|tasik/i, "tasik"], [/north\s*-?\s*west|barat\s*laut/i, "barat laut"], [/north\s*-?\s*east|timur\s*laut/i, "timur laut"], [/south\s*-?\s*east|tenggara/i, "tenggara"], [/south\s*-?\s*west|barat\s*daya/i, "barat daya"], [/north|utara/i, "utara"], [/south|selatan/i, "selatan"], [/east|timur/i, "timur"], [/west|barat/i, "barat"]];
  const arah = arahBersih ? `Menghadap ${ARAH.find(([re]) => re.test(arahBersih))?.[1] ?? arahBersih}` : null;
  const yuran = t.match(/(?:maintenance|yuran|service\s*charge|maint\.?|security\s*fee|guard(?:ed)?\s*fee)[^\d\n]{0,25}([\d,]+(?:\.\d+)?)/i);

  // Senarai di bawah tajuk AMENITIES / FACILITIES / ACCESS / KEMUDAHAN / LOKASI
  const kemudahan: string[] = [];
  let dalam = false;
  for (const b of t.split("\n")) {
    const x = b.trim();
    if (/^\W*(easy\s*|nearby\s*|near\s*by\s*|good\s*)?(amenit|facilit|access|accessibility|kemudahan|lokasi\s*&|nearby|berhampiran|akses|lebuhraya|highway|location)[^\n]*:?\s*$/i.test(x) && x.length < 40) { dalam = true; continue; }
    if (dalam && /^[-•*·▪✅➡👉]/u.test(x)) { kemudahan.push(x.replace(/^[-•*·▪✅➡👉️\s]+/u, "").trim()); continue; }
    if (dalam && x && !/^[-•*·▪✅➡👉]/u.test(x)) dalam = false;
  }

  return {
    arah, keadaan,
    yuran_penyelenggaraan: yuran ? nombor(yuran[1]) : null,
    kemudahan: kemudahan.length ? kemudahan.join("\n") : null,
    status: /#?terjual\b|\bsold\b|#sold/i.test(t) ? "terjual" : "dijual",
    jenis, taman, kawasan, negeri,
    harga: cariHarga(t),
    bilik, bilik_air,
    keluasan_kps: luas.kps, keluasan_tanah: luas.tanah,
    pegangan, status_lot, perabot,
  };
}

// ---------- Pembaca kapsyen dengan Gemini (pilihan) ----------

// Pilihan dropdown di admin.html: diambil dari nilai listing sedia ada (supaya padan), atau senarai lalai
// Pilihan sebenar dropdown dalam admin.html (Status lot, Keadaan, Perabot, Pegangan, Jenis)
const PILIHAN_LALAI: Record<string, string[]> = {
  pegangan: ["Pegangan bebas", "Pajakan"],
  status_lot: ["Bumi", "Bukan Bumi", "Malay Reserve"],
  keadaan: ["Asal", "Diubah suai sebahagian", "Diubah suai penuh", "Baru"],
  perabot: ["Tiada perabot", "Separa perabot", "Berperabot penuh"],
  jenis: ["Teres 1 Tingkat", "Teres 2 Tingkat", "Teres 3 Tingkat", "Semi-D", "Banglo", "Townhouse", "Cluster", "Flat",
    "Apartment", "Servis Apartment", "Kondominium", "Tanah", "Kedai", "Komersial", "Kilang"],
};
let pilihanCache: { pilihan: Record<string, string[]>; kemudahanArray: boolean } | null = null;
async function pilihanSedia() {
  if (pilihanCache) return pilihanCache;
  const pilihan: Record<string, string[]> = { ...PILIHAN_LALAI };
  let kemudahanArray = false;
  try {
    const rows = await sb("listings?select=jenis,pegangan,status_lot,keadaan,perabot,kemudahan&perlu_semak=not.is.true&limit=300");
    for (const k of ["jenis", "pegangan", "status_lot", "keadaan", "perabot"]) {
      const nilai = [...new Set((rows || []).map((r: any) => r[k]).filter((v: any) => typeof v === "string" && v.trim()))] as string[];
      if (nilai.length) pilihan[k] = [...new Set([...(PILIHAN_LALAI[k] || []), ...nilai])];
    }
    kemudahanArray = (rows || []).some((r: any) => Array.isArray(r.kemudahan));
  } catch (e) { console.error("Gagal baca pilihan sedia ada:", String(e)); }
  return (pilihanCache = { pilihan, kemudahanArray });
}

const SINONIM: [RegExp, string][] = [
  [/freehold|hak\s*milik\s*kekal|pegangan\s*bebas/i, "Pegangan bebas"],
  [/leasehold|pajakan/i, "Pajakan"],
  [/malay\s*reserve|rizab\s*melayu/i, "Malay Reserve"],
  [/non[\s-]*bumi|bukan\s*bumi/i, "Bukan Bumi"],
  [/^bumi|bumiputera/i, "Bumi"],
  [/fully\s*furnish|perabot\s*penuh/i, "Berperabot penuh"],
  [/partial|separa|semi[\s-]*furnish/i, "Separa perabot"],
  [/unfurnish|tanpa\s*perabot|tiada\s*perabot/i, "Tiada perabot"],
  [/fully\s*renovat|sepenuhnya|ubah\s*suai\s*penuh/i, "Diubah suai penuh"],
  [/renovat|ubah\s*suai|sebahagian/i, "Diubah suai sebahagian"],
  [/service[d]?\s*(apartment|residence)|servis/i, "Servis Apartment"],
  [/condo|kondo/i, "Kondominium"],
  [/bungalow|banglo/i, "Banglo"],
  [/basic|original|asal/i, "Asal"],
  [/brand\s*new|^new$|baru/i, "Baru"],
];

// Padankan nilai dengan pilihan dropdown (tidak peka huruf besar/kecil, separa, sinonim BI->BM)
function selaras(nilai: any, senarai: string[]) {
  if (typeof nilai !== "string" || !nilai.trim() || !senarai?.length) return nilai;
  const sin = SINONIM.find(([re]) => re.test(nilai));
  if (sin && !senarai.some((x) => x.toLowerCase() === nilai.trim().toLowerCase())) nilai = sin[1];
  const n = nilai.trim().toLowerCase();
  return senarai.find((x) => x.toLowerCase() === n)
    ?? senarai.slice().sort((a, b) => b.length - a.length).find((x) => n.includes(x.toLowerCase()))
    ?? null; // tiada dalam pilihan dropdown -> biar kosong (Zack pilih sendiri)
}

// Ambil objek JSON dari jawapan AI (buang ```json ... ``` jika ada)
function jsonDari(teks: string): any {
  const m = teks.replace(/```(?:json)?/gi, "").match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}

// Claude (Anthropic) dahulu jika ANTHROPIC_API_KEY ada; Gemini sebagai sandaran
// Bila semua model AI gagal (503 / timeout), langkau AI selama 5 minit supaya mesej seterusnya
// tidak menunggu lama (listing tetap disimpan guna pembaca kapsyen biasa).
let aiGagalPada = 0;
async function panggilAI(arahan: string): Promise<any | null> {
  if (Date.now() - aiGagalPada < 5 * 60_000) { console.log("AI dilangkau (gagal baru-baru ini) -> guna pembaca kapsyen biasa"); return null; }
  const g = await panggilAIAsal(arahan);
  if (!g) { aiGagalPada = Date.now(); console.error("AI tidak tersedia -> listing disimpan tanpa AI (perlu semak)"); }
  return g;
}
async function panggilAIAsal(arahan: string): Promise<any | null> {
  const claude = env("ANTHROPIC_API_KEY");
  if (claude) {
    const model = env("ANTHROPIC_MODEL", "claude-haiku-5-5");
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": claude, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          model,
          max_tokens: 3000,
          temperature: 0.2,
          system: "Anda menjawab dengan satu objek JSON yang sah sahaja, tanpa teks lain.",
          messages: [{ role: "user", content: arahan }],
        }),
      });
      if (r.ok) {
        const j = await r.json();
        const g = jsonDari((j.content || []).map((c: any) => c.text || "").join(""));
        if (g) { console.log(`AI: Claude ${model} berjaya`); return g; }
        console.error("Claude: jawapan bukan JSON");
      } else console.error(`Claude ${model} ${r.status}:`, (await r.text()).slice(0, 300));
    } catch (e) { console.error("Claude gagal:", String(e)); }
  }
  const gemini = env("GEMINI_API_KEY");
  if (gemini) {
    for (const model of ["gemini-flash-latest", "gemini-flash-lite-latest"]) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${gemini}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({ contents: [{ parts: [{ text: arahan }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }),
        });
        if (!r.ok) { console.error(`Gemini ${model} ${r.status}:`, (await r.text()).slice(0, 300)); continue; }
        const j = await r.json();
        const g = jsonDari(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
        if (g) { console.log(`AI: Gemini ${model} berjaya`); return g; }
      } catch (e) { console.error(`Gemini ${model} gagal:`, String(e)); }
    }
  }
  return null;
}

// "11,990 kaki" / "11990 sqft" (keluasan, bukan ukuran) -> "11,990 kps"
export function unitTanah(v: any): any {
  if (typeof v !== "string") return v;
  const m = v.trim().match(/^([\d][\d,.]*)\s*(kaki(?:\s*persegi)?|sq\.?\s*ft|sqft|sf|kps)$/i);
  return m ? `${nombor(m[1]).toLocaleString("en-US")} kps` : v;
}

async function bacaDenganAI(t: string, asas: Hasil): Promise<Hasil> {
  const { pilihan } = await pilihanSedia();
  const sahkan = (h: Hasil): Hasil => {
    for (const k of ["jenis", "pegangan", "status_lot", "keadaan", "perabot"]) (h as any)[k] = selaras((h as any)[k], pilihan[k]);
    return h;
  };
  if (!t.trim() || (!env("ANTHROPIC_API_KEY") && !env("GEMINI_API_KEY"))) return sahkan(asas);
  const senarai = (k: string) => (pilihan[k]?.length ? pilihan[k].map((x) => `"${x}"`).join(" | ") : "teks bebas");
  const arahan = `Anda pembantu ejen hartanah Malaysia. Teks di bawah ialah listing yang diforward dari Telegram (mungkin Bahasa Inggeris, Melayu atau campuran). Tugas: 1. "penerangan_bm": terjemah SELURUH teks ke Bahasa Melayu standard yang ringkas dan profesional. Kekalkan susunan, baris, senarai bertitik (-) dan nama khas (nama taman, projek, jalan, LRT/MRT, AEON, lebuh raya). Jangan tambah maklumat baharu. Jangan masukkan nama ejen, telefon, REN atau agensi. 2. Ekstrak butiran. Guna null jika TIADA dalam teks. JANGAN teka. - jenis: ${senarai("jenis")} - taman: nama taman/projek SAHAJA (cth "Seasons Garden Residences"); kawasan: bandar/kawasan (cth "Wangsa Maju"); negeri - harga (nombor RM), bilik, bilik_air, keluasan_kps (nombor kaki persegi binaan) - keluasan_tanah: jika ukuran diberi guna format "22 × 75 kaki"; jika hanya keluasan diberi guna format "11,990 kps" (BUKAN "kaki") - pegangan: ${senarai("pegangan")} - status_lot (status bumiputera lot, BUKAN lot tepi/tengah): ${senarai("status_lot")} - arah: arah hadapan rumah, cth "Menghadap timur" atau "Menghadap taman" - keadaan: ${senarai("keadaan")} - perabot: ${senarai("perabot")} - yuran_penyelenggaraan: nombor RM sebulan - kemudahan: senarai (array) lokasi & kemudahan berhampiran dalam BM, satu item setiap baris, cth "AEON Rawang", "Lebuh Raya PLUS", "SK Bandar Tasik Puteri" - ringkasan: 2–3 ayat BM: rumah apa, di mana, harga, sesuai untuk siapa — HANYA berdasarkan fakta dalam teks - status: "dijual" atau "terjual" Jawab JSON sahaja dengan kunci: penerangan_bm, jenis, taman, kawasan, negeri, harga, bilik, bilik_air, keluasan_kps, keluasan_tanah, pegangan, status_lot, arah, keadaan, perabot, yuran_penyelenggaraan, kemudahan, ringkasan, status. Teks: ${t}`;
  const g = await panggilAI(arahan);
  if (g) {
    const hasil: any = { ...asas };
    const kosong = (v: any) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
    for (const k of ["jenis", "taman", "kawasan", "negeri", "harga", "bilik", "bilik_air", "keluasan_kps", "keluasan_tanah", "pegangan", "status_lot", "arah", "keadaan", "perabot", "yuran_penyelenggaraan", "ringkasan"]) {
      if (!kosong(g[k])) hasil[k] = g[k];
    }
    if (!kosong(g.kemudahan)) hasil.kemudahan = Array.isArray(g.kemudahan) ? g.kemudahan.join("\n") : String(g.kemudahan);
    if (typeof g.penerangan_bm === "string" && g.penerangan_bm.trim().length > 20) hasil.penerangan = g.penerangan_bm.trim();
    for (const k of ["harga", "bilik", "bilik_air", "keluasan_kps", "yuran_penyelenggaraan"]) {
      if (typeof hasil[k] === "string") hasil[k] = Number(hasil[k].replace(/[^\d.]/g, "")) || null;
    }
    hasil.status = g.status === "terjual" || asas.status === "terjual" ? "terjual" : "dijual";
    hasil.keluasan_tanah = unitTanah(hasil.keluasan_tanah);
    return sahkan(hasil as Hasil);
  }
  return sahkan(asas); // AI gagal -> guna hasil regex (tanpa terjemahan)
}

// ---------- Supabase REST (service role, hanya di pelayan) ----------

const SB_URL = env("SUPABASE_URL");
const SB_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const BUCKET = env("STORAGE_BUCKET", "listings");
const sbHead = () => ({ apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, "content-type": "application/json" });

async function sb(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { ...init, headers: { ...sbHead(), ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  const s = await r.text();
  return s ? JSON.parse(s) : null;
}

async function cariListing(chat: string, medan: string, nilai: string | number) {
  const rows = await sb(`listings?telegram_sumber_chat=eq.${encodeURIComponent(chat)}&${medan}=eq.${encodeURIComponent(String(nilai))}&select=id,gambar,penerangan,status,perlu_semak&limit=1`);
  return rows?.[0] ?? null;
}

// Listing dari chat yang sama, belum disemak, dicipta dalam tempoh cantum (lalai 10 minit)
async function listingTerkini(chat: string, minitLalai = 10) {
  const minit = Number(env("TEMPOH_CANTUM_MINIT", String(minitLalai))) || minitLalai;
  const sejak = Date.now() - minit * 60_000;
  const rows = await sb(`listings?telegram_sumber_chat=eq.${encodeURIComponent(chat)}&perlu_semak=eq.true&select=id,gambar,penerangan,telegram_media_group,telegram_mesej_id,created_at&order=created_at.desc&limit=5`);
  return (rows || []).filter((l: any) => new Date(l.created_at).getTime() >= sejak);
}

// Butiran tambahan yang boleh digugurkan jika jadual menolaknya (jenis data / had pilihan berbeza)
const MEDAN_TAMBAHAN = ["arah", "keadaan", "perabot", "status_lot", "kemudahan", "yuran_penyelenggaraan", "ringkasan", "keluasan_tanah", "status_cadangan"];

// Simpan listing; jika ditolak kerana satu medan tambahan, gugurkan medan itu dan cuba lagi
async function simpanSelamat(baris: Record<string, any>, idKemas?: number | string) {
  const data = { ...baris };
  for (let cubaan = 0; cubaan < 6; cubaan++) {
    try {
      if (idKemas !== undefined) return await sb(`listings?id=eq.${idKemas}`, { method: "PATCH", body: JSON.stringify(data) });
      return await sb("listings?select=id", { method: "POST", headers: { prefer: "return=representation" }, body: JSON.stringify(data) });
    } catch (e) {
      const msg = String(e);
      if (/23505|duplicate/i.test(msg) || !/Supabase 400/.test(msg)) throw e;
      const sasaran = MEDAN_TAMBAHAN.filter((k) => k in data);
      const disebut = sasaran.find((k) => new RegExp(`(^|[^a-z_])${k}([^a-z_]|$)|_${k}_`).test(msg));
      console.error(`Simpan ditolak (${msg.slice(0, 200)}) -> gugurkan ${disebut ?? "semua butiran tambahan"}`);
      if (disebut) {
        if (/not-null|23502/.test(msg)) data[disebut] = ""; else delete data[disebut];
      } else if (sasaran.length) {
        for (const k of sasaran) if (k !== "keluasan_tanah") delete data[k]; else data[k] = "";
      } else throw e;
    }
  }
  throw new Error("Simpan listing gagal selepas beberapa cubaan");
}

// Kunci channel asal post yang diforward (cth "listinganuarmukri" atau "c/1987654321")
function kunciAsal(post: any): string | null {
  const chat = post.forward_origin?.chat ?? post.forward_from_chat;
  if (!chat) return null;
  return chat.username ? String(chat.username).toLowerCase() : `c/${String(chat.id ?? "").replace(/^-100/, "")}`;
}

// Benar jika listing itu (berdasarkan pautan asal di listing_ejen_lain) datang dari channel yang sama dengan post ini.
// Tiada maklumat untuk dibanding -> anggap sama (tingkah laku lama).
async function asalSama(listingId: number | string, post: any): Promise<boolean> {
  const k = kunciAsal(post);
  if (!k) return true;
  try {
    const l = await lajurEjenLain();
    if (!l.listing_id || !l.pautan) return true;
    const rows = await sb(`${l.jadual}?${l.listing_id}=eq.${listingId}&select=${l.pautan}&limit=1`);
    const pautan = String(rows?.[0]?.[l.pautan] ?? "").toLowerCase();
    if (!pautan) return true;
    return pautan.includes(`t.me/${k}/`);
  } catch { return true; }
}

async function urutanTeratas() {
  const r = await sb("listings?select=urutan&order=urutan.asc.nullslast&limit=1");
  return typeof r?.[0]?.urutan === "number" ? r[0].urutan - 1 : 0;
}

// ---------- Telegram ----------

const TG = () => `https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}`;

async function simpanGambar(fileId: string, listingKey: string, urutan: number) {
  try {
    return [await muatNaikGambar(fileId, listingKey, urutan)];
  } catch (e) {
    console.error("Gambar dilangkau:", String(e)); // listing tetap disimpan tanpa gambar ini
    return [];
  }
}

async function muatNaikGambar(fileId: string, listingKey: string, urutan: number) {
  const f = await (await fetch(`${TG()}/getFile?file_id=${fileId}`)).json();
  if (!f.ok) throw new Error("getFile gagal: " + JSON.stringify(f));
  const fail = await fetch(`https://api.telegram.org/file/bot${env("TELEGRAM_BOT_TOKEN")}/${f.result.file_path}`);
  const bait = new Uint8Array(await fail.arrayBuffer());
  const ext = (f.result.file_path.split(".").pop() || "jpg").toLowerCase();
  const path = `telegram/${listingKey}/${Date.now()}-${urutan}.${ext}`;
  const up = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, "content-type": ext === "png" ? "image/png" : "image/jpeg", "x-upsert": "true" },
    body: bait,
  });
  if (!up.ok) throw new Error(`Muat naik gambar gagal ${up.status}: ${await up.text()}`);
  return { path, url: `${SB_URL}/storage/v1/object/public/${BUCKET}/${path}`, kapsyen: "" };
}

export function slugDari(h: Hasil, id: number | string) {
  const asas = [h.jenis, h.taman, h.kawasan].filter(Boolean).join(" ") || "hartanah";
  return (asas.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60) + `-tg${id}`);
}

// ---------- Buang maklumat ejen/agensi lain (post yang diforward) ----------
// Dikekalkan: apa-apa yang menyebut Zack Ahmad / Zakaria / Legacy Realty / zackahmad.my
const MILIK_ZACK = /zack|zakaria|legacy\s*realty|legacyrealty|zackahmad/i;
const TELEFON = /(?<![\d,.])(?:\+?6?0)\d{1,2}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/;
const REN = /\b(?:REN|REA|PEA|VE|E)\s*[:.\-#(]?\s*(?:\(\d\)\s*)?\d{3,6}\b|\b(?:REN|REA|PEA)\s*(?:no|num|number)?\b|lembaga\s*penilai|\bBOVAEA\b/i;
const AGENSI = /\b(realty|realtors?|properties|property\s*(consultants?|agency|services|group)|real\s*estate|estate\s*agents?|sdn\.?\s*bhd|bhd\b|agency|ejensi|negotiator|perunding\s*hartanah|property\s*(agent|advisor|consultant)|ejen\s*hartanah|registered\s*estate|iqi|era\s*malaysia|reapfield|propnex|gather\s*properties|maxxan|mgn\b)/i;
const PAUTAN = /https?:\/\/\S+|www\.\S+|\b[\w.-]+\.(?:com|my|net|org|co)(?:\.my)?\b\S*|t\.me\/\S+|wa\.me\/\S+|[\w.+-]+@[\w-]+\.[\w.]+/i;
const PAUTAN_SEMUA = /https?:\/\/[^\s)\]>]+|www\.[^\s)\]>]+|(?:t|wa)\.me\/[^\s)\]>]+|[\w.+-]+@[\w-]+\.[\w.]+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|my|net|org|co|io|app|link|ly|gl|page|be)(?:\.my)?\b(?:\/[^\s)\]>]*)?/;
const HUBUNGI = /^\W*(contact|call|whats\s*app|wasap|whatsapp|hubungi|untuk\s*(viewing|tanya|maklumat)|for\s*(viewing|enquir|more\s*info|details)|interested|berminat|pic\b|ejen\b|agent\b|tel\b|hp\b|phone\b|telefon\b|sila\s*hubungi|dm\b|pm\b|regards|terima\s*kasih)/i;

function barisKotor(b: string): boolean {
  if (MILIK_ZACK.test(b)) return false;
  // Baris yang HANYA pautan dikira kotor (sebagai penanda blok hubungan); pautan dalam ayat dibuang kemudian
  const tanpaPautan = b.replace(new RegExp(PAUTAN_SEMUA.source, "gi"), "").replace(/[^\p{L}\p{N}]/gu, "");
  return TELEFON.test(b) || REN.test(b) || AGENSI.test(b) || (PAUTAN.test(b) && !tanpaPautan) || HUBUNGI.test(b) || /(^|\s)@\w{3,}/.test(b);
}

// Baris pendek tanpa ciri butiran listing (cth "MUHD SALWANI", "Senior Negotiator") di sebelah baris kotor = tandatangan ejen
function barisNama(b: string): boolean {
  const t = b.trim();
  if (!t || MILIK_ZACK.test(t)) return false;
  // Baris ciri hartanah pendek ("Freehold | Bumi Lot", "Rumah bawah") bukan tandatangan ejen
  if (/freehold|leasehold|bumi|\blot\b|bilik|rumah|tandas|sqft|kps|facing|menghadap|reno|furnish|perabot|pegangan|pajakan|tingkat|storey|reserve|title|geran/i.test(t)) return false;
  if (/^[-•*·▪️✅➡️👉]/u.test(t) || /[:：]/.test(t) || /\d/.test(t) || /^[=\-_*~.]+$/.test(t)) return false;
  return t.split(/\s+/).length <= 5 && t.length <= 40;
}

export function bersihPenerangan(t: string) {
  return pecahTeks(t).teks;
}

// Asingkan teks listing kepada: teks bersih (penerangan) + baris maklumat ejen yang dibuang
export function pecahTeks(t: string): { teks: string; dibuang: string[] } {
  const baris = t.replace(/#\w+/g, "").split("\n");
  const buang = baris.map(barisKotor);
  // Kembangkan ke baris nama/jawatan bersebelahan (sehingga 2 baris ke atas/bawah), berulang
  for (let ulang = 0; ulang < 3; ulang++) {
    for (let i = 0; i < baris.length; i++) {
      if (buang[i] || !barisNama(baris[i])) continue;
      const jiran = [i - 2, i - 1, i + 1, i + 2].filter((j) => j >= 0 && j < baris.length);
      if (jiran.some((j) => buang[j] && (Math.abs(j - i) === 1 || !baris[(i + j) / 2 | 0].trim() || buang[(i + j) / 2 | 0]))) buang[i] = true;
    }
  }
  const dibuang = baris.filter((b, i) => buang[i] && b.trim()).map((b) => b.trim());
  // pautan dalam baris yang dikekalkan juga disimpan dalam nota (kecuali milik Zack)
  baris.forEach((b, i) => { if (!buang[i]) for (const u of b.match(new RegExp(PAUTAN_SEMUA.source, "gi")) || []) if (!MILIK_ZACK.test(u) && !dibuang.includes(u)) dibuang.push(u); });
  // sisa dalam baris yang dikekalkan (telefon/pautan di tengah ayat) juga disimpan untuk rujukan
  baris.forEach((b, i) => {
    if (buang[i]) return;
    for (const m of b.match(new RegExp(TELEFON.source, "g")) || []) dibuang.push(m.trim());
  });
  const teks = baris
    .filter((_, i) => !buang[i])
    .join("\n")
    // sisa dalam baris yang dikekalkan
    // no. telefon dibuang kecuali dalam baris milik Zack
    .split("\n").map((b) => (MILIK_ZACK.test(b) ? b : b.replace(new RegExp(TELEFON.source, "g"), ""))).join("\n")
    // SEMUA pautan dibuang dari penerangan (termasuk www., domain .com/.my, t.me, wa.me, bit.ly, e-mel).
    // Jika baris tinggal label pendek (cth "Picture:", "Lihat lagi di", "Virtual tour") -> buang baris itu.
    .split("\n").map((b) => {
      const re = new RegExp(PAUTAN_SEMUA.source, "gi");
      // pautan milik Zack (zackahmad.my, legacyrealty, dll.) dikekalkan
      if (!(b.match(re) || []).some((u) => !MILIK_ZACK.test(u))) return b;
      const baki = b.replace(re, (u) => (MILIK_ZACK.test(u) ? u : "")).replace(/\(\s*[^)\p{L}\p{N}]*\)|\(\s*(video|gambar|picture|photo|link)\s*:?\s*\)/giu, "").replace(/\s{2,}/g, " ").replace(/[\s:;,\-–|/]+$/, "").trimEnd();
      if (!baki.replace(/[^\p{L}\p{N}]/gu, "")) return null;
      // label pendek tanpa nombor & bukan item senarai (cth "Lihat lagi di", "Virtual tour") -> buang
      const pendek = baki.replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).length <= 4;
      return pendek && !/\d/.test(baki) && !/^\s*[-•*·▪]/u.test(baki) && !MILIK_ZACK.test(baki) ? null : baki.replace(/^\s*\|\s*|\s*\|\s*$/g, "").replace(/\s*\|\s*\|\s*/g, " | ");
    }).filter((b) => b !== null).join("\n")
    .replace(/(^|\s)@\w{3,}/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/(\n\s*[=\-_*~.]{3,}\s*)+$/g, "") // garisan pemisah di hujung
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { teks, dibuang };
}

// ---------- Butiran co-broke (ejen asal) ----------

const BUKAN_NAMA = /\bsms\b|\bcall\b|picture|gambar|viewing|perunding|negotiator|consultant|agent|ejen|realty|properties|sdn|bhd|hartanah|property|regards|terima\s*kasih|contact|hubungi|interested|berminat|call|whatsapp|exclusive|listing/i;

// Pautan ke post asal: channel awam -> t.me/nama/123; channel private -> t.me/c/123456/123 (ahli sahaja)
export function pautanAsal(post: any): string | null {
  const o = post.forward_origin;
  const chat = o?.chat ?? post.forward_from_chat;
  const id = o?.message_id ?? post.forward_from_message_id;
  if (!chat || !id) return null;
  if (chat.username) return `https://t.me/${chat.username}/${id}`;
  const c = String(chat.id ?? "").replace(/^-100/, "");
  return c ? `https://t.me/c/${c}/${id}` : null;
}

export function butiranEjen(post: any, dibuang: string[]) {
  const o = post.forward_origin;
  const namaAsal = o?.chat?.title ?? post.forward_from_chat?.title
    ?? [o?.sender_user?.first_name, o?.sender_user?.last_name].filter(Boolean).join(" ") ?? null;
  const namaPengirim = namaAsal || o?.sender_user_name || post.forward_sender_name || null;
  // Forward dari akaun/channel Zack sendiri -> bukan ejen lain
  const sumberNama = namaPengirim && !MILIK_ZACK.test(namaPengirim) ? namaPengirim : null;
  const telefon = dibuang.map((b) => b.match(TELEFON)?.[0]).find(Boolean)?.replace(/\s+/g, " ").trim() ?? null;
  const ren = dibuang.map((b) => b.match(/\b(?:REN|REA|PEA)\s*[:.\-#]?\s*\d{3,6}\b/i)?.[0]).find(Boolean) ?? null;
  // "ANUAR (REN59100)" / "Ahmad Ali REN 12345" -> nama sebelum REN
  let nama = dibuang.map((b) => b.match(/^\W*([A-Za-z@'.]+(?:\s+[A-Za-z@'.]+){0,4})\s*[(\[,-]?\s*(?:REN|REA|PEA)(?=\s*[:#.\-]?\s*\d|\b)/i)?.[1]).find((n) => n && !BUKAN_NAMA.test(n)) ?? null;
  if (!nama) nama = dibuang.find((b) => barisNama(b) && !BUKAN_NAMA.test(b)) ?? null;
  if (!nama) {
    // "Call Ahmad 012-..." / "PIC: Ahmad" -> ambil perkataan selepas kata kunci
    const m = dibuang.join("\n").match(/(?:[Cc]all|CALL|[Cc]ontact|CONTACT|[Ww]hats\s*[Aa]pp|[Ww][Aa]\b|[Hh]ubungi|HUBUNGI|PIC|[Pp]ic|[Ee]jen|[Aa]gent)\s*[:\-/]?\s*(?:\/\s*[Ww]hats\s*[Aa]pp\s*:?\s*)?([A-Z][A-Za-z@'.]+(?:\s+[A-Z][A-Za-z@'.]+){0,3})/);
    if (m && !BUKAN_NAMA.test(m[1])) nama = m[1];
  }
  if (!nama && o?.author_signature) nama = o.author_signature;
  if (!nama && sumberNama) nama = sumberNama;
  const pautan = pautanAsal(post) ?? dibuang.map((b) => b.match(/https?:\/\/\S+|www\.\S+/i)?.[0]).find(Boolean) ?? null;
  const nota = [
    sumberNama ? `Sumber Telegram: ${sumberNama}` : null,
    dibuang.length ? `Maklumat ejen asal:\n${dibuang.join("\n")}` : null,
  ].filter(Boolean).join("\n\n") || null;
  return {
    cobroke: !!(dibuang.length || pautanAsal(post) || sumberNama),
    nama: nama ? (ren && !nama.includes(ren) ? `${nama} (${ren})` : nama) : null,
    telefon, pautan, nota,
  };
}

// Nama lajur co-broke di jadual dikesan automatik dari skema (OpenAPI) Supabase.
// Boleh ditetapkan manual dengan secret LAJUR_COBROKE, cth {"cobroke":"co_broke","nama":"ejen_nama",...}
let peta: Record<string, string> | null = null;
let jsonCobroke: { lajur: string; kunci: Record<string, string> } | null = null;

async function lajurCobroke(): Promise<Record<string, string>> {
  if (peta) return peta;
  const manual = env("LAJUR_COBROKE");
  if (manual) { try { return (peta = JSON.parse(manual)); } catch { /* abai */ } }
  peta = {};
  // Nama lajur dari baris sebenar (paling tepat), kemudian dari skema OpenAPI
  const contoh: Record<string, any> = {};
  try {
    const rows = await sb("listings?select=*&order=updated_at.desc&limit=50");
    for (const r of rows || []) for (const [k, v] of Object.entries(r)) if (contoh[k] === undefined || (v !== null && v !== "" && v !== false)) contoh[k] = v;
  } catch (e) { console.error("Gagal baca baris contoh:", String(e)); }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/`, { headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, accept: "application/openapi+json" } });
    for (const k of Object.keys((await r.json())?.definitions?.listings?.properties ?? {})) if (!(k in contoh)) contoh[k] = null;
  } catch { /* abai */ }
  const kunci = Object.keys(contoh);
  console.log("lajur jadual listings:", kunci.join(", "));
  const cari = (re: RegExp, tolak?: RegExp) => kunci.find((k) => re.test(k) && !(tolak && tolak.test(k)));
  const BROKE = /co_?broke|cobroke|ejen_lain|dari_ejen|ejen_asal|rakan_ejen|broker/i;

  // Gaya 1: satu lajur jsonb, cth cobroke = {nama, telefon, pautan, nota}
  const lajurJson = kunci.find((k) => BROKE.test(k) && contoh[k] && typeof contoh[k] === "object" && !Array.isArray(contoh[k]));
  if (lajurJson) {
    const sub = Object.keys(contoh[lajurJson]);
    const subCari = (re: RegExp, lalai: string) => sub.find((k) => re.test(k)) ?? lalai;
    jsonCobroke = {
      lajur: lajurJson,
      kunci: {
        aktif: subCari(/aktif|enabled|ya|is_|co_?broke/i, "aktif"),
        nama: subCari(/nama|name/i, "nama"),
        telefon: subCari(/tel|phone|hp|fon/i, "telefon"),
        pautan: subCari(/pautan|link|url/i, "pautan"),
        nota: subCari(/nota|note/i, "nota"),
      },
    };
  }

  // Gaya 2: lajur berasingan
  const p: Record<string, string | undefined> = {
    cobroke: lajurJson ? undefined : cari(BROKE, /nama|name|tel|phone|hp|pautan|link|url|nota|note/i),
    nama: cari(/(nama|name).*(ejen|agent|broke)|(ejen|agent|broke).*(nama|name)/i),
    telefon: cari(/(tel|phone|hp|fon).*(ejen|agent|broke)|(ejen|agent|broke).*(tel|phone|hp|fon)/i),
    pautan: cari(/pautan|link|url_asal|asal_url|sumber_url|listing_url|(broke|ejen).*url|url.*(broke|ejen)/i, /gambar|image|photo/i),
    nota: cari(/(nota|note).*(broke|ejen|agent|co)|(broke|ejen|agent|co_).*(nota|note)/i, /zack/i),
  };
  for (const [k, v] of Object.entries(p)) if (v) peta[k] = v;
  console.log("lajur co-broke:", JSON.stringify({ ...peta, ...(jsonCobroke ? { json: jsonCobroke } : {}) }));
  return peta;
}

// ---------- Jadual listing_ejen_lain (butiran co-broke peribadi, admin sahaja) ----------
let ejenLain: Record<string, string> | null = null;

async function lajurEjenLain(): Promise<Record<string, string>> {
  if (ejenLain) return ejenLain;
  const manual = env("LAJUR_EJEN_LAIN"); // cth {"jadual":"listing_ejen_lain","listing_id":"listing_id","nama":"nama_ejen",...}
  if (manual) { try { return (ejenLain = JSON.parse(manual)); } catch { /* abai */ } }
  const jadual = env("JADUAL_EJEN_LAIN", "listing_ejen_lain");
  const kunci = new Set<string>();
  try { for (const r of (await sb(`${jadual}?select=*&limit=20`)) || []) Object.keys(r).forEach((k) => kunci.add(k)); }
  catch (e) { console.error(`Gagal baca ${jadual}:`, String(e)); }
  try {
    const r = await fetch(`${SB_URL}/rest/v1/`, { headers: { apikey: SB_KEY, authorization: `Bearer ${SB_KEY}`, accept: "application/openapi+json" } });
    Object.keys((await r.json())?.definitions?.[jadual]?.properties ?? {}).forEach((k) => kunci.add(k));
  } catch { /* abai */ }
  const senarai = [...kunci];
  const cari = (re: RegExp, tolak?: RegExp) => senarai.find((k) => re.test(k) && !(tolak && tolak.test(k)));
  ejenLain = { jadual };
  const p: Record<string, string | undefined> = {
    listing_id: cari(/^listing_?id$|^id_?listing$|^listing$|listings?_id/i),
    nama: cari(/nama|name/i),
    telefon: cari(/tel|phone|hp|fon|no_?ejen/i),
    pautan: cari(/pautan|link|url/i),
    nota: cari(/nota|note|catatan/i),
  };
  for (const [k, v] of Object.entries(p)) if (v) ejenLain[k] = v;
  console.log(`lajur ${jadual}: [${senarai.join(", ")}] -> ${JSON.stringify(ejenLain)}`);
  return ejenLain;
}

// Tulis/kemas kini baris co-broke untuk listing ini (satu baris setiap listing)
async function simpanEjenLain(listingId: number | string, post: any, teks: string) {
  const e = butiranEjen(post, pecahTeks(teks).dibuang);
  if (!e.cobroke) return;
  try {
    const l = await lajurEjenLain();
    if (!l.listing_id) { console.error("listing_ejen_lain: lajur ID listing tidak dijumpai"); return; }
    const baris: Record<string, any> = { [l.listing_id]: listingId };
    if (l.nama && e.nama) baris[l.nama] = e.nama;
    if (l.telefon && e.telefon) baris[l.telefon] = e.telefon;
    if (l.pautan && e.pautan) baris[l.pautan] = e.pautan;
    if (l.nota && e.nota) baris[l.nota] = e.nota;
    const ada = await sb(`${l.jadual}?${l.listing_id}=eq.${listingId}&select=${l.listing_id}&limit=1`);
    if (ada?.length) await sb(`${l.jadual}?${l.listing_id}=eq.${listingId}`, { method: "PATCH", body: JSON.stringify(baris) });
    else await sb(l.jadual, { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify(baris) });
  } catch (err) {
    console.error("Gagal simpan listing_ejen_lain (listing tetap disimpan):", String(err));
  }
}

// Tambah satu baris pada nota co-broke (listing_ejen_lain) – untuk kapsyen gambar yang bukan butiran listing
async function tambahNotaEjenLain(listingId: number | string, baris: string) {
  try {
    const l = await lajurEjenLain();
    if (!l.listing_id || !l.nota) return;
    const ada = await sb(`${l.jadual}?${l.listing_id}=eq.${listingId}&select=${l.nota}&limit=1`);
    const lama = String(ada?.[0]?.[l.nota] ?? "");
    if (lama.includes(baris)) return;
    const nota = lama ? `${lama}\n\n${baris}` : baris;
    if (ada?.length) await sb(`${l.jadual}?${l.listing_id}=eq.${listingId}`, { method: "PATCH", body: JSON.stringify({ [l.nota]: nota }) });
    else await sb(l.jadual, { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ [l.listing_id]: listingId, [l.nota]: nota }) });
  } catch (e) { console.error("Gagal tambah nota listing_ejen_lain:", String(e)); }
}

// Kapsyen gambar yang pendek dan tiada butiran listing (harga, bilik, saiz, jenis, pegangan, tanah)
// = nota gambar, bukan listing baharu. Dibaca tanpa AI supaya keputusan tetap.
export const HAD_KAPSYEN_NOTA = 150;
export function kapsyenGambarSahaja(teks: string): boolean {
  const t = String(teks || "").trim();
  if (!t || t.length >= HAD_KAPSYEN_NOTA) return false;
  if (/#?terjual\b|\bsold\b/i.test(t)) return false;
  const h = bacaKapsyen(bersihPenerangan(t) || t);
  return !(h.harga || h.bilik || h.bilik_air || h.keluasan_kps || h.keluasan_tanah || h.jenis || h.pegangan || h.status_lot);
}

async function medanCobroke(post: any, teks: string) {
  // Butiran co-broke disimpan dalam jadual peribadi listing_ejen_lain sahaja (simpanEjenLain).
  // Pengesan lajur automatik dalam `listings` tersalah pilih fb_pautan / threads_pautan sebagai "pautan",
  // jadi hanya guna jika lajur ditetapkan manual melalui secret LAJUR_COBROKE.
  if (!env("LAJUR_COBROKE")) return {};
  const e = butiranEjen(post, pecahTeks(teks).dibuang);
  if (!e.cobroke) return {};
  const l = await lajurCobroke();
  const o: Record<string, any> = {};
  if (jsonCobroke) {
    const k = jsonCobroke.kunci;
    o[jsonCobroke.lajur] = { [k.aktif]: true, [k.nama]: e.nama ?? "", [k.telefon]: e.telefon ?? "", [k.pautan]: e.pautan ?? "", [k.nota]: e.nota ?? "" };
  }
  if (l.cobroke) o[l.cobroke] = true;
  if (l.nama && e.nama) o[l.nama] = e.nama;
  if (l.telefon && e.telefon) o[l.telefon] = e.telefon;
  if (l.pautan && e.pautan) o[l.pautan] = e.pautan;
  if (l.nota && e.nota) o[l.nota] = e.nota;
  return o;
}

// Buang teks bergaris (strikethrough), cth harga lama "~~RM450k NETT~~ RM439k" -> "RM439k"
export function buangCoret(t: string, entiti: any[] | undefined): string {
  const coret = (entiti || []).filter((e) => e?.type === "strikethrough").sort((a, b) => b.offset - a.offset);
  for (const e of coret) t = t.slice(0, e.offset) + t.slice(e.offset + e.length); // offset Telegram = unit UTF-16, sama seperti JS
  return t.replace(/[ \t]{2,}/g, " ");
}

// Mesej "rich" Telegram (Bot API 10.x): teks berada dalam post.rich_message (blok: perenggan, tajuk, senarai, jadual),
// bukan post.text. Pembaca generik: kumpul semua medan teks, satu baris setiap blok, item senarai diberi "- ",
// teks bergaris (strikethrough) dibuang.
const KUNCI_BARIS = /^(blocks|items|rows|cells|lines|elements|children|list|paragraphs)$/i;
const KUNCI_ABAI = /^(type|url|media|file_id|file_unique_id|photo|video|document|audio|thumbnail|width|height|duration|mime_type|file_size|language|anchor|name|id|is_rtl|ordered|start)$/i;
export function teksRich(v: any, kunci = ""): string {
  if (v == null) return "";
  if (typeof v === "string") return /^(text|plain|value|content|caption)$/i.test(kunci) ? v : "";
  if (typeof v === "number" || typeof v === "boolean") return "";
  if (Array.isArray(v)) return v.map((x) => teksRich(x, kunci)).filter((x) => x !== "").join(KUNCI_BARIS.test(kunci) ? "\n" : "");
  const jenis = String(v.type ?? "");
  if (/strike/i.test(jenis)) return "";
  let out = "";
  for (const [k, x] of Object.entries(v)) {
    if (KUNCI_ABAI.test(k)) continue;
    const t = teksRich(x, k);
    if (!t) continue;
    out += out && (KUNCI_BARIS.test(k) || /block|paragraph|heading|title|item|quote|row/i.test(jenis)) && !out.endsWith("\n") ? "\n" + t : t;
  }
  if (/list_?item|^item$/i.test(jenis) && out.trim()) out = "- " + out.trim();
  return /block|paragraph|heading|title|item|quote|row|preformatted|divider/i.test(jenis) && out ? out + "\n" : out;
}

// Ringkasan struktur (jenis sahaja, tanpa isi) untuk log
function bentukRich(v: any, d = 0): string {
  if (d > 4 || v == null || typeof v !== "object") return "";
  if (Array.isArray(v)) return `[${v.slice(0, 4).map((x) => bentukRich(x, d + 1)).join(",")}${v.length > 4 ? ",…" : ""}]`;
  return `{${Object.keys(v).map((k) => (typeof v[k] === "object" && v[k] ? `${k}:${bentukRich(v[k], d + 1)}` : k === "type" ? `type=${v[k]}` : k)).join(" ")}}`;
}

export function biasakan(t: string): string {
  return t
    .replace(/(?:[^\n]\u0336)+/gu, "") // teks dicoret guna aksara Unicode (R̶M̶4̶5̶0̶k̶) -> buang
    .normalize("NFKC");
}

export async function prosesPost(post: any, edit: boolean) {
  const chat = String(post.chat?.id);
  const sumber = env("TELEGRAM_SUMBER_CHAT_ID").split(",").map((s: string) => s.trim()).filter(Boolean);
  if (chat === String(env("TELEGRAM_CHAT_ID")) || !sumber.includes(chat)) return `chat ${chat} bukan sumber`;
  // NFKC: huruf "fancy" Unicode (𝐒𝐢𝐧𝐠𝐥𝐞, 𝖱𝖬𝟦𝟥𝟫𝗄, ｆｕｌｌｗｉｄｔｈ) -> huruf/nombor biasa supaya harga, bilik dll. boleh dibaca
  const asas = post.caption ?? post.text ?? "";
  const rich = !asas && post.rich_message ? teksRich(post.rich_message).replace(/\n{3,}/g, "\n\n").trim() : "";
  if (post.rich_message) console.log(`mesej ${post.message_id}: rich_message ${bentukRich(post.rich_message).slice(0, 600)} -> ${rich.length} aksara`);
  const teks: string = biasakan(rich || buangCoret(asas, post.caption_entities ?? post.entities));
  if (/#abaikan/i.test(teks)) return "abaikan";

  const foto = post.photo?.length ? post.photo[post.photo.length - 1] : null; // saiz terbesar
  const album: string | null = post.media_group_id ?? null;
  const msgId: number = post.message_id;

  // Edit post: kemas kini hanya jika listing masih draf & belum disemak Zack
  if (edit) {
    const ada = await cariListing(chat, "telegram_mesej_id", msgId);
    if (!ada || !ada.perlu_semak) return "edit diabaikan";
    await simpanSelamat({ ...tanpaNull(await medanKemasKini(teks)), ...(await medanCobroke(post, teks)) }, ada.id);
    await simpanEjenLain(ada.id, post, teks);
    return "edit dikemas kini";
  }

  // Album: gambar ke-2, ke-3... (biasanya tanpa kapsyen) -> cantum ke listing yang sama
  if (album) {
    const ada = await cariListing(chat, "telegram_media_group", album);
    if (ada) {
      const gambar = Array.isArray(ada.gambar) ? ada.gambar : [];
      if (foto) gambar.push(...(await simpanGambar(foto.file_id, `${chat.replace("-", "")}-a${album}`, msgId)));
      const kemas: any = { gambar };
      if (teks && !ada.penerangan && ada.perlu_semak) Object.assign(kemas, await medanKemasKini(teks), await medanCobroke(post, teks));
      await simpanSelamat(kemas, ada.id);
      if (teks && ada.perlu_semak && !ada.penerangan) await simpanEjenLain(ada.id, post, teks);
      return "album: gambar ditambah";
    }
  }

  const h = await medanDariTeks(teks);
  const adaTeks = teks.trim().length > 0;
  // Teks tanpa harga tetap dikira listing jika ada butiran hartanah (bilik, kps, jenis, pegangan)
  const nampakListing = !!(h.harga || h.bilik || h.keluasan_kps || h.jenis || h.pegangan)
    || (teks.trim().length >= 80 && TELEFON.test(teks)) // co-broke tanpa pautan / format luar biasa
    || (!!(post.forward_origin || post.forward_date) && teks.trim().length >= 150); // teks panjang yang diforward = listing (draf, Zack semak)
  if (!foto && !nampakListing) {
    const ent = (post.caption_entities ?? post.entities ?? []).map((e: any) => `${e.type}@${e.offset}+${e.length}`).join(",");
    const mentah = String(post.caption ?? post.text ?? "");
    return `bukan listing [kunci=${Object.keys(post).join(",")}; asal=${post.forward_origin?.type ?? "-"}; pjg_mentah=${mentah.length}; pjg_proses=${teks.length}; entiti=${ent.slice(0, 200)}; harga=${h.harga}; jenis=${h.jenis}; bilik=${h.bilik}]`;
  }
  if (await cariListing(chat, "telegram_mesej_id", msgId)) return "sudah ada";

  // Cantum: detail (teks) dan gambar sering dihantar sebagai mesej berasingan.
  // Gambar dengan kapsyen pendek yang bukan listing (cth "Photos from Owner. Will update better photos later.")
  // dilayan seperti gambar tanpa kapsyen (17 Dis 2026: #159/#160 terasing).
  const kapsyenNota = foto && adaTeks && kapsyenGambarSahaja(teks);
  if (foto && (!adaTeks || kapsyenNota)) {
    // Gambar tanpa kapsyen (termasuk album ke-2, ke-3 dari post yang sama) -> lekat pada listing terbaru:
    // listing ber-teks dalam 10 minit, atau listing gambar sahaja dalam 3 minit.
    const terkini = (await listingTerkini(chat))[0];
    const had = terkini && (terkini.penerangan || "").trim() ? 10 : 3;
    let sasaran = terkini && Date.now() - new Date(terkini.created_at).getTime() <= had * 60_000 ? terkini : null;
    // Gambar diforward dari channel ejen lain -> hanya cantum jika teks listing itu dari channel yang sama
    if (sasaran && !(await asalSama(sasaran.id, post))) {
      console.log(`gambar mesej ${msgId}: channel asal berbeza dengan listing ${sasaran.id}, cipta listing baharu`);
      sasaran = null;
    }
    if (sasaran) {
      const baru = await simpanGambar(foto.file_id, `${chat.replace("-", "")}-m${sasaran.telegram_mesej_id}`, msgId);
      const gambar = [...(sasaran.gambar || []), ...baru];
      // Album baharu: catat ID-nya supaya gambar seterusnya dalam album ini ikut ke listing yang sama
      await sb(`listings?id=eq.${sasaran.id}`, { method: "PATCH", body: JSON.stringify({ gambar, ...(album ? { telegram_media_group: album } : {}) }) });
      if (kapsyenNota) await tambahNotaEjenLain(sasaran.id, `Kapsyen gambar: ${teks.trim()}`);
      return kapsyenNota ? "gambar berkapsyen dicantum ke listing terbaru" : "gambar dicantum ke listing terbaru";
    }
  }
  if (!foto && adaTeks && env("CANTUM_TEKS_SELEPAS_GAMBAR") === "1") {
    // (DIMATIKAN secara lalai) Teks selepas gambar -> isi listing gambar terbaru yang belum ada butiran.
    // Aliran Zack: detail dahulu, kemudian gambar. Jika teks gagal diproses, gambarnya jadi draf
    // "gambar sahaja" sendiri dan tidak lagi dilekat pada teks listing seterusnya.
    // Tempoh lebih pendek (3 minit) supaya teks tidak tersalah lekat pada gambar post lain
    const sasaran = (await listingTerkini(chat, 3)).find((l: any) => (l.gambar || []).length && !(l.penerangan || "").trim());
    if (sasaran) {
      await simpanSelamat({ ...tanpaNull(await medanKemasKini(teks)), slug: slugDari(h, `${chat.slice(-4)}${sasaran.telegram_mesej_id}`), ...(await medanCobroke(post, teks)) }, sasaran.id);
      await simpanEjenLain(sasaran.id, post, teks);
      if (h.taman) latar(isiKemudahan(sasaran.id, h.taman, h.kawasan || "", h.negeri || ""));
      return "teks dicantum ke listing gambar";
    }
  }

  const kunci = `${chat.replace("-", "")}-${album ? `a${album}` : `m${msgId}`}`;
  const gambar = foto ? await simpanGambar(foto.file_id, kunci, msgId) : [];
  const { status: statusAsal, ...medan } = h;

  const baris = {
    ...medan,

    slug: slugDari(h, `${chat.slice(-4)}${msgId}`),
    status: "draf", // sentiasa draf: Zack semak & terbitkan di admin.html
    penerangan: medan.penerangan || null,
    usp: cadangUSP(medan), // cadangan USP pangkal tajuk – Zack semak/ubah di admin.html
    ...(await medanCobroke(post, teks)), // nama/telefon/pautan ejen asal -> bahagian co-broke (peribadi, admin sahaja)
    gambar,
    urutan: await urutanTeratas(), // terbaru di atas senarai admin
    sumber: "telegram",
    perlu_semak: true,
    status_cadangan: statusAsal, // "dijual" atau "terjual"
    telegram_sumber_chat: chat,
    telegram_mesej_id: msgId,
    telegram_media_group: album,
    hantar_telegram: true, // dihantar ke channel listing Zack bila diterbitkan
  };

  try {
    const dicipta = await simpanSelamat(tanpaNull(baris));
    if (dicipta?.[0]?.id && adaTeks) await simpanEjenLain(dicipta[0].id, post, teks);
    if (dicipta?.[0]?.id && adaTeks && medan.taman) latar(isiKemudahan(dicipta[0].id, medan.taman, medan.kawasan || "", medan.negeri || ""));
  } catch (e) {
    // Dua gambar album tiba serentak -> indeks unik menolak satu; cantum gambar ke listing pertama
    if (album && /23505|duplicate/i.test(String(e))) {
      const ada = await cariListing(chat, "telegram_media_group", album);
      if (ada) {
        await sb(`listings?id=eq.${ada.id}`, { method: "PATCH", body: JSON.stringify({ gambar: [...(ada.gambar || []), ...gambar] }) });
        return "album: dicantum";
      }
    }
    throw e;
  }
  return "listing draf dicipta";
}

export const medanUji = (t: string) => medanDariTeks(t);
// ---------- USP (Unique Selling Point) – pangkal tajuk listing (Zack, 17 Dis 2026) ----------
// Istilah Inggeris yang pembeli biasa guna walaupun teks asal Bahasa Melayu (cth "tak menghadap rumah lain" -> FACING OPEN).
// Maks 2 USP ikut keutamaan; hanya dari data listing (tiada rekaan). SALINAN dalam admin.html (cadangUSP) – ubah kedua-duanya.
const USP_PERATURAN: [string, (t: string, l: Record<string, any>) => boolean][] = [
  ["FACING OPEN", (t, l) => /facing\s*open|open\s*view|menghadap\s+(kawasan\s+|ruang\s+)?(terbuka|lapang|taman|padang|tasik|hutan|bukit|rizab|sungai|playground)|(tak|tidak|x)\s*(menghadap|hadap|berhadapan)\s+(dengan\s+)?rumah|tiada\s+rumah\s+(di\s+)?(depan|hadapan)|depan\s+(padang|taman|tasik|kawasan\s+lapang)/i.test(t + " " + (l.arah || ""))],
  ["FACING POOL", (t) => /facing\s*(the\s+)?pool|pool\s*view|menghadap\s+(kolam(\s+renang)?|swimming\s*pool|pool)/i.test(t)],
  ["ENDLOT", (t) => /end\s*-?\s*lot|unit\s+tepi|lot\s+tepi|rumah\s+tepi|hujung\s+lot/i.test(t)],
  ["CORNER LOT", (t) => /corner\s*(lot|unit)?|lot\s+sudut|unit\s+sudut/i.test(t)],
  ["RENOVATED", (t, l) => l.keadaan === "Diubah suai penuh" || /fully\s+renovated|full\s+renovat|siap\s+renovat|renovated|diubah\s+suai\s+penuh/i.test(t)],
  ["EXTENDED", (t) => /\bextend(ed)?\b|extension|diperluas(kan)?|sudah\s+(di)?sambung|dapur\s+(di)?sambung|sambung\s+(dapur|belakang)|full\s+extend/i.test(t)],
  ["BELOW MARKET", (t) => /below\s+(market|value)|\bbmv\b|bawah\s+harga\s+pasaran/i.test(t)],
  ["FULLY FURNISHED", (t, l) => l.perabot === "Perabot penuh" || /fully\s+furnished/i.test(t)],
  ["NON-BUMI", (t, l) => l.status_lot === "Bukan Bumi" || /non[\s-]?bumi/i.test(t)],
];
export function cadangUSP(l: Record<string, any>): string {
  const t = [l.penerangan, l.ringkasan, l.kemudahan].filter(Boolean).join(" \n ");
  const ada = USP_PERATURAN.filter(([, uji]) => uji(t, l)).map(([n]) => n);
  if (ada.includes("ENDLOT") && ada.includes("CORNER LOT")) ada.splice(ada.indexOf("CORNER LOT"), 1);
  return ada.slice(0, 2).join(" · ");
}

// Zack (16 Dis 2026): "pangsapuri" bawah 700 kps = Flat (biasanya kos rendah); 700 kps ke atas = Apartment.
// Saiz tidak diketahui -> Flat (Zack semak draf). Hanya bila jenis yang dibaca ialah Flat/Apartment.
export const HAD_FLAT_KPS = 700;
export function jenisPangsapuri(teks: string, h: { jenis: string | null; keluasan_kps: number | null }) {
  if (!/pangsapuri/i.test(teks) || !h.jenis || !/^(flat|apartment)$/i.test(h.jenis)) return h.jenis;
  return h.keluasan_kps && h.keluasan_kps >= HAD_FLAT_KPS ? "Apartment" : "Flat";
}

async function medanDariTeks(teks: string) {
  const bersih = bersihPenerangan(teks) || teks;
  const h = await bacaDenganAI(bersih, bacaKapsyen(bersih));
  h.jenis = jenisPangsapuri(bersih, h);
  if (!h.penerangan) h.penerangan = bersihPenerangan(teks) || null; // tanpa Gemini: teks asal yang dibersihkan
  if (h.kemudahan && (await pilihanSedia()).kemudahanArray) (h as any).kemudahan = h.kemudahan.split("\n").filter(Boolean);
  return h;
}

// Banyak lajur di jadual adalah NOT NULL: teks kosong -> "", nombor kosong -> tidak dihantar (guna nilai lalai jadual)
const MEDAN_TEKS = ["jenis", "taman", "kawasan", "negeri", "keluasan_tanah", "pegangan", "status_lot", "perabot", "penerangan", "arah", "keadaan", "ringkasan"];
function tanpaNull(o: Record<string, any>) {
  const hasil: Record<string, any> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v !== null && v !== undefined) hasil[k] = v;
    else if (MEDAN_TEKS.includes(k)) hasil[k] = "";
  }
  return hasil;
}

// Untuk PATCH: status sebenar kekal "draf"; status dari kapsyen jadi status_cadangan
async function medanKemasKini(teks: string) {
  const { status, ...medan } = await medanDariTeks(teks);
  const kemas: Record<string, any> = { status_cadangan: status };
  for (const [k, v] of Object.entries(medan)) if (v !== null && v !== undefined) kemas[k] = v; // jangan padam data sedia ada
  return kemas;
}


// ---------- Kemudahan berhampiran (OpenStreetMap, percuma) ----------
// 1) Nominatim: cari koordinat taman 2) Overpass: kemudahan sekitar 3) OSRM: masa memandu
// Jika OSRM gagal, masa dianggar dari jarak. Taman tidak dijumpai -> tiada senarai (elak masa yang mengelirukan).
const UA = "zackahmad.my-listing/1.0 (+https://zackahmad.my)";
const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

function jarakKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371, d = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * d) / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) * Math.sin(((b.lon - a.lon) * d) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export async function geokod(taman: string, kawasan: string, negeri: string) {
  taman = (taman || "").trim(); kawasan = (kawasan || "").trim(); negeri = (negeri || "").trim();
  if (!taman) return null;
  const cubaan = [[taman, kawasan, negeri], [taman, negeri], [taman, kawasan]].map((x) => x.filter(Boolean).join(", ") + ", Malaysia");
  for (const q of [...new Set(cubaan)]) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=my&q=${encodeURIComponent(q)}`,
        { headers: { "user-agent": UA, "accept-language": "ms,en" }, signal: AbortSignal.timeout(15_000) });
      const j = r.ok ? await r.json() : [];
      if (j?.[0]) return { lat: Number(j[0].lat), lon: Number(j[0].lon), nama: String(j[0].display_name || q) };
    } catch (e) { console.error("Nominatim gagal:", String(e)); }
    await tidur(1100); // had 1 permintaan sesaat
  }
  return null;
}

// [kategori, penapis Overpass, radius (m), bilangan dipapar]
const KATEGORI: [string, string, number, number][] = [
  ["stesen", '["railway"="station"]', 12000, 1],
  ["tol", '["barrier"="toll_booth"]', 15000, 1],
  ["sekolah", '["amenity"="school"]', 4000, 2],
  ["masjid", '["amenity"="place_of_worship"]["religion"="muslim"]', 3000, 1],
  ["hospital", '["amenity"="hospital"]', 15000, 1],
  ["klinik", '["amenity"="clinic"]', 4000, 1],
  ["mall", '["shop"="mall"]', 12000, 1],
  ["pasaraya", '["shop"="supermarket"]', 5000, 1],
  ["universiti", '["amenity"="university"]', 12000, 1],
];

export async function kemudahanBerhampiran(taman: string, kawasan: string, negeri: string): Promise<{ baris: string[]; lokasi: string } | null> {
  const pusat = await geokod(taman, kawasan, negeri);
  if (!pusat) { console.log(`kemudahan: "${taman}, ${kawasan}" tidak dijumpai di peta`); return null; }
  const { lat, lon } = pusat;
  const q = `[out:json][timeout:25];(${KATEGORI.map(([, f, r]) => `nwr${f}(around:${r},${lat},${lon});`).join("")});out center tags;`;
  let el: any[] = [];
  for (const host of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
    try {
      const r = await fetch(host, { method: "POST", headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(30_000) });
      if (r.ok) { el = (await r.json()).elements || []; break; }
      console.error(`Overpass ${r.status}`);
    } catch (e) { console.error("Overpass gagal:", String(e)); }
  }
  // kumpul calon setiap kategori
  const calon: { kat: string; nama: string; lat: number; lon: number; km: number }[] = [];
  for (const e of el) {
    const t = e.tags || {};
    const nama = String(t["name:ms"] || t.name || "").trim();
    if (!nama) continue;
    const p = { lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon };
    if (p.lat == null) continue;
    let kat = t.railway === "station" ? "stesen" : t.barrier === "toll_booth" ? "tol" : t.amenity === "school" ? "sekolah"
      : t.amenity === "place_of_worship" ? "masjid" : t.amenity === "hospital" ? "hospital" : t.amenity === "clinic" ? "klinik"
      : t.shop === "mall" ? "mall" : t.shop === "supermarket" ? "pasaraya" : t.amenity === "university" ? "universiti" : "";
    if (!kat) continue;
    calon.push({ kat, nama, lat: p.lat, lon: p.lon, km: jarakKm(pusat, p as any) });
  }
  const pilih: typeof calon = [];
  const dahAda = new Set<string>();
  for (const [kat, , , n] of KATEGORI) {
    const senarai = calon.filter((c) => c.kat === kat).sort((a, b) => {
      // utamakan sekolah kerajaan (SK/SMK/SJK) dan masjid berbanding surau
      const keutamaan = (c: any) => (kat === "sekolah" && !/^(SK|SMK|SJK|SRA|Sekolah)\b/i.test(c.nama) ? 1 : 0) + (kat === "masjid" && /surau/i.test(c.nama) ? 0.5 : 0);
      return keutamaan(a) - keutamaan(b) || a.km - b.km;
    });
    for (const c of senarai) {
      if (pilih.filter((x) => x.kat === kat).length >= n) break;
      const k = c.nama.toLowerCase();
      if (dahAda.has(k)) continue;
      dahAda.add(k); pilih.push(c);
    }
  }
  if (!pilih.length) { console.log("kemudahan: tiada data OSM berhampiran"); return null; }

  // masa memandu (OSRM); sandaran: anggaran dari jarak garis lurus
  let minit: (number | null)[] = pilih.map(() => null);
  try {
    const koord = [`${lon},${lat}`, ...pilih.map((c) => `${c.lon},${c.lat}`)].join(";");
    const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${koord}?sources=0&annotations=duration`, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(15_000) });
    const j = r.ok ? await r.json() : null;
    if (j?.durations?.[0]) minit = pilih.map((_, i) => { const s = j.durations[0][i + 1]; return s == null ? null : Math.max(1, Math.round(s / 60)); });
  } catch (e) { console.error("OSRM gagal (guna anggaran):", String(e)); }
  const hasil = pilih.map((c, i) => ({ nama: c.nama, m: minit[i] ?? Math.max(1, Math.round(((c.km * 1.4) / 35) * 60)) }))
    .sort((a, b) => a.m - b.m)
    .map((x) => `${x.nama} – ${x.m} minit`);
  return { baris: hasil, lokasi: pusat.nama };
}

// Gabung: senarai berjarak dahulu, kemudian item dari teks ejen yang belum disebut (cth "MRR2", "DUKE")
export function gabungKemudahan(auto: string[], asal: string | string[] | null | undefined) {
  const lama = (Array.isArray(asal) ? asal : String(asal || "").split("\n")).map((x) => x.trim()).filter(Boolean);
  const ringkas = (x: string) => x.toLowerCase().replace(/\s*[–-]\s*\d+\s*minit.*$/, "").replace(/[^\p{L}\p{N}]/gu, "");
  const ada = auto.map(ringkas);
  const tambahan = lama.filter((x) => { const k = ringkas(x); return k && !ada.some((a) => a.includes(k) || k.includes(a)); });
  return [...auto, ...tambahan];
}

async function isiKemudahan(id: number | string, taman: string, kawasan: string, negeri: string) {
  try {
    const k = await kemudahanBerhampiran(taman, kawasan, negeri);
    if (!k) return;
    const ada = await sb(`listings?id=eq.${id}&select=kemudahan`);
    const baris = gabungKemudahan(k.baris, ada?.[0]?.kemudahan);
    const nilai = (await pilihanSedia()).kemudahanArray ? baris : baris.join("\n");
    await sb(`listings?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ kemudahan: nilai }) });
    console.log(`kemudahan listing ${id}: ${k.baris.length} item (${k.lokasi})`);
  } catch (e) { console.error(`kemudahan listing ${id} gagal:`, String(e)); }
}

// Jalankan selepas balas Telegram (tidak melambatkan webhook)
function latar(p: Promise<unknown>) {
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p); else p.catch(() => {});
}

// ---------- Pelayan ----------

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS" };
const jawab = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });

// Hanya admin yang log masuk (jadual admins) boleh guna
// ---------- Import folder (admin.html) ----------
// Satu subfolder = satu listing: teks dari fail .txt + gambar (sudah di Storage). Dibaca seperti post Telegram:
// medan listing (AI/regex), penerangan bersih, ejen co-broke -> listing_ejen_lain. Sentiasa draf.
export async function importDraf(x: { teks?: string; gambar?: { path: string; url: string }[]; folder?: string }) {
  const folder = String(x.folder || "").trim().slice(0, 120);
  // Baris maklumat Zack sendiri (telefon/REN) dibuang supaya tidak disangka ejen co-broke
  const teks = biasakan(String(x.teks || "").trim() || folder).split("\n")
    .filter((b) => !/(?:\+?6)?0?19[\s.-]*607[\s.-]*1970|\b36121\b/.test(b)).join("\n").trim();
  const gambar = (Array.isArray(x.gambar) ? x.gambar : []).filter((g) => g && g.url).map((g) => ({ path: String(g.path || ""), url: String(g.url), kapsyen: "" }));
  if (!teks && !gambar.length) return { error: "Folder kosong" };
  const h = await medanDariTeks(teks);
  const { status: statusAsal, ...medan } = h;
  const baris = {
    ...medan,
    slug: slugDari(h, `f${Date.now().toString(36)}`),
    status: "draf",
    penerangan: medan.penerangan || null,
    usp: cadangUSP(medan),
    gambar,
    urutan: await urutanTeratas(),
    sumber: "folder",
    perlu_semak: true,
    status_cadangan: statusAsal,
    hantar_telegram: true,
  };
  const dicipta = await simpanSelamat(tanpaNull(baris));
  const id = dicipta?.[0]?.id;
  if (id) {
    await simpanEjenLain(id, { text: teks }, teks);
    if (medan.taman) latar(isiKemudahan(id, medan.taman, medan.kawasan || "", medan.negeri || ""));
  }
  console.log(`import folder "${folder}": listing ${id ?? "?"} (${gambar.length} gambar)`);
  return { id, taman: medan.taman ?? null, kawasan: medan.kawasan ?? null, harga: medan.harga ?? null };
}

async function permintaanAdmin(req: Request) {
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const ur = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, authorization: `Bearer ${jwt}` } });
    const user = ur.ok ? await ur.json() : null;
    if (!user?.id) return jawab({ error: "Sila log masuk semula" }, 401);
    const admins = await sb("admins?select=*");
    const ok = (admins || []).some((a: any) => Object.values(a).some((v) => v === user.id || (typeof v === "string" && v.toLowerCase() === String(user.email || "").toLowerCase())));
    if (!ok) return jawab({ error: "Bukan admin" }, 403);
    const b = await req.json().catch(() => ({}));
    // Import folder dari iPad (admin.html): gambar sudah dimuat naik oleh admin.html; teks dibaca di sini -> draf
    if (b.import_listing) return jawab(await importDraf(b.import_listing));
    if (!b.kemudahan_untuk && !b.taman) return jawab({ error: "Permintaan tidak dikenali" }, 400);
    if (!String(b.taman || "").trim()) return jawab({ error: "Isi Taman / projek dahulu" }, 400);
    const k = await kemudahanBerhampiran(b.taman, b.kawasan || "", b.negeri || "");
    if (!k) return jawab({ error: `Lokasi "${b.taman}" tidak dijumpai di peta. Cuba tukar nama taman (cth. tanpa "Jalan"), atau isi manual.` }, 404);
    return jawab({ baris: k.baris, lokasi: k.lokasi });
  } catch (e) {
    return jawab({ error: String(e) }, 500);
  }
}

if (typeof Deno !== "undefined") {
  Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return new Response("ok");
    // Permintaan dari admin.html: butang "Cari kemudahan berhampiran"
    if (!req.headers.get("x-telegram-bot-api-secret-token")) return await permintaanAdmin(req);
    if (req.headers.get("x-telegram-bot-api-secret-token") !== env("TELEGRAM_WEBHOOK_SECRET")) {
      return new Response("forbidden", { status: 403 });
    }
    const u = await req.json().catch(() => ({}));
    // Telegram Business: Zack sambung/putus/ubah bot di Tetapan › Telegram Business › Chatbots
    // -> simpan business_connection_id untuk Edge Function telegram-story (migrasi 011).
    if (u.business_connection) {
      const c = u.business_connection;
      try {
        await sb("telegram_business?on_conflict=id", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({
            id: c.id, user_id: c.user?.id ?? null,
            user_nama: [c.user?.first_name, c.user?.last_name].filter(Boolean).join(" ") || null,
            boleh_story: !!c.rights?.can_manage_stories, aktif: c.is_enabled !== false, dikemaskini: new Date().toISOString(),
          }),
        });
        console.log(`business_connection ${c.is_enabled !== false ? "disambung" : "diputuskan"} (story: ${!!c.rights?.can_manage_stories})`);
      } catch (e) {
        console.error("business_connection gagal disimpan:", e);
      }
      return new Response("ok");
    }
    // Channel: channel_post. Group: message (sumber boleh channel ATAU group).
    const post = u.channel_post ?? u.edited_channel_post ?? u.message ?? u.edited_message;
    if (!post || post.from?.is_bot) return new Response("ok");
    try {
      const hasil = await prosesPost(post, !!(u.edited_channel_post ?? u.edited_message));
      console.log(`mesej ${post.message_id}: ${hasil}`);
    } catch (e) {
      console.error(`mesej ${post.message_id} gagal:`, e);
      // Balas 200 juga supaya Telegram tidak ulang hantar tanpa henti; ralat kelihatan di Logs.
    }
    return new Response("ok");
  });
}