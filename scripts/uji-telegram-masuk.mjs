// Eval pembaca kapsyen telegram-masuk (tanpa AI, tanpa Supabase, tanpa rangkaian).
// Jalan:  node --experimental-strip-types scripts/uji-telegram-masuk.mjs
// Simpan asas baharu (selepas pembaikan yang disengajakan):  ... --simpan
//
// Setiap kes dalam tests/telegram-masuk/kes.json dibaca ikut aliran sebenar function:
//   teks = biasakan(post)  ->  bacaKapsyen(bersihPenerangan(teks))  +  penerangan = bersihPenerangan(teks)
//   ejen = butiranEjen(post, pecahTeks(teks).dibuang)
// Gagal (exit 1) HANYA jika semakan yang lulus dalam asas.json kini gagal (regresi).
// Semakan yang memang gagal sejak awal = "diketahui gagal" (senarai kerja pembaikan), tidak menggagalkan CI.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const akar = join(dirname(fileURLToPath(import.meta.url)), "..");
const fn = await import(join(akar, "supabase/functions/telegram-masuk/index.ts"));
const FAIL_KES = join(akar, "tests/telegram-masuk/kes.json");
const FAIL_ASAS = join(akar, "tests/telegram-masuk/asas.json");
const simpan = process.argv.includes("--simpan");

const { kes } = JSON.parse(readFileSync(FAIL_KES, "utf8"));
const kecil = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// Ejaan rasmi (data/alias.json) – sama seperti admin.html selaraskan semasa Zack simpan draf.
// Jawapan betul (nilai yang Zack terbitkan) sudah dalam ejaan rasmi, jadi keluaran pembaca diselaraskan dahulu.
const ALIAS = JSON.parse(readFileSync(join(akar, "data/alias.json"), "utf8"));
const lari = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const kataRe = (x) => new RegExp(`(^|[^\\p{L}\\p{N}])${lari(x)}(?=$|[^\\p{L}\\p{N}])`, "iu");
const slug = (s) => kecil(s).normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function selaras(taman, kawasan) {
  taman = String(taman ?? ""); kawasan = String(kawasan ?? "");
  for (const t of ALIAS.taman || []) {
    const pola = t.penuh ? [t.nama, ...(t.alias || [])] : t.alias || [];
    let kena = pola.some((x) => kataRe(x).test(taman));
    if (t.penuh) { if (kena) taman = t.nama; }
    else for (const x of t.alias || []) taman = taman.replace(new RegExp(kataRe(x).source, "giu"), (_, pre) => pre + t.nama);
    if (!kena && t.kawasan) kena = kataRe(t.nama).test(taman);
    if (kena && t.kawasan) kawasan = t.kawasan;
  }
  for (const k of ALIAS.kawasan || []) {
    const calon = [k.nama, ...(k.alias || [])];
    const a = calon.find((x) => slug(typeof x === "string" ? x : x.nama) === slug(kawasan));
    if (!a) continue;
    if (typeof a === "object" && a.taman_tambah && !kataRe(a.taman_tambah).test(taman)) taman = taman ? `${taman}, ${a.taman_tambah}` : a.taman_tambah;
    kawasan = k.nama;
    break;
  }
  return { taman: taman || null, kawasan: kawasan || null };
}

function sama(dapat, jangka) {
  if (jangka && typeof jangka === "object") return kecil(dapat).includes(kecil(jangka.mengandungi));
  if (jangka === null) return dapat === null || dapat === "" || dapat === undefined;
  if (typeof jangka === "number") return Number(dapat) === jangka;
  return kecil(dapat) === kecil(jangka);
}

function baca(k) {
  const post = k.post ?? {};
  const teks = fn.biasakan(k.teks);
  const bersih = fn.bersihPenerangan(teks) || teks;
  const h = fn.bacaKapsyen(bersih);
  Object.assign(h, selaras(h.taman, h.kawasan));
  const penerangan = fn.bersihPenerangan(teks);
  const { dibuang } = fn.pecahTeks(teks);
  const ejen = fn.butiranEjen(post, dibuang);
  return { h, penerangan, ejen };
}

