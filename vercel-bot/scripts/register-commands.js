'use strict';

/**
 * Jalankan sekali (atau tiap kali command berubah) untuk mendaftarkan
 * slash command ke Discord API:
 *
 *   node scripts/register-commands.js
 *
 * Butuh env: DISCORD_TOKEN, DISCORD_APPLICATION_ID
 * (bisa via file .env lokal — jalankan `npm install dotenv` kalau belum ada,
 * atau export manual di terminal sebelum menjalankan script ini).
 */

require('dotenv').config();

const { DISCORD_TOKEN, DISCORD_APPLICATION_ID } = process.env;

if (!DISCORD_TOKEN || !DISCORD_APPLICATION_ID) {
  console.error('❌ DISCORD_TOKEN dan DISCORD_APPLICATION_ID wajib diisi di .env');
  process.exit(1);
}

const commands = [
  {
    name: 'tanya',
    description: 'Tanya sesuatu ke AI',
    options: [
      {
        name: 'text',
        description: 'Pertanyaan atau pesan kamu',
        type: 3, // STRING
        required: true,
      },
    ],
  },
];

async function main() {
  const url = `https://discord.com/api/v10/applications/${DISCORD_APPLICATION_ID}/commands`;

  const res = await fetch(url, {
    method: 'PUT', // PUT = replace semua global command dengan daftar ini
    headers: {
      Authorization: `Bot ${DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal registrasi command (${res.status}): ${errText}`);
  }

  const data = await res.json();
  console.log(`✅ Berhasil registrasi ${data.length} command:`);
  data.forEach((cmd) => console.log(`   - /${cmd.name}: ${cmd.description}`));
  console.log('\nCatatan: command GLOBAL bisa butuh waktu hingga 1 jam untuk muncul di semua server.');
  console.log('Untuk testing cepat, pertimbangkan pakai guild command (per-server) saat development.');
}

main().catch((err) => {
  console.error('❌ Gagal:', err.message);
  process.exit(1);
});
