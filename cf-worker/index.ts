// Cloudflare Worker. Everything else is static assets from public/:
//   POST /api/graphql  -> portal GraphQL API, responses edge-cached for an hour
//   GET  /api/ask      -> Turnstile site key for Find samples (beta page)
//   POST /api/ask      -> one question -> portal filters as JSON, from Claude (logic in ask.ts)
//   POST /api/download -> Turnstile check, then every matching sample as TSV from the portal, streamed
//   GET  /tiles/...    -> CARTO map tiles, API key added here so it never reaches the browser
//   cron (Mon, Thu)    -> calls the Workers Builds deploy hook, which rebuilds viral data and redeploys
import { ASK_MODEL, ASK_MAX_CHARS, ASK_CACHE_SECONDS, DOWNLOAD_MAX_BODY, PORTAL_DOWNLOAD_URL } from '../public/js/config.js';
import {
  VOCAB_QUERY, buildPrompt, userMessage, readRequest, human, callClaude, COLUMNS_QUERY, readDownload, downloadParams,
  type PortalColumn,
} from './ask.ts';

export interface Env {
  ASSETS: { fetch(input: RequestInfo, init?: RequestInit): Promise<Response> };
  CARTO_API_KEY?: string;
  DEPLOY_HOOK_URL?: string;
  ANTHROPIC_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

const ARRANGER = 'https://arranger-environmental.imicroseq-dataportal.ca/graphql';
const CACHE_SECONDS = 3600;
const MAX_BODY = 64 * 1024;

const TILE_PATH = /^\/tiles\/light_all\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})(@2x)?\.png$/;
const MAX_ZOOM = 20;

// ─── GraphQL proxy ───────────────────────────────────────────────────────────

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Cache API only stores GET, so a POST body (or question) is keyed as a GET URL on our own host.
const cacheKey = async (origin: string, kind: string, text: string) =>
  new Request(`${origin}/__cache/${kind}/${await sha256(text)}`);
const edgeCache = () => (caches as unknown as { default: Cache }).default;

async function graphql(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response('Query too large', { status: 413 });
  if (/\bmutation\b/i.test(body)) return new Response('Read-only', { status: 400 });
  return cachedQuery(body, new URL(request.url).origin, ctx);
}

// Portal query through the edge cache: used by /api/graphql and by /api/ask (field values for the prompt).
async function cachedQuery(body: string, origin: string, ctx: Ctx): Promise<Response> {
  const key = await cacheKey(origin, 'graphql', body);
  const cache = edgeCache();

  const hit = await cache.match(key);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set('x-cache', 'HIT');
    return res;
  }

  const upstream = await fetch(ARRANGER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const text = await upstream.text();
  const ok = upstream.ok && !text.includes('"errors":');
  const res = new Response(text, {
    status: upstream.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': ok ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
      'x-fetched-at': new Date().toISOString(),
      'x-cache': 'MISS',
    },
  });
  if (ok) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// ─── Find samples (beta page) ────────────────────────────────────────────────

const json = (data: unknown, status = 200, maxAge = 0) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
  },
});

// In order: same origin, size, keys set, Turnstile, field values (prompt), answer cache, then Claude.
// Each POST with a question logs one JSON line to Workers Logs: the question, outcome, answer and tokens.
async function ask(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (request.method === 'GET') return json({ siteKey: env.TURNSTILE_SITE_KEY || '', maxChars: ASK_MAX_CHARS });
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const { origin } = new URL(request.url);
  if (request.headers.get('Origin') !== origin) return json({ error: 'origin' }, 403);
  const raw = await request.text();
  if (raw.length > 4096) return json({ error: 'question' }, 413);
  const { q, token } = readRequest(raw);
  if (!q) return json({ error: 'question' }, 400);

  const t0 = Date.now();
  const log = (outcome: string, extra: object = {}) =>
    console.log(JSON.stringify({ ask: q, outcome, ms: Date.now() - t0, ...extra }));
  if (!env.ANTHROPIC_API_KEY || !env.TURNSTILE_SECRET_KEY) {
    log('not_configured');
    return json({ error: 'unavailable' }, 503);
  }
  if (!(await human(token, request.headers.get('CF-Connecting-IP'), env.TURNSTILE_SECRET_KEY))) {
    log('turnstile_failed');
    return json({ error: 'verify' }, 403);
  }

  let system: string;
  try {
    const res = await cachedQuery(JSON.stringify({ query: VOCAB_QUERY, variables: {} }), origin, ctx);
    const j = (await res.json()) as { data?: { analysis: { aggregations: Record<string, { buckets?: { key: string }[] }> } } };
    if (!res.ok || !j.data) throw new Error(`portal ${res.status}`);
    system = buildPrompt(j.data.analysis.aggregations);
  } catch (e) {
    log('portal_error', { error: String(e) });
    return json({ error: 'unavailable' }, 503);
  }

  // Same question, same day, same prompt -> the cached answer.
  const today = new Date().toISOString().slice(0, 10);
  const key = await cacheKey(origin, 'ask', `${ASK_MODEL}|${today}|${q.toLowerCase()}|${system}`);
  const hit = await edgeCache().match(key);
  if (hit) {
    const answer = await hit.json();
    log('cached', { answer });
    return json(answer);
  }

  const r = await callClaude(env.ANTHROPIC_API_KEY, system, userMessage(today, q));
  log(r.outcome, { answer: r.answer, ...r.usage, error: r.error });
  if (!r.answer) return json({ error: r.outcome === 'claude_busy' ? 'busy' : 'unavailable' }, 503);
  if (r.outcome === 'ok') ctx.waitUntil(edgeCache().put(key, json(r.answer, 200, ASK_CACHE_SECONDS)));
  return json(r.answer);
}

