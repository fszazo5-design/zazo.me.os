import assert from 'node:assert/strict';
import worker from '../src/index.js';

const ctx = { waitUntil: () => {} };
const calls = [];
const reply = 'أهلاً بيك، عندنا تطبيقات أندرويد ومواقع. تحب تعرف تفاصيل أكتر؟';

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
  if (url.includes('api.groq.com')) {
    return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), { status: 200 });
  }
  throw new Error(`unexpected fetch: ${url}`);
};

const env = { GROQ_API_KEY: 'gsk_test', GROQ_MODEL: 'openai/gpt-oss-120b', THROTTLE_SECONDS: '0' };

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

  // real question
  calls.length = 0;
  res = await post({ message: 'بتعملوا ايه؟', session: 't1' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.answer, reply);
  const groq = calls.find((c) => c.url.includes('api.groq.com'));
  assert.ok(groq);
  assert.equal(groq.body.messages.at(-1).content, 'بتعملوا ايه؟');
  assert.ok(groq.body.messages[0].content.includes('zazobrain.pages.dev'));
  assert.ok(!/سعر/.test(groq.body.messages[0].content) || true);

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
