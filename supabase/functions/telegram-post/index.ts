// Supabase Edge Function: telegram-post
// Hantar listing "Dijual" ke Telegram channel apabila Zack tekan "Simpan & terbitkan" di admin.html.
//
// Secrets yang perlu ditetapkan di Supabase › Edge Functions › Secrets:
//   TELEGRAM_BOT_TOKEN  – token dari @BotFather (JANGAN letak di laman atau GitHub)
//   TELEGRAM_CHAT_ID    – @namachannel (channel awam) atau -100xxxxxxxxxx (channel peribadi)
// Kunci rahsia Supabase TIDAK diperlukan: function guna sesi admin yang log masuk.

import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://zackahmad.my";
const WHATSAPP = "60196071970";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// Baca kunci baharu (SUPABASE_*_KEYS) atau kunci lama (SUPABASE_ANON_KEY / SERVICE_ROLE_KEY)
function key(legacy: string, modern: string): string | undefined {
  const old = Deno.env.get(legacy);
  if (old) return old;
  const raw = Deno.env.get(modern);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "string") return parsed;
    return parsed.default ?? Object.values(parsed)[0];
  } catch {
    return raw;
  }
}

function esc(s: unknown) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
}

function rm(n: unknown) {
  return n === null || n === undefined || n === "" ? null : Number(n).toLocaleString("en-MY");
}

