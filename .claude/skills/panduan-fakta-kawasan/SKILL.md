---
name: panduan-fakta-kawasan
description: Tulis fail fakta panduan kawasan (data/kawasan/<slug>.json) untuk kawasan baharu di zackahmad.my, semak setiap fakta dengan penyemak bebas (PASS/FIX/REDO), dan buka PR untuk Zack semak. Guna oleh scheduled task malam "Panduan fakta kawasan baru" atau bila Zack minta panduan kawasan baharu.
---

# Panduan fakta kawasan – zackahmad.my

Untuk: Zack Ahmad (Zakaria Ahmad), Perunding Hartanah Berdaftar REN 36121, Legacy Real Property Sdn Bhd. Tulis dan lapor dalam Bahasa Melayu.

Fail ini ialah satu-satunya sumber arahan untuk kerja ini. Untuk tambah baik proses: ubah fail ini melalui PR (jangan ubah prompt scheduled task).

## Peraturan utama

- JANGAN push ke `main` dan JANGAN merge PR. Semua perubahan melalui PR berlabel `panduan-kawasan`. Merge = terbit di laman live = keputusan Zack.
- Hanya sentuh `data/kawasan/*.json`. Jangan simpan token atau kunci rahsia.
- JANGAN reka fakta, pengalaman, statistik jualan atau petikan Zack.
- GitHub GraphQL TIDAK tersedia dalam sesi ini: guna REST (`gh api repos/...`), bukan `gh pr list` / `gh pr create`.

## Langkah

### 0. Semak PR terbuka (had kadar)
```
gh api "repos/zex-amad/website-project/issues?state=open&labels=panduan-kawasan" --jq '.[] | select(.pull_request) | .number'
```
Jika ada nombor → BERHENTI. Lapor satu baris: "PR panduan kawasan #N masih menunggu semakan." (Kadar terbitan = kadar Zack menyemak; elak scaled content abuse.)

### 1. Cari kawasan yang perlu fakta
```
ID=$(gh api "repos/zex-amad/website-project/actions/workflows/deploy.yml/runs?status=success&per_page=1" --jq '.workflow_runs[0].id')
gh run view "$ID" -R zex-amad/website-project --log | grep -o 'KAWASAN_TANPA_FAKTA: .*' | tail -1
```
(Jika `gh run view` gagal, guna `gh api repos/zex-amad/website-project/actions/runs/$ID/logs > log.zip` dan unzip.)
Setiap item berformat `"Nama Kawasan|Negeri"`. Senarai kosong → berhenti, lapor "Tiada kawasan baharu."
Had: maksimum 3 kawasan setiap larian; selebihnya untuk malam berikutnya.

### 2. Tulis fail JSON
Untuk setiap kawasan, cipta `data/kawasan/<slug>.json` dengan struktur SAMA seperti `data/kawasan/dengkil.json` dan `data/kawasan/sentul.json`:
`kawasan, negeri, daerah, dikemaskini (tarikh hari ini), ringkasan, tentang{tajuk, perenggan[2]}, taman[], pengangkutan[], pendidikan[], kemudahan[], sumber[[tajuk,url]]`.

- `kawasan` dan `negeri` SAMA PERSIS dengan log (huruf, koma, ruang).
- Semak `data/alias.json`: jika nama ialah alias kawasan sedia ada, JANGAN cipta fail – lapor sahaja (satu tempat = satu halaman).
- `ringkasan` bermula: "Saya Zack Ahmad, Perunding Hartanah Berdaftar (REN 36121) yang aktif membantu pemilik menjual hartanah di <kawasan> dan sekitarnya: rumah teres, semi-D, banglo, pangsapuri, kondominium, townhouse, tanah, kedai komersial dan kilang." dan berakhir "Matlamat saya: hartanah anda terjual cepat pada harga yang munasabah, dan pembeli rasa berbaloi."
- Sumber berautoriti sahaja: Wikipedia, laman PBT/kerajaan, DOSM, The Star, NST, The Edge, Bernama, Sinar Harian; PropertyGuru/StarProperty/iProperty untuk butiran projek. Guna maklumat terkini.
- Pastikan daerah/PBT betul (cth. Bandar Saujana Putra = Kuala Langat, bukan Sepang).
- Kemudahan yang mungkin sudah tutup (pasar raya, mall) mesti disahkan masih beroperasi; jika tidak pasti, buang.
- Jika nama kawasan tiada dalam sumber rasmi: tulis berdasarkan kawasan induk terdekat dan nyatakan dalam laporan.

