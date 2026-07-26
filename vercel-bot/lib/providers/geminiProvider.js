'use strict';

const { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } = require('@google/generative-ai');

/**
 * Safety settings tingkat BLOCK_ONLY_HIGH.
 * Konten hanya diblokir jika kemungkinan berbahayanya "HIGH".
 */
const SAFETY_SETTINGS = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
];

/**
 * Membuat satu instance provider Gemini terikat ke satu API key.
 * @param {{ id: string, apiKey: string, model: string }} config
 */
function createGeminiProvider({ id, apiKey, model }) {
  const genAI = new GoogleGenerativeAI(apiKey);

  return {
    id,
    type: 'gemini',

    /**
     * @param {string} systemPrompt
     * @param {{ role: 'user'|'assistant', content: string }[]} history
     * @param {string} userMessage
     * @param {number} [maxOutputTokens]
     * @returns {Promise<string>}
     */
    async generateReply(systemPrompt, history, userMessage, maxOutputTokens) {
      const generativeModel = genAI.getGenerativeModel({
        model,
        systemInstruction: systemPrompt,
        safetySettings: SAFETY_SETTINGS,
        generationConfig: maxOutputTokens ? { maxOutputTokens } : undefined,
      });

      // Konversi history internal -> format Gemini (roles: user/model)
      const contents = history.map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content }],
      }));

      const chat = generativeModel.startChat({ history: contents });
      const result = await chat.sendMessage(userMessage);
      const text = result.response.text();

      if (!text || !text.trim()) {
        throw new Error('Gemini mengembalikan respon kosong (kemungkinan diblokir oleh safety filter).');
      }

      return text.trim();
    },
  };
}

module.exports = { createGeminiProvider };
