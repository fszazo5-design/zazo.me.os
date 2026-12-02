// AI replies: Groq streaming first, Gemini streaming as fallback, then a static reply.
// Latency rules: stream tokens as they arrive, cap the wait for the first token,
// and only fall back when the provider fails or never starts answering.

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const FIRST_TOKEN_TIMEOUT_MS = 2200;
const TOTAL_TIMEOUT_MS = 25000;

function enc(text) {
  return new TextEncoder().encode(text);
}

// Calls one provider with streaming and pushes text chunks into `sink`.
// Returns the full text, or throws when the provider produced nothing.
async function streamProvider(url, init, parse, sink, budget) {
  const controller = new AbortController();
  let firstTokenTimer = setTimeout(() => controller.abort(), FIRST_TOKEN_TIMEOUT_MS);
  const totalTimer = setTimeout(() => controller.abort(), TOTAL_TIMEOUT_MS);
  let full = '';
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok || !res.body) {
      throw new Error(`${url} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const piece = parse(line);
        if (!piece) continue;
        if (!full) clearTimeout(firstTokenTimer);
        full += piece;
        sink(piece);
      }
    }
    const tail = parse(buffer);
    if (tail) {
      if (!full) clearTimeout(firstTokenTimer);
      full += tail;
      sink(tail);
    }
    if (!full.trim()) throw new Error('empty answer');
    return full;
  } finally {
    clearTimeout(firstTokenTimer);
    clearTimeout(totalTimer);
  }
}

function parseGroqLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return '';
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return '';
  try {
    const json = JSON.parse(payload);
    const delta = json.choices && json.choices[0] && json.choices[0].delta;
    return (delta && delta.content) || '';
  } catch {
    return '';
  }
}

function parseGeminiLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return '';
  const payload = trimmed.slice(5).trim();
  if (!payload) return '';
  try {
    const json = JSON.parse(payload);
    const parts = json.candidates && json.candidates[0] && json.candidates[0].content
      ? json.candidates[0].content.parts || []
      : [];
    return parts.map((p) => p.text || '').join('');
  } catch {
    return '';
  }
}

function groqRequest(env, messages) {
  const model = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const body = {
    model,
    messages,
    temperature: 0.6,
    max_tokens: Number(env.MAX_TOKENS || 400),
    stream: true,
  };
  // gpt-oss models spend their first tokens on reasoning, which delays the first
  // visible word. Keep the reasoning short when one of those is selected.
  if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
  return {
    url: GROQ_URL,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
    },
    parse: parseGroqLine,
  };
}

function geminiRequest(env, messages) {
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
  return {
    url,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents,
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        generationConfig: { temperature: 0.6, maxOutputTokens: Number(env.MAX_TOKENS || 400) },
      }),
    },
    parse: parseGeminiLine,
  };
}

// Streams the answer as plain UTF-8 text chunks. Never throws: if every provider
// fails it emits the static fallback line so the visitor still gets an answer.
export function streamAnswer(env, messages) {
  return new ReadableStream({
    async start(controller) {
      let wrote = false;
      const sink = (text) => {
        wrote = true;
        controller.enqueue(enc(text));
      };
      const candidates = [];
      if (env.GROQ_API_KEY) candidates.push(groqRequest(env, messages));
      if (env.GEMINI_API_KEY) candidates.push(geminiRequest(env, messages));

      for (const candidate of candidates) {
        try {
          const full = await streamProvider(candidate.url, candidate.init, candidate.parse, sink);
          controller.close();
          return full;
        } catch (err) {
          console.error('ai provider failed:', err && err.message);
          if (wrote) break; // already showed text: stop rather than restart
        }
      }
      const fallback = env.FALLBACK_REPLY || 'معلش، حصلت مشكلة مؤقتة عندي. جرّب تبعت تاني بعد شوية.';
      if (!wrote) controller.enqueue(enc(fallback));
      controller.close();
      return '';
    },
  });
}

// Non-streaming call kept for callers that want one JSON body.
export async function askAI(env, messages) {
  let text = '';
  const stream = streamAnswer(env, messages);
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text.trim();
}
