// AI replies: Groq first (free tier), Gemini as fallback, then a static reply.
// Any provider failure falls through instead of leaving the user on read.

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

export async function askAI(env, messages) {
  const providers = [];
  if (env.GROQ_API_KEY) providers.push(() => callGroq(env, messages));
  if (env.GEMINI_API_KEY) providers.push(() => callGemini(env, messages));

  let lastError = null;
  for (const provider of providers) {
    try {
      const answer = await provider();
      if (answer && answer.trim()) return answer.trim();
    } catch (err) {
      lastError = err;
      console.error('ai provider failed:', err && err.message);
    }
  }
  if (lastError) console.error('all ai providers failed');
  return env.FALLBACK_REPLY || 'معلش، حصلت مشكلة مؤقتة عندي. جرّب تبعت تاني بعد شوية.';
}

async function callGroq(env, messages) {
  const model = env.GROQ_MODEL || 'openai/gpt-oss-120b';
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.6,
      max_tokens: 800,
      // gpt-oss models are reasoning models: keep the reasoning short so the
      // answer is not truncated and replies stay fast.
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
    }),
  });
  if (!res.ok) throw new Error(`groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content || ''
    : '';
}

async function callGemini(env, messages) {
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents,
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      generationConfig: { temperature: 0.6, maxOutputTokens: 800 },
    }),
  });
  if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const parts = data.candidates && data.candidates[0] && data.candidates[0].content
    ? data.candidates[0].content.parts || []
    : [];
  return parts.map((p) => p.text || '').join('');
}
