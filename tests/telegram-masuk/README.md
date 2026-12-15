# Eval telegram-masuk

Menguji pembaca kapsyen `supabase/functions/telegram-masuk` (bahagian tanpa AI) dengan post listing yang jawapan betulnya diketahui.

- `kes.json` – kes ujian: teks post + `jangka` (jawapan betul).
- `asas.json` – semakan yang lulus pada versi semasa. CI gagal hanya jika salah satu daripadanya kini gagal (regresi).
- Jalan: `node --experimental-strip-types scripts/uji-telegram-masuk.mjs` (tambah `--simpan` selepas pembaikan yang disengajakan).
- GitHub Actions: workflow "Uji telegram-masuk" berjalan automatik bila function/kes berubah.

## Tambah kes sebenar
1. Zack salin teks post dari group Telegram "zackahmad.my" dan beri kepada Claude.
2. Claude ANONIMKAN dahulu (repo awam): nama ejen → "Aminah Contoh", telefon → 012-345 6789, REN → REN 12345, agensi → "Contoh Realty", pautan ejen → contoh. Ciri hartanah (taman, harga, bilik, saiz) dikekalkan.
3. `jangka` = nilai yang Zack terbitkan di admin.html untuk listing itu. `"sumber": "sebenar"`.
4. Jalankan eval; kes yang gagal = pepijat untuk dibaiki, BUKAN sebab untuk ubah `jangka`.
