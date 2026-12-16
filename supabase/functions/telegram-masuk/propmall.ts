// Baca listing PropMall dari pautan (propmall.my/list/... atau propmall.co/list/...).
// Aliran: Zack kongsi pautan ke group sumber Telegram -> telegram-masuk ambil halaman ->
// teks ringkas (tajuk, harga, lokasi, saiz, bilik, penerangan, ejen asal, pautan) + senarai URL gambar.
// Teks itu kemudian diproses seperti post Telegram biasa (draf co-broke; Zack semak & terbitkan).
// Gambar diambil seperti asal (watermark TIDAK dibuang – minta gambar asal daripada ejen asal).

export const PROPMALL = /https?:\/\/(?:www\.)?propmall\.(?:my|co)\/list\/[\w%-]+/i;

export function pautanPropmall(t: string): string | null {
  return t.match(PROPMALL)?.[0] ?? null;
}

// Mesej yang hampir hanya pautan PropMall (boleh ada sedikit kata, cth "co-broke ni")
export function hanyaPautanPropmall(t: string): string | null {
  const u = pautanPropmall(t);
  if (!u) return null;
  const baki = t.replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim();
  return baki.length <= 160 ? u : null;
}

const ENTITI: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "–", mdash: "—", bull: "•", middot: "·" };
const nyahEntiti = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, k) => {
    if (k[0] === "#") { const n = k[1] === "x" || k[1] === "X" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENTITI[k.toLowerCase()] ?? m;
  });

export function htmlKeTeks(html: string): string {
  return nyahEntiti(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol|table|header|footer|span|label|a|button|td|th|strong|b|small)>/gi, (m) => (/span|a|strong|b|small|label/i.test(m) ? " " : "\n"))
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .split("\n").map((b) => b.trim()).filter(Boolean)
    .join("\n");
}

const meta = (html: string, nama: string) =>
  nyahEntiti(
    html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${nama}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1]
      ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${nama}["']`, "i"))?.[1] ?? "",
  ).trim();

// Baris UI yang bukan kandungan listing
const UI = /^(call|whats\s*app|share|facebook|twitter|linkedin|x|telegram|co-?marketing|login|log in|sign ?up|register|menu|home|lists?|listings|search|back|next|prev(ious)?|close|copy link|report|save|favou?rite|details|view more|show more|read more|see more|contact agent|enquire|enquiry|propmall(\.my|\.co)?)$/i;
const UI_KATA = /^(call|whats\s*app|whatsapp|share|facebook|twitter|linkedin|telegram|co-?marketing|save|report|email|copy|link)$/i;
const barisUI = (b: string) => UI.test(b) || b.split(/\s+/).every((w) => UI_KATA.test(w));
const HUJUNG = /^(similar|related|other listings|more listings|you may also like|recommended|©|copyright|privacy policy|terms|download (the )?app|about us)\b/i;

export type Propmall = {
  id: string | null; tajuk: string; harga: number | null; teks: string; gambar: string[];
  ejen: { nama: string | null; lesen: string | null; agensi: string | null; telefon: string | null };
};

