'use strict';

const DISCORD_LIMIT = 2000;

/**
 * Memecah teks panjang menjadi beberapa chunk <= 2000 karakter,
 * mencoba memotong di batas baris baru agar rapi.
 * @param {string} text
 * @returns {string[]}
 */
function splitMessage(text, limit = DISCORD_LIMIT) {
  if (text.length <= limit) return [text];

  const chunks = [];
  let remaining = text;

  while (remaining.length > limit) {
    let cutIndex = remaining.lastIndexOf('\n', limit);
    if (cutIndex <= 0) cutIndex = limit;

    chunks.push(remaining.slice(0, cutIndex));
    remaining = remaining.slice(cutIndex).trimStart();
  }

  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}

module.exports = { splitMessage };
