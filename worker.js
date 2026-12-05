/* =========================================================
   Xogta Crypto — Cloudflare Worker (beddelka Vercel)
   - Faylasha caadiga ah (html/css/js/sawir) Cloudflare ayaa si toos ah u bixiya (bilaash, xad la'aan)
   - /api/* -> isla handler-yadii Vercel (api/*.js), oo aan la beddelin
   - Cache: jawaab kasta waxaa la kaydiyaa inta "s-maxage" sheegayo, si server-ka aan loo weydiin mar kasta
   - Cron: daqiiqad kasta /api/notify (beddelka cron-job.org)
   ========================================================= */
const ROUTES = {
  alts: ["macro", "k=alts"], liquidity: ["macro", "k=liq"], stables: ["macro", "k=stab"], member: ["macro", "k=member"], cal: ["macro", "k=cal"],
};
// Import-yada waa sare (startup), si aysan u cunin CPU-ga codsiga koowaad (xadka 10 ms)
import announce from "./api/announce.js"; import btc from "./api/btc.js"; import fed from "./api/fed.js"; import live from "./api/live.js";
import macro from "./api/macro.js"; import markets from "./api/markets.js"; import news from "./api/news.js"; import notify from "./api/notify.js";
import pin from "./api/pin.js"; import sentiment from "./api/sentiment.js"; import spark from "./api/spark.js"; import tgSetup from "./api/tg-setup.js";
const H = { announce, btc, fed, live, macro, markets, news, notify, pin, sentiment, spark, "tg-setup": tgSetup };
async function handlers() { return H; }
function setEnv(env) {
  globalThis.process = globalThis.process || { env: {} };
  process.env = process.env || {};
  for (const [k, v] of Object.entries(env || {})) if (typeof v === "string") process.env[k] = v;
}

/* ---- xusuus (cache) gudaha ah + codsiyo isku mid ah oo la isku daro ---- */
const MEM = new Map(), INFLIGHT = new Map();
const maxAge = (cc) => { const m = /s-maxage=(\d+)/.exec(cc || ""); return m ? +m[1] : 0; };
const swr = (cc) => { const m = /stale-while-revalidate=(\d+)/.exec(cc || ""); return m ? +m[1] : 0; };

/* ---- Vercel (req,res) -> Response ---- */
async function runHandler(fn, url, request, body) {
  const query = {}; for (const [k, v] of url.searchParams) query[k] = v;
  const headers = {}; for (const [k, v] of request.headers) headers[k.toLowerCase()] = v;
  headers.host = headers.host || url.host; headers["x-forwarded-host"] = url.host;
  const req = { method: request.method, url: url.pathname + url.search, query, headers, body };
  return await new Promise((resolve) => {
    const out = { statusCode: 200, headers: new Headers(), chunks: [], done: false };
    const finish = () => { if (out.done) return; out.done = true; resolve(new Response(out.chunks.length ? out.chunks.join("") : null, { status: out.statusCode, headers: out.headers })); };
    const res = {
      get statusCode() { return out.statusCode; }, set statusCode(v) { out.statusCode = v; },
      setHeader(k, v) { out.headers.set(k, String(v)); return res; }, getHeader(k) { return out.headers.get(k); },
      status(c) { out.statusCode = c; return res; },
      json(o) { if (!out.headers.has("content-type")) out.headers.set("content-type", "application/json; charset=utf-8"); out.chunks.push(JSON.stringify(o)); finish(); return res; },
      send(x) { if (x != null && typeof x === "object") return res.json(x); out.chunks.push(x == null ? "" : String(x)); finish(); return res; },
      write(x) { out.chunks.push(String(x)); return true; },
      end(x) { if (x != null) out.chunks.push(String(x)); finish(); return res; },
      redirect(a, b) { const [c, l] = typeof a === "number" ? [a, b] : [302, a]; out.statusCode = c; out.headers.set("location", l); finish(); return res; },
    };
    Promise.resolve().then(() => fn(req, res)).then(() => finish()).catch((e) => {
      out.statusCode = 500; out.headers.set("content-type", "application/json; charset=utf-8"); out.chunks = [JSON.stringify({ error: String((e && e.message) || e) })]; finish();
    });
  });
}