// Download: form POST (sqon, token) from Find samples. Same origin, size, Turnstile; then the portal's own /download
// with the study ID and every table column, streamed straight back (no row limit; ~1,000 rows a second).
// Errors are JSON: the page reads them from the hidden frame the form posts into. One log line per request.
async function download(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const { origin } = new URL(request.url);
  if (request.headers.get('Origin') !== origin) return json({ error: 'origin' }, 403);
  const raw = await request.text();
  if (raw.length > DOWNLOAD_MAX_BODY) return json({ error: 'filter' }, 413);
  const { sqon, token } = readDownload(raw);
  if (!sqon) return json({ error: 'filter' }, 400);

  const t0 = Date.now();
  const log = (outcome: string, extra: object = {}) =>
    console.log(JSON.stringify({ download: sqon, outcome, ms: Date.now() - t0, ...extra }));
  if (!env.TURNSTILE_SECRET_KEY) {
    log('not_configured');
    return json({ error: 'unavailable' }, 503);
  }
  if (!(await human(token, request.headers.get('CF-Connecting-IP'), env.TURNSTILE_SECRET_KEY))) {
    log('turnstile_failed');
    return json({ error: 'verify' }, 403);
  }

  const fileName = `imicroseq-samples-${new Date().toISOString().slice(0, 10)}.tsv`;
  let upstream: Response;
  try {
    const res = await cachedQuery(JSON.stringify({ query: COLUMNS_QUERY, variables: {} }), origin, ctx);
    const j = (await res.json()) as { data?: { analysis: { configs: { table: { columns: PortalColumn[] } } } } };
    const columns = j.data?.analysis.configs.table.columns;
    if (!res.ok || !columns?.length) throw new Error(`columns ${res.status}`);
    upstream = await fetch(PORTAL_DOWNLOAD_URL, {
      method: 'POST',
      body: new URLSearchParams({ params: JSON.stringify(downloadParams(sqon, columns, fileName)) }),
    });
    if (!upstream.ok) throw new Error(`download ${upstream.status}`);
  } catch (e) {
    log('portal_error', { error: String(e) });
    return json({ error: 'portal' }, 502);
  }
  log('ok');
  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'text/tab-separated-values; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

// ─── Map tiles ───────────────────────────────────────────────────────────────

async function tile(match: RegExpMatchArray, env: Env): Promise<Response> {
  const [, zs, xs, ys, retina = ''] = match;
  const z = Number(zs);
  const x = Number(xs);
  const y = Number(ys);
  const side = 2 ** z;
  if (z > MAX_ZOOM || x >= side || y >= side) return new Response('Not found', { status: 404 });
  if (!env.CARTO_API_KEY) {
    console.error('CARTO_API_KEY secret is not set');
    return new Response('Map tiles are not configured', { status: 503 });
  }
  const url =
    `https://basemaps.cartocdn.com/light_all/${z}/${x}/${y}${retina}.png` +
    `?key=${encodeURIComponent(env.CARTO_API_KEY)}`;
  // Cache good tiles at the edge for a week; don't cache errors
  const upstream = await fetch(url, {
    cf: { cacheTtlByStatus: { '200-299': 604800, '400-599': 0 } },
  } as RequestInit);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'image/png',
      'Cache-Control': upstream.ok ? 'public, max-age=86400' : 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/graphql') return graphql(request, ctx);
    if (pathname === '/api/ask') return ask(request, env, ctx);
    if (pathname === '/api/download') return download(request, env, ctx);
    if (pathname.startsWith('/tiles/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405 });
      }
      const match = pathname.match(TILE_PATH);
      return match ? tile(match, env) : new Response('Not found', { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(_event: unknown, env: Env, ctx: Ctx): Promise<void> {
    if (!env.DEPLOY_HOOK_URL) {
      console.error('DEPLOY_HOOK_URL secret is not set; scheduled rebuild skipped');
      return;
    }
    ctx.waitUntil(
      fetch(env.DEPLOY_HOOK_URL, { method: 'POST' }).then((res) => {
        if (!res.ok) console.error(`Deploy hook failed: ${res.status}`);
        else console.log('Scheduled rebuild started');
      }),
    );
  },
};
