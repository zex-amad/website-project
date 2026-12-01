// Supabase Edge Function: threads-post
// Terbitkan listing ke akaun Threads Zack Ahmad terus melalui Threads API (graph.threads.com), tanpa aplikasi pihak ketiga.
//
// Secrets di Supabase › Edge Functions › Secrets (JANGAN letak di laman atau GitHub):
//   THREADS_APP_ID, THREADS_APP_SECRET – dari App Dashboard › App settings › Basic (Threads App ID / secret).
//   Sambungan dibuat dengan butang "Sambung Threads" di admin (OAuth, tanpa pop-up): token jangka panjang (60 hari)
//   dan ID pengguna disimpan dalam jadual peribadi public.rahsia_threads (hanya service role boleh baca),
//   dan diperbaharui secara automatik. Pilihan lama: THREADS_USER_ID + THREADS_TOKEN sebagai secrets.
//   Redirect Callback URL di app Meta: https://<projek>.supabase.co/functions/v1/threads-post
// Verify JWT dimatikan; function sendiri semak is_admin() guna sesi admin.

import { createClient } from "npm:@supabase/supabase-js@2";

const T = "https://graph.threads.com/v1.0";
const ADMIN = "https://zackahmad.my/admin.html";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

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

async function api(token: string, path: string, params: Record<string, string> = {}, method = "POST") {
  const q = new URLSearchParams({ ...params, access_token: token });
  const res = method === "GET" ? await fetch(`${T}/${path}?${q}`) : await fetch(`${T}/${path}`, { method: "POST", body: q });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    const hint = e.code === 190 ? " (token Threads tamat tempoh atau dibatalkan; jana semula THREADS_TOKEN)" : "";
    throw new Error(`Threads: ${e.error_user_msg || e.message || res.status}${hint}`);
  }
  return data;
}

