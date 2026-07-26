'use strict';

/**
 * Mengacak urutan array (Fisher-Yates) tanpa mutasi array asli.
 * @param {any[]} arr
 */
function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Error yang layak untuk trigger fallback ke provider berikutnya:
 * rate limit (429), server error (5xx), timeout, atau kegagalan jaringan.
 */
function isFallbackWorthy(error) {
  const status =
    error?.status ?? error?.response?.status ?? error?.httpStatus ?? error?.code;

  if (status === 429) return true;
  if (typeof status === 'number' && status >= 500) return true;

  const message = String(error?.message || '').toLowerCase();
  if (
    message.includes('rate limit') ||
    message.includes('429') ||
    message.includes('timeout') ||
    message.includes('econnreset') ||
    message.includes('fetch failed') ||
    message.includes('overloaded') ||
    message.includes('empty') // respon kosong / diblokir safety filter
  ) {
    return true;
  }

  return false;
}

/**
 * Menjalankan permintaan AI dengan strategi:
 * 1. Pilih provider secara ACAK sebagai titik awal (random load balancing).
 * 2. Jika gagal dengan error yang "fallback-worthy", coba provider berikutnya
 *    dalam urutan acak, sampai salah satu berhasil atau semua provider habis.
 *
 * @param {Array<{id:string,type:string,generateReply:Function}>} providers
 * @param {string} systemPrompt
 * @param {{role:string,content:string}[]} history
 * @param {string} userMessage
 * @param {(info:{providerId:string, attempt:number, error?:Error}) => void} [onAttempt]
 * @param {number} [maxOutputTokens]
 * @returns {Promise<{ text: string, providerId: string }>}
 */
async function generateWithFallback(providers, systemPrompt, history, userMessage, onAttempt, maxOutputTokens) {
  const order = shuffle(providers);
  const errors = [];

  for (let i = 0; i < order.length; i += 1) {
    const provider = order[i];
    try {
      if (onAttempt) onAttempt({ providerId: provider.id, attempt: i + 1 });
      const text = await provider.generateReply(systemPrompt, history, userMessage, maxOutputTokens);
      return { text, providerId: provider.id };
    } catch (error) {
      errors.push({ providerId: provider.id, error });
      if (onAttempt) onAttempt({ providerId: provider.id, attempt: i + 1, error });

      const isLastProvider = i === order.length - 1;
      if (isLastProvider) {
        const summary = errors
          .map((e) => `${e.providerId}: ${e.error.message}`)
          .join(' | ');
        throw new Error(`Semua provider AI gagal merespon. Detail: ${summary}`);
      }
      // lanjut ke provider berikutnya
    }
  }

  // Tidak akan pernah sampai sini, tapi jaga-jaga
  throw new Error('Tidak ada provider yang berhasil merespon.');
}

module.exports = { generateWithFallback, shuffle, isFallbackWorthy };