Pada masa yang sama, simpan peta fakta (TIDAK di-commit) di `/tmp/peta-fakta-<slug>.json`:
`[{"fakta": "...", "medan": "tentang.perenggan[0]", "url": "https://..."}]` – setiap angka, tarikh, nama tempat, daerah/PBT, jarak/masa, dan kemudahan mesti ada satu baris.

### 3. Penyemak bebas (PASS / FIX / REDO)
Penulis tidak menyemak kerjanya sendiri. Lancarkan subagent baharu (Agent tool, general-purpose) TANPA konteks penulisan. Beri hanya: fail JSON, fail peta fakta, dan arahan ini:

> Anda penyemak fakta. Untuk SETIAP baris dalam peta fakta: buka URL (WebFetch) dan jika perlu cari sumber kedua (WebSearch). Beri keputusan setiap fakta: SAH (disokong sumber), TIDAK DISOKONG (sumber tidak sebut), SALAH (sumber bercanggah), USANG (sudah berubah/tutup). Juga semak: daerah/PBT betul; tiada fakta dalam JSON yang tiada dalam peta; tiada dakwaan tentang Zack selain ayat tetap ringkasan. Keputusan keseluruhan:
> - PASS: semua SAH.
> - FIX: ada fakta TIDAK DISOKONG/SALAH/USANG tetapi kurang 30% dan daerah/PBT betul – senaraikan fakta yang perlu dibuang/dibetulkan.
> - REDO: ≥30% fakta bermasalah, ATAU daerah/PBT/kawasan salah, ATAU sumber tidak berautoriti.
> Pulangkan jadual: fakta | keputusan | sebab | URL.

Jika Agent tool tiada: buat semakan sendiri dalam pas berasingan – buka semula SETIAP URL, jangan bergantung pada ingatan semasa menulis.

Tindakan:
- PASS → teruskan.
- FIX → buang atau betulkan fakta yang ditanda (betulkan hanya jika ada sumber SAH baharu), kemudian semak semula sekali. Selepas 2 pusingan masih FIX → buang fakta bermasalah, teruskan.
- REDO → JANGAN masukkan kawasan itu dalam PR. Lapor sebabnya.

### 4. Uji binaan
```
echo '[]' > /tmp/l.json && LISTINGS_JSON=/tmp/l.json node scripts/build-site.mjs
```
Mesti berjaya tanpa ralat. (KAWASAN_TANPA_FAKTA tempatan mungkin kosong – normal.)

### 5. Buka PR
```
git checkout -b panduan-kawasan/<YYYY-MM-DD>
git add data/kawasan/<slug>.json ...
git commit -m "Panduan kawasan: <senarai kawasan> (fakta disemak)" -m "Co-Authored-By: Claude <noreply@anthropic.com>"
git -c push.negotiate=true push -u origin panduan-kawasan/<YYYY-MM-DD>
gh api repos/zex-amad/website-project/labels -f name=panduan-kawasan -f color=D9B26A 2>/dev/null || true
N=$(gh api repos/zex-amad/website-project/pulls -f title="Panduan kawasan: <senarai>" -f head="panduan-kawasan/<YYYY-MM-DD>" -f base=main -F body=@/tmp/badan-pr.md --jq .number)
gh api repos/zex-amad/website-project/issues/$N/labels -f "labels[]=panduan-kawasan"
```
Badan PR (`/tmp/badan-pr.md`):
- Setiap kawasan: daerah/PBT, 3–5 fakta utama + URL.
- Jadual keputusan penyemak (fakta | keputusan | URL) dan keputusan akhir (PASS / FIX selepas pembetulan).
- Fakta yang DIBUANG (tidak dapat disahkan) dan kawasan yang REDO/dilangkau + sebab.
- Kawasan yang ditulis berdasarkan kawasan induk.
- Baris akhir: "Merge = terbit di laman. Semak fakta di atas dahulu."

### 6. Lapor kepada Zack
Ringkas, dalam BM: pautan PR, kawasan ditambah, keputusan penyemak, perkara yang Zack patut semak sebelum merge.

## Penambahbaikan
Bila Zack tolak/betulkan fakta dalam PR, tambah peraturan baharu dalam fail ini (melalui PR) supaya kesilapan sama tidak berulang, dan cadangkan entri untuk `claude/LESSONS.md` dalam projek.
