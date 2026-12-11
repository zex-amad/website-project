// Supabase Edge Function: telegram-story
// Hantar gambar story 1080×1920 (dijana di admin.html, sama seperti WhatsApp Status) ke Telegram Story akaun Zack,
// melalui bot yang disambung di Telegram › Tetapan › Telegram Business › Chatbots (perlu Telegram Premium).
// API rasmi: Bot API postStory (hak "Manage stories" / can_manage_stories).
//
// Tetapan di Supabase:
// - Verify JWT: MATIKAN (sama seperti telegram-post); function semak is_admin() dengan sesi admin.
// - Secrets sedia ada: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET (untuk mod "sambung" sahaja).
// - Jalankan migrasi 011_telegram_story.sql dahulu.
//
// Mod permintaan (JSON):
//   { status: true }   -> laporan sambungan (webhook terima business_connection? bot disambung? hak story?)
//   { sambung: true }  -> tambah "business_connection" ke allowed_updates webhook telegram-masuk (sekali sahaja)
//   { id, gambar_b64, caption, tempoh_jam } -> post story (gambar JPEG base64, 1080×1920)

import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://zackahmad.my";
// Kawasan boleh tekan pada gambar (pil "🔗 Detail penuh" yang dilukis admin.html di penjuru kanan atas), dalam %.
const KAWASAN_PAUTAN = { x_percentage: 75.19, y_percentage: 11.35, width_percentage: 39.26, height_percentage: 3.96, rotation_angle: 0, corner_radius_percentage: 3.5 };
const WEBHOOK_WAJIB = ["channel_post", "edited_channel_post", "message", "edited_message", "business_connection"];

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

async function tg(token: string, method: string, payload: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  const out = await res.json();
  if (!out.ok) throw new Error(`Telegram: ${out.description ?? res.status}`);
  return out.result;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    if (!publicKey) return json({ error: "Kunci Supabase tiada dalam Edge Function." }, 500);
    if (!token) return json({ error: "TELEGRAM_BOT_TOKEN belum ditetapkan di Secrets." }, 500);

    const db = createClient(url, publicKey, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: isAdmin, error: adminErr } = await db.rpc("is_admin");
    if (adminErr) return json({ error: "Semakan admin gagal: " + adminErr.message }, 403);
    if (!isAdmin) return json({ error: "Hanya admin boleh hantar Telegram Story. Sila log masuk semula." }, 403);

    const body = await req.json().catch(() => ({}));

    // Sambungan business terkini (diisi oleh telegram-masuk)
    const { data: sambungan, error: sbErr } = await db.from("telegram_business").select("*")
      .order("dikemaskini", { ascending: false }).limit(1).maybeSingle();
    if (sbErr) {
      return json({ error: /telegram_business/.test(sbErr.message) ? "Jalankan migrasi 011_telegram_story.sql dahulu." : sbErr.message }, 500);
    }

    if (body.status || body.sambung) {
      const me = await tg(token, "getMe", {});
      const info = await tg(token, "getWebhookInfo", {});
      const allowed: string[] | undefined = info.allowed_updates;
      // Tiada senarai = Telegram hantar semua jenis (termasuk business_connection)
      let webhookOk = !allowed || allowed.includes("business_connection");
      let dikemaskini = false;
      if (body.sambung && !webhookOk) {
        if (!info.url) return json({ error: "Webhook telegram-masuk belum ditetapkan. Tetapkan webhook dahulu." }, 400);
        const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
        if (!secret) return json({ error: "TELEGRAM_WEBHOOK_SECRET tiada di Secrets." }, 500);
        const baru = Array.from(new Set([...(allowed ?? []), ...WEBHOOK_WAJIB]));
        await tg(token, "setWebhook", { url: info.url, secret_token: secret, allowed_updates: baru, max_connections: info.max_connections ?? 1 });
        webhookOk = true;
        dikemaskini = true;
      }
      return json({
        ok: true,
        bot: "@" + me.username,
        business_mode: !!me.can_connect_to_business,
        webhook_ok: webhookOk,
        webhook_dikemaskini: dikemaskini,
        allowed_updates: allowed ?? "semua",
        sambungan: sambungan ? { nama: sambungan.user_nama, aktif: sambungan.aktif, boleh_story: sambungan.boleh_story, dikemaskini: sambungan.dikemaskini } : null,
      });
    }

    // ---- Post story ----
    const { id, gambar_b64, caption } = body;
    if (id === undefined || id === null) return json({ error: "ID listing tiada dalam permintaan." }, 400);
    if (!gambar_b64) return json({ error: "Gambar story tiada." }, 400);
    if (!sambungan) return json({ error: "Bot belum disambung ke akaun Telegram Zack. Ikut langkah sambungan (Telegram Business › Chatbots).", not_connected: true }, 400);
    if (!sambungan.aktif) return json({ error: "Sambungan bot di Telegram Business telah diputuskan. Sambung semula di Telegram › Tetapan › Telegram Business › Chatbots.", not_connected: true }, 400);
    if (!sambungan.boleh_story) return json({ error: "Bot disambung tetapi tiada kebenaran \"Manage stories\". Hidupkan di Telegram › Telegram Business › Chatbots › bot ini.", not_connected: true }, 400);

    const { data: l, error } = await db.from("listings").select("id,status").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);
    if (l.status !== "dijual" && l.status !== "terjual") return json({ error: "Hanya listing Dijual atau Terjual boleh dihantar." }, 400);

    const bait = Uint8Array.from(atob(String(gambar_b64).replace(/^data:[^,]+,/, "")), (c) => c.charCodeAt(0));
    if (bait.length > 10_000_000) return json({ error: "Gambar melebihi 10 MB." }, 400);
    const jam = [6, 12, 24, 48].includes(Number(body.tempoh_jam)) ? Number(body.tempoh_jam) : 24;

    const fd = new FormData();
    fd.append("business_connection_id", sambungan.id);
    fd.append("content", JSON.stringify({ type: "photo", photo: "attach://foto" }));
    fd.append("foto", new Blob([bait], { type: "image/jpeg" }), `story-${id}.jpg`);
    fd.append("active_period", String(jam * 3600));
    if (caption) fd.append("caption", String(caption).slice(0, 2048));
    fd.append("areas", JSON.stringify([{ position: KAWASAN_PAUTAN, type: { type: "link", url: `${SITE}/tgst/lid${id}` } }]));
    const res = await fetch(`https://api.telegram.org/bot${token}/postStory`, { method: "POST", body: fd });
    const out = await res.json();
    if (!out.ok) {
      const d = String(out.description ?? res.status);
      const sebab = /PREMIUM|premium/.test(d) ? " (Telegram minta Premium untuk tindakan ini)"
        : /BUSINESS_CONNECTION|not found|invalid/i.test(d) ? " (sambungan bot tidak sah – sambung semula di Telegram Business)"
        : /STORIES_TOO_MUCH/.test(d) ? " (had story aktif dicapai – tunggu story lama tamat)" : "";
      return json({ error: "Telegram: " + d + sebab }, 400);
    }

    const pada = new Date().toISOString();
    const { error: upErr } = await db.from("listings").update({ telegram_story_pada: pada }).eq("id", id);
    return json({ ok: true, telegram_story_pada: pada, tempoh_jam: jam, warning: upErr ? "Dihantar, tetapi gagal tanda: " + upErr.message : undefined });
  } catch (e) {
    return json({ error: msg(e) }, 500);
  }
});
