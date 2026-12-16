// Uji pembaca pautan PropMall (supabase/functions/telegram-masuk/propmall.ts).
// Jalan: node --experimental-strip-types scripts/uji-propmall.mjs            (contoh tempatan, tanpa rangkaian)
//        node --experimental-strip-types scripts/uji-propmall.mjs <url>      (halaman sebenar; telefon disorok)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const akar = join(dirname(fileURLToPath(import.meta.url)), "..");
const pm = await import(join(akar, "supabase/functions/telegram-masuk/propmall.ts"));
const fn = await import(join(akar, "supabase/functions/telegram-masuk/index.ts"));
const sorok = (s) => String(s ?? "").replace(/(\+?\d[\d\s-]{6,})(\d{4})/g, (_, a, b) => "*".repeat(4) + b);

const url = process.argv[2];
if (url) {
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; zackahmad.my-listing/1.0)" } });
  console.log("HTTP", r.status);
  const d = pm.bacaPropmall(await r.text(), url);
  console.log(JSON.stringify({ ...d, teks: undefined, ejen: { ...d.ejen, telefon: sorok(d.ejen.telefon) } }, null, 2));
  console.log("---- teks ----\n" + sorok(d.teks));
  const h = fn.bacaKapsyen(fn.bersihPenerangan(d.teks));
  console.log("---- medan (tanpa AI) ----\n" + JSON.stringify({ ...h, penerangan: undefined }, null, 2));
  console.log("---- ejen ----\n" + sorok(JSON.stringify(fn.butiranEjen({ text: d.teks }, fn.pecahTeks(d.teks).dibuang))));
  process.exit(0);
}

const html = readFileSync(join(akar, "tests/propmall/contoh.html"), "utf8");
const u = "https://propmall.my/list/contoh-taman-ujian-urgent-sale-100001";
const d = pm.bacaPropmall(html, u);
assert.equal(d.id, "100001");
assert.equal(d.tajuk, "CONTOH TAMAN UJIAN Urgent Sale");
assert.equal(d.harga, 965000);
assert.deepEqual(d.gambar.map((g) => g.match(/-(\d\d)-/)[1]), ["01", "02"]);
assert.equal(d.ejen.lesen, "PEA 12345");
assert.equal(d.ejen.nama, "Aminah Contoh");
assert.equal(d.ejen.agensi, "Contoh Realty Sdn. Bhd.");
assert.equal(d.ejen.telefon, "012-345 6789");
assert.ok(!/Similar|1,200,000|Published|Today at|Call\b/.test(d.teks), "teks tidak patut ada bahagian lain:\n" + d.teks);
assert.ok(d.teks.includes(u) && d.teks.includes("Gated & guarded"));
assert.equal(pm.hanyaPautanPropmall("CONTOH on PropMall.my, Your Real Estate Partner " + u), u);
assert.equal(pm.hanyaPautanPropmall("Rumah teres dijual RM500k bilik 4 ".repeat(8) + u), null);
const h = fn.bacaKapsyen(fn.bersihPenerangan(d.teks));
assert.equal(h.harga, 965000);
assert.equal(h.bilik, 4);
const e = fn.butiranEjen({ text: d.teks }, fn.pecahTeks(d.teks).dibuang);
assert.ok(e.cobroke && e.pautan === u && /Aminah Contoh/.test(e.nama ?? ""), JSON.stringify(e));
console.log("Lulus: pembaca PropMall\n" + d.teks + "\n" + JSON.stringify({ harga: h.harga, bilik: h.bilik, bilik_air: h.bilik_air, kps: h.keluasan_kps, tanah: h.keluasan_tanah, jenis: h.jenis, pegangan: h.pegangan, kawasan: h.kawasan, taman: h.taman, ejen: e.nama, tel: e.telefon }));
