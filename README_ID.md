# BOTWmap · Bahasa Indonesia

Fork berbahasa Indonesia dari [yalincc/BOTWmap](https://github.com/yalincc/BOTWmap), peta interaktif *The Legend of Zelda: Breath of the Wild* (Shrine, Korok, Memory, peti, perlengkapan, quest, kamp monster, dan lainnya). Proyek asli dibuat oleh **yalincc** dan berlisensi MIT; lisensi dan hak ciptanya dipertahankan di file `LICENSE`.

## Yang ditambahkan di fork ini

- **Bahasa Indonesia** sebagai pilihan ketiga di *Pengaturan → Bahasa* (selain 简体中文 dan English).
- Seluruh menu, tombol, kartu, dan panduan diterjemahkan, termasuk ±150 deskripsi dan catatan quest.
- **Nama tempat, item, musuh, dan istilah game tetap bahasa Inggris** (Shrine, Korok, Divine Beast, Magnesis, dll.), karena BOTW tidak punya lokalisasi Indonesia resmi dan nama Inggris cocok dengan wiki dan panduan.
- Nama wilayah di hasil pencarian sekarang ikut diterjemahkan (sebelumnya masih huruf China di mode Inggris).
- Pesan awal dan status "Offline" tidak lagi hardcode bahasa China.

## Cara pakai

Buka `app/index.html` di browser (bisa offline), lalu pilih **Bahasa Indonesia** di Pengaturan. Pilihan bahasa tersimpan di browser.

## Struktur terjemahan

| File | Isi |
|---|---|
| `app/data/i18n/id.js` | Kamus UI (menu, tombol, kartu, panduan) |
| `app/data/i18n/quests_id.js` | Deskripsi dan catatan quest |
| `app/data/i18n/inline_id.js` | Teks Inggris yang tertanam di kode (dibungkus `__L()`) |
| `app/js/i18n.js` | Mesin bahasa; fallback `id → en → zh` |

Menambah atau memperbaiki terjemahan: edit file di atas. Teks yang tidak ada di `inline_id.js` otomatis tampil dalam bahasa Inggris.

## Catatan

- Pelacakan posisi real-time (titik merah) tetap butuh PC dengan **xnavi** dan emulator; lihat [README_EN.md](README_EN.md).
- Audio Voice Memories diambil dari server proyek asli (`botw.yalin.site`), jadi butuh internet.
- Beberapa teks status xnavi (mis. "Locating…") masih berbahasa China seperti di proyek asli.

## Kredit

Peta, data, kode, dan xnavi: © 2026 **yalincc** (MIT). Terjemahan Indonesia: fork ini. Ini proyek penggemar tidak resmi dan tidak berafiliasi dengan Nintendo.
