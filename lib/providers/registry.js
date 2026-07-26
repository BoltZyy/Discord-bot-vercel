'use strict';

const { createGeminiProvider } = require('./geminiProvider');
const { createGroqProvider } = require('./groqProvider');
const { createOpenRouterProvider } = require('./openrouterProvider');

/**
 * Membangun daftar semua provider aktif berdasarkan env yang tersedia.
 * Provider yang API key-nya kosong/tidak diisi akan otomatis di-skip,
 * supaya bot tetap bisa jalan meski belum semua key diisi.
 * @returns {Array<{id:string,type:string,generateReply:Function}>}
 */
function buildProviderRegistry(env = process.env) {
  const providers = [];

  if (env.GEMINI_KEY_1) {
    providers.push(
      createGeminiProvider({
        id: 'gemini-1',
        apiKey: env.GEMINI_KEY_1,
        model: env.GEMINI_MODEL || 'gemini-2.5-flash',
      })
    );
  }

  if (env.GEMINI_KEY_2) {
    providers.push(
      createGeminiProvider({
        id: 'gemini-2',
        apiKey: env.GEMINI_KEY_2,
        model: env.GEMINI_MODEL || 'gemini-2.5-flash',
      })
    );
  }

  if (env.GROQ_KEY) {
    providers.push(
      createGroqProvider({
        id: 'groq-1',
        apiKey: env.GROQ_KEY,
        model: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      })
    );
  }

  if (env.OPENROUTER_KEY) {
    providers.push(
      createOpenRouterProvider({
        id: 'openrouter-1',
        apiKey: env.OPENROUTER_KEY,
        model: env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
        siteUrl: env.OPENROUTER_SITE_URL,
        appName: env.OPENROUTER_APP_NAME,
      })
    );
  }

  if (providers.length === 0) {
    throw new Error(
      'Tidak ada AI provider yang terkonfigurasi. Isi minimal salah satu API key di Environment Variables.'
    );
  }

  return providers;
}

module.exports = { buildProviderRegistry };
