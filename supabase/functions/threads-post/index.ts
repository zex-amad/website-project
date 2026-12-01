// Supabase Edge Function: threads-post
// Terbitkan listing ke akaun Threads Zack Ahmad terus melalui Threads API (graph.threads.com), tanpa aplikasi pihak ketiga.
//
// Secrets di Supabase › Edge Functions › Secrets (JANGAN letak di laman atau GitHub):
//   THREADS_USER_ID – ID pengguna Threads
//   THREADS_TOKEN   – token jangka panjang Threads (sah 60 hari). Function ini memperbaharuinya secara automatik
//                     dan menyimpan token baharu dalam jadual peribadi public.rahsia_threads (hanya service role boleh baca).
// Verify JWT dimatikan; function sendiri semak is_admin() guna sesi admin.

import { createClient } from "npm:@supabase/supabase-js@2";

const T = "https://graph.threads.com/v1.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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
  let at = 0;
  if (admin) {
    const { data } = await admin.from("rahsia_threads").select("token, dikemaskini").eq("id", 1).maybeSingle();
    if (data?.token) { token = data.token; at = new Date(data.dikemaskini).getTime(); }
  }
  if (!token) throw new Error("Threads belum disambung: tetapkan THREADS_USER_ID dan THREADS_TOKEN di Supabase › Edge Functions › Secrets.");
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
  return { token, refreshed };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    const secretKey = key("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
    if (!publicKey) return json({ error: "Kunci Supabase tiada dalam Edge Function." }, 500);
    const db = createClient(url, publicKey, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: isAdmin, error: adminErr } = await db.rpc("is_admin");
    if (adminErr) return json({ error: "Semakan admin gagal: " + adminErr.message }, 403);
    if (!isAdmin) return json({ error: "Hanya admin boleh terbitkan ke Threads. Sila log masuk semula." }, 403);
    const admin = secretKey ? createClient(url, secretKey) : null;

    const uid = Deno.env.get("THREADS_USER_ID");
    if (!uid) return json({ error: "Threads belum disambung: tetapkan THREADS_USER_ID dan THREADS_TOKEN di Secrets.", not_connected: true }, 400);
    const body = await req.json().catch(() => ({}));

    let tok;
    try { tok = await getToken(admin, !!body.refresh); } catch (e) { return json({ error: (e as Error).message, not_connected: true }, 400); }
    const token = tok.token;

    // Kekal hidup: admin.html panggil ini sekali sehari supaya token tidak tamat tempoh.
    if (body.refresh) return json({ ok: true, refreshed: tok.refreshed, simpan: !!admin });

    if (body.test) {
      const me = await api(token, "me", { fields: "id,username" }, "GET");
      return json({ ok: true, test: true, akaun: me.username, id: me.id, auto_perbaharui: !!admin });
    }

    const { id, text, video_url, guna_video } = body;
    if (id == null || !text) return json({ error: "ID listing atau teks tiada." }, 400);
    const { data: l, error } = await db.from("listings").select("*").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);
    if (l.status === "draf") return json({ error: "Listing draf tidak boleh diterbitkan." }, 400);

    const photo = (l.gambar ?? []).map((g: { url: string }) => g.url).find(Boolean);
    const video = guna_video ? (video_url || l.fb_video_url || "") : "";
    const params: Record<string, string> = { text: String(text).slice(0, 500) };
    if (video) Object.assign(params, { media_type: "VIDEO", video_url: video });
    else if (photo) Object.assign(params, { media_type: "IMAGE", image_url: photo });
    else params.media_type = "TEXT";

    const c = await api(token, `${uid}/threads`, params);
    // Tunggu bekas media siap diproses (gambar: beberapa saat; video: sehingga ~2 minit).
    for (let i = 0; i < (video ? 40 : 15); i++) {
      await sleep(i === 0 ? 2000 : 3000);
      const s = await api(token, c.id, { fields: "status,error_message" }, "GET");
      if (s.status === "FINISHED" || s.status === "PUBLISHED") break;
      if (s.status === "ERROR" || s.status === "EXPIRED") throw new Error("Threads menolak media: " + (s.error_message || s.status));
    }
    const pub = await api(token, `${uid}/threads_publish`, { creation_id: c.id });
    let pautan = "";
    try { pautan = (await api(token, pub.id, { fields: "permalink" }, "GET")).permalink || ""; } catch { /* pautan tidak penting */ }

    const at = new Date().toISOString();
    const { error: upErr } = await db.from("listings").update({ threads_dihantar_pada: at, threads_pautan: pautan || null }).eq("id", id);
    return json({ ok: true, threads_dihantar_pada: at, threads_pautan: pautan || null, warning: upErr ? "Diterbitkan, tetapi gagal tanda dalam pangkalan data: " + upErr.message : undefined });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
