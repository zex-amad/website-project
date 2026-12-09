# website-project

## Draf artikel automatik (/panduan)

- `data/kata-kunci/topik.json` – senarai topik (satu topik = satu artikel; kata kunci serupa digabung).
- `data/kata-kunci/peta-kata-kunci.json` – peta kata kunci pesaing ke halaman sasaran, dan yang diabaikan.
- `scripts/tulis-panduan.mjs` – tulis satu draf dengan Gemini (peringkat percuma) guna data sebenar dari Supabase.
- `.github/workflows/tulis-panduan.yml` – setiap hari 6:23 pagi; tulis draf baharu **hanya jika tiada draf lain menunggu**, kemudian buka Pull Request berlabel `draf-panduan`.
- Draf mengandungi penanda `[[ZACK: ...]]`. `build-site.mjs` tidak menerbitkan artikel selagi penanda itu ada. Zack ganti dengan pengalaman sebenar, semak angka, kemudian Merge.
- Tutup (Close) PR = topik ditolak dan tidak ditulis semula.

Persediaan: secret `GEMINI_API_KEY`; Settings › Actions › General › "Allow GitHub Actions to create and approve pull requests". Pilihan: `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ZACK_CHAT_ID` (chat peribadi, bukan channel).

## Google Business Profile (siar automatik)

- Edge Function `supabase/functions/gbp-post` siarkan post "Kemas kini" ke Google Business Profile bila listing baru diterbitkan sebagai **Dijual** atau ditukar ke **Terjual** (hanya bila status bertukar). Teks = `gbpText()` dalam admin.html.
- Migrasi: `supabase/migrations/006_gbp.sql` (lajur `gbp_dihantar_pada`, `gbp_terjual_dihantar_pada`, `gbp_pautan`).
- Secrets Supabase: `GBP_CLIENT_ID`, `GBP_CLIENT_SECRET`, `GBP_REFRESH_TOKEN` (skop `https://www.googleapis.com/auth/business.manage`, dijana di OAuth Playground), pilihan `GBP_LOCATION`.
- Google Cloud projek `zackahmad-gbp` (akses API diluluskan 1 Dis 2026). API diperlukan: Google My Business API, My Business Account Management API, My Business Business Information API. OAuth consent screen mesti **In production** (jika Testing, refresh token tamat selepas 7 hari).
- Deploy: Supabase › Edge Functions › Deploy new function › nama `gbp-post` › tampal kod › matikan Verify JWT. Uji dengan butang "Uji Google Business" di admin.

## Facebook Page (post, Reels, Story)

- Edge Function `supabase/functions/facebook-post` terbitkan listing ke Facebook Page terus melalui Meta Graph API (v26.0): post gambar + kapsyen (`/photos`), Reels (`/video_reels`), Story (`/photo_stories` atau `/video_stories`). Kapsyen = `fbText()` dalam admin.html (boleh diubah sebelum terbit).
- Migrasi: `supabase/migrations/007_facebook.sql` (lajur `fb_dihantar_pada`, `fb_reels_pada`, `fb_story_pada`, `fb_pautan`, `fb_video_url`).
- Secrets Supabase: `FB_PAGE_ID`, `FB_PAGE_TOKEN` (Page access token jangka panjang, "Expires: Never", dari app Meta "Autopost", mod Development).
- Video Reels dimuat naik ke bucket `listing-photos` (`listing-<id>/video-*.mp4`, maksimum 50 MB).
- Deploy: Supabase › Edge Functions › Deploy new function › nama `facebook-post` › tampal kod › matikan Verify JWT. Uji dengan butang "Uji Facebook" di admin.

## Threads

- Edge Function `supabase/functions/threads-post` terbitkan listing ke Threads (graph.threads.com v1.0): bekas media IMAGE/VIDEO/TEXT, tunggu FINISHED, kemudian `threads_publish`. Teks = `thText()` dalam admin.html (had 500 aksara).
- Migrasi: `supabase/migrations/008_threads.sql` (lajur `threads_dihantar_pada`, `threads_pautan`; jadual peribadi `rahsia_threads` untuk token yang diperbaharui, RLS tanpa polisi = service role sahaja).
- Secrets Supabase: `THREADS_APP_ID`, `THREADS_APP_SECRET`. Sambung dengan butang "Sambung Threads" di admin (OAuth dalam tab yang sama, tanpa pop-up; redirect ke function, kemudian kembali ke admin). Token jangka panjang (60 hari) + ID pengguna disimpan dalam `rahsia_threads`; function perbaharui token setiap 7 hari dan admin.html memanggil `{refresh:true}` sekali sehari. Redirect Callback URL app Meta: `https://ukblmuvaymkoszpcsxie.supabase.co/functions/v1/threads-post`.
- Gaya teks (dari post Threads Zack yang berprestasi tinggi): hook (Soalan / Jarang jumpa / Santai / Nota Zack), 2–3 kelebihan paling unik sahaja (`thKelebihan()`: endlot/corner, arah, tanah besar, extend/renovate, bebas banjir, transit ≤10 minit, Non-Bumi, freehold…), "📍 Lokasi di …", harga di hujung ("Owner nak jual RM459K jer", pilihan sorok "4xxK"). Post utama tanpa pautan; balasan 2/2 (`reply_to_id`) hanya ada pautan WhatsApp `/thrds/lid…/wa` (tiada `link_attachment` ke halaman listing). Pautan listing disalin dengan butang "Salin pautan listing" dan dihantar sendiri oleh Zack kepada pembeli. Carousel sehingga 10 gambar.
- App Meta berasingan dengan use case "Access the Threads API" (app jenis Business "Autopost" tiada use case).
- Deploy: nama `threads-post`, matikan Verify JWT. Uji dengan butang "Uji Threads" di admin.

