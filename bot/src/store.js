// Short conversation memory + simple per-visitor throttle.
// History lives in Workers KV; the throttle stays in the isolate so a normal
// second message costs no extra round trip.

const MAX_TURNS = 12;
const THROTTLE_MS = 1200;

const recent = new Map();
const RECENT_LIMIT = 500;
const lastSeen = new Map();

function cacheSet(key, messages) {
  if (recent.size >= RECENT_LIMIT) recent.delete(recent.keys().next().value);
  recent.set(key, messages);
}

export async function recall(env, key) {
  if (recent.has(key)) return recent.get(key);
  if (!env.CHAT_KV) return [];
  try {
    const raw = await env.CHAT_KV.get(`hist:${key}`, 'json');
    return Array.isArray(raw) ? raw : [];
  } catch (err) {
    console.error('kv read failed', err && err.message);
    return [];
  }
}

export async function remember(env, key, messages) {
  if (!env.CHAT_KV) return;
  try {
    const trimmed = messages.filter((m) => m.role !== 'system').slice(-MAX_TURNS * 2);
    cacheSet(key, trimmed);
    await env.CHAT_KV.put(`hist:${key}`, JSON.stringify(trimmed), {
      expirationTtl: 60 * 60 * 24 * 7,
    });
  } catch (err) {
    console.error('kv write failed', err && err.message);
  }
}

// Returns true when the same visitor is writing too fast. In-memory: no KV read,
// no KV write, so it costs nothing on the response path.
export function throttled(env, key) {
  const now = Date.now();
  const seen = lastSeen.get(key);
  if (seen && now - seen < THROTTLE_MS) return true;
  if (lastSeen.size > 2000) lastSeen.clear();
  lastSeen.set(key, now);
  return false;
}

export async function hourlyCount(env, limit) {
  if (!env.CHAT_KV || !limit) return 0;
  const hour = new Date().toISOString().slice(0, 13);
  try {
    return Number(await env.CHAT_KV.get(`cap:${hour}`)) || 0;
  } catch (err) {
    console.error('kv cap read failed', err && err.message);
    return 0;
  }
}

export function bumpHourly(env) {
  if (!env.CHAT_KV) return Promise.resolve();
  const hour = new Date().toISOString().slice(0, 13);
  return env.CHAT_KV.get(`cap:${hour}`)
    .then((current) => env.CHAT_KV.put(`cap:${hour}`, String((Number(current) || 0) + 1), { expirationTtl: 7200 }))
    .catch((err) => console.error('kv cap write failed', err && err.message));
}
