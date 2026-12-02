import { streamAnswer, askAI } from './ai.js';
import { recall, remember, throttled, hourlyCount, bumpHourly } from './store.js';
import { siteSystemPrompt, siteHelpText } from './prompts.js';
import { handleImages } from './images.js';

// ---------- helpers ----------

function allowedOrigin(env, origin) {
  if (!origin) return '';
  const list = (env.ALLOWED_ORIGINS || 'https://zazobrain.pages.dev')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (list.includes(origin)) return origin;
  // Cloudflare Pages preview deployments: <hash>.zazobrain.pages.dev
  if (/^https:\/\/[a-z0-9-]+\.zazobrain\.pages\.dev$/.test(origin)) return origin;
  return '';
}

function cors(env, request) {
  const origin = allowedOrigin(env, request.headers.get('origin') || '');
  if (!origin) return { vary: 'Origin' };
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extra },
  });
}

function buildMessages(env, history, text) {
  return [
    { role: 'system', content: env.SYSTEM_PROMPT || siteSystemPrompt(env) },
    ...history,
    { role: 'user', content: text },
  ];
}

// ---------- chat ----------

async function handleChat(request, env, ctx) {
  const headers = cors(env, request);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'طلب غير صالح' }, 400, headers);
  }

  const text = String(body.message || body.question || '').trim();
  if (!text) return json({ error: 'اكتب سؤالك الأول' }, 400, headers);
  if (text.length > 1500) return json({ error: 'السؤال طويل شوية، اختصره' }, 400, headers);

  const session = String(body.session || body.id || 'anon').slice(0, 64);
  const key = `site:${session}`;

  if (throttled(env, key)) {
    return json({ error: 'استنى ثانية وجرب تاني' }, 429, headers);
  }

  const cap = Number(env.HOURLY_AI_CAP || 0);
  // History and the hourly counter are independent: fetch them together.
  const [history, used] = await Promise.all([recall(env, key), hourlyCount(env, cap)]);
  if (cap && used >= cap) {
    return json({ error: 'المساعد مشغول دلوقتي، جرب بعد شوية أو كلمنا على واتساب' }, 429, headers);
  }

  const messages = buildMessages(env, history, text);

  const finish = (answer) => {
    const stored = [...history, { role: 'user', content: text }, { role: 'assistant', content: answer }];
    if (ctx && ctx.waitUntil) ctx.waitUntil(remember(env, key, stored));
    else remember(env, key, stored);
    bumpHourly(env);
  };

  if (body.stream) {
    const upstream = streamAnswer(env, messages);
    let answer = '';
    const decoder = new TextDecoder();
    const stream = new ReadableStream({
      async start(controller) {
        const reader = upstream.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          answer += decoder.decode(value, { stream: true });
          controller.enqueue(value);
        }
        controller.close();
        finish(answer);
      },
    });
    return new Response(stream, {
      headers: {
        ...headers,
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    });
  }

  const answer = await askAI(env, messages);
  finish(answer);
  return json({ answer, reply: answer }, 200, headers);
}

// ---------- router ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(env, request) });
    }

    if (path === '/health') {
      return json({
        ok: true,
        service: 'zazo-chat',
        model: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        streaming: true,
        ai: { groq: Boolean(env.GROQ_API_KEY), gemini: Boolean(env.GEMINI_API_KEY) },
        memory: Boolean(env.CHAT_KV),
      });
    }

    if (path === '/' && request.method === 'GET') {
      return new Response(
        '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>عقل زازو</title>' +
          '<body style="font-family:system-ui;padding:24px;line-height:1.8">' +
          '<h1>عقل زازو</h1><p>خدمة المحادثة للموقع. المسار: <code>POST /api/chat</code>.</p></body></html>',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    }

    if (path === '/images' && request.method === 'GET') {
      const ip = request.headers.get('cf-connecting-ip') || 'anon';
      if (throttled(env, `img:${ip}`)) {
        return json({ error: 'استنى ثانية وجرب تاني' }, 429, cors(env, request));
      }
      return handleImages(request, env, ctx, cors(env, request));
    }

    if ((path === '/api/chat' || path === '/chat') && request.method === 'POST') {
      return handleChat(request, env, ctx);
    }

    if (path === '/api/help' && request.method === 'GET') {
      return json({ text: siteHelpText(env) }, 200, cors(env, request));
    }

    return json({ error: 'not_found' }, 404, cors(env, request));
  },
};
