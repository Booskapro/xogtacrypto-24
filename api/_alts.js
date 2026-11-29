/* =========================================================
   /api/alts — Altcoins: boqolkiiba intee ka hooseeya celceliska 200 maalmood
   Isha: Binance (bilaash) — 100-ka altcoin ee ugu volume badan (USDT)
   Stablecoins, dahab iyo BTC/wrapped waa laga saaray.
   Cache: 10 daqiiqo (maalinta hadda waa live).
   ========================================================= */
const API = "https://data-api.binance.vision/api/v3";
const SKIP = new Set(["BTC", "WBTC", "BTCB", "USDC", "FDUSD", "TUSD", "USDP", "DAI", "BUSD", "USDE", "PYUSD", "USD1", "RLUSD", "BFUSD", "XUSD", "UST", "USTC", "EUR", "EURI", "AEUR", "EURC", "GBP", "TRY", "BRL", "PAXG", "XAUT", "WBETH", "BETH", "STETH", "WSTETH", "SUSD", "U"]);
const TOP = 100, SMA = 200;

async function getJSON(url, ms, opt) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), ms || 12000);
  try { const r = await fetch(url, Object.assign({ signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; XogtaCrypto247/1.0)" } }, opt || {})); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
  finally { clearTimeout(timer); }
}

function pickCoins(tickers) {
  return tickers
    .filter((t) => /USDT$/.test(t.symbol))
    .map((t) => ({ s: t.symbol, base: t.symbol.slice(0, -4), qv: +t.quoteVolume || 0, cnt: +t.count || 0 }))
    .filter((t) => !SKIP.has(t.base) && !/(UP|DOWN|BULL|BEAR)$/.test(t.base) && t.cnt > 0)
    .sort((a, b) => b.qv - a.qv).slice(0, TOP);
}

// closes: [[taariikh, close]] → Map(taariikh → hoos u yahay?)
function belowMap(closes) {
  const out = new Map(); let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i][1]; if (i >= SMA) sum -= closes[i - SMA][1];
    if (i >= SMA - 1) out.set(closes[i][0], closes[i][1] < sum / SMA);
  }
  return out;
}

function aggregate(maps, minCoins) {
  const agg = new Map();
  maps.forEach((m) => m.forEach((below, d) => { const a = agg.get(d) || [0, 0]; a[1]++; if (below) a[0]++; agg.set(d, a); }));
  return [...agg.entries()].filter(([, a]) => a[1] >= minCoins).sort((p, q) => (p[0] < q[0] ? -1 : 1))
    .map(([d, a]) => [d, Math.round(a[0] / a[1] * 1000) / 10, a[1]]);
}

// Altcoin Season Index: boqolkiiba intee altcoin ah ayaa BTC ka badiyay 90-kii maalmood ee u dambeeyay
// (75+ = Altcoin Season, 25 ama ka yar = Bitcoin Season). Maalin kasta 120-kii maalmood ee u dambeeyay.
const SEASON = 90;
function seasonIndex(series, btc, minN) {
  const hist = [];
  for (let j = Math.max(SEASON, btc.length - 120); j < btc.length; j++) {
    const d = btc[j][0], d0 = btc[j - SEASON][0], br = btc[j][1] / btc[j - SEASON][1];
    let n = 0, up = 0;
    series.forEach((m) => { const a = m.get(d), b = m.get(d0); if (a > 0 && b > 0) { n++; if (a / b > br) up++; } });
    if (n >= (minN || 30)) hist.push([d, Math.round(up / n * 100), n]);
  }
  return hist;
}

