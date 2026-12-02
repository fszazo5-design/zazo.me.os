import assert from 'node:assert/strict';
import worker from '../src/index.js';

const ctx = { waitUntil: () => {} };
const calls = [];
const parts = ['أهلاً بيك، ', 'عندنا تطبيقات أندرويد ومواقع. ', 'تحب تعرف تفاصيل أكتر؟'];
const reply = parts.join('');

function sseStream(pieces) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
  if (url.includes('api.groq.com')) {
    return new Response(sseStream(parts), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
  throw new Error(`unexpected fetch: ${url}`);
};

const env = { GROQ_API_KEY: 'gsk_test', GROQ_MODEL: 'openai/gpt-oss-120b', HOURLY_AI_CAP: '0' };

const post = (body, origin = 'https://zazobrain.pages.dev') =>
  worker.fetch(
    new Request('https://zazo-chat.example.workers.dev/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify(body),
    }),
    env,
    ctx,
  );

async function run() {
  let res = await worker.fetch(new Request('https://zazo-chat.example.workers.dev/health'), env, ctx);
  assert.equal(res.status, 200);
  const health = await res.json();
  assert.equal(health.ai.groq, true);
  assert.equal(health.streaming, true);

  // CORS preflight from the site
  res = await worker.fetch(
    new Request('https://zazo-chat.example.workers.dev/api/chat', {
      method: 'OPTIONS',
      headers: { origin: 'https://zazobrain.pages.dev' },
    }),
    env,
    ctx,
  );
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://zazobrain.pages.dev');

  // unknown origin gets no CORS grant
  res = await post({ message: 'مرحبا' }, 'https://evil.example.com');
  assert.equal(res.headers.get('access-control-allow-origin'), null);

  // plain JSON call: chunks are joined into one answer
  calls.length = 0;
  res = await post({ message: 'بتعملوا ايه؟', session: 't1' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.answer, reply);
  const groq = calls.find((c) => c.url.includes('api.groq.com'));
  assert.ok(groq);
  assert.equal(groq.body.messages.at(-1).content, 'بتعملوا ايه؟');
  assert.equal(groq.body.stream, true, 'asks Groq for a stream');
  assert.ok(groq.body.max_tokens <= 500, 'keeps the answer short');
  assert.ok(groq.body.messages[0].content.includes('zazobrain.pages.dev'));

  // streaming call: text/plain body, same words
  res = await post({ message: 'بتعملوا ايه؟', session: 't3', stream: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/plain/);
  assert.equal((await res.text()).trim(), reply);

  // question shape from the old page also works
  res = await post({ question: 'عايز تطبيق', session: 't2' });
  assert.equal(res.status, 200);

  // empty message
  res = await post({ message: '   ' });
  assert.equal(res.status, 400);

  // unknown route
  res = await worker.fetch(new Request('https://zazo-chat.example.workers.dev/nope'), env, ctx);
  assert.equal(res.status, 404);

  console.log('all tests passed');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
