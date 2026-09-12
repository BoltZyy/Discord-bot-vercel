![maintained](https://img.shields.io/badge/maintained-discontinued-red?logo=github&logoColor=white)



# Discord AI Bot — Serverless (Vercel + HTTP Interactions)

Versi rombak dari bot WebSocket (discord.js) menjadi arsitektur serverless
berbasis Slash Command, dideploy di Vercel. Logic multi-provider AI (Gemini,
Groq, OpenRouter), fallback, dan pemotong pesan panjang di-reuse 1:1 dari
versi lama — yang berubah hanya "pintu masuk" (dari WebSocket gateway ke
HTTP endpoint) dan penyimpanan history (dari RAM ke Upstash Redis).

## Struktur project

```
api/
  interactions.js       -> route handler utama (dipanggil Discord tiap ada interaction)
lib/
  redis.js               -> helper get/set/clear history per-user (Upstash)
  loadBalancer.js         -> reuse: shuffle + fallback antar provider
  splitMessage.js         -> reuse: pecah pesan >2000 karakter
  providers/
    geminiProvider.js     -> reuse
    groqProvider.js        -> reuse
    openrouterProvider.js  -> reuse
    registry.js            -> reuse: build daftar provider aktif dari env
scripts/
  register-commands.js   -> jalankan SEKALI untuk daftarkan /tanya ke Discord
```

## Langkah setup (urutan wajib diikuti)

### 1. Buat Discord Application (kalau belum ada)
Bot lama kamu sudah punya Application ID + Token, jadi tinggal pakai yang
sama. Yang BARU perlu kamu ambil: **Public Key**.

- Buka https://discord.com/developers/applications → pilih app kamu.
- Tab **General Information** → copy:
  - `APPLICATION ID` → jadi `DISCORD_APPLICATION_ID`
  - `PUBLIC KEY` → jadi `DISCORD_PUBLIC_KEY` (ini yang baru, bot lama tidak pakai ini)
- Tab **Bot** → copy token yang sudah ada → `DISCORD_TOKEN`

### 2. Buat database Upstash Redis (gratis, tanpa kartu)
- Daftar di https://upstash.com (bisa via GitHub login).
- Buat database Redis baru (pilih region terdekat, misal Singapore).
- Di halaman database, tab **REST API** → copy:
  - `UPSTASH_REDIS_REST_URL`
  - `UPSTASH_REDIS_REST_TOKEN`

### 3. Install dependency & register command lokal dulu
```bash
npm install
cp .env.example .env
# isi semua value di .env (token, key AI, redis, dst)
npm run register-commands
```
Kalau berhasil, akan muncul log `✅ Berhasil registrasi 1 command`.
Command global butuh waktu **sampai 1 jam** untuk muncul di semua server —
kalau mau instan untuk testing, bisa modifikasi script untuk pakai
guild-specific command (daftar ke 1 server saja, langsung muncul).

### 4. Deploy ke Vercel
```bash
npm install -g vercel   # kalau belum ada
vercel
```
Ikuti prompt (login, pilih scope, project name). Setelah selesai, Vercel
kasih URL seperti `https://nama-project.vercel.app`.

### 5. Isi Environment Variables di Vercel Dashboard
Buka project di https://vercel.com/dashboard → **Settings** → **Environment
Variables** → tambahkan SEMUA variabel yang ada di `.env` kamu (lihat daftar
lengkap di bawah). Setelah isi semua, klik **Redeploy** supaya env terbaca.

### 6. Daftarkan Interactions Endpoint URL ke Discord
- Kembali ke Discord Developer Portal → app kamu → tab **General Information**.
- Field **Interactions Endpoint URL**, isi:
  `https://nama-project.vercel.app/api/interactions`
- Klik **Save Changes**.
- Discord akan langsung mengirim PING ke URL ini untuk verifikasi. Kalau
  gagal (error merah), cek Vercel **Logs** untuk lihat error persisnya —
  penyebab paling umum: `DISCORD_PUBLIC_KEY` salah/belum diisi di Vercel env.

### 7. Test di server Discord kamu
Ketik `/tanya` di server, isi parameter `text`, kirim. Bot akan menampilkan
"thinking..." sebentar (dari `deferReply`), lalu edit jadi jawaban AI.

## Daftar lengkap Environment Variables

Wajib diisi (di `.env` lokal DAN di Vercel Dashboard — dua tempat terpisah):

| Variable | Keterangan |
|---|---|
| `DISCORD_TOKEN` | Token bot (dari tab Bot) |
| `DISCORD_APPLICATION_ID` | Application ID (dari General Information) |
| `DISCORD_PUBLIC_KEY` | Public Key (dari General Information) — **baru**, bot lama tidak butuh ini |
| `UPSTASH_REDIS_REST_URL` | Dari dashboard Upstash, tab REST API |
| `UPSTASH_REDIS_REST_TOKEN` | Dari dashboard Upstash, tab REST API |

Minimal salah satu provider AI (boleh isi lebih dari satu untuk fallback):

| Variable | Keterangan |
|---|---|
| `GEMINI_KEY_1` | API key Gemini pertama |
| `GEMINI_KEY_2` | API key Gemini kedua (opsional, untuk load balancing) |
| `GEMINI_MODEL` | Default: `gemini-2.5-flash` |
| `GROQ_KEY` | API key Groq |
| `GROQ_MODEL` | Default: `llama-3.3-70b-versatile` |
| `OPENROUTER_KEY` | API key OpenRouter |
| `OPENROUTER_MODEL` | Default: `meta-llama/llama-3.3-70b-instruct:free` |
| `OPENROUTER_SITE_URL` | Opsional, untuk header referer OpenRouter |
| `OPENROUTER_APP_NAME` | Opsional, untuk header X-Title OpenRouter |

Opsional (punya default di kode kalau tidak diisi):

| Variable | Default | Keterangan |
|---|---|---|
| `SYSTEM_PROMPT` | (lihat kode) | Kepribadian bot |
| `MAX_HISTORY` | `4` | Jumlah PASANG pesan (user+bot) yang disimpan per user |
| `MAX_OUTPUT_TOKENS` | `200` | Batas panjang jawaban AI, jaga kuota gratis tetap awet |

## Penanganan edge-case yang sudah dibuat

- **Redis down / belum diset** → `lib/redis.js` tidak pernah `throw`;
  fungsi `getHistory` balikin `[]` dan `appendHistory` cuma log error.
  Bot tetap jawab, cuma tanpa "ingat" percakapan sebelumnya.
- **Semua provider AI gagal** → `handleTanyaAsync` nangkep error dan
  `editReply` dengan pesan fallback yang ramah, bukan crash / silent fail.
- **User kirim `/tanya` tanpa isi `text`** → langsung dibalas pesan
  singkat, tidak nyampe proses AI sama sekali (Discord sebenarnya sudah
  mencegah ini karena `required: true`, tapi tetap dijaga di kode).
- **Jawaban AI kepanjangan (>2000 karakter)** → `splitMessage` reuse dari
  kode lama, chunk pertama jadi `editReply`, sisanya jadi followup message
  terpisah.
- **Endpoint verification Discord (PING)** → dijawab PONG tanpa syarat
  lain, sebelum cek command apapun, sesuai spesifikasi Discord.

## Yang TIDAK bisa dipertahankan (konsekuensi arsitektur, bukan bug)

- Bot **tidak bisa** merespons saat di-mention biasa (`@Bot halo`) —
  hanya bisa lewat `/tanya`, karena model HTTP Interactions tidak
  membaca semua pesan channel.
- Bot akan **selalu terlihat "Offline"** di member list Discord — tidak
  ada koneksi gateway yang dipertahankan di model ini.
- Tidak ada lagi "sedang mengetik..." looping — digantikan pesan
  "thinking..." bawaan Discord dari `deferReply` (justru terasa lebih
  cepat karena tidak ada delay buatan).
