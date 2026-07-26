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

/**
 * Edit pesan "thinking..." (hasil deferReply) menjadi jawaban final.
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
 * Dijalankan lewat waitUntil() di handler utama.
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

    await appendHistory(userId, userText, text);

    const chunks = splitMessage(text);
    await editOriginalReply(applicationId, interactionToken, chunks[0]);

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

/**
 * PENTING — perubahan format handler (bukan lagi `module.exports = (req, res) => {}`):
 *
 * Dokumentasi resmi Vercel & @vercel/functions SELALU mencontohkan waitUntil()
 * dipakai di dalam handler format Web Standard Fetch API:
 *   export default { fetch(request) { ... } }
 * BUKAN format lama Express-style `(req, res)`. Format lama itu adalah
 * compatibility layer, dan waitUntil() yang dipanggil di dalamnya tidak
 * ter-attach dengan benar ke request context Fluid Compute — itu sebabnya
 * versi sebelumnya "silent fail" (durasi 96ms, 0 outgoing request, tidak
 * ada error yang muncul).
 *
 * Konsekuensi teknis dari migrasi ini:
 * - req/res gaya Express (req.headers, res.status().json()) diganti
 *   Request/Response standar Web API (request.headers.get(), new Response()).
 * - Body harus dibaca lewat `await request.text()` (bukan stream manual),
 *   ini justru lebih SEDERHANA dari getRawBody() versi sebelumnya.
 * - Tidak perlu lagi `module.exports.config = { api: { bodyParser: false } }`
 *   karena format Fetch API tidak melalui body-parser Express sama sekali.
 */
module.exports = {
  async fetch(request) {
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rawBody = await request.text();
    const signature = request.headers.get('x-signature-ed25519');
    const timestamp = request.headers.get('x-signature-timestamp');
    const publicKey = process.env.DISCORD_PUBLIC_KEY;

    const isValid = signature && timestamp && publicKey
      ? await verifyKey(rawBody, signature, timestamp, publicKey)
      : false;

    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Bad request signature' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let interaction;
    try {
      interaction = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 1. Discord Endpoint Verification (wajib dijawab PONG tanpa syarat lain).
    if (interaction.type === InteractionType.PING) {
      return new Response(JSON.stringify({ type: InteractionResponseType.PONG }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 2. Slash command /tanya
    if (
      interaction.type === InteractionType.APPLICATION_COMMAND &&
      interaction.data?.name === 'tanya'
    ) {
      const userText = interaction.data.options?.find((opt) => opt.name === 'text')?.value?.trim();
      const userId = interaction.member?.user?.id || interaction.user?.id;

      if (!userText) {
        return new Response(
          JSON.stringify({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: { content: 'Tulis pertanyaanmu ya, contoh: `/tanya text: halo!`' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Proses AI di-background lewat waitUntil() — SEKARANG dipanggil di
      // dalam handler `fetch()` format Web Standard, sesuai contoh resmi
      // Vercel, jadi ter-attach dengan benar ke request context.
      waitUntil(
        handleTanyaAsync({
          applicationId: interaction.application_id,
          interactionToken: interaction.token,
          userId,
          userText,
        })
      );

      // Response deferred dikirim SETELAH waitUntil() didaftarkan (urutan
      // ini tidak masalah — waitUntil cuma perlu dipanggil sebelum function
      // benar-benar return, bukan harus setelah response dikirim).
      return new Response(
        JSON.stringify({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Command tidak dikenali
    return new Response(
      JSON.stringify({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: { content: 'Command tidak dikenali.' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  },
};
