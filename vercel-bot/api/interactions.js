'use strict';

const {
  InteractionType,
  InteractionResponseType,
  verifyKey,
} = require('discord-interactions');
const { waitUntil } = require('@vercel/functions');
const { buildProviderRegistry } = require('../lib/providers/registry');
const { generateWithFallback } = require('../lib/loadBalancer');
const { splitMessage } = require('../lib/splitMessage');
const { getHistory, appendHistory } = require('../lib/redis');

const DEFAULT_SYSTEM_PROMPT =
  'Kamu adalah asisten Discord yang ramah dan membantu. Jawab dalam Bahasa Indonesia secara ringkas dan jelas.';

const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS || 200);

// Vercel: matikan body parser bawaan karena verifikasi signature
// butuh RAW body (bukan JSON yang sudah di-parse).
module.exports.config = {
  api: {
    bodyParser: false,
  },
};

/**
 * Baca raw body dari request stream (dibutuhkan untuk verifikasi Ed25519).
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<string>}
 */
function getRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/**
 * Edit pesan "thinking..." (hasil deferReply) menjadi jawaban final.
 * @param {string} applicationId
 * @param {string} interactionToken
 * @param {string} content
 */
async function editOriginalReply(applicationId, interactionToken, content) {
  const url = `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}/messages/@original`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal edit reply Discord (${res.status}): ${errText}`);
  }
}

/**
 * Kirim follow-up message TAMBAHAN (untuk chunk ke-2, ke-3, dst kalau
 * respons AI kepanjangan dan harus displit menjadi >1 pesan).
 * @param {string} applicationId
 * @param {string} interactionToken
 * @param {string} content
 */
async function sendFollowup(applicationId, interactionToken, content) {
  const url = `https://discord.com/api/v10/webhooks/${applicationId}/${interactionToken}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal kirim followup Discord (${res.status}): ${errText}`);
  }
}

/**
 * Proses command /tanya di BACKGROUND, setelah deferReply sudah dikirim.
 * Fungsi ini dipanggil lewat waitUntil() di handler utama — @vercel/functions
 * secara resmi menjamin promise ini akan ditunggu sampai selesai (atau
 * sampai batas maxDuration function) SEBELUM function benar-benar mati,
 * meskipun response HTTP awal (deferred) sudah terkirim ke Discord.
 *
 * PENTING: waitUntil tetap terikat pada `maxDuration` function (lihat
 * vercel.json) — kalau proses AI lebih lama dari itu, tetap akan
 * dipotong paksa. Ini bukan proses "selamanya di background" seperti
 * message queue sungguhan, cuma perpanjangan lifecycle request saat ini.
 * @param {{ applicationId: string, interactionToken: string, userId: string, userText: string }} params
 */
async function handleTanyaAsync({ applicationId, interactionToken, userId, userText }) {
  const systemPrompt = (process.env.SYSTEM_PROMPT || '').trim() || DEFAULT_SYSTEM_PROMPT;

  try {
    const providers = buildProviderRegistry(process.env);
    const history = await getHistory(userId);

    const { text, providerId } = await generateWithFallback(
      providers,
      systemPrompt,
      history,
      userText,
      ({ providerId: pid, attempt, error }) => {
        if (error) {
          console.warn(`[AI] Percobaan #${attempt} via "${pid}" gagal: ${error.message}`);
        } else {
          console.log(`[AI] Percobaan #${attempt} menggunakan provider "${pid}"`);
        }
      },
      MAX_OUTPUT_TOKENS
    );

    // Simpan history TIDAK menghentikan alur kalau gagal (fallback aman di redis.js).
    await appendHistory(userId, userText, text);

    const chunks = splitMessage(text);
    // Chunk pertama pakai editReply (menggantikan pesan "thinking..." dari deferReply).
    await editOriginalReply(applicationId, interactionToken, chunks[0]);

    // Chunk sisanya (kalau ada) dikirim sebagai followup message terpisah.
    for (let i = 1; i < chunks.length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await sendFollowup(applicationId, interactionToken, chunks[i]);
    }

    console.log(`[AI] Berhasil dijawab menggunakan provider: ${providerId}`);
  } catch (error) {
    console.error('[Interactions] Gagal memproses /tanya:', error);
    await editOriginalReply(
      applicationId,
      interactionToken,
      'Maaf, semua layanan AI sedang bermasalah. Coba lagi beberapa saat ya 🙏'
    ).catch(() => {});
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawBody = await getRawBody(req);
  const signature = req.headers['x-signature-ed25519'];
  const timestamp = req.headers['x-signature-timestamp'];
  const publicKey = process.env.DISCORD_PUBLIC_KEY;

  const isValid = signature && timestamp && publicKey
    ? await verifyKey(rawBody, signature, timestamp, publicKey)
    : false;

  if (!isValid) {
    res.status(401).json({ error: 'Bad request signature' });
    return;
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    res.status(400).json({ error: 'Invalid JSON body' });
    return;
  }

  // 1. Discord Endpoint Verification (wajib dijawab PONG tanpa syarat lain).
  if (interaction.type === InteractionType.PING) {
    res.status(200).json({ type: InteractionResponseType.PONG });
    return;
  }

  // 2. Slash command /tanya
  if (
    interaction.type === InteractionType.APPLICATION_COMMAND &&
    interaction.data?.name === 'tanya'
  ) {
    const userText = interaction.data.options?.find((opt) => opt.name === 'text')?.value?.trim();
    const userId = interaction.member?.user?.id || interaction.user?.id;

    if (!userText) {
      res.status(200).json({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: 'Tulis pertanyaanmu ya, contoh: `/tanya text: halo!`' },
      });
      return;
    }

    // 1. Balas DEFERRED dalam <3 detik (wajib, sesuai batas Discord).
    res.status(200).json({
      type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    });

    // 2. Proses AI di-BACKGROUND lewat waitUntil() dari @vercel/functions.
    //    Ini fitur RESMI Vercel (bagian dari Fluid Compute, aktif default
    //    di semua deployment baru termasuk Hobby/gratis): promise di
    //    dalamnya dijamin ditunggu sampai selesai sebelum function benar-
    //    benar mati, walau response HTTP sudah terkirim di atas.
    //    Beda dengan sekadar `await` setelah res.json() (yang TIDAK
    //    dijamin jalan) — waitUntil secara eksplisit memberi tahu runtime
    //    Vercel untuk memperpanjang lifecycle request ini.
    //
    //    Batasnya: tetap terikat `maxDuration` di vercel.json. Kalau AI
    //    provider lebih lambat dari maxDuration, proses akan dipotong
    //    paksa sebelum sempat editReply.
    waitUntil(
      handleTanyaAsync({
        applicationId: interaction.application_id,
        interactionToken: interaction.token,
        userId,
        userText,
      })
    );
    return;
  }

  // Command tidak dikenali
  res.status(200).json({
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { content: 'Command tidak dikenali.' },
  });
};
