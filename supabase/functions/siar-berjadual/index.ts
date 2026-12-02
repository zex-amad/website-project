// Supabase Edge Function: siar-berjadual
// Terbitkan post Facebook Page & Threads yang telah DILULUSKAN Zack dan sudah tiba masanya (jadual public.jadual_siaran).
// Dipanggil oleh pg_cron setiap 5 minit (lihat supabase/migrations/009_jadual_siaran.sql), atau dari admin ("Terbit sekarang").
//
// Peraturan anti-spam:
//   - Hanya SATU post bagi setiap saluran dalam setiap panggilan (tiada letusan walaupun banyak yang tertunggak).
//   - Post yang terlepas lebih 3 jam (contoh: pencetus terhenti) TIDAK diterbitkan -> status "terlepas"; Zack jadualkan semula.
//   - Jika status listing berubah selepas diluluskan (contoh: Dijual -> Terjual), post dibatalkan.
//   - Tiada cubaan semula automatik bila gagal (elak post berganda); Zack tekan "Jadual semula" di admin.
//
// Secrets (sama seperti facebook-post & threads-post): FB_PAGE_ID, FB_PAGE_TOKEN; token Threads dari jadual rahsia_threads.
// Suis Hidup/Jeda: jadual tetapan_jadual (migrasi 010), dikawal butang di panel admin.
// Pilihan: CRON_SECRET – jika ditetapkan, pemanggil mesti hantar header x-cron-secret yang sama (admin dikecualikan).
// Verify JWT dimatikan.

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

const G = "https://graph.facebook.com/v26.0";
const T = "https://graph.threads.com/v1.0";
const TERLEPAS_JAM = 3;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function key(legacy: string, modern: string): string | undefined {
  const old = Deno.env.get(legacy);
  if (old) return old;
  const raw = Deno.env.get(modern);
  if (!raw) return undefined;
  try {
    const p = JSON.parse(raw);
    return typeof p === "string" ? p : p.default ?? Object.values(p)[0];
  } catch {
    return raw;
  }
}

async function call(base: string, nama: string, token: string, path: string, params: Record<string, string> = {}, method = "POST") {
  const q = new URLSearchParams({ ...params, access_token: token });
  const res = method === "GET" ? await fetch(`${base}/${path}?${q}`) : await fetch(`${base}/${path}`, { method: "POST", body: q });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    const hint = e.code === 190 ? ` (token ${nama} tidak sah / tamat tempoh)` : "";
    throw new Error(`${nama}: ${e.error_user_msg || e.message || res.status}${hint}`);
  }
  return data;
}

type Baris = {
  id: number; listing_id: number; saluran: "facebook" | "threads"; masa: string; teks: string; balasan: string | null;
  pilihan: { carousel?: boolean; sorok?: boolean; guna_video?: boolean; gambar?: string[] }; status_listing: string | null;
};
type Listing = { id: number; status: string; kawasan?: string | null; gambar: { url: string }[] | null; fb_video_url: string | null };

// ---------- Facebook: post gambar utama + kapsyen (atau teks sahaja jika tiada gambar) ----------
async function terbitFacebook(sv: SupabaseClient, b: Baris, l: Listing) {
  const page = Deno.env.get("FB_PAGE_ID"), token = Deno.env.get("FB_PAGE_TOKEN");
  if (!page || !token) throw new Error("Facebook belum disambung (FB_PAGE_ID / FB_PAGE_TOKEN).");
  const fb = (p: string, params: Record<string, string>) => call(G, "Facebook", token, p, params);
  const semua = (l.gambar ?? []).map((g) => g.url).filter(Boolean);
  const pilih = Array.isArray(b.pilihan.gambar) ? b.pilihan.gambar.filter((u) => semua.includes(u)).slice(0, 4) : semua.slice(0, 1);
  const text = b.teks.slice(0, 5000);
  let pautan: string;
  if (pilih.length >= 2) { // post berbilang gambar ikut susunan Zack
    const att: Record<string, string> = {};
    for (let i = 0; i < pilih.length; i++) { const up = await fb(`${page}/photos`, { url: pilih[i], published: "false" }); att[`attached_media[${i}]`] = JSON.stringify({ media_fbid: String(up.id) }); }
    const r = await fb(`${page}/feed`, { message: text, ...att }); pautan = `https://www.facebook.com/${r.id}`;
  } else if (pilih.length === 1) { const r = await fb(`${page}/photos`, { url: pilih[0], message: text }); pautan = `https://www.facebook.com/${r.post_id || r.id}`; }
  else { const r = await fb(`${page}/feed`, { message: text }); pautan = `https://www.facebook.com/${r.id}`; }
  await sv.from("listings").update({ fb_dihantar_pada: new Date().toISOString(), fb_pautan: pautan }).eq("id", l.id);
  return { pautan, amaran: "" };
}

