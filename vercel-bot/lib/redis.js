'use strict';

const { Redis } = require('@upstash/redis');

const MAX_HISTORY_PAIRS = Number(process.env.MAX_HISTORY || 4); // 4 pasang = 8 pesan
const KEY_PREFIX = 'chat-history:';
const TTL_SECONDS = 60 * 60 * 24 * 7; // riwayat auto-expire setelah 7 hari tidak dipakai

let redisClient = null;

/**
 * Lazy-init Redis client. Kalau env var belum diisi, client tetap null
 * dan semua fungsi di bawah akan fallback ke "history kosong" alih-alih crash.
 */
function getClient() {
  if (redisClient) return redisClient;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    console.warn('[Redis] UPSTASH_REDIS_REST_URL/TOKEN belum diset — history tidak akan disimpan.');
    return null;
  }

  redisClient = new Redis({ url, token });
  return redisClient;
}

/**
 * Ambil riwayat percakapan milik satu user.
 * Selalu mengembalikan array (kosong kalau belum ada / Redis gagal),
 * TIDAK PERNAH throw — supaya bot tetap bisa jawab walau Redis down.
 * @param {string} userId
 * @returns {Promise<{role:string, content:string}[]>}
 */
async function getHistory(userId) {
  const client = getClient();
  if (!client) return [];

  try {
    const data = await client.get(`${KEY_PREFIX}${userId}`);
    if (!data) return [];
    // Upstash REST client biasanya sudah auto-parse JSON, tapi jaga-jaga
    // kalau tersimpan sebagai string mentah.
    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch {
        return [];
      }
    }
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.error('[Redis] Gagal mengambil history, lanjut tanpa konteks:', error.message);
    return [];
  }
}

/**
 * Tambahkan satu pertukaran (user + assistant) ke riwayat, lalu simpan
 * kembali dengan batas maksimal MAX_HISTORY_PAIRS pasang terakhir.
 * Kegagalan simpan tidak melempar error — hanya di-log, supaya bot
 * tetap bisa membalas ke user walau penyimpanan gagal.
 * @param {string} userId
 * @param {string} userMessage
 * @param {string} assistantReply
 */
async function appendHistory(userId, userMessage, assistantReply) {
  const client = getClient();
  if (!client) return;

  try {
    const current = await getHistory(userId);
    const updated = [
      ...current,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: assistantReply },
    ].slice(-MAX_HISTORY_PAIRS * 2);

    await client.set(`${KEY_PREFIX}${userId}`, JSON.stringify(updated), {
      ex: TTL_SECONDS,
    });
  } catch (error) {
    console.error('[Redis] Gagal menyimpan history:', error.message);
  }
}

/**
 * Hapus riwayat percakapan milik satu user (dipakai oleh /reset kalau nanti ditambah).
 * @param {string} userId
 */
async function clearHistory(userId) {
  const client = getClient();
  if (!client) return;

  try {
    await client.del(`${KEY_PREFIX}${userId}`);
  } catch (error) {
    console.error('[Redis] Gagal menghapus history:', error.message);
  }
}

module.exports = { getHistory, appendHistory, clearHistory };
