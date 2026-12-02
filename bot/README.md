# zazo-chat — the site assistant worker

Cloudflare Worker behind the chat widget on zazobrain.pages.dev.

## Endpoints

- `POST /api/chat` — `{ message, session, stream? }`. With `stream: true` the answer is
  streamed back as `text/plain` chunks so the widget can paint words as they arrive;
  without it the whole answer comes back as `{ answer, reply }`.
- `GET /images?q=&q=&page=&page_size=&orientation=&license=` — Openverse search with
  Arabic titles, batched translation, KV cache per Openverse id.
  **Blocked in production:** api.openverse.org answers every request from Workers with
  Cloudflare error 1015, so the route currently returns 502 and the page falls back to
  its saved images. `IMAGE_FALLBACK=commons` switches the source to Wikimedia Commons;
  it is off because Commons matches text, not photos, and returned museum scans for
  fashion queries.
- `GET /health` — which providers and bindings are live.

## Model

Groq `openai/gpt-oss-120b` (the same model as the first bot) with `max_tokens` 400 and
`reasoning_effort: low`, streamed. Translation for `/images` uses `openai/gpt-oss-20b`.
There is no Gemini key on this worker, so the Gemini fallback never runs.

## Env

| var | notes |
| --- | --- |
| `GROQ_API_KEY` | secret, `wrangler secret put GROQ_API_KEY` |
| `GROQ_MODEL` | default `openai/gpt-oss-120b` |
| `MAX_TOKENS` | default 400 |
| `TRANSLATE_MODEL` | default `openai/gpt-oss-20b` |
| `HOURLY_AI_CAP` | global calls per hour |
| `BOT_NAME` | shown in the prompt |
| `ALLOWED_ORIGINS` | comma separated, previews of the Pages project are allowed automatically |

## Deploy

```bash
cd bot && npx wrangler deploy
node --test test/worker.test.mjs
```