function semak(k) {
  const { h, penerangan, ejen } = baca(k);
  const hasil = []; // { id, lulus, dapat, jangka }
  for (const [medan, jangka] of Object.entries(k.jangka)) {
    if (medan === "penerangan_ada") {
      for (const s of jangka) hasil.push({ id: `${k.id}:penerangan_ada:${s}`, lulus: kecil(penerangan).includes(kecil(s)), dapat: "(tiada dalam penerangan)", jangka: s });
    } else if (medan === "penerangan_tiada") {
      for (const s of jangka) hasil.push({ id: `${k.id}:penerangan_tiada:${s}`, lulus: !kecil(penerangan).includes(kecil(s)), dapat: "(masih ada dalam penerangan)", jangka: `tiada "${s}"` });
    } else if (medan === "gambar_sahaja") {
      // Kapsyen gambar pendek tanpa butiran listing -> dicantum ke listing teks (bukan listing baharu)
      const dapat = fn.kapsyenGambarSahaja(fn.biasakan(k.teks));
      hasil.push({ id: `${k.id}:gambar_sahaja`, lulus: dapat === jangka, dapat, jangka });
    } else if (medan === "ejen") {
      for (const [m, v] of Object.entries(jangka)) {
        const dapat = m === "ren" ? ejen.nama : ejen[m];
        hasil.push({ id: `${k.id}:ejen.${m}`, lulus: kecil(dapat).includes(kecil(v)), dapat, jangka: v });
      }
    } else {
      const dapat = h[medan] ?? null;
      hasil.push({ id: `${k.id}:${medan}`, lulus: sama(dapat, jangka), dapat, jangka: jangka && typeof jangka === "object" ? `mengandungi "${jangka.mengandungi}"` : jangka });
    }
  }
  return hasil;
}

const semua = kes.flatMap(semak);
const asas = existsSync(FAIL_ASAS) ? new Set(JSON.parse(readFileSync(FAIL_ASAS, "utf8")).lulus) : null;

const regresi = asas ? semua.filter((s) => !s.lulus && asas.has(s.id)) : [];
const baik = asas ? semua.filter((s) => s.lulus && !asas.has(s.id)) : [];
const gagal = semua.filter((s) => !s.lulus);
const lulus = semua.length - gagal.length;

console.log(`\nEval telegram-masuk: ${lulus}/${semua.length} semakan lulus (${Math.round((lulus / semua.length) * 100)}%), ${kes.length} kes\n`);
for (const k of kes) {
  const s = semua.filter((x) => x.id.startsWith(`${k.id}:`));
  const g = s.filter((x) => !x.lulus);
  console.log(`${g.length ? "✗" : "✓"} ${k.id} [${k.sumber}] ${s.length - g.length}/${s.length}`);
  for (const x of g) console.log(`    - ${x.id.slice(k.id.length + 1)}: dapat ${JSON.stringify(x.dapat)}, jangka ${JSON.stringify(x.jangka)}${asas && asas.has(x.id) ? "  ← REGRESI" : ""}`);
}
if (baik.length) console.log(`\n↑ ${baik.length} semakan kini lulus (dulu gagal). Jalankan dengan --simpan untuk kemas kini asas.`);

if (simpan) {
  writeFileSync(FAIL_ASAS, JSON.stringify({ dikemaskini: new Date().toISOString().slice(0, 10), lulus: semua.filter((s) => s.lulus).map((s) => s.id).sort() }, null, 2) + "\n");
  console.log(`\nAsas disimpan: ${lulus} semakan lulus.`);
} else if (regresi.length) {
  console.log(`\n✗ ${regresi.length} REGRESI – semakan yang dulu lulus kini gagal.`);
  process.exit(1);
} else if (!asas) {
  console.log("\nTiada asas.json – jalankan dengan --simpan untuk cipta asas.");
}