async function buildPayload() {
  const coins = pickCoins(await getJSON(API + "/ticker/24hr", 15000));
  if (coins.length < 30) throw new Error("coins yar");
  const maps = [], errors = [], series = [];
  let btc = [];
  try { btc = (await getJSON(`${API}/klines?symbol=BTCUSDT&interval=1d&limit=1000`)).map((x) => [new Date(x[0]).toISOString().slice(0, 10), parseFloat(x[4])]); } catch (e) { errors.push("BTCUSDT"); }
  for (let i = 0; i < coins.length; i += 20) {
    const part = await Promise.allSettled(coins.slice(i, i + 20).map((c) => getJSON(`${API}/klines?symbol=${c.s}&interval=1d&limit=1000`)));
    part.forEach((r, k) => {
      if (r.status !== "fulfilled" || !Array.isArray(r.value)) { errors.push(coins[i + k].s); return; }
      const cl = r.value.map((x) => [new Date(x[0]).toISOString().slice(0, 10), parseFloat(x[4])]).filter((x) => x[1] > 0);
      if (cl.length >= SMA) maps.push(belowMap(cl));
      if (cl.length > SEASON) series.push(new Map(cl));
    });
  }
  const days = aggregate(maps, 30);
  if (days.length < 30) throw new Error("xog yar");
  return { updated: new Date().toISOString(), source: "Binance", coins: maps.length, days, season: seasonIndex(series, btc), errors };
}

/* ---------- Cloudflare (CF_CRON): Binance wuxuu Cloudflare u celiyaa 403 -> Hyperliquid (perps, bilaash) ----------
   Cron kasta (task=alts): 12 coin oo kaliya ayaa la cusbooneysiiyaa (CPU/subrequest yar), natiijadana KV ayaa lagu kaydiyaa.
   Booqdayaasha: hal akhris KV (xc:alt:out). */
