/**
 * Real AI step: sends text (typically templated from a previous step's
 * output) to OpenAI for a genuinely useful transform -- sentiment
 * classification or summarization -- and captures the response.
 *
 * config: { task: 'classify_sentiment' | 'summarize' | 'custom', text, instructions? }
 */
let _client = null;
function getClient() {
  if (_client) return _client;
  const OpenAI = require('openai');
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set -- required for the ai step type');
  }
  _client = new OpenAI({ apiKey });
  return _client;
}

const PROMPTS = {
  classify_sentiment:
    'Classify the sentiment of the following text as exactly one word: "positive", "negative", or "neutral". Respond with only that one word, nothing else.\n\nText:\n',
  summarize:
    'Summarize the following text in one concise sentence. Respond with only the summary, nothing else.\n\nText:\n',
};

async function aiHandler(config /*, context */) {
  const { task = 'summarize', text, instructions } = config || {};
  if (!text) throw new Error('ai step requires "text" in config');

  const prompt = instructions || PROMPTS[task] || PROMPTS.summarize;
  const client = getClient();
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const completion = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: 'You are a precise, terse text-processing assistant.' },
      { role: 'user', content: `${prompt}${text}` },
    ],
    temperature: 0,
    max_tokens: 100,
  });

  const result = completion.choices[0]?.message?.content?.trim() || '';
  return { task, model, result };
}

module.exports = aiHandler;
