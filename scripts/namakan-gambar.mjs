// Namakan semula gambar listing (Dijual/Terjual) dengan nama yang bermakna untuk Google Images:
//   listing-photos/hartanah/<id>/<jenis-taman-kawasan>-<n>.jpg
//   cth. hartanah/122/teres-1-tingkat-taman-amansari-bukit-rahman-putra-1.jpg
//
// Selamat: fail asal DISALIN (bukan dipindah) dan TIDAK dipadam, jadi tiada pautan lama yang rosak
// (post Telegram/FB lama, tab admin yang belum dimuat semula, jadual siaran). Listing dikemas kini hanya jika
// tidak diubah sejak dibaca (semakan updated_at). Gambar yang sudah bernama betul tidak disentuh, jadi
// menyusun semula gambar di admin tidak menyebabkan nama berubah; nama berubah hanya bila jenis/taman/kawasan berubah.
//
// Dijalankan dalam GitHub Actions sebelum laman dibina (deploy.yml). Perlu secret SUPABASE_ACCESS_TOKEN:
// kunci service_role diambil melalui Management API semasa larian dan tidak disimpan atau dicetak.
// Tanpa token: keluar dengan senyap (laman tetap dibina).
//   DRY_RUN=1 node scripts/namakan-gambar.mjs   -> tunjuk apa yang akan ditukar, tanpa mengubah apa-apa

const REF = "ukblmuvaymkoszpcsxie";
const SB = `https://${REF}.supabase.co`;
const BUCKET = "listing-photos";
const DRY = process.env.DRY_RUN === "1";
const HAD = Number(process.env.HAD_GAMBAR || 400); // had salinan setiap larian (elak larian terlalu lama)

const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) { console.log("namakan-gambar: tiada SUPABASE_ACCESS_TOKEN, dilangkau."); process.exit(0); }

async function kunciServis() {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Management API ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const keys = await r.json();
  const k = keys.find((x) => x.name === "service_role" && x.api_key) ?? keys.find((x) => x.type === "secret" && x.api_key);
  if (!k) throw new Error("kunci servis tidak dijumpai");
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${k.api_key}`);
  return k.api_key;
}

const KEY = await kunciServis();
const H = { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" };
async function rest(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`REST ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const slugify = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9\s-]/g, " ").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-");
// "teres-2-tingkat-bandar-tasik-puteri-bandar-tasik-puteri" -> buang ulangan kawasan yang sama dengan taman
function namaAsas(l) {
  const bah = [l.jenis, l.taman, l.kawasan].map(slugify).filter(Boolean);
  if (bah.length === 3 && bah[1] === bah[2]) bah.pop();
  if (bah.length >= 2 && bah[1].endsWith(bah[bah.length - 1]) && bah.length === 3) bah.pop();
  let asas = bah.join("-") || slugify(String(l.slug || "").replace(/-(tg)?\d+$/, "")) || "hartanah";
  // buang perkataan berulang berturut-turut ("bandar-tasik-puteri-bandar-tasik-puteri")
  asas = asas.replace(/\b([a-z0-9]+(?:-[a-z0-9]+){0,3})-\1\b/g, "$1");
  return asas.slice(0, 80).replace(/-+$/, "");
}
const urlAwam = (p) => `${SB}/storage/v1/object/public/${BUCKET}/${p.split("/").map(encodeURIComponent).join("/")}`;

async function salin(dari, ke) {
  const r = await fetch(`${SB}/storage/v1/object/copy`, { method: "POST", headers: H, body: JSON.stringify({ bucketId: BUCKET, sourceKey: dari, destinationKey: ke }) });
  if (r.ok) return true;
  const t = await r.text();
  if (/already exists|Duplicate|409/i.test(t) || r.status === 409) return true; // sudah disalin larian lepas
  throw new Error(`salin ${dari} -> ${ke}: ${r.status} ${t.slice(0, 200)}`);
}

const listings = await rest(`listings?select=id,slug,status,jenis,taman,kawasan,gambar,updated_at&status=in.(dijual,terjual)&order=id.asc`);
let disalin = 0, dikemas = 0, dilangkau = 0;
const peta = new Map(); // url lama -> url baharu (untuk jadual_siaran)

for (const l of listings) {
  const gambar = Array.isArray(l.gambar) ? l.gambar : [];
  if (!gambar.length) continue;
  const asas = namaAsas(l);
  const awalan = `hartanah/${l.id}/${asas}-`;
  const sudah = gambar.filter((g) => String(g.path || "").startsWith(awalan));
  const guna = new Set(sudah.map((g) => Number(String(g.path).slice(awalan.length).split(".")[0])).filter(Number.isFinite));
  let n = 0;
  const seterusnya = () => { do n++; while (guna.has(n)); guna.add(n); return n; };
  let ubah = false;
  const baru = [];
  for (const g of gambar) {
    const p = String(g.path || "");
    if (!p || p.startsWith(awalan) || !g.url || !String(g.url).includes(`/${BUCKET}/`)) { baru.push(g); continue; }
    if (disalin >= HAD) { baru.push(g); continue; }
    const ext = (p.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const ke = `${awalan}${seterusnya()}.${ext}`;
    if (DRY) console.log(`[cuba] #${l.id}: ${p} -> ${ke}`);
    else await salin(p, ke);
    disalin++;
    peta.set(g.url, urlAwam(ke));
    baru.push({ ...g, path: ke, url: urlAwam(ke) });
    ubah = true;
  }
  if (!ubah || DRY) continue;
  // kemas kini hanya jika listing tidak diubah sejak dibaca
  const hasil = await rest(`listings?id=eq.${l.id}&updated_at=eq.${encodeURIComponent(l.updated_at)}`, {
    method: "PATCH", headers: { prefer: "return=representation" }, body: JSON.stringify({ gambar: baru }),
  });
  if (hasil?.length) { dikemas++; console.log(`#${l.id} ${asas}: ${baru.length} gambar`); }
  else { dilangkau++; console.log(`#${l.id}: diubah semasa larian, cuba lagi larian seterusnya`); }
}

// Jadual siaran yang belum diterbitkan: tukar URL gambar pilihan kepada nama baharu
if (!DRY && peta.size) {
  const jadual = await rest(`jadual_siaran?select=id,pilihan&status=in.(menunggu,gagal,terlepas)`).catch(() => []);
  for (const j of jadual || []) {
    const g = j.pilihan?.gambar;
    if (!Array.isArray(g) || !g.some((u) => peta.has(u))) continue;
    await rest(`jadual_siaran?id=eq.${j.id}`, { method: "PATCH", body: JSON.stringify({ pilihan: { ...j.pilihan, gambar: g.map((u) => peta.get(u) || u) } }) });
    console.log(`jadual_siaran #${j.id}: URL gambar dikemas kini`);
  }
}

console.log(`namakan-gambar${DRY ? " (cuba sahaja)" : ""}: ${disalin} gambar ${DRY ? "akan " : ""}disalin ke nama baharu, ${dikemas} listing dikemas kini${dilangkau ? `, ${dilangkau} ditangguh` : ""}.`);