// Kaydka (MEM) wuxuu hayaa QORAAL keliya (ma aha Response/Promise): Cloudflare ma ogola in codsi kale
// uu isticmaalo stream ama promise uu codsi kale abuuray (-> Error 1101). Codsi kasta Response cusub ayuu helaa.
const mk = (e) => new Response(e.body, { status: e.status || 200, headers: e.headers });
async function api(url, request, ctx) {
  let name = url.pathname.replace(/^\/api\//, "").replace(/\.js$/, "").replace(/\/$/, "");
  const snap = request.method === "GET" && SNAP[name] && !request.headers.get("x-warm") ? name : null;
  if (snap) {
    const hit = MEM.get("snap:" + snap);
    if (hit && Date.now() < hit.fresh) return mk(hit);
    const v = await kvw(["GET", "xc:snap:" + snap]);
    if (v) { const e = { body: v, status: 200, headers: [["content-type", "application/json; charset=utf-8"], ["cache-control", "public, max-age=60"]], fresh: Date.now() + 60e3 }; MEM.set("snap:" + snap, e); return mk(e); }
  }
  const origName = name;
  if (ROUTES[name]) { const [n, q] = ROUTES[name]; const [k, v] = q.split("="); url = new URL(url); url.searchParams.set(k, v); name = n; }
  if (url.searchParams.has("warm")) { url = new URL(url); url.searchParams.delete("warm"); }
  const h = (await handlers())[name];
  if (!h) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
  const cacheable = request.method === "GET" && !["notify", "announce", "pin", "tg-setup"].includes(name) && !request.headers.get("x-warm") && !url.searchParams.has("cron") && !url.searchParams.has("debug");
  const key = name + "?" + [...url.searchParams].sort().map((p) => p.join("=")).join("&");
  const now = Date.now();
  let body;
  if (!["GET", "HEAD"].includes(request.method)) { const t = await request.text(); try { body = JSON.parse(t); } catch (e) { body = t; } }
  if (!cacheable) return runHandler(h, url, request, body);
  const hit = MEM.get(key);
  if (hit && now < hit.fresh) return mk(hit);
  if (hit && now < hit.stale) {
    // Duug (stale): isla markiiba kaydka sii, kadib codsigan gudihiisa (waitUntil) ku cusbooneysii
    if (!INFLIGHT.has(key) || now - INFLIGHT.get(key) > 30e3) { INFLIGHT.set(key, now); ctx && ctx.waitUntil && ctx.waitUntil(refresh().catch(() => {}).finally(() => INFLIGHT.delete(key))); }
    return mk(hit);
  }
  return mk(await refresh());
  async function refresh() {
    const r = await runHandler(h, url, request, body);
    const text = await r.text(), cc = r.headers.get("cache-control") || "", a = maxAge(cc);
    const e = { body: text, status: r.status, headers: [...r.headers] };
    if (r.status === 200 && a > 0) { e.fresh = Date.now() + a * 1000; e.stale = Date.now() + (a + Math.min(swr(cc), 3600)) * 1000; MEM.set(key, e); }
    if (r.status === 200 && SNAP[origName]) { const w = kvw(["SET", "xc:snap:" + origName, text, "EX", 3 * 86400]); ctx && ctx.waitUntil ? ctx.waitUntil(w) : await w; }
    if (MEM.size > 300) MEM.delete(MEM.keys().next().value);
    return e;
  }
}

/* ---- server-ka wuxuu naftiisa u yeeraa (/api/live, /api/fed ...) -> gudaha ayaa lagu xalliyaa ---- */
let ORIGINS = new Set(), CTX = null;
const realFetch = globalThis.fetch.bind(globalThis);

/* ---- Upstash (KV) — worker-ka laftiisa ---- */
async function kvw(cmd) {
  const e = process.env, url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL, token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try { const r = await realFetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) }); return (await r.json()).result; } catch (e2) { return null; }
}
/* ---- Snapshot: bogag culus (xog badan) -> cron-ka ayaa diyaariya, booqdayaashu kaydka ayay helaan (CPU ~0) ---- */
const SNAP = { liquidity: 3600, stables: 3600, btc: 1800, macro: 3600 };
// macro/liquidity/btc: GitHub Actions ayaa diyaariya (FRED/Binance waxay Cloudflare ku celiyaan 520/403) -> cron-ka halkan kaliya stables
const WARM = ["stables"];
/* ---- FRED: fredgraph.csv wuxuu Cloudflare u celiyaa HTTP 520 -> FRED API rasmiga ah (JSON) ayaa la isticmaalaa,
        natiijadana CSV ayaa loogu beddelaa si code-ka kale (fed/macro/liquidity) aanu u beddelmin. Key: FRED_API_KEY (bilaash) ---- */