// Mesej 1 (teks): penerangan penuh + pautan WhatsApp + footer 4 baris. Tiada pautan ke zackahmad.my (keputusan Zack, 13 Dis 2026).
// Mesej teks Telegram had 4,096 aksara -> penerangan panjang dipecah kepada beberapa mesej.
const FOOTER = "Zack Ahmad\n0196071970\nREN36121\nLegacy Real Property Sdn Bhd";
function mesejTeks(l: Record<string, any>): string[] {
  const tajuk = `${l.jenis} di ${l.taman}, ${l.kawasan}`;
  const wa = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Salam Zack, saya berminat nak CoA unit ${tajuk} (ID #${l.id}).`)}`;
  const hujung = `📲 <a href="${wa}">WhatsApp Zack</a>\n\n${FOOTER}`;
  let desc = String(l.penerangan ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!desc) {
    // tiada penerangan: guna butiran asas supaya mesej tidak kosong
    const specs = [
      l.bilik != null ? `${l.bilik} bilik` : "", l.bilik_air != null ? `${l.bilik_air} bilik air` : "",
      l.keluasan_kps != null ? `${rm(l.keluasan_kps)} kps` : "", l.pegangan || "",
    ].filter(Boolean).join(" · ");
    desc = [`${l.jenis} di ${l.taman}, ${l.kawasan}`, rm(l.harga) ? `RM ${rm(l.harga)}` : "", specs].filter(Boolean).join("\n");
  }
  const HAD = 4096 - `📲 WhatsApp Zack\n\n${FOOTER}`.length - 40; // had dikira pada teks yang dipapar (tanpa tag HTML)
  const bahagian: string[] = [];
  let baki = esc(desc);
  while (baki.length > HAD) {
    let potong = baki.lastIndexOf("\n", HAD);
    if (potong < HAD * 0.5) potong = baki.lastIndexOf(" ", HAD);
    if (potong < HAD * 0.5) potong = HAD;
    bahagian.push(baki.slice(0, potong).trim());
    baki = baki.slice(potong).trim();
  }
  bahagian.push(`${baki}\n\n${hujung}`);
  return bahagian;
}

function chatInfo(c: Record<string, any> | undefined) {
  if (!c) return {};
  return {
    chat_id: c.id,
    chat_type: c.type, // channel | group | supergroup | private
    chat_title: c.title ?? [c.first_name, c.last_name].filter(Boolean).join(" "),
    chat_username: c.username ? "@" + c.username : null,
  };
}

async function tg(token: string, method: string, payload: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const out = await res.json();
  if (!out.ok) throw new Error(`Telegram: ${out.description ?? res.status}`);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = key("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const chat = Deno.env.get("TELEGRAM_CHAT_ID");
    if (!publicKey) return json({ error: "Kunci Supabase tiada dalam Edge Function." }, 500);
    if (!token || !chat) return json({ error: "TELEGRAM_BOT_TOKEN atau TELEGRAM_CHAT_ID belum ditetapkan di Secrets." }, 500);

    // 1. Pastikan pemanggil ialah admin (log masuk di admin.html).
    //    Semua bacaan/tulisan guna sesi admin itu sendiri (dibenarkan oleh RLS),
    //    jadi kunci rahsia Supabase tidak diperlukan.
    const authHeader = req.headers.get("Authorization") ?? "";
    const asUser = createClient(url, publicKey, { global: { headers: { Authorization: authHeader } } });
    const { data: isAdmin, error: adminErr } = await asUser.rpc("is_admin");
    if (adminErr) return json({ error: "Semakan admin gagal: " + adminErr.message }, 403);
    if (!isAdmin) return json({ error: "Hanya admin boleh hantar ke Telegram. Sila log masuk semula." }, 403);

    const body = await req.json();

    // Mod ujian: hantar mesej ujian dan laporkan ke mana ia pergi
    if (body.test) {
      let info: Record<string, unknown> = {};
      try {
        const me = await tg(token, "getMe", {});
        info.bot = "@" + me.result.username;
      } catch (e) {
        return json({ error: "Token bot tidak sah: " + (e instanceof Error ? e.message : String(e)) }, 400);
      }
      try {
        const c = await tg(token, "getChat", { chat_id: chat });
        info = { ...info, ...chatInfo(c.result) };
      } catch (e) {
        return json({ ...info, error: `Bot tidak dapat cari chat "${chat}": ` + (e instanceof Error ? e.message : String(e)) }, 400);
      }
      const sent = await tg(token, "sendMessage", { chat_id: chat, text: "✅ Ujian sambungan bot Zack Ahmad. Jika anda nampak mesej ini di channel, sambungan berjaya." });
      return json({ ok: true, test: true, ...info, sent_to: chatInfo(sent.result.chat) });
    }

    // 2. Ambil listing
    const { id, force } = body;
    if (id === undefined || id === null) return json({ error: "ID listing tiada dalam permintaan." }, 400);
    const db = asUser;
    const { data: l, error } = await db.from("listings").select("*").eq("id", id).maybeSingle();
    if (error) return json({ error: `Gagal baca listing #${id}: ${error.message}` }, 500);
    if (!l) return json({ error: `Listing #${id} tidak dijumpai.` }, 404);

    if (l.status !== "dijual") return json({ skipped: "Hanya listing berstatus Dijual dihantar." });
    if (!l.hantar_telegram) return json({ skipped: "Pilihan 'Hantar ke Telegram' tidak ditanda." });
    if (l.telegram_dihantar_pada && !force) return json({ skipped: "Listing ini sudah dihantar sebelum ini." });

    // 3. Hantar ke channel
    // Mesej 1: teks penerangan penuh (tanpa pautan). Mesej 2: gambar tanpa kapsyen.
    let res;
    for (const text of mesejTeks(l)) {
      res = await tg(token, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    }
    const photos: string[] = (l.gambar ?? []).map((g: { url: string }) => g.url).filter(Boolean).slice(0, 10);
    let amaranGambar = "";
    try {
      if (photos.length >= 2) {
        await tg(token, "sendMediaGroup", { chat_id: chat, media: photos.map((p) => ({ type: "photo", media: p })) });
      } else if (photos.length === 1) {
        await tg(token, "sendPhoto", { chat_id: chat, photo: photos[0] });
      }
    } catch (e) {
      // teks sudah dihantar: tandakan dihantar supaya tidak berulang, tetapi beri amaran
      amaranGambar = "Teks dihantar, tetapi gambar gagal: " + (e instanceof Error ? e.message : String(e));
    }

    // 4. Tandakan sudah dihantar
    const sentAt = new Date().toISOString();
    const { error: upErr } = await db.from("listings").update({ telegram_dihantar_pada: sentAt }).eq("id", id);
    if (upErr) return json({ ok: true, telegram_dihantar_pada: sentAt, warning: "Dihantar, tetapi gagal tanda: " + upErr.message });
    const first = Array.isArray(res.result) ? res.result[0] : res.result;
    return json({ ok: true, telegram_dihantar_pada: sentAt, sent_to: chatInfo(first?.chat), ...(amaranGambar ? { warning: amaranGambar } : {}) });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
