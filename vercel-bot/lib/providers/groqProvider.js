'use strict';

const Groq = require('groq-sdk');

/**
 * @param {{ id: string, apiKey: string, model: string }} config
 */
function createGroqProvider({ id, apiKey, model }) {
  const client = new Groq({ apiKey });

  return {
    id,
    type: 'groq',

    async generateReply(systemPrompt, history, userMessage, maxOutputTokens) {
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history.map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: userMessage },
      ];

      const completion = await client.chat.completions.create({
        model,
        messages,
        temperature: 0.8,
        max_tokens: maxOutputTokens || 1024,
      });

      const text = completion.choices?.[0]?.message?.content;
      if (!text || !text.trim()) {
        throw new Error('Groq mengembalikan respon kosong.');
      }

      return text.trim();
    },
  };
}

module.exports = { createGroqProvider };
