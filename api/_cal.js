/* =========================================================
   /api/cal — Filashada suuqa (Forecast) ee xogta muhiimka ah
   ---------------------------------------------------------
   Isha: Kalshi (suuq saadaasheed oo CFTC ka diiwaangashan, API furan, key la'aan)
     CPI sannadle  -> KXCPIYOY
     Shaqooyinka   -> KXPAYROLLS
     Shaqo la'aan  -> KXU3
   Filashadu waa "median"-ka suuqa: lambarka uu suuqu u arko 50% inuu ka sarreeyo / ka hooseeyo.
   Marka xogta la daabaco, suuqa Kalshi wuu xirmaa -> filashadii u dambeysay ayaa la xafidaa (lama beddelo).
   Cloudflare: cron (notify task=fed) ayaa cusbooneysiiya; booqdayaashu KV ayay akhriyaan.
   ========================================================= */
const KAL = "https://api.elections.kalshi.com/trade-api/v2/events?status=open&with_nested_markets=true&limit=6&series_ticker=";
const SER = { cpi: "KXCPIYOY", nfp: "KXPAYROLLS", un: "KXU3" };
const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const KEY = "xc:cal:fc";

async function kvp(cmds) {
  const e = process.env, url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL, token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("KV");
  const r = await fetch(url.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  const j = await r.json(); return j.map((x) => (x ? x.result : null));
}

// Fursadda "Haa" (0..1): bid/ask dhexdooda, haddii kale qiimihii u dambeeyay
function prob(m) {
  const d = (k) => (m[k + "_dollars"] != null ? parseFloat(m[k + "_dollars"]) : m[k] != null ? Number(m[k]) / 100 : NaN);
  const bid = d("yes_bid"), ask = d("yes_ask"), last = d("last_price");
  if (!isNaN(bid) && !isNaN(ask) && ask > 0 && ask - bid <= 0.1) return (bid + ask) / 2;
  if (!isNaN(last) && last > 0) return last;
  if (!isNaN(bid) && !isNaN(ask) && ask > 0) return (bid + ask) / 2;
  return NaN;
}
// "KXCPIYOY-26NOV" -> "2026-11"
function periodOf(t) { const m = /-(\d{2})([A-Z]{3})\b/.exec(t || ""); return m && MON[m[2]] ? "20" + m[1] + "-" + String(MON[m[2]]).padStart(2, "0") : null; }

// Median-ka suuqa: P(X > k) = 0.5
function median(ms) {
  const g = [], b = [];
  for (const m of ms) {
    const p = prob(m); if (isNaN(p)) continue;
    const st = m.strike_type, f = parseFloat(m.floor_strike), c = parseFloat(m.cap_strike);
    if (/^greater/.test(st) && isFinite(f)) g.push([f, p]);
    else if (/^less/.test(st) && isFinite(c)) g.push([c, 1 - p]);
    else if (st === "between" && isFinite(f) && isFinite(c)) b.push([f, c, p]);
  }
  if (g.length >= 2) {
    g.sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < g.length; i++) if (g[i][1] > g[i - 1][1]) g[i][1] = g[i - 1][1];
    if (g[0][1] < 0.5) return { v: g[0][0], edge: "<" };
    for (let i = 1; i < g.length; i++) if (g[i][1] <= 0.5) {
      const [k1, p1] = g[i - 1], [k2, p2] = g[i];
      return { v: p1 === p2 ? (k1 + k2) / 2 : k1 + ((p1 - 0.5) / (p1 - p2)) * (k2 - k1) };
    }
    return { v: g[g.length - 1][0], edge: ">" };
  }
  if (b.length >= 2) {
    b.sort((x, y) => x[0] - y[0]);
    const s = b.reduce((a, x) => a + x[2], 0) || 1; let cum = 0;
    for (const [f, c, p] of b) { cum += p / s; if (cum >= 0.5) return { v: (f + c) / 2 }; }
  }
  return null;
}
function fmt(code, v) {
  if (code === "nfp") { if (Math.abs(v) > 2000) v /= 1000; return Math.round(v / 5) * 5; } // kumanyaal (K)
  return Math.round(v * 10) / 10;
}

async function load() {
  try { return JSON.parse((await kvp([["GET", KEY]]))[0] || "null") || {}; } catch (e) { return {}; }
}
// Kalshi -> KV (filashada xogta aan weli soo bixin keliya ayaa la cusbooneysiiyaa)
async function refresh() {
  const cur = await load(), errors = [];
  const res = await Promise.allSettled(Object.entries(SER).map(([code, s]) =>
    fetch(KAL + s, { headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(s + " HTTP " + r.status)))).then((j) => [code, s, j])));
  for (const r of res) {
    if (r.status !== "fulfilled") { errors.push(String(r.reason && r.reason.message)); continue; }
    const [code, s, j] = r.value;
    for (const ev of j.events || []) {
      const per = periodOf(ev.event_ticker), md = median(ev.markets || []);
      if (!per || !md) continue;
      cur[code] = cur[code] || {};
      cur[code][per] = { v: fmt(code, md.v), edge: md.edge || "", at: new Date().toISOString(), url: "https://kalshi.com/markets/" + s.toLowerCase() };
    }
    if (cur[code]) { const ks = Object.keys(cur[code]).sort(); ks.slice(0, Math.max(0, ks.length - 8)).forEach((k) => delete cur[code][k]); }
  }
  cur.updated = new Date().toISOString();
  if (errors.length) cur.errors = errors; else delete cur.errors;
  await kvp([["SET", KEY, JSON.stringify(cur), "EX", 120 * 86400]]);
  return cur;
}

module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    const q = req.query || {};
    const d = q.cron || !process.env.CF_CRON ? await refresh() : await load();
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
    res.statusCode = 200; res.end(JSON.stringify(Object.assign({ src: "Kalshi" }, d)));
  } catch (e) {
    res.setHeader("Cache-Control", "no-store"); res.statusCode = 502;
    res.end(JSON.stringify({ error: "cal", detail: String(e && e.message) }));
  }
};
module.exports._internal = { load, refresh, median, periodOf, fmt };