// ---------- Threads: post utama (carousel / gambar / video / teks) + balasan 2/2 dengan pautan WhatsApp ----------
async function tokenThreads(sv: SupabaseClient) {
  let token = Deno.env.get("THREADS_TOKEN") || "", uid = Deno.env.get("THREADS_USER_ID") || "", at = 0;
  const { data } = await sv.from("rahsia_threads").select("token, user_id, dikemaskini").eq("id", 1).maybeSingle();
  if (data?.token) { token = data.token; at = new Date(data.dikemaskini).getTime(); }
  if (data?.user_id) uid = data.user_id;
  if (!token || !uid) throw new Error("Threads belum disambung: tekan \"Sambung Threads\" di admin.");
  if (Date.now() - at > 7 * 864e5) { // perbaharui token (sama seperti threads-post)
    const res = await fetch(`https://graph.threads.com/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(token)}`);
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.access_token) { token = d.access_token; await sv.from("rahsia_threads").upsert({ id: 1, token, dikemaskini: new Date().toISOString() }); }
  }
  return { token, uid };
}

async function terbitThreads(sv: SupabaseClient, b: Baris, l: Listing) {
  const { token, uid } = await tokenThreads(sv);
  const api = (p: string, params: Record<string, string> = {}, m = "POST") => call(T, "Threads", token, p, params, m);
  const tunggu = async (cid: string, lama: boolean) => {
    for (let i = 0; i < (lama ? 40 : 15); i++) {
      await sleep(i === 0 ? 2000 : 3000);
      const st = await api(cid, { fields: "status,error_message" }, "GET");
      if (st.status === "FINISHED" || st.status === "PUBLISHED") return;
      if (st.status === "ERROR" || st.status === "EXPIRED") throw new Error("Threads menolak media: " + (st.error_message || st.status));
    }
  };
  const photos = (l.gambar ?? []).map((g) => g.url).filter(Boolean);
  const video = b.pilihan.guna_video ? (l.fb_video_url || "") : "";
  const teks = b.teks.slice(0, 500);
  // Topik Threads = kawasan listing (1–50 aksara, tanpa titik/&): post masuk ke topik kawasan untuk capaian setempat.
  const tag = String(l.kawasan || "").replace(/[.&]/g, "").trim().slice(0, 50);
  let topik: Record<string, string> = tag ? { topic_tag: tag } : {};
  // Buat bekas media dengan topik; jika Threads menolak topik, cuba sekali lagi tanpa topik.
  const buat = async (p: Record<string, string>) => {
    try { return await api(`${uid}/threads`, { ...p, ...topik }); }
    catch (e) { if (!topik.topic_tag || !/topic/i.test((e as Error).message)) throw e; topik = {}; return await api(`${uid}/threads`, p); }
  };
  let cid: string;
  if (video) {
    cid = (await buat({ media_type: "VIDEO", video_url: video, text: teks })).id; await tunggu(cid, true);
  } else if (b.pilihan.carousel !== false && photos.length >= 2) {
    const anak: string[] = [];
    for (const url of photos.slice(0, 10)) anak.push((await api(`${uid}/threads`, { media_type: "IMAGE", image_url: url, is_carousel_item: "true" })).id);
    for (const a of anak) await tunggu(a, false);
    cid = (await buat({ media_type: "CAROUSEL", children: anak.join(","), text: teks })).id; await tunggu(cid, false);
  } else if (photos.length) {
    cid = (await buat({ media_type: "IMAGE", image_url: photos[0], text: teks })).id; await tunggu(cid, false);
  } else {
    cid = (await buat({ media_type: "TEXT", text: teks })).id; await tunggu(cid, false);
  }
  const pub = await api(`${uid}/threads_publish`, { creation_id: cid });
  let pautan = "";
  try { pautan = (await api(pub.id, { fields: "permalink" }, "GET")).permalink || ""; } catch { /* tidak penting */ }

  let amaran = "";
  if (b.balasan && b.balasan.trim()) {
    try {
      const r = await api(`${uid}/threads`, { media_type: "TEXT", text: b.balasan.slice(0, 500), reply_to_id: pub.id });
      await tunggu(r.id, false);
      await api(`${uid}/threads_publish`, { creation_id: r.id });
    } catch (e) { amaran = "Post utama diterbitkan, tetapi balasan 2/2 gagal: " + (e as Error).message; }
  }
  await sv.from("listings").update({ threads_dihantar_pada: new Date().toISOString(), threads_pautan: pautan || null }).eq("id", l.id);
  return { pautan, amaran };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const secretKey = key("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
    if (!secretKey) return json({ error: "Kunci service role Supabase tiada dalam Edge Function." }, 500);
    const sv = createClient(url, secretKey);

    const body = await req.json().catch(() => ({}));
    const hanyaId = body.id != null ? Number(body.id) : null; // "Terbit sekarang" dari admin: satu post sahaja
    const semakAdmin = async () => {
      const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS")!;
      const db = createClient(url, publicKey, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
      const { data: isAdmin } = await db.rpc("is_admin");
      return !!isAdmin;
    };
    // Kawalan pemanggil: "Terbit sekarang" mesti admin; selain itu CRON_SECRET (jika ditetapkan) atau admin.
    const rahsia = Deno.env.get("CRON_SECRET");
    if (hanyaId != null || (rahsia && req.headers.get("x-cron-secret") !== rahsia)) {
      if (!(await semakAdmin())) return json({ error: "Tidak dibenarkan." }, 403);
    }

    // Suis Hidup / Jeda (jadual tetapan_jadual, migrasi 010). Bila dijeda, pencetus tidak buat apa-apa
    // (post tidak ditanda terlepas); "Terbit sekarang" oleh admin masih dibenarkan.
    const { data: tetapan, error: tErr } = await sv.from("tetapan_jadual").select("aktif").eq("id", 1).maybeSingle();
    const aktif = tErr || !tetapan ? true : tetapan.aktif !== false;
    if (!aktif && hanyaId == null) return json({ ok: true, dijeda: true, hasil: [] });

    const kini = Date.now();
    // 1) Baris "sedang" yang tersangkut > 15 minit (function terhenti di tengah jalan): tanda gagal, jangan cuba semula.
    await sv.from("jadual_siaran").update({ status: "gagal", ralat: "Terhenti semasa menerbitkan. Semak di Facebook/Threads sama ada post sudah keluar sebelum jadual semula." })
      .eq("status", "sedang").lt("dituntut_pada", new Date(kini - 15 * 60e3).toISOString());
    // 2) Terlepas terlalu lama: jangan terbit (elak letusan post sekali gus).
    await sv.from("jadual_siaran").update({ status: "terlepas", ralat: `Tidak diterbitkan kerana lewat lebih ${TERLEPAS_JAM} jam. Jadual semula di admin.` })
      .eq("status", "menunggu").lt("masa", new Date(kini - TERLEPAS_JAM * 3600e3).toISOString());

    const hasil: unknown[] = [];
    for (const saluran of ["facebook", "threads"] as const) {
      // 3) Ambil SATU baris yang sudah tiba masanya (atau baris yang diminta admin), dan tuntut secara atomik.
      let q = sv.from("jadual_siaran").select("id").eq("saluran", saluran).eq("status", "menunggu");
      q = hanyaId != null ? q.eq("id", hanyaId) : q.lte("masa", new Date(kini).toISOString());
      const { data: calon } = await q.order("masa").limit(1);
      if (!calon?.length) continue;
      const { data: dituntut } = await sv.from("jadual_siaran").update({ status: "sedang", dituntut_pada: new Date().toISOString() }).eq("id", calon[0].id).eq("status", "menunggu").select("*");
      const b = dituntut?.[0] as Baris | undefined;
      if (!b) continue;

      const { data: l } = await sv.from("listings").select("id, status, kawasan, gambar, fb_video_url").eq("id", b.listing_id).maybeSingle();
      if (!l || l.status === "draf" || (b.status_listing && l.status !== b.status_listing)) {
        const sebab = !l ? "Listing telah dipadam." : `Status listing berubah (${b.status_listing} → ${l.status}). Jana kapsyen baharu dan jadual semula.`;
        await sv.from("jadual_siaran").update({ status: "dibatalkan", ralat: sebab }).eq("id", b.id);
        hasil.push({ id: b.id, saluran, status: "dibatalkan", ralat: sebab });
        continue;
      }
      try {
        const r = saluran === "facebook" ? await terbitFacebook(sv, b, l as Listing) : await terbitThreads(sv, b, l as Listing);
        await sv.from("jadual_siaran").update({ status: "diterbitkan", pautan: r.pautan || null, ralat: r.amaran || null, diterbitkan_pada: new Date().toISOString() }).eq("id", b.id);
        hasil.push({ id: b.id, saluran, status: "diterbitkan", pautan: r.pautan });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        await sv.from("jadual_siaran").update({ status: "gagal", ralat: m }).eq("id", b.id);
        hasil.push({ id: b.id, saluran, status: "gagal", ralat: m });
      }
    }
    return json({ ok: true, aktif, hasil });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
