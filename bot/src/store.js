// Short conversation memory + simple per-user throttle, both on Workers KV.
// If CHAT_KV is not bound, the bot still answers, just without memory.

const MAX_TURNS = 12;

// Workers KV is eventually consistent: a read right after a write can miss the
// write. Keep the last transcript in the isolate as well so a user's messages a
// second apart still see their own history.
const recent = new Map();
const RECENT_LIMIT = 500;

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

// Returns true when the same user is writing too fast and should be skipped.
export async function throttled(env, key, seconds) {
  if (!env.CHAT_KV || !seconds || seconds <= 0) return false;
  const rlKey = `rl:${key}`;
  try {
    const seen = await env.CHAT_KV.get(rlKey);
    if (seen) return true;
    await env.CHAT_KV.put(rlKey, '1', { expirationTtl: Math.max(1, Math.ceil(seconds)) });
    return false;
  } catch (err) {
    console.error('kv throttle failed', err && err.message);
    return false;
  }
}

// Global hourly cap on AI calls, so an open demo page cannot burn the Groq quota.
export async function underHourlyCap(env, limit) {
  if (!env.CHAT_KV || !limit) return true;
  const hour = new Date().toISOString().slice(0, 13);
  const key = `cap:${hour}`;
  try {
    const current = Number(await env.CHAT_KV.get(key)) || 0;
    if (current >= limit) return false;
    await env.CHAT_KV.put(key, String(current + 1), { expirationTtl: 7200 });
    return true;
  } catch (err) {
    console.error('kv cap failed', err && err.message);
    return true;
  }
}