export function bacaPropmall(html: string, url: string): Propmall {
  const id = url.match(/-(\d+)(?:[/?#]|$)/)?.[1] ?? null;
  const tajuk = meta(html, "og:title").replace(/\s+on\s+PropMall.*$/i, "").trim()
    || nyahEntiti(html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "").replace(/\s*[|–-]\s*PropMall.*$/i, "").replace(/\s+on\s+PropMall.*$/i, "").trim();

  // Gambar listing: cdn.propmall.net/media/img-property/list-<id>/... (bukan gambar ejen / listing lain)
  const reGambar = /https?:\/\/cdn\.propmall\.net\/media\/img-property\/list-(\d+)\/[^"'\s)<>]+?\.(?:jpe?g|png|webp)(?:\?[^"'\s)<>]*)?/gi;
  const lihat = new Map<string, string>();
  for (const m of html.matchAll(reGambar)) {
    if (id && m[1] !== id) continue;
    const kunci = m[0].split("?")[0].replace(/^https?:/, "");
    if (!lihat.has(kunci)) lihat.set(kunci, m[0].replace(/&amp;/g, "&"));
  }
  const nomborFoto = (u: string) => Number(u.match(/list-\d+-(\d+)-/)?.[1] ?? 999);
  const gambar = [...lihat.values()].sort((a, b) => nomborFoto(a) - nomborFoto(b)).slice(0, 20);

  // Telefon ejen: tel: / wa.me / api.whatsapp.com
  const telMentah = html.match(/href=["']tel:([+\d\s-]{8,})["']/i)?.[1]
    ?? html.match(/wa\.me\/(\+?\d{9,13})/i)?.[1]
    ?? html.match(/whatsapp\.com\/send\?phone=(\+?\d{9,13})/i)?.[1] ?? null;
  const telefon = telMentah ? formatTelefon(telMentah) : null;

  const semua = htmlKeTeks(html).split("\n");
  const lesenI = semua.findIndex((b) => /\b(PEA|REN|REA|VE|E)\s*[(\s]*\d[)\s]*\d{2,6}\b/.test(b) && /\b(PEA|REN|REA)\b/i.test(b));
  const lesen = lesenI >= 0 ? semua[lesenI].match(/\b(?:PEA|REN|REA)\s*[:#.\-]?\s*\d{3,6}\b/i)?.[0].replace(/\s*[:#.\-]?\s*(\d)/, " $1") ?? null : null;
  const agensi = semua.find((b) => /\b(sdn\.?\s*bhd\.?|realty|properties|property consultants?)\b/i.test(b) && b.length <= 80 && !/propmall|laskea/i.test(b))?.replace(/\s*[-–|,]?\s*\(?E\s*\(\s*\d\s*\)\s*\d+\)?.*$/i, "").trim() ?? null;
  let nama: string | null = null;
  if (lesenI >= 0) {
    const sebaris = semua[lesenI].replace(/\b(?:PEA|REN|REA)\s*[:#.\-]?\s*\d{3,6}\b.*$/i, "").replace(/[(\[,|\-–\s]+$/, "").trim();
    nama = sebaris && sebaris.length <= 40 ? sebaris : null;
    for (let j = lesenI - 1; !nama && j >= Math.max(0, lesenI - 3); j--) {
      const b = semua[j];
      if (b.length <= 40 && !/\d/.test(b) && !UI.test(b) && !/sdn|bhd|realty|agent|ejen/i.test(b)) nama = b;
    }
  }

  // Kandungan: dari tajuk hingga blok ejen / bahagian "similar" / footer
  const mula = Math.max(0, semua.findIndex((b) => tajuk && b.toLowerCase() === tajuk.toLowerCase()));
  const badan: string[] = [];
  for (let i = mula; i < semua.length && badan.length < 120; i++) {
    const b = semua[i];
    if (i > mula && HUJUNG.test(b)) break;
    if (i === lesenI || (nama && b === nama) || (agensi && b.startsWith(agensi)) || barisUI(b)) continue;
    if (telMentah && b.replace(/\D/g, "").endsWith(telMentah.replace(/\D/g, "").slice(-8))) continue;
    if (/^(published date|listing id|ref(erence)?( no)?\.?)\b/i.test(b) || /^(today|yesterday) at\b/i.test(b)) continue;
    badan.push(b.replace(/^descriptions?\s*:?$/i, "").trim());
  }
  // Tajuk tanpa kata pemasaran ("Urgent Sale", "Below Market"...) supaya nama taman dibaca dengan betul
  const PASARAN = /\b(urgent(ly)?|for\s+sale|sale|below\s+(market|value)|bmv|cheap|murah|must\s+sell|untuk\s+dijual|dijual|nego(tiable)?|limited|hot|best\s+buy|good\s+deal|freehold|leasehold)\b[!.]*/gi;
  if (badan.length && tajuk && badan[0].toLowerCase() === tajuk.toLowerCase()) {
    const bersih = tajuk.replace(PASARAN, " ").replace(/[|,\-–!]+\s*$/, "").replace(/\s{2,}/g, " ").trim();
    if (bersih) badan[0] = bersih;
  }
  const isi = badan.filter(Boolean).join("\n").replace(/\n{3,}/g, "\n\n");
  const harga = Number((isi.match(/RM\s*([\d,]{4,})/i)?.[1] ?? "").replace(/,/g, "")) || null;

  const ejenBaris = [nama && lesen ? `${nama} (${lesen})` : nama || lesen, telefon, agensi].filter(Boolean) as string[];
  const teks = [isi || tajuk, "", ...ejenBaris, url].join("\n").trim();
  return { id, tajuk, harga, teks, gambar, ejen: { nama, lesen, agensi, telefon } };
}

export function formatTelefon(s: string): string {
  let d = s.replace(/\D/g, "");
  if (d.startsWith("60")) d = d.slice(1);
  if (!d.startsWith("0")) d = "0" + d;
  return d.length >= 10 ? `${d.slice(0, 3)}-${d.slice(3, d.length - 4)} ${d.slice(-4)}` : d;
}
