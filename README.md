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