const HL = "https://api.hyperliquid.xyz/info", HL_TOP = 50, PER_RUN = 12, HL_DAYS = 565;
async function kvp(cmds) {
  const e = process.env, url = e.KV_REST_API_URL || e.UPSTASH_REDIS_REST_URL, token = e.KV_REST_API_TOKEN || e.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("KV");
  const r = await fetch(url.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  const j = await r.json(); return j.map((x) => (x ? x.result : null));
}
const hl = (body) => getJSON(HL, 12000, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function hlCloses(coin) {
  const now = Date.now(), rows = await hl({ type: "candleSnapshot", req: { coin, interval: "1d", startTime: now - HL_DAYS * 864e5, endTime: now } });
  if (!Array.isArray(rows)) throw new Error(coin);
  const cl = rows.map((c) => +parseFloat(c.c).toPrecision(6)).filter((x) => x > 0);
  return cl.length ? { e: new Date(rows[rows.length - 1].t).toISOString().slice(0, 10), c: cl } : null;
}
// Xisaab degdeg ah (CPU yar): array-yo lambar ah, taariikh string la'aan
const DAY = 864e5, dnum = (d) => Math.round(Date.parse(d + "T00:00:00Z") / DAY), dstr = (n) => new Date(n * DAY).toISOString().slice(0, 10);
function computeCompact(btcObj, coinObjs) {
  const all = [btcObj].concat(coinObjs).filter(Boolean); if (!all.length) return { days: [], season: [], coins: 0 };
  const G = Math.max(...all.map((o) => dnum(o.e))), N = HL_DAYS + 1;
  const at = (o) => { const off = G - dnum(o.e), L = o.c.length, base = N - L - off; return (j) => { const i = j - base; return i >= 0 && i < L ? o.c[i] : 0; }; };
  const cnt = new Int16Array(N), bel = new Int16Array(N); let used = 0; const getters = [];
  coinObjs.forEach((o) => { if (!o) return; const g = at(o); getters.push(g); if (o.c.length < SMA) return; used++;
    let sum = 0, run = 0; for (let j = 0; j < N; j++) { const v = g(j); if (!v) { sum = 0; run = 0; continue; } sum += v; run++; if (run > SMA) sum -= g(j - SMA); if (run >= SMA) { cnt[j]++; if (v < sum / SMA) bel[j]++; } } });
  const minC = Math.min(30, Math.max(10, Math.floor(used * 0.6))), days = [];
  for (let j = 0; j < N; j++) if (cnt[j] >= minC) days.push([dstr(G - (N - 1 - j)), Math.round(bel[j] / cnt[j] * 1000) / 10, cnt[j]]);
  const season = [];
  if (btcObj && btcObj.c.length > SEASON) { const b = at(btcObj);
    for (let j = Math.max(SEASON, N - 120); j < N; j++) { const b1 = b(j), b0 = b(j - SEASON); if (!b1 || !b0) continue; const br = b1 / b0; let n = 0, up = 0;
      for (let k = 0; k < getters.length; k++) { const a = getters[k](j), z = getters[k](j - SEASON); if (a > 0 && z > 0) { n++; if (a / z > br) up++; } }
      if (n >= 10) season.push([dstr(G - (N - 1 - j)), Math.round(up / n * 100), n]); } }
  return { days, season, coins: used };
}
async function cronStep() {
  const st = await kvp([["GET", "xc:alt:list"], ["GET", "xc:alt:i"]]);
  let list = null; try { list = JSON.parse(st[0] || "null"); } catch (e) {}
  if (!list || Date.now() - list.at > 6 * 3600e3) {
    const [meta, ctx] = await hl({ type: "metaAndAssetCtxs" });
    const coins = meta.universe.map((u, i) => ({ n: u.name, d: u.isDelisted, v: +(ctx[i] && ctx[i].dayNtlVlm) || 0 }))
      .filter((c) => !c.d && c.n !== "BTC" && !SKIP.has(c.n.replace(/^k/, ""))).sort((a, b) => b.v - a.v).slice(0, HL_TOP).map((c) => c.n);
    list = { at: Date.now(), coins };
  }
  const all = ["BTC"].concat(list.coins), i0 = (+st[1] || 0) % all.length, pick = [];
  for (let k = 0; k < Math.min(PER_RUN, all.length); k++) pick.push(all[(i0 + k) % all.length]);
  const got = await Promise.allSettled(pick.map(hlCloses)), cmds = [["SET", "xc:alt:list", JSON.stringify(list), "EX", 864e2], ["SET", "xc:alt:i", String((i0 + pick.length) % all.length)]];
  got.forEach((r, k) => { if (r.status === "fulfilled" && r.value) cmds.push(["SET", "xc:alt:c:" + pick[k], JSON.stringify(r.value), "EX", 3 * 864e2]); });
  // Xisaabi natiijada (dhammaan coin-ka KV ku jira)
  const keys = all.map((c) => ["GET", "xc:alt:c:" + c]);
  await kvp(cmds);
  const vals = await kvp(keys), objs = vals.map((v) => { try { return JSON.parse(v || "null"); } catch (e) { return null; } });
  const r = computeCompact(objs[0], objs.slice(1));
  const out = { updated: new Date().toISOString(), source: "Hyperliquid", coins: r.coins, days: r.days, season: r.season, errors: [] };
  if (r.days.length || r.season.length) await kvp([["SET", "xc:alt:out", JSON.stringify(out), "EX", 7 * 864e2]]);
  return { did: pick, have: vals.filter(Boolean).length + "/" + all.length, coins: r.coins, days: r.days.length, season: r.season.length };
}

module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (process.env.CF_CRON) {
    const q = req.query || {};
    try {
      if (q.cron) { const r = await cronStep(); res.statusCode = 200; return res.end(JSON.stringify(r)); }
      const v = (await kvp([["GET", "xc:alt:out"]]))[0];
      if (!v) { res.setHeader("Cache-Control", "no-store"); res.statusCode = 503; return res.end(JSON.stringify({ error: "Xogta altcoin weli waa la diyaarinayaa" })); }
      res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600"); res.statusCode = 200; return res.end(v);
    } catch (e) { res.setHeader("Cache-Control", "no-store"); res.statusCode = 502; return res.end(JSON.stringify({ error: "alts", detail: String(e && e.message) })); }
  }
  try {
    const p = await buildPayload();
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
    res.statusCode = 200; res.end(JSON.stringify(p));
  } catch (e) {
    res.setHeader("Cache-Control", "no-store"); res.statusCode = 502;
    res.end(JSON.stringify({ error: "Binance lama gaari karo", detail: String(e && e.message) }));
  }
};
module.exports._internal = { pickCoins, belowMap, aggregate, seasonIndex, cronStep, computeCompact };
