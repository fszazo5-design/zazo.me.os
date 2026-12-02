// GET /api/images?q=..&q=..&page=1&page_size=24&orientation=tall&license=commercial
//
// Image search for the gallery page. Openverse is the source, and when Openverse
// refuses us (it answers Cloudflare error 1015 to Workers egress) the same query is
// served from Wikimedia Commons so the page still gets CC-licensed photos with the
// attribution the cards need. Titles, one-line descriptions, tags and a category are
// produced by ONE batched Groq call, cached per item id in KV, and hard-timed so a
// slow translation never holds up the page.

const OPENVERSE = 'https://api.openverse.org/v1/images/';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const UA = 'ZazoBrainBot/1.0 (https://zazobrain.pages.dev; fszazo5@gmail.com)';
const CATEGORIES = ['لوك يومي', 'أناقة محتشمة', 'عبايات', 'لوك مناسبات', 'ستوديو', 'لوك شتوي'];
const TRANSLATE_TIMEOUT_MS = 3500;
const SOURCE_TIMEOUT_MS = 6000;
const SEARCH_TTL = 60 * 60 * 6;
const TRANSLATION_TTL = 60 * 60 * 24 * 90;
const OPENVERSE_MAX_PAGE = 20;

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(extra || {}) },
  });
}

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function timedFetch(url, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------- sources ----------

async function searchOpenverse(query, page, perQuery, orientation, licenseType) {
  const url = new URL(OPENVERSE);
  url.searchParams.set('q', query);
  url.searchParams.set('license_type', licenseType || 'commercial');
  if (orientation) url.searchParams.set('aspect_ratio', orientation);
  url.searchParams.set('page_size', String(Math.min(perQuery, OPENVERSE_MAX_PAGE)));
  url.searchParams.set('page', String(page));
  const res = await timedFetch(url.toString(), { headers: { 'user-agent': UA, accept: 'application/json' } }, SOURCE_TIMEOUT_MS);
  if (!res.ok) throw new Error(`openverse ${res.status} ${(await res.text().catch(() => '')).slice(0, 80)}`);
  const data = await res.json();
  const items = (data.results || []).map((item) => ({
    id: `ov-${item.id}`,
    image: item.thumbnail || item.url,
    full: item.url,
    title_en: cleanText(item.title),
    description_en: cleanText(item.description || item.title),
    width: item.width || null,
    height: item.height || null,
    provider: item.source || 'openverse',
    page_url: item.foreign_landing_url || item.detail_url || '',
    image_url: item.url,
    creator: item.creator || '',
    license: item.license ? `${String(item.license).toUpperCase()}${item.license_version ? ' ' + item.license_version : ''}` : '',
    license_url: item.license_url || '',
  }));
  return { items, full: items.length >= Math.min(perQuery, OPENVERSE_MAX_PAGE) };
}

async function searchCommons(query, page, perQuery, orientation) {
  const url = new URL(COMMONS);
  url.searchParams.set('action', 'query');
  url.searchParams.set('format', 'json');
  url.searchParams.set('formatversion', '2');
  url.searchParams.set('generator', 'search');
  url.searchParams.set('gsrsearch', `${query} filetype:bitmap`);
  url.searchParams.set('gsrnamespace', '6');
  url.searchParams.set('gsrlimit', String(perQuery));
  url.searchParams.set('gsroffset', String((page - 1) * perQuery));
  url.searchParams.set('prop', 'imageinfo');
  url.searchParams.set('iiprop', 'url|size|extmetadata');
  url.searchParams.set('iiurlwidth', '800');
  const res = await timedFetch(url.toString(), { headers: { 'user-agent': UA, accept: 'application/json' } }, SOURCE_TIMEOUT_MS);
  if (!res.ok) throw new Error(`commons ${res.status}`);
  const data = await res.json();
  const pages = (data.query && data.query.pages) || [];
  const items = [];
  for (const item of pages) {
    const info = item.imageinfo && item.imageinfo[0];
    if (!info) continue;
    const meta = info.extmetadata || {};
    const pick = (key) => cleanText(meta[key] && meta[key].value);
    const license = pick('LicenseShortName');
    if (!license || /fair use|non[- ]free|copyright/i.test(license)) continue;
    const height = info.height || null;
    const width = info.width || null;
    if (orientation === 'tall' && width && height && height <= width) continue;
    if (orientation === 'wide' && width && height && width <= height) continue;
    items.push({
      id: `cm-${item.pageid}`,
      image: info.thumburl || info.url,
      full: info.url,
      title_en: pick('ObjectName') || cleanText(item.title),
      description_en: pick('ImageDescription') || pick('ObjectName') || cleanText(item.title),
      width,
      height,
      provider: 'wikimedia',
      page_url: info.descriptionurl || '',
      image_url: info.url,
      creator: pick('Artist'),
      license,
      license_url: pick('LicenseUrl'),
    });
  }
  return { items, full: items.length >= perQuery };
}

async function searchOne(env, query, page, perQuery, orientation, licenseType) {
  try {
    const result = await searchOpenverse(query, page, perQuery, orientation, licenseType);
    if (result.items.length) return result;
    throw new Error('openverse empty');
  } catch (err) {
    console.error('openverse unavailable, using commons:', err && err.message);
  }
  // Commons is only used when IMAGE_FALLBACK=commons is set on the worker.
  // Its text search matches descriptions, not what is in the photo, so for a
  // fashion gallery it returns museum scans and portraits. Off by default.
  if (env.IMAGE_FALLBACK !== 'commons') return { items: [], full: false };
  try {
    return await searchCommons(query, page, perQuery, orientation);
  } catch (err) {
    console.error('commons failed:', err && err.message);
    return { items: [], full: false };
  }
}

// ---------- translation ----------

async function translateBatch(env, items) {
  if (!env.GROQ_API_KEY || !items.length) return {};
  const model = env.TRANSLATE_MODEL || 'openai/gpt-oss-20b';
  const payload = items.map((item, index) => ({
    i: index,
    t: item.title_en.slice(0, 120),
    d: item.description_en.slice(0, 200),
  }));
  const system =
    'بتكتب بيانات عربية لصور من مكتبات مفتوحة، لعرضها في جاليري أزياء وأناقة على موقع مصري. ' +
    'لكل صورة: عنوان عربي قصير جدًا (٦٠ حرف كحد أقصى) يوصف اللي في الصورة فعلاً، ' +
    'ولو النص الأصلي اسم علم أو وصف متحفي مش واضح، اكتب عنوان عام عن نوع اللبس أو الصورة بدل نقل الاسم بحروف عربية، ' +
    'ووصف عربي في جملة واحدة (١٤٠ حرف كحد أقصى)، ' +
    'و٣ لـ٥ تاجات عربية قصيرة، ' +
    'وتصنيف واحد بس من القايمة دي بالحرف: ' + CATEGORIES.join(' / ') + '. ' +
    'متخترعش تفاصيل مش موجودة في النص الأصلي، ولو النص مش واضح اكتب وصف عام أمين. ' +
    'رجّع JSON: {"items":[{"i":0,"title":"...","description":"...","tags":["..."],"category":"..."}]}';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 2200,
        ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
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
      const item = items[Number(row.i)];
      const title = cleanText(row.title).slice(0, 60);
      if (!item || !title) continue;
      const tags = Array.isArray(row.tags)
        ? row.tags.map((tag) => cleanText(tag)).filter(Boolean).slice(0, 5)
        : [];
      const category = CATEGORIES.includes(row.category) ? row.category : CATEGORIES[0];
      out[item.id] = {
        title,
        description: cleanText(row.description).slice(0, 140),
        tags: tags.length ? tags : [category],
        category,
      };
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- handler ----------

export async function handleImages(request, env, ctx, headers) {
  const url = new URL(request.url);
  const queries = url.searchParams.getAll('q').map((q) => q.trim()).filter(Boolean).slice(0, 5);
  const page = clamp(url.searchParams.get('page') || 1, 1, 50);
  const pageSize = clamp(url.searchParams.get('page_size') || 24, 1, 40);
  const orientation = { tall: 'tall', wide: 'wide', square: 'square' }[url.searchParams.get('orientation')] || 'tall';
  const licenseType = url.searchParams.get('license') === 'all-cc' ? undefined : 'commercial';
  if (!queries.length) return json({ error: 'q مطلوب' }, 400, headers);

  const perQuery = Math.min(pageSize, OPENVERSE_MAX_PAGE);
  const cacheKey = `img:${queries.join('|').toLowerCase()}:${page}:${pageSize}:${orientation}:${licenseType || 'cc'}`;

  let merged = null;
  if (env.CHAT_KV) {
    try {
      merged = await env.CHAT_KV.get(cacheKey, 'json');
    } catch (err) {
      console.error('images cache read failed', err && err.message);
    }
  }

  let hasMore = false;
  if (!merged) {
    const results = await Promise.all(
      queries.map((query) => searchOne(env, query, page, perQuery, orientation, licenseType)),
    );
    hasMore = results.some((result) => result.full);
    const seen = new Set();
    const perTitle = new Map();
    merged = [];
    for (const result of results) {
      for (const item of result.items) {
        const key = item.page_url || item.id;
        if (seen.has(key)) continue;
        // Keep the grid varied: no more than two photos with the same title, and
        // skip thumbnails too small for a tall card.
        const titleKey = (item.title_en || '').toLowerCase().slice(0, 60);
        const used = perTitle.get(titleKey) || 0;
        if (titleKey && used >= 2) continue;
        if (item.width && item.height && Math.min(item.width, item.height) < 400) continue;
        seen.add(key);
        if (titleKey) perTitle.set(titleKey, used + 1);
        merged.push(item);
        if (merged.length >= pageSize) break;
      }
      if (merged.length >= pageSize) break;
    }
    if (!merged.length) return json({ error: 'مفيش صور متاحة دلوقتي' }, 502, headers);
    // Hitting the requested page size means there is more behind it.
    if (merged.length >= pageSize) hasMore = true;
    if (env.CHAT_KV) {
      const put = env.CHAT_KV.put(cacheKey, JSON.stringify({ items: merged, hasMore }), { expirationTtl: SEARCH_TTL });
      if (ctx && ctx.waitUntil) ctx.waitUntil(put.catch(() => {}));
    }
  } else {
    hasMore = Boolean(merged.hasMore);
    merged = merged.items || [];
  }

  const items = merged;
  if (!items.length) return json({ error: 'مفيش صور متاحة دلوقتي' }, 502, headers);

  // Arabic copy: KV first, one batch call for whatever is missing.
  const stored = {};
  const missing = [];
  for (const item of items) {
    if (!env.CHAT_KV) {
      missing.push(item);
      continue;
    }
    try {
      const cached = await env.CHAT_KV.get(`ar:item:${item.id}`, 'json');
      if (cached && cached.title) stored[item.id] = cached;
      else missing.push(item);
    } catch {
      missing.push(item);
    }
  }

  let fresh = {};
  if (missing.length) {
    try {
      fresh = await translateBatch(env, missing.slice(0, 40));
    } catch (err) {
      console.error('translation failed, english titles kept:', err && err.message);
      fresh = {};
    }
    for (const item of missing) {
      const got = fresh[item.id];
      if (!got) continue;
      stored[item.id] = got;
      if (env.CHAT_KV) {
        const put = env.CHAT_KV.put(`ar:item:${item.id}`, JSON.stringify(got), { expirationTtl: TRANSLATION_TTL });
        if (ctx && ctx.waitUntil) ctx.waitUntil(put.catch(() => {}));
      }
    }
  }

  let translated = 0;
  let cachedCount = 0;
  const out = items.map((item) => {
    const ar = stored[item.id];
    if (ar) {
      if (fresh[item.id]) translated += 1;
      else cachedCount += 1;
    }
    return {
      id: item.id,
      image: item.image,
      title: (ar && ar.title) || item.title_en || 'صورة',
      description: (ar && ar.description) || item.description_en || '',
      tags: (ar && ar.tags) || [],
      category: (ar && ar.category) || CATEGORIES[0],
      width: item.width,
      height: item.height,
      source: {
        provider: item.provider,
        page_url: item.page_url,
        image_url: item.image_url,
        creator: item.creator,
        license: item.license,
        license_url: item.license_url,
      },
    };
  });

  return json({ items: out, page, page_size: pageSize, has_more: hasMore, queries, translated, cached: cachedCount }, 200, {
    ...headers,
    'cache-control': 'public, max-age=300',
  });
}
