'use strict';

const OpenAI = require('openai');

/**
 * @param {{ id: string, apiKey: string, model: string, siteUrl?: string, appName?: string }} config
 */
function createOpenRouterProvider({ id, apiKey, model, siteUrl, appName }) {
  const client = new OpenAI({
    apiKey,
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: {
      ...(siteUrl ? { 'HTTP-Referer': siteUrl } : {}),
      ...(appName ? { 'X-Title': appName } : {}),
    },
  });

  return {
    id,
    type: 'openrouter',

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
        throw new Error('OpenRouter mengembalikan respon kosong.');
      }

      return text.trim();
    },
  };
}

module.exports = { createOpenRouterProvider };