async function fredShim(u, init) {
  const id = u.searchParams.get("id") || "", cosd = u.searchParams.get("cosd");
  const q = "https://api.stlouisfed.org/fred/series/observations?file_type=json&series_id=" + encodeURIComponent(id) +
    (cosd ? "&observation_start=" + encodeURIComponent(cosd) : "") + "&api_key=" + encodeURIComponent(process.env.FRED_API_KEY || "");
  const r = await realFetch(q, { signal: init && init.signal });
  if (!r.ok) return new Response("", { status: r.status });
  const j = await r.json(), obs = j.observations || [];
  let csv = "DATE," + id + "\n";
  for (let i = 0; i < obs.length; i++) csv += obs[i].date + "," + obs[i].value + "\n";
  return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } });
}
globalThis.fetch = async (input, init) => {
  try {
    const u = new URL(typeof input === "string" ? input : input.url);
    if (ORIGINS.has(u.origin) && u.pathname.startsWith("/api/")) {
      return await api(u, new Request(u.toString(), init || (typeof input === "string" ? undefined : input)), null); // ctx: null — ctx codsi kale lama isticmaalo (Error 1101)
    }
    if (u.hostname === "fred.stlouisfed.org" && u.pathname === "/graph/fredgraph.csv") return await fredShim(u, init);
  } catch (e) {}
  return realFetch(input, init);
};

export default {
  async fetch(request, env, ctx) {
    setEnv(env); CTX = ctx; globalThis.__ASSETS = env.ASSETS;
    const url = new URL(request.url);
    ORIGINS.add(url.origin); if (env.SITE_URL) try { ORIGINS.add(new URL(env.SITE_URL).origin); } catch (e) {}
    if (url.pathname.startsWith("/api/")) return api(url, request, ctx);
    return env.ASSETS.fetch(request);
  },
  // Daqiiqad kasta HAL hawl yar (Cloudflare Free: CPU 10 ms, 50 codsi): wareeg 6 daqiiqo ah
  async scheduled(event, env, ctx) {
    setEnv(env); CTX = ctx; globalThis.__ASSETS = env.ASSETS;
    const site = (env.SITE_URL || "https://xogtacrypto.workers.dev").replace(/\/$/, "");
    ORIGINS.add(new URL(site).origin);
    const idx = Math.floor((event.scheduledTime || Date.now()) / 60e3), cyc = Math.floor(idx / 6);
    const X = ["fed", "liqa", "alts", "fred", "pf", "alts", "warm"][cyc % 7];
    let task = ["feeds", "send", "liq", "feeds", "send", X][idx % 6];
    // CPI / NFP (8:30–9:30 New York, maalmaha shaqada): Fed 2 jeer wareeg kasta
    const ny = new Date(new Date(event.scheduledTime || Date.now()).toLocaleString("en-US", { timeZone: "America/New_York" }));
    const nm = ny.getHours() * 60 + ny.getMinutes(), wd = ny.getDay();
    if (wd > 0 && wd < 6 && nm >= 510 && nm <= 570 && (idx % 6 === 2 || idx % 6 === 5)) task = "fed";
    // Xogta muhiimka ah (CPI, NFP, go'aanka FED): waqtiyadooda notify ayaa KV ku qora (xc:cal:hot)
    //  - 75→30 daqiiqo ka hor: 5 daqiiqo kasta (hordhaca: filashada + kii hore)
    //  - 3 daqiiqo ka hor → 40 daqiiqo kadib: DAQIIQAD KASTA (natiijada isla markiiba)
    let hot = MEM.get("cal:hot");
    if (!hot || Date.now() > hot.exp) {
      let v = null; try { v = JSON.parse((await kvw(["GET", "xc:cal:hot"])) || "null"); } catch (e) {}
      hot = { list: Array.isArray(v) ? v : [], exp: Date.now() + 20 * 60e3 }; MEM.set("cal:hot", hot);
    }
    const nowT = event.scheduledTime || Date.now();
    for (const t of hot.list) {
      if (nowT >= t - 3 * 60e3 && nowT <= t + 40 * 60e3) { task = "fed"; break; }
      if (nowT >= t - 75 * 60e3 && nowT <= t - 30 * 60e3 && idx % 5 === 0) { task = "fed"; break; }
    }
    if (task === "warm") {
      // Snapshot-ka ugu duugsan
      const names = WARM, ages = await Promise.all(names.map((n) => kvw(["TTL", "xc:snap:" + n])));
      const pickI = ages.map((t, i) => [i, t == null || t < 0 ? -1 : t]).sort((a, b) => a[1] - b[1])[0][0], n = names[pickI];
      const u = new URL(site + "/api/" + n);
      const r = await api(u, new Request(u.toString(), { headers: { "x-warm": "1" } }), ctx);
      if (r.status === 200) await kvw(["SET", "xc:snap:" + n, await r.text(), "EX", 3 * 86400]);
      return;
    }
    const u = new URL(site + "/api/notify"); u.searchParams.set("task", task); if (env.CRON_SECRET) u.searchParams.set("key", env.CRON_SECRET);
    ctx.waitUntil(api(u, new Request(u.toString()), ctx).then((r) => r.text()).catch(() => {}));
  },
};
