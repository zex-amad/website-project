// Supabase Edge Function: gbp-post
// Siarkan listing ke Google Business Profile (post "Kemas kini") bila Zack terbitkan listing Dijual
// atau tanda Terjual di admin.html. Teks post dijana oleh admin.html (gbpText) supaya sama dengan pratonton.
//
// Secrets di Supabase › Edge Functions › Secrets (JANGAN letak di laman atau GitHub):
//   GBP_CLIENT_ID, GBP_CLIENT_SECRET  – OAuth client (Google Cloud projek zackahmad-gbp)
//   GBP_REFRESH_TOKEN                 – dari OAuth Playground, skop business.manage
//   GBP_LOCATION (pilihan)            – "accounts/123/locations/456" jika akaun ada lebih dari satu profil
// Verify JWT dimatikan; function sendiri semak is_admin() guna sesi admin (sama seperti telegram-post).

import { createClient } from "npm:@supabase/supabase-js@2";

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

async function accessToken() {
  const id = Deno.env.get("GBP_CLIENT_ID"), secret = Deno.env.get("GBP_CLIENT_SECRET"), refresh = Deno.env.get("GBP_REFRESH_TOKEN");
  if (!id || !secret || !refresh) throw new Error("Google Business belum disambung: tetapkan GBP_CLIENT_ID, GBP_CLIENT_SECRET dan GBP_REFRESH_TOKEN di Secrets.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const out = await res.json();
  if (!res.ok) {
    const hint = out.error === "invalid_grant" ? " (Refresh token tamat/dibatalkan – jana semula di OAuth Playground; pastikan OAuth consent screen berstatus 'In production'.)" : "";
    throw new Error(`Log masuk Google gagal: ${out.error_description || out.error || res.status}${hint}`);
  }
  return out.access_token as string;
}

async function gapi(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = await res.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) {
    const msg = body?.error?.message || body?.raw || String(res.status);
    const detail = JSON.stringify(body?.error?.details ?? "").slice(0, 400);
    throw new Error(`Google API ${res.status}: ${msg}${detail && detail !== '""' ? " " + detail : ""}`);
  }
  return body;
}

// Senarai semua profil perniagaan yang akaun ini boleh urus.
async function listLocations(token: string) {
  const acc = await gapi(token, "https://mybusinessaccountmanagement.googleapis.com/v1/accounts");
  const out: { location: string; title: string; website?: string; account: string }[] = [];
  for (const a of acc.accounts ?? []) {
    let pageToken = "";
    do {
      const r = await gapi(token, `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?readMask=name,title,websiteUri&pageSize=100${pageToken ? "&pageToken=" + pageToken : ""}`);
      for (const l of r.locations ?? []) out.push({ location: `${a.name}/${l.name}`, title: l.title, website: l.websiteUri, account: a.accountName || a.name });
      pageToken = r.nextPageToken || "";
    } while (pageToken);
  }
  return out;
}

async function resolveLocation(token: string) {
  const fixed = Deno.env.get("GBP_LOCATION");
  if (fixed) return { location: fixed.trim(), title: "" };
  const all = await listLocations(token);
  if (all.length === 1) return all[0];
  if (!all.length) throw new Error("Tiada Google Business Profile dijumpai untuk akaun Google ini. Jana refresh token dengan akaun pemilik profil.");
  const mine = all.filter((l) => /zackahmad\.my/i.test(l.website || ""));
  if (mine.length === 1) return mine[0];
  throw new Error("Akaun ini urus lebih dari satu profil. Tetapkan secret GBP_LOCATION kepada salah satu: " + all.map((l) => `${l.location} (${l.title})`).join("; "));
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
    if (!isAdmin) return json({ error: "Hanya admin boleh siarkan ke Google Business. Sila log masuk semula." }, 403);

    const body = await req.json();
    let token: string;
    try { token = await accessToken(); } catch (e) { return json({ error: (e as Error).message, not_connected: true }, 400); }

    // Mod ujian: senaraikan profil yang boleh diurus, tanpa menyiarkan apa-apa.
    if (body.test) {
      const all = await listLocations(token);
      let chosen = null;
      try { chosen = await resolveLocation(token); } catch (e) { return json({ ok: false, locations: all, error: (e as Error).message }); }
      return json({ ok: true, test: true, locations: all, chosen });
    }

    const { id, summary, link, force } = body;
    if (id == null || !summary) return json({ error: "ID listing atau teks post tiada." }, 400);
    const { data: l, error } = await db.from("listings").select("*").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);
    if (l.status !== "dijual" && l.status !== "terjual") return json({ skipped: "Hanya listing Dijual atau Terjual disiarkan." });
    const col = l.status === "terjual" ? "gbp_terjual_dihantar_pada" : "gbp_dihantar_pada";
    if (l[col] && !force) return json({ skipped: "Listing ini sudah disiarkan ke Google Business sebelum ini." });

    const loc = await resolveLocation(token);
    const photo = (l.gambar ?? []).map((g: { url: string }) => g.url).find(Boolean);
    const post: Record<string, unknown> = {
      languageCode: "ms",
      summary: String(summary).slice(0, 1500),
      topicType: "STANDARD",
      callToAction: { actionType: "LEARN_MORE", url: link || "https://zackahmad.my/" },
    };
    if (photo) post.media = [{ mediaFormat: "PHOTO", sourceUrl: photo }];

    let created;
    try {
      created = await gapi(token, `https://mybusiness.googleapis.com/v4/${loc.location}/localPosts`, { method: "POST", body: JSON.stringify(post) });
    } catch (e) {
      // Gambar kadang-kadang ditolak (saiz/format). Cuba sekali lagi tanpa gambar supaya post tetap keluar.
      if (!photo) throw e;
      delete post.media;
      created = await gapi(token, `https://mybusiness.googleapis.com/v4/${loc.location}/localPosts`, { method: "POST", body: JSON.stringify(post) });
      created._tanpa_gambar = (e as Error).message;
    }

    const at = new Date().toISOString();
    const upd: Record<string, unknown> = { [col]: at, gbp_pautan: created.searchUrl || null };
    const { error: upErr } = await db.from("listings").update(upd).eq("id", id);
    return json({
      ok: true, [col]: at, gbp_pautan: created.searchUrl || null, state: created.state, location: loc.title || loc.location,
      warning: [created._tanpa_gambar ? "Disiarkan TANPA gambar: " + created._tanpa_gambar : "", upErr ? "Gagal tanda dalam pangkalan data: " + upErr.message : ""].filter(Boolean).join(" ") || undefined,
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