// Token: guna token tersimpan (paling baharu), perbaharui jika lebih 7 hari, simpan semula.
async function getToken(admin: ReturnType<typeof createClient> | null, force = false) {
  let token = Deno.env.get("THREADS_TOKEN") || "";
  let uid = Deno.env.get("THREADS_USER_ID") || "";
  let at = 0;
  if (admin) {
    const { data } = await admin.from("rahsia_threads").select("token, user_id, dikemaskini").eq("id", 1).maybeSingle();
    if (data?.token) { token = data.token; at = new Date(data.dikemaskini).getTime(); }
    if (data?.user_id) uid = data.user_id;
  }
  if (!token || !uid) throw new Error("Threads belum disambung: tekan butang \"Sambung Threads\" di admin.");
  let refreshed = false;
  if (admin && (force || Date.now() - at > 7 * 864e5)) {
    const res = await fetch(`https://graph.threads.com/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(token)}`);
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.access_token) {
      token = d.access_token;
      await admin.from("rahsia_threads").upsert({ id: 1, token, dikemaskini: new Date().toISOString() });
      refreshed = true;
    }
  }
  return { token, uid, refreshed };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    const secretKey = key("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
    const appId = Deno.env.get("THREADS_APP_ID"), appSecret = Deno.env.get("THREADS_APP_SECRET");
    const redirectUri = `${url.replace(/^http:/, "https:")}/functions/v1/threads-post`;

    // Panggilan balik OAuth dari Threads (GET ?code=…&state=…): tukar kod -> token jangka panjang, simpan, kembali ke admin.
    if (req.method === "GET") {
      const q = new URL(req.url).searchParams;
      const back = (m: string) => Response.redirect(`${ADMIN}?threads=${encodeURIComponent(m)}`, 302);
      if (q.get("error")) return back("ralat: " + (q.get("error_description") || q.get("error")));
      const code = q.get("code"), state = q.get("state");
      if (!code || !state) return back("ralat: kod tiada");
      if (!secretKey || !appId || !appSecret) return back("ralat: THREADS_APP_ID / THREADS_APP_SECRET belum ditetapkan");
      const sv = createClient(url, secretKey);
      const { data: row } = await sv.from("rahsia_threads").select("state").eq("id", 1).maybeSingle();
      if (!row?.state || row.state !== state) return back("ralat: sesi sambungan tidak sah, cuba tekan Sambung Threads semula");
      const r1 = await fetch("https://graph.threads.com/oauth/access_token", { method: "POST", body: new URLSearchParams({ client_id: appId, client_secret: appSecret, code: code.replace(/#_$/, ""), grant_type: "authorization_code", redirect_uri: redirectUri }) });
      const d1 = await r1.json().catch(() => ({}));
      if (!d1.access_token) return back("ralat: " + (d1.error?.message || d1.error_message || "gagal tukar kod"));
      const r2 = await fetch(`https://graph.threads.com/access_token?grant_type=th_exchange_token&client_secret=${encodeURIComponent(appSecret)}&access_token=${encodeURIComponent(d1.access_token)}`);
      const d2 = await r2.json().catch(() => ({}));
      if (!d2.access_token) return back("ralat: " + (d2.error?.message || "gagal dapatkan token jangka panjang"));
      const me = await api(d2.access_token, "me", { fields: "id,username" }, "GET");
      await sv.from("rahsia_threads").upsert({ id: 1, token: d2.access_token, user_id: String(me.id || d1.user_id), state: null, dikemaskini: new Date().toISOString() });
      return back("ok:" + (me.username || ""));
    }

    if (!publicKey) return json({ error: "Kunci Supabase tiada dalam Edge Function." }, 500);
    const db = createClient(url, publicKey, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: isAdmin, error: adminErr } = await db.rpc("is_admin");
    if (adminErr) return json({ error: "Semakan admin gagal: " + adminErr.message }, 403);
    if (!isAdmin) return json({ error: "Hanya admin boleh terbitkan ke Threads. Sila log masuk semula." }, 403);
    const admin = secretKey ? createClient(url, secretKey) : null;

    const body = await req.json().catch(() => ({}));

    // Mula sambungan: jana state rawak, pulangkan pautan kebenaran Threads (dibuka dalam tab yang sama, tanpa pop-up).
    if (body.mula_sambung) {
      if (!admin) return json({ error: "Kunci service role Supabase tiada dalam Edge Function." }, 500);
      if (!appId || !appSecret) return json({ error: "Tetapkan THREADS_APP_ID dan THREADS_APP_SECRET di Supabase › Edge Functions › Secrets dahulu." }, 400);
      const state = crypto.randomUUID();
      const { data: ada } = await admin.from("rahsia_threads").select("id").eq("id", 1).maybeSingle();
      const { error: e1 } = ada
        ? await admin.from("rahsia_threads").update({ state }).eq("id", 1)
        : await admin.from("rahsia_threads").insert({ id: 1, state });
      if (e1) return json({ error: "Gagal simpan sesi: " + e1.message + " (sudah jalankan 008_threads.sql?)" }, 500);
      const auth = `https://threads.com/oauth/authorize?${new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, scope: "threads_basic,threads_content_publish,threads_manage_replies,threads_manage_insights", response_type: "code", state })}`;
      return json({ ok: true, url: auth, redirect_uri: redirectUri });
    }

    let tok;
    try { tok = await getToken(admin, !!body.refresh); } catch (e) { return json({ error: (e as Error).message, not_connected: true }, 400); }
    const token = tok.token, uid = tok.uid;

    // Kekal hidup: admin.html panggil ini sekali sehari supaya token tidak tamat tempoh.
    if (body.refresh) return json({ ok: true, refreshed: tok.refreshed, simpan: !!admin });

    if (body.test) {
      const me = await api(token, "me", { fields: "id,username" }, "GET");
      return json({ ok: true, test: true, akaun: me.username, id: me.id, auto_perbaharui: !!admin });
    }

    const { id, text, reply_text, video_url, guna_video, carousel, sorok } = body;
    if (id == null || !text) return json({ error: "ID listing atau teks tiada." }, 400);
    const { data: l, error } = await db.from("listings").select("*").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);
    if (l.status === "draf") return json({ error: "Listing draf tidak boleh diterbitkan." }, 400);

    const photos: string[] = (l.gambar ?? []).map((g: { url: string }) => g.url).filter(Boolean);
    const video = guna_video ? (video_url || l.fb_video_url || "") : "";
    const tunggu = async (cid: string, lama: boolean) => {
      for (let i = 0; i < (lama ? 40 : 15); i++) {
        await sleep(i === 0 ? 2000 : 3000);
        const st = await api(token, cid, { fields: "status,error_message" }, "GET");
        if (st.status === "FINISHED" || st.status === "PUBLISHED") return;
        if (st.status === "ERROR" || st.status === "EXPIRED") throw new Error("Threads menolak media: " + (st.error_message || st.status));
      }
    };
    const teks = String(text).slice(0, 500);
    let cid: string;
    if (video) {
      cid = (await api(token, `${uid}/threads`, { media_type: "VIDEO", video_url: video, text: teks })).id;
      await tunggu(cid, true);
    } else if (carousel && photos.length >= 2) {
      // Carousel: sehingga 10 gambar (gambar pertama = gambar utama listing).
      const anak: string[] = [];
      for (const url of photos.slice(0, 10)) {
        anak.push((await api(token, `${uid}/threads`, { media_type: "IMAGE", image_url: url, is_carousel_item: "true" })).id);
      }
      for (const a of anak) await tunggu(a, false);
      cid = (await api(token, `${uid}/threads`, { media_type: "CAROUSEL", children: anak.join(","), text: teks })).id;
      await tunggu(cid, false);
    } else if (photos.length) {
      cid = (await api(token, `${uid}/threads`, { media_type: "IMAGE", image_url: photos[0], text: teks })).id;
      await tunggu(cid, false);
    } else {
      cid = (await api(token, `${uid}/threads`, { media_type: "TEXT", text: teks })).id;
      await tunggu(cid, false);
    }
    const pub = await api(token, `${uid}/threads_publish`, { creation_id: cid });
    let pautan = "";
    try { pautan = (await api(token, pub.id, { fields: "permalink" }, "GET")).permalink || ""; } catch { /* pautan tidak penting */ }

    // Balasan 2/2 dengan pautan listing (pautan tidak diletak dalam post utama).
    let balasan = false, balasanRalat = "";
    if (reply_text && String(reply_text).trim()) {
      try {
        // Pratonton pautan: guna halaman listing penuh (ada tag OG), bukan pautan pendek/WhatsApp yang hanya melencong.
        const slug = l.slug || [l.jenis, l.taman, l.kawasan, l.id].filter(Boolean).join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        const pautanListing = `https://zackahmad.my/hartanah/${slug}/?utm_source=threads&utm_medium=post`;
        const cuba = async (extra: Record<string, string>) => {
          const r = await api(token, `${uid}/threads`, { media_type: "TEXT", text: String(reply_text).slice(0, 500), reply_to_id: pub.id, ...extra });
          await tunggu(r.id, false);
          await api(token, `${uid}/threads_publish`, { creation_id: r.id });
        };
        // Harga disorok -> pratonton guna pautan pendek (tag OG tanpa harga); jika tidak, halaman listing penuh.
        const pendek = `https://zackahmad.my/thrds/lid${l.id}/`;
        const pilihan = sorok ? [pendek, pautanListing] : [pautanListing, pendek];
        let akhir: Error | null = null;
        for (const u of pilihan) {
          try { await cuba({ link_attachment: u }); akhir = null; break; }
          catch (e1) { akhir = e1 as Error; if (!/link/i.test(akhir.message)) throw akhir; }
        }
        if (akhir) throw akhir;
        balasan = true;
      } catch (e) { balasanRalat = (e as Error).message; }
    }

    const at = new Date().toISOString();
    const { error: upErr } = await db.from("listings").update({ threads_dihantar_pada: at, threads_pautan: pautan || null }).eq("id", id);
    const warn = [upErr ? "gagal tanda dalam pangkalan data: " + upErr.message : "", balasanRalat ? "post utama diterbitkan, tetapi balasan 2/2 gagal: " + balasanRalat : ""].filter(Boolean).join("; ");
    return json({ ok: true, balasan, threads_dihantar_pada: at, threads_pautan: pautan || null, warning: warn || undefined });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
