// Supabase Edge Function: facebook-post
// Terbitkan listing ke Facebook Page Zack Ahmad terus melalui Meta Graph API (tanpa aplikasi pihak ketiga).
// Dipanggil dari admin.html: post gambar + kapsyen, Reels (video), atau Story (gambar/video).
//
// Secrets di Supabase › Edge Functions › Secrets (JANGAN letak di laman atau GitHub):
//   FB_PAGE_ID     – ID Page Facebook
//   FB_PAGE_TOKEN  – Page access token jangka panjang (Expires: Never) dari app "Autopost"
// Verify JWT dimatikan; function sendiri semak is_admin() guna sesi admin (sama seperti gbp-post).

import { createClient } from "npm:@supabase/supabase-js@2";

const GV = "v26.0";
const G = `https://graph.facebook.com/${GV}`;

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

// Panggilan Graph API (POST borang / GET). Ralat Facebook dijadikan mesej Bahasa Melayu ringkas.
async function graph(token: string, path: string, params: Record<string, string> = {}, method = "POST") {
  const q = new URLSearchParams({ ...params, access_token: token });
  const res = method === "GET"
    ? await fetch(`${G}/${path}?${q}`)
    : await fetch(`${G}/${path}`, { method: "POST", body: q });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    let hint = "";
    if (e.code === 190) hint = " (token Facebook tidak sah atau telah dibatalkan; jana semula FB_PAGE_TOKEN)";
    else if (e.code === 200 || e.code === 10) hint = " (token tiada kebenaran yang cukup: pages_manage_posts / publish_video)";
    throw new Error(`Facebook: ${e.message || res.status}${hint}`);
  }
  return data;
}

// Muat naik video ke Facebook dari URL awam (Supabase Storage) untuk Reels / Story video.
async function uploadVideo(token: string, uploadUrl: string, videoUrl: string) {
  const res = await fetch(uploadUrl, { method: "POST", headers: { Authorization: `OAuth ${token}`, file_url: videoUrl } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || data.success === false) {
    throw new Error("Facebook gagal menerima video: " + ((data.error && (data.error.message || data.error.error_user_msg)) || data.debug_info?.message || res.status));
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    if (!publicKey) return json({ error: "Kunci Supabase tiada dalam Edge Function." }, 500);
    const db = createClient(url, publicKey, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: isAdmin, error: adminErr } = await db.rpc("is_admin");
    if (adminErr) return json({ error: "Semakan admin gagal: " + adminErr.message }, 403);
    if (!isAdmin) return json({ error: "Hanya admin boleh terbitkan ke Facebook. Sila log masuk semula." }, 403);

    const page = Deno.env.get("FB_PAGE_ID"), token = Deno.env.get("FB_PAGE_TOKEN");
    if (!page || !token) return json({ error: "Facebook belum disambung: tetapkan FB_PAGE_ID dan FB_PAGE_TOKEN di Supabase › Edge Functions › Secrets.", not_connected: true }, 400);

    const body = await req.json().catch(() => ({}));

    // Mod ujian: semak token & Page, tanpa menerbitkan apa-apa.
    if (body.test) {
      const p = await graph(token, page, { fields: "id,name,link" }, "GET");
      return json({ ok: true, test: true, page: { id: p.id, name: p.name, link: p.link } });
    }

    const { id, jenis, message, link, video_url } = body;
    if (id == null) return json({ error: "ID listing tiada." }, 400);
    if (!["post", "reels", "story"].includes(jenis)) return json({ error: "Jenis mesti post, reels atau story." }, 400);
    const { data: l, error } = await db.from("listings").select("*").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);
    if (l.status === "draf") return json({ error: "Listing draf tidak boleh diterbitkan ke Facebook." }, 400);

    const photo = (l.gambar ?? []).map((g: { url: string }) => g.url).find(Boolean);
    const video = video_url || l.fb_video_url || "";
    const text = String(message || "").slice(0, 5000);
    let pautan = "";
    let col = "";

    if (jenis === "post") {
      if (!text) return json({ error: "Kapsyen kosong." }, 400);
      // Gambar pilihan Zack (sehingga 4, ikut susunan); hanya URL yang memang milik listing ini diterima.
      const semua: string[] = (l.gambar ?? []).map((g: { url: string }) => g.url).filter(Boolean);
      const pilih: string[] = Array.isArray(body.gambar) ? body.gambar.filter((u: string) => semua.includes(u)).slice(0, 4) : (photo ? [photo] : []);
      if (pilih.length >= 2) {
        // Post berbilang gambar: muat naik setiap gambar tanpa terbit, kemudian satu post dengan attached_media (susunan dikekalkan).
        const att: Record<string, string> = {};
        for (let i = 0; i < pilih.length; i++) {
          const up = await graph(token, `${page}/photos`, { url: pilih[i], published: "false" });
          att[`attached_media[${i}]`] = JSON.stringify({ media_fbid: String(up.id) });
        }
        const r = await graph(token, `${page}/feed`, { message: text, ...att });
        pautan = `https://www.facebook.com/${r.id}`;
      } else if (pilih.length === 1) {
        const r = await graph(token, `${page}/photos`, { url: pilih[0], message: text });
        pautan = `https://www.facebook.com/${r.post_id || r.id}`;
      } else {
        const r = await graph(token, `${page}/feed`, { message: text, ...(link ? { link } : {}) });
        pautan = `https://www.facebook.com/${r.id}`;
      }
      col = "fb_dihantar_pada";
    } else if (jenis === "reels") {
      if (!video) return json({ error: "Muat naik video MP4 dahulu untuk Reels." }, 400);
      const start = await graph(token, `${page}/video_reels`, { upload_phase: "start" });
      await uploadVideo(token, start.upload_url || `https://rupload.facebook.com/video-upload/${GV}/${start.video_id}`, video);
      await graph(token, `${page}/video_reels`, { upload_phase: "finish", video_id: String(start.video_id), video_state: "PUBLISHED", description: text });
      pautan = `https://www.facebook.com/reel/${start.video_id}`;
      col = "fb_reels_pada";
    } else {
      // Story: video jika ada, jika tidak gambar utama. Story tiada kapsyen.
      if (video) {
        const start = await graph(token, `${page}/video_stories`, { upload_phase: "start" });
        await uploadVideo(token, start.upload_url || `https://rupload.facebook.com/video-upload/${GV}/${start.video_id}`, video);
        const fin = await graph(token, `${page}/video_stories`, { upload_phase: "finish", video_id: String(start.video_id) });
        pautan = fin.post_id ? `https://www.facebook.com/${fin.post_id}` : "";
      } else if (photo) {
        const up = await graph(token, `${page}/photos`, { url: photo, published: "false" });
        const st = await graph(token, `${page}/photo_stories`, { photo_id: String(up.id) });
        pautan = st.post_id ? `https://www.facebook.com/${st.post_id}` : "";
      } else {
        return json({ error: "Listing ini tiada gambar atau video untuk Story." }, 400);
      }
      col = "fb_story_pada";
    }

    const at = new Date().toISOString();
    const upd: Record<string, unknown> = { [col]: at };
    if (pautan) upd.fb_pautan = pautan;
    if (video_url) upd.fb_video_url = video_url;
    const { error: upErr } = await db.from("listings").update(upd).eq("id", id);
    return json({ ok: true, jenis, [col]: at, fb_pautan: pautan || null, warning: upErr ? "Diterbitkan, tetapi gagal tanda dalam pangkalan data: " + upErr.message : undefined });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
