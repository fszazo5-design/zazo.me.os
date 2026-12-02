// GET /images?q=<query>&page=<n>
// Openverse search (commercial licences, tall images) with Arabic titles.
// Translation runs in ONE batched Groq call, is cached per Openverse item id,
// and is capped by a hard timeout: a slow translation never holds up the page.

const OPENVERSE = 'https://api.openverse.org/v1/images/';
const PAGE_SIZE = 20;
const TRANSLATE_TIMEOUT_MS = 3500;
const OPENVERSE_TIMEOUT_MS = 6000;
const SEARCH_TTL = 60 * 60 * 6;
const TRANSLATION_TTL = 60 * 60 * 24 * 30;

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(extra || {}) },
  });
}

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

async function fetchOpenverse(query, page, attempt) {
  const url = new URL(OPENVERSE);
  url.searchParams.set('q', query);
  url.searchParams.set('license_type', 'commercial');
  url.searchParams.set('aspect_ratio', 'tall');
  url.searchParams.set('page_size', String(PAGE_SIZE));
  url.searchParams.set('page', String(page));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OPENVERSE_TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        accept: 'application/json',
      },
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 160);
      const err = new Error(`openverse ${res.status} ${detail}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function shapeItem(item) {
  return {
    id: item.id,
    title: cleanTitle(item.title) || 'صورة',
    image_url: item.url,
    thumb_url: item.thumbnail,
    width: item.width || null,
    height: item.height || null,
    source_url: item.foreign_landing_url || item.detail_url || '',
    license: item.license
      ? `${item.license}${item.license_version ? ' ' + item.license_version : ''}`
      : '',
  };
}

// One Groq call for the whole page. Returns a map of id -> {title_ar, description_ar}.
async function translateBatch(env, items) {
  if (!env.GROQ_API_KEY || !items.length) return {};
  const model = env.TRANSLATE_MODEL || 'openai/gpt-oss-20b';
  const payload = items.map((item, index) => ({ i: index, t: item.title }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1600,
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'بتترجم عناوين صور إنجليزي لعربي مصري بسيط وطبيعي، مناسب كعنوان تحت صورة في موقع.' +
              ' لكل عنصر رجّع عنوان عربي قصير (٥ كلمات كحد أقصى) ووصف عربي في سطر واحد (١٢ كلمة كحد أقصى).' +
              ' متخترعش تفاصيل مش في العنوان، ومتسيبش إنجليزي إلا لأسماء الأعلام.' +
              ' رجّع JSON بالشكل: {"items":[{"i":0,"title_ar":"...","description_ar":"..."}]}',
          },
          { role: 'user', content: JSON.stringify({ items: payload }) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`groq ${res.status}`);
    const data = await res.json();
    const content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content || ''
      : '';
    const parsed = JSON.parse(content);
    const list = Array.isArray(parsed) ? parsed : parsed.items || [];
    const out = {};
    for (const row of list) {
      const index = Number(row.i);
      const item = items[index];
      if (!item) continue;
      const title = String(row.title_ar || '').trim();
      if (!title) continue;
      out[item.id] = { title_ar: title, description_ar: String(row.description_ar || '').trim() };
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleImages(request, env, ctx, headers) {
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || '').trim().slice(0, 120);
  const page = Math.min(Math.max(Number(url.searchParams.get('page')) || 1, 1), 50);
  if (!query) return json({ error: 'q مطلوب' }, 400, headers);

  const cacheKey = `img:${query.toLowerCase()}:${page}`;
  let base = null;
  if (env.CHAT_KV) {
    try {
      base = await env.CHAT_KV.get(cacheKey, 'json');
    } catch (err) {
      console.error('images cache read failed', err && err.message);
    }
  }
  if (!base) {
    try {
      let data = null;
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          data = await fetchOpenverse(query, page, attempt);
          break;
        } catch (err) {
          lastErr = err;
          // Openverse throttles by IP; a short backoff clears the common case.
          if (err.status !== 429 && err.status !== 503) break;
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        }
      }
      if (!data) throw lastErr || new Error('openverse failed');
      base = (data.results || []).map(shapeItem).filter((item) => item.image_url);
      if (env.CHAT_KV && base.length) {
        const put = env.CHAT_KV.put(cacheKey, JSON.stringify(base), { expirationTtl: SEARCH_TTL });
        if (ctx && ctx.waitUntil) ctx.waitUntil(put.catch(() => {}));
      }
    } catch (err) {
      console.error('openverse failed', err && err.message);
      return json({ error: 'مش قادر أجيب صور دلوقتي' }, 502, headers);
    }
  }
  if (!base.length) return json([], 200, headers);

  // Arabic titles come from KV when already translated, otherwise from one batch call.
  const translations = {};
  const missing = [];
  for (const item of base) {
    if (!env.CHAT_KV) {
      missing.push(item);
      continue;
    }
    try {
      const cached = await env.CHAT_KV.get(`tr:${item.id}`, 'json');
      if (cached && cached.title_ar) translations[item.id] = cached;
      else missing.push(item);
    } catch {
      missing.push(item);
    }
  }

  if (missing.length) {
    let fresh = {};
    try {
      fresh = await translateBatch(env, missing.slice(0, PAGE_SIZE));
    } catch (err) {
      console.error('translation failed, falling back to english', err && err.message);
      fresh = {};
    }
    for (const item of missing) {
      const got = fresh[item.id];
      if (got) {
        translations[item.id] = got;
        if (env.CHAT_KV) {
          const put = env.CHAT_KV.put(`tr:${item.id}`, JSON.stringify(got), { expirationTtl: TRANSLATION_TTL });
          if (ctx && ctx.waitUntil) ctx.waitUntil(put.catch(() => {}));
        }
      }
    }
  }

  const out = base.map((item) => {
    const t = translations[item.id];
    return {
      id: item.id,
      title_ar: (t && t.title_ar) || item.title,
      description_ar: (t && t.description_ar) || '',
      image_url: item.image_url,
      thumb_url: item.thumb_url,
      width: item.width,
      height: item.height,
      source_url: item.source_url,
      license: item.license,
    };
  });
  return json(out, 200, headers);
}