## Jadual siaran automatik (Facebook & Threads)

- Aliran: pilih listing → edit kapsyen Facebook / Threads → **📅 Lulus & jadualkan**. Kapsyen yang diluluskan disimpan (snapshot) dalam jadual `jadual_siaran` dengan masa rawak.
- Peraturan masa (`JADUAL` dalam admin.html): 6 pagi – 12 malam MYT, sasaran minimum 10 post sehari setiap saluran, had 20 (hari ini diisi dahulu sehingga had, kemudian hari esok), jarak ≥ 60 minit dalam saluran sama (turun ke 45/30/20 bila hari padat), ≥ 15 minit dengan saluran lain, ≥ 2 jam untuk listing sama di FB & Threads, sekurang-kurangnya 15 minit dari sekarang. Hari penuh → hari seterusnya.
- Edge Function `supabase/functions/siar-berjadual`: dipanggil pg_cron setiap 5 minit; terbit SATU post setiap saluran setiap panggilan (tiada letusan). Lewat > 3 jam = `terlepas` (tidak diterbitkan). Status listing berubah selepas lulus (cth. Dijual → Terjual) = `dibatalkan`. Gagal = `gagal`, tiada cubaan semula automatik. Facebook: gambar utama + kapsyen. Threads: carousel/gambar/video + balasan 2/2.
- Panel "📅 Jadual siaran automatik" di atas senarai listing: ikut hari, kiraan FB x/10 · Threads x/10 (⚠️ jika kurang sasaran 10) + jalur 3 hari (Hari ini / Esok / lusa) dengan "perlu N lagi", butang Terbit sekarang / Tukar masa / Batal; bahagian "Perlu perhatian" untuk gagal/terlepas/dibatalkan (Jadual semula / Buang).
- Migrasi: `supabase/migrations/009_jadual_siaran.sql` (jadual + RLS admin + pg_cron `siar-berjadual` */5 minit melalui pg_net).
- Deploy: nama `siar-berjadual`, matikan Verify JWT. Secrets sedia ada (FB_PAGE_ID, FB_PAGE_TOKEN, token Threads dalam `rahsia_threads`). Pilihan: `CRON_SECRET` (mesti sama dengan header `x-cron-secret` dalam SQL cron).
- Semak cron: `select * from cron.job_run_details order by start_time desc limit 10;` · Log: Edge Functions › siar-berjadual › Logs.

## Pautan pendek media sosial

- Corak: `zackahmad.my/<saluran>/lid<ID>` → halaman listing dengan UTM; tambah `/wa` → WhatsApp terus dengan mesej siap (nama listing, ID, saluran) dan klik direkod dalam `analitik_acara` (jenis `whatsapp`, sumber = saluran).
- Saluran (`SALURAN` dalam `scripts/build-site.mjs`): `thrds` = Threads, `fcbk` = Facebook, `ggl` = Google. Tambah saluran baru dengan corak yang sama.
- Dijana semasa bina laman untuk setiap listing. Listing yang baru disimpan dan belum siap dijana diuruskan oleh 404.html (cari di Supabase, kemudian halakan).

## Deploy Edge Functions (automatik dari GitHub)
- Workflow `.github/workflows/deploy-functions.yml`: bila kod dalam `supabase/functions/<nama>/` berubah di `main`, function itu sahaja di-deploy ke Supabase (Verify JWT kekal dimatikan).
- Manual (boleh dari iPad): Actions › **Deploy Edge Functions** › Run workflow › pilih function (atau `semua`).
- Persediaan sekali: supabase.com › Account › Access Tokens › Generate → GitHub › Settings › Secrets and variables › Actions › `SUPABASE_ACCESS_TOKEN`. Tanpa secret ini, workflow hanya beri amaran dan tidak deploy.
- Secrets function (token bot, token Meta, dll.) kekal di Supabase › Edge Functions › Secrets, tidak berubah.
