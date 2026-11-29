/* =========================================================
   /api/member — xubnaha (Telegram) + bogga maamulka (admin)
   Waxaa loo maraa /api/macro?k=member (xadka Vercel ee 12 file)

   op=bot    → magaca bot-ka (Login with Telegram)
   op=login  → POST { user } : hubi saxiixa Telegram + in uu ku jiro kooxda
   op=check  → POST { t }    : hubi token-ka (7 maalmood kasta dib ayaa loo hubiyaa kooxda)
   op=hit    → POST { p, s } : tiri booqasho (p = bogga, s = "view" | "gate")
   op=list   → POST { t }    : admin oo kaliya (maamulayaasha kooxda Telegram)

   Env (horay ayay Vercel ugu jiraan): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
   KV_REST_API_URL, KV_REST_API_TOKEN
   Xogta la kaydiyo: ID, magaca, @username, sawirka Telegram, taariikhaha. Wax kale maya.
   ========================================================= */
const crypto = require("crypto");
const env = (...n) => { for (const k of n) if (process.env[k]) return process.env[k]; return ""; };
const TOKEN = env("TELEGRAM_BOT_TOKEN"), CHAT = env("TELEGRAM_CHAT_ID");
const KVU = env("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL", "STORAGE_REST_API_URL"), KVT = env("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN", "STORAGE_REST_API_TOKEN");
const RECHECK = 7 * 864e5, LIFE = 60 * 864e5;
const PAGES = ["charts", "kalandarka", "lacagta"];

async function kv(cmd) {
  if (!KVU || !KVT) return null;
  try { const r = await fetch(KVU, { method: "POST", headers: { Authorization: "Bearer " + KVT, "Content-Type": "application/json" }, body: JSON.stringify(cmd) }); return (await r.json()).result; } catch (e) { return null; }
}
// Hal mar oo badan (Upstash pipeline) — commands: [[...], [...]] → [result, ...]
async function kvp(cmds) {
  if (!KVU || !KVT || !cmds.length) return cmds.map(() => null);
  try { const r = await fetch(KVU.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + KVT, "Content-Type": "application/json" }, body: JSON.stringify(cmds) }); const j = await r.json(); return Array.isArray(j) ? j.map((x) => (x ? x.result : null)) : cmds.map(() => null); } catch (e) { return cmds.map(() => null); }
}
const KEEP = 6 * 366 * 86400; // xogta booqashada: 6 sano
const hobj = (a) => { const o = {}; if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) o[a[i]] = +a[i + 1] || 0; return o; };
const tg = (m, b) => fetch("https://api.telegram.org/bot" + TOKEN + "/" + m, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b || {}) }).then((r) => r.json());
const day = (t) => new Date(t || Date.now()).toISOString().slice(0, 10);

// Saxiixa Telegram Login (https://core.telegram.org/widgets/login#checking-authorization)
function validLogin(u) {
  if (!u || !u.hash || !u.id || !u.auth_date) return false;
  const dcs = Object.keys(u).filter((k) => k !== "hash" && u[k] != null).sort().map((k) => k + "=" + u[k]).join("\n");
  const secret = crypto.createHash("sha256").update(TOKEN).digest();
  const h = crypto.createHmac("sha256", secret).update(dcs).digest("hex");
  const a = Buffer.from(h), b = Buffer.from(String(u.hash));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return Date.now() / 1000 - Number(u.auth_date) < 86400;
}
// Token-ka bogga (la saxiixay, lama been abuuri karo)
const KEY = () => crypto.createHash("sha256").update("xc-gate:" + TOKEN).digest();
const b64 = (s) => Buffer.from(s).toString("base64url");
function sign(o) { const p = b64(JSON.stringify(o)); return p + "." + crypto.createHmac("sha256", KEY()).update(p).digest("base64url"); }
function read(t) {
  if (!t || typeof t !== "string" || t.indexOf(".") < 0) return null;
  const [p, s] = t.split(".");
  const want = crypto.createHmac("sha256", KEY()).update(p).digest("base64url");
  if (s.length !== want.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want))) return null;
  try { const o = JSON.parse(Buffer.from(p, "base64url").toString()); return o.exp > Date.now() ? o : null; } catch (e) { return null; }
}
async function status(id) {
  const r = await tg("getChatMember", { chat_id: CHAT, user_id: id });
  if (!r.ok) return { member: false, admin: false, err: r.description };
  const s = r.result.status;
  return { member: ["creator", "administrator", "member"].includes(s) || (s === "restricted" && r.result.is_member), admin: s === "creator" || s === "administrator" };
}
function issue(id, st) { const now = Date.now(); return sign({ id, adm: st.admin ? 1 : 0, chk: now, exp: now + LIFE }); }

async function saveUser(u, st) {
  const old = await kv(["HGET", "xc:members", String(u.id)]);
  let rec = {}; try { rec = JSON.parse(old || "{}"); } catch (e) { rec = {}; }
  const now = Date.now();
  rec = Object.assign(rec, { id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(" "), username: u.username || rec.username || "", photo: u.photo_url || rec.photo || "", member: st.member, admin: st.admin, last: now });
  if (!rec.first) { rec.first = now; await kv(["HINCRBY", "xc:joins", day(), 1]); }
  if (st.member && !rec.joined) rec.joined = now;
  rec.logins = (rec.logins || 0) + 1;
  await kv(["HSET", "xc:members", String(u.id), JSON.stringify(rec)]);
}

// Coinalyze: 40 codsi daqiiqaddii (symbol kasta = 1). Ilaalin wadaag ah (KV) si aan xadka loo dhaafin.
async function czRate(n) {
  const k = "xc:cz:rl:" + Math.floor(Date.now() / 60e3);
  try { const v = await kv(["INCRBY", k, n]); await kv(["EXPIRE", k, 120]); return +v <= 38; } catch (e) { return true; }
}
module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const send = (code, o) => { res.statusCode = code; res.end(JSON.stringify(o)); };
  if (!TOKEN || !CHAT) return send(500, { error: "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID ma jiraan" });
  const op = String((req.query && req.query.op) || ""), body = (req.body && typeof req.body === "object") ? req.body : (() => { try { return JSON.parse(req.body || "{}"); } catch (e) { return {}; } })();
  try {
    if (op === "px") {
      // Proxy: OKX iyo Bybit (browser-ka si toos ah uma oggola) — liis go'an oo kaliya
      const u = String((req.query && req.query.u) || "");
      const OK = ["https://www.okx.com/api/v5/rubik/stat/", "https://api.bybit.com/v5/market/account-ratio?", "https://www.okx.com/api/v5/public/instruments?instType=SWAP"];
      if (!OK.some((a) => u.startsWith(a)) || u.length > 400) return send(400, { error: "url" });
      try {
        const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (XogtaCrypto)", Accept: "application/json" } });
        const txt = await r.text();
        res.setHeader("Cache-Control", "public, s-maxage=55, stale-while-revalidate=120");
        res.statusCode = r.status; return res.end(txt);
      } catch (e) { return send(502, { error: "upstream" }); }
    }
    if (op === "liqh") {
      // Taariikh dheer: 7 maalmood (1 saac), 30 maalmood (4 saac), 90 maalmood (maalin) + qiimaha BTC. Hawl kasta saacad mar.
      const KEY = env("COINALYZE_API_KEY");
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=900");
      if (!KEY) return send(200, { ok: false, error: "COINALYZE_API_KEY Vercel kuma jiro" });
      const H = { headers: { api_key: KEY, Accept: "application/json" } }, B = "https://api.coinalyze.net/v1/";
      const getJ = (u) => fetch(B + u, H).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) })).catch((e) => ({ s: 0, e: String(e.message || e) }));
      let mk = null; try { mk = JSON.parse((await kv(["GET", "xc:cz:mk2"])) || "null"); } catch (e) {}
      if (!mk || !mk.length) return send(200, { ok: false, error: "suuqyada wali lama helin (fur op=liq marka hore)" });
      const IV = { "7d": ["1hour", 7, 3600], "30d": ["4hour", 30, 14400], "90d": ["daily", 90, 86400], "1d": ["15min", 1, 900] };
      const chunks = [mk.slice(0, 20), mk.slice(20, 40)].filter((x) => x.length);
      const keys = []; Object.keys(IV).forEach((iv) => { if (iv !== "1d") chunks.forEach((_, i) => keys.push(iv + ":" + i)); keys.push(iv + ":px"); });
      const vals = await Promise.all(keys.map((k) => kv(["GET", "xc:lqh:" + k]).then((v) => { try { return JSON.parse(v || "null"); } catch (e) { return null; } })));
      const st = {}; keys.forEach((k, i) => { st[k] = vals[i]; });
      // Hal hawl oo duug ah (ka weyn 60 daqiiqo; qiimaha 1d: 10 daqiiqo) -> haddii xadku oggol yahay
      const age = (k) => (st[k] ? Date.now() - st[k].at : 1e15), maxAge = (k) => (k === "1d:px" ? 10 * 60e3 : 60 * 60e3);
      const due = keys.filter((k) => age(k) > maxAge(k)).sort((a, b) => age(b) - age(a))[0];
      let did = null;
      const cronH = !!(req.query && req.query.cron);
      if (due && (!process.env.CF_CRON || cronH) && (await kv(["SET", "xc:lqh:lock", 1, "NX", "EX", 30])) === "OK") {
        const [iv, part] = due.split(":"), cfg = IV[iv], to = Math.floor(Date.now() / 1000), from = to - cfg[1] * 86400 - cfg[2];
        if (part === "px") {
          if (await czRate(1)) { const r = await getJ("ohlcv-history?symbols=BTCUSDT_PERP.A&interval=" + cfg[0] + "&from=" + from + "&to=" + to);
            const h = Array.isArray(r.j) && r.j[0] && r.j[0].history || [];
            if (h.length) { st[due] = { at: Date.now(), p: h.map((x) => [+x.t > 1e12 ? Math.floor(+x.t / 1000) : +x.t, +x.c]) }; await kv(["SET", "xc:lqh:" + due, JSON.stringify(st[due]), "EX", 3 * 86400]); }
            did = due + " " + r.s; }
        } else {
          const ch = chunks[+part];
          if (ch && await czRate(ch.length)) {
            const r = await getJ("liquidation-history?symbols=" + ch.map((x) => x.s).join(",") + "&interval=" + cfg[0] + "&from=" + from + "&to=" + to + "&convert_to_usd=true");
            if (Array.isArray(r.j) && r.j.length) {
              const by = {}; mk.forEach((x) => { by[x.s] = x; });
              const b = {}; // t -> ex -> [l,s]
              r.j.forEach((row) => { const info = by[row.symbol]; if (!info) return; (row.history || []).forEach((h) => { let t = +h.t; if (t > 1e12) t = Math.floor(t / 1000); const l = +h.l || 0, sh = +h.s || 0; if (!l && !sh) return; const o = b[t] || (b[t] = {}), v = o[info.ex] || (o[info.ex] = [0, 0]); v[0] += l; v[1] += sh; }); });
              Object.keys(b).forEach((t) => Object.keys(b[t]).forEach((e) => { b[t][e] = b[t][e].map(Math.round); }));
              st[due] = { at: Date.now(), b }; await kv(["SET", "xc:lqh:" + due, JSON.stringify(st[due]), "EX", 3 * 86400]);
            }
            did = due + " " + r.s;
          }
        }
      }
      // Isku dar
      const out = { ok: true, at: Date.now(), did, iv: {} };
      Object.keys(IV).forEach((iv) => {
        const bars = {};
        if (iv !== "1d") chunks.forEach((_, i) => { const x = st[iv + ":" + i]; if (!x) return; Object.keys(x.b).forEach((t) => { const o = bars[t] || (bars[t] = {}); Object.keys(x.b[t]).forEach((e) => { const v = o[e] || (o[e] = [0, 0]); v[0] += x.b[t][e][0]; v[1] += x.b[t][e][1]; }); }); });
        const px = st[iv + ":px"];
        out.iv[iv] = { step: IV[iv][2], ready: iv === "1d" || chunks.every((_, i) => st[iv + ":" + i]), bars: Object.keys(bars).map(Number).sort((a, b) => a - b).map((t) => [t, bars[t]]), px: px ? px.p : [] };
      });
      return send(200, out);
    }
    if (op === "liq") {
      // Liquidations 24 saac (server): Coinalyze API (bilaash, furaha: COINALYZE_API_KEY) — Binance, Bybit, OKX, Hyperliquid
      // Daqiiqad kasta (1min) -> qofkii bogga soo gala wuxuu helayaa xogta maanta ilaa hadda. Kayd KV 2.5 daqiiqo.
      const KEY = env("COINALYZE_API_KEY"), dbg = !!(req.query && req.query.debug);
      res.setHeader("Cache-Control", dbg ? "no-store" : "public, s-maxage=60, stale-while-revalidate=120");
      if (!KEY) return send(200, { ok: false, error: "COINALYZE_API_KEY Vercel kuma jiro" });
      let c = null; try { c = JSON.parse((await kv(["GET", "xc:liqs"])) || "null"); } catch (e) {}
      // Cloudflare: cron-ka (?cron=1) ayaa cusbooneysiiya; booqdayaashu kaliya kaydka ayay akhriyaan (CPU yar)
      const cron = !!(req.query && req.query.cron);
      if (process.env.CF_CRON && !cron && !dbg) return send(200, c || { ok: false, error: "xogta waa la diyaarinayaa" });
      if (c && Date.now() - c.at < 75e3 && !dbg && !cron) return send(200, c);
      if (!dbg && (await kv(["SET", "xc:liqs:lock", 1, "NX", "EX", 50])) !== "OK") return send(200, c || { ok: false, error: "sug" });
      const H = { headers: { api_key: KEY, Accept: "application/json" } }, B = "https://api.coinalyze.net/v1/";
      const getJ = (u) => fetch(B + u, H).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) })).catch((e) => ({ s: 0, e: String(e.message || e) }));
      const dg = {};
      let mk = null; try { mk = JSON.parse((await kv(["GET", "xc:cz:mk2"])) || "null"); } catch (e) {}
      if (!mk || (dbg && req.query.markets)) {
        const [ex, fm] = await Promise.all([getJ("exchanges"), getJ("future-markets")]);
        dg.exchanges = { status: ex.s, err: ex.e, sample: Array.isArray(ex.j) ? ex.j.slice(0, 30).map((x) => x.code + "=" + x.name) : ex.j };
        dg.markets = { status: fm.s, err: fm.e, count: Array.isArray(fm.j) ? fm.j.length : 0, sample: Array.isArray(fm.j) ? fm.j.slice(0, 3) : fm.j };
        const exName = {}; (Array.isArray(ex.j) ? ex.j : []).forEach((e) => { exName[e.code] = e.name; });
        const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "HYPE", "SUI", "ZEC", "ADA"];
        const pk = {};
        (Array.isArray(fm.j) ? fm.j : []).forEach((m) => {
          if (!m.is_perpetual) return;
          const en = String(exName[m.exchange] || m.exchange || ""), exs = (en.match(/Binance|Bybit|OKX|OKEx|Hyperliquid/i) || [])[0];
          if (!exs) return;
          const b = String(m.base_asset || "").toUpperCase(); if (!COINS.includes(b)) return;
          const q = String(m.quote_asset || "").toUpperCase(); if (!/^(USDT|USD|USDC)$/.test(q)) return;
          const exn = /okx|okex/i.test(exs) ? "OKX" : exs[0].toUpperCase() + exs.slice(1).toLowerCase();
          const pr = q === "USDT" ? 0 : q === "USDC" ? 1 : 2, k = exn + ":" + b;
          if (!pk[k] || pr < pk[k].pr) pk[k] = { s: m.symbol, ex: exn === "Hyperliquid" ? "Hyperliquid" : exn, c: b, pr };
        });
        mk = Object.values(pk).sort((a, b) => COINS.indexOf(a.c) - COINS.indexOf(b.c)).slice(0, 40);
        dg.picked = mk.map((x) => x.s);
        if (mk.length) await kv(["SET", "xc:cz:mk2", JSON.stringify(mk), "EX", 86400]);
      }
      if (!mk || !mk.length) return send(200, Object.assign({ ok: false, error: "suuq lama helin" }, dbg ? { debug: dg } : {}));
      // Xadka Coinalyze: 40 codsi daqiiqaddii (symbol kasta = 1). Sidaas darteed hal mar waxaa la cusbooneysiiyaa
      // hal qayb (20 symbol) oo kaliya — tan ugu duugsan — kadibna labada qaybood waa la isku daraa.
      const to = Math.floor(Date.now() / 1000), from = to - 1440 * 60;
      const chunks = [mk.slice(0, 20), mk.slice(20, 40)].filter((x) => x.length);
      const CK = await Promise.all(chunks.map((_, i) => kv(["GET", "xc:liqc:" + i]).then((v) => { try { return JSON.parse(v || "null"); } catch (e) { return null; } })));
      let ci = CK.findIndex((x) => !x || !x.W || !x.Q); if (ci < 0) ci = CK.reduce((m, x, i) => (x.at < CK[m].at ? i : m), 0);
      const okRate = (await czRate(chunks[ci].length)) ;
      const r = okRate ? await getJ("liquidation-history?symbols=" + chunks[ci].map((x) => x.s).join(",") + "&interval=15min&from=" + from + "&to=" + to + "&convert_to_usd=true") : { s: 0, e: "xadka daqiiqadda (sug)" };
      dg.history = { chunk: ci, status: r.s, err: r.e, rows: Array.isArray(r.j) ? r.j.length : 0, sample: Array.isArray(r.j) && r.j[0] ? { symbol: r.j[0].symbol, h: (r.j[0].history || []).slice(-2) } : r.j };
      if (Array.isArray(r.j) && r.j.length) {
        const by = {}; mk.forEach((x) => { by[x.s] = x; });
        const M = {}, exT = {}, coinT = {}, W = {}, nowm = Math.floor(Date.now() / 60e3);
        const WS = [["1h", 60], ["4h", 240], ["12h", 720], ["24h", 1440]];
        WS.forEach(([w]) => { W[w] = { c: {}, e: {}, x: {} }; });
        const Q = {};
        const addTo = (o, k, l, sh) => { const x = o[k] || (o[k] = [0, 0]); x[0] += l; x[1] += sh; };
        r.j.forEach((row) => {
          const info = by[row.symbol]; if (!info) return;
          (row.history || []).forEach((h) => {
            let t = +h.t; if (t > 1e12) t = Math.floor(t / 1000);
            const k = Math.floor(t / 60), l = +h.l || 0, sh = +h.s || 0; if (!l && !sh) return;
            const b = M[k] || (M[k] = [0, 0]); b[0] += l; b[1] += sh;
            exT[info.ex] = (exT[info.ex] || 0) + l + sh;
            addTo(coinT, info.c, l, sh);
            WS.forEach(([w, mins]) => { if (nowm - k < mins) { addTo(W[w].c, info.c, l, sh); addTo(W[w].e, info.ex, l, sh); addTo(W[w].x[info.c] || (W[w].x[info.c] = {}), info.ex, l, sh); } });
            addTo(Q[info.ex] || (Q[info.ex] = {}), Math.floor(k / 15), l, sh);
          });
        });
        CK[ci] = { at: Date.now(), M, exT, coinT, W, Q, n: r.j.length };
        await kv(["SET", "xc:liqc:" + ci, JSON.stringify(CK[ci]), "EX", 3 * 3600]);
      }
      // Isku dar qaybaha (kaliya kuwa < 15 daqiiqo jir ah)
      const M = {}, exT = {}, coinT = {}, W = {}, Q = {}; let nOk = 0;
      CK.forEach((x) => {
        if (!x || Date.now() - x.at > 30 * 60e3) return; nOk += x.n || 0;
        Object.keys(x.M).forEach((k) => { const b = M[k] || (M[k] = [0, 0]); b[0] += x.M[k][0]; b[1] += x.M[k][1]; });
        Object.keys(x.exT).forEach((e) => { exT[e] = (exT[e] || 0) + x.exT[e]; });
        Object.keys(x.coinT).forEach((e) => { const ct = coinT[e] || (coinT[e] = [0, 0]); ct[0] += x.coinT[e][0]; ct[1] += x.coinT[e][1]; });
        Object.keys(x.W || {}).forEach((w) => { const d = W[w] || (W[w] = { c: {}, e: {}, x: {} }); ["c", "e"].forEach((g) => Object.keys(x.W[w][g]).forEach((k) => { const v = d[g][k] || (d[g][k] = [0, 0]); v[0] += x.W[w][g][k][0]; v[1] += x.W[w][g][k][1]; }));
          Object.keys(x.W[w].x || {}).forEach((cn) => Object.keys(x.W[w].x[cn]).forEach((e) => { const o = d.x[cn] || (d.x[cn] = {}), v = o[e] || (o[e] = [0, 0]); v[0] += x.W[w].x[cn][e][0]; v[1] += x.W[w].x[cn][e][1]; })); });
        Object.keys(x.Q || {}).forEach((e) => Object.keys(x.Q[e]).forEach((b) => { const o = Q[e] || (Q[e] = {}), v = o[b] || (o[b] = [0, 0]); v[0] += x.Q[e][b][0]; v[1] += x.Q[e][b][1]; }));
      });
      Object.keys(W).forEach((w) => { ["c", "e"].forEach((g) => Object.keys(W[w][g]).forEach((k) => { W[w][g][k] = W[w][g][k].map(Math.round); })); Object.keys(W[w].x).forEach((cn) => Object.keys(W[w].x[cn]).forEach((e) => { W[w].x[cn][e] = W[w].x[cn][e].map(Math.round); })); });
      Object.keys(Q).forEach((e) => Object.keys(Q[e]).forEach((b) => { Q[e][b] = Q[e][b].map(Math.round); }));
      // Daqiiqadaha ugu dambeeya: qaybta duugga ah waxaa laga yaabaa inaysan lahayn -> upTo = qaybta ugu duugsan
      const oldest = Math.min.apply(null, CK.filter(Boolean).map((x) => x.at));
      const ks = Object.keys(M).map(Number).sort((a, b) => a - b);
      const full = CK.length && CK.every((x) => x && x.W && x.Q && Date.now() - x.at <= 30 * 60e3);
      const out = { ok: ks.length > 0 && full, at: Date.now(), upTo: Math.floor(oldest / 60e3) - 1, n: nOk, ex: Array.from(new Set(mk.map((x) => x.ex))),
        m: ks.map((k) => [k, Math.round(M[k][0]), Math.round(M[k][1])]), exT, coinT, W, q: Q, src: "Coinalyze" };
      if (out.ok) await kv(["SET", "xc:liqs", JSON.stringify(out), "EX", 3600]);
      else out.error = full ? "Coinalyze xog ma soo celin (eeg ?debug=1)" : "xogta waa la ururinayaa (qayb " + (ci + 1) + "/" + CK.length + ")";
      if (dbg) { out.debug = dg; delete out.m; }
      return send(200, out.ok || !c ? out : c);
    }
    if (op === "pf") {
      // Portfolio-yada: CoinGecko Treasuries (bilaash, Demo key ikhtiyaari: COINGECKO_API_KEY).
      // Xogtu waxay ka timaadaa warbixinnada rasmiga ah; marka ay wax iibsadaan tiradu way isbeddeshaa. Kayd: 1 saac.
      const dbg = !!(req.query && req.query.debug);
      res.setHeader("Cache-Control", dbg ? "no-store" : "public, s-maxage=600, stale-while-revalidate=1800");
      if (!dbg) { try { const h = JSON.parse((await kv(["GET", "xc:pf2"])) || "null"); if (h && Date.now() - h.at < 3600e3) return send(200, h); } catch (e) {} }
      const KEY = env("COINGECKO_API_KEY"), H = { headers: Object.assign({ Accept: "application/json", "User-Agent": "Mozilla/5.0 (XogtaCrypto)" }, KEY ? { "x-cg-demo-api-key": KEY } : {}) };
      const P = ["companies/public_treasury/bitcoin", "companies/public_treasury/ethereum", "governments/public_treasury/bitcoin"];
      const R = await Promise.all(P.map((p) => fetch("https://api.coingecko.com/api/v3/" + p, H).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) })).catch((e) => ({ s: 0, e: String(e.message || e) }))));
      const L = (x) => (x && x.j && (x.j.companies || x.j.governments || x.j.entities)) || [];
      const pick = (arr, re) => arr.find((c) => re.test((c.symbol || "") + " | " + (c.name || "")));
      const F = {
        strategy: [L(R[0]), /^MSTR\b|\| Strategy|MicroStrategy/i, "BTC"],
        ibit: [L(R[0]), /IBIT|iShares Bitcoin/i, "BTC"],
        bitmine: [L(R[1]), /^BMNR\b|Bitmine|BitMine/i, "ETH"],
        usgov: [L(R[2]), /United States|\bUSA?\b/i, "BTC"]
      };
      const out = { ok: true, at: Date.now(), src: "CoinGecko Treasuries", items: {} };
      Object.keys(F).forEach((k) => {
        const c = pick(F[k][0], F[k][1]); if (!c || !(+c.total_holdings > 0)) return;
        const q = +c.total_holdings, ent = +c.total_entry_value_usd || 0, cur = +c.total_current_value_usd || 0;
        out.items[k] = { qty: q, coin: F[k][2], avg: ent > 0 ? ent / q : null, px: cur > 0 ? cur / q : null, name: c.name };
      });
      // Isbeddelka: kaydka maalinlaha ah (xc:pfh:<k>)
      const today = day(), ks = Object.keys(out.items);
      const hs = await kvp(ks.map((k) => ["HGETALL", "xc:pfh:" + k]));
      const cmds = [];
      ks.forEach((k, i) => {
        const h = hobj(hs[i]), it = out.items[k];
        const ago = (n) => { for (let m = n; m <= n + 3; m++) { const d = day(Date.now() - m * 864e5); if (h[d]) return h[d]; } return null; };
        const a7 = ago(7), a30 = ago(30);
        if (a7 != null) it.d7 = it.qty - a7; if (a30 != null) it.d30 = it.qty - a30;
        cmds.push(["HSET", "xc:pfh:" + k, today, String(it.qty)], ["EXPIRE", "xc:pfh:" + k, 400 * 86400]);
      });
      if (cmds.length) await kvp(cmds);
      if (ks.length) await kv(["SET", "xc:pf2", JSON.stringify(out), "EX", 7200]);
      if (dbg) out.debug = R.map((x, i) => ({ path: P[i], status: x.s, err: x.e, count: L(x).length, sample: L(x).slice(0, 8).map((c) => (c.symbol || "") + " | " + c.name + " | " + c.total_holdings) }));
      if (!ks.length) { out.ok = false; out.error = "CoinGecko xog ma soo celin (eeg ?debug=1)"; }
      return send(200, out);
    }
    if (op === "cex") {
      // Exchange-yada: lacagta soo gashay / baxday (DefiLlama — wallet-yada exchange-ka). Saacad kasta.
      // inflow(maalin) = Σ_coin (tirada_maanta − tirada_shalay) × qiimaha_maanta  → isbeddelka qiimaha lama tiriyo
      res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=7200");
      const hit = await kv(["GET", "xc:cex"]);
      if (hit && !(req.query && req.query.fresh)) { res.statusCode = 200; return res.end(hit); }
      const list = await (await fetch("https://api.llama.fi/protocols")).json();
      const top = list.filter((p) => p.category === "CEX" && p.tvl > 1e9).sort((a, b) => b.tvl - a.tvl).slice(0, 10);
      const flows = async (p) => {
        const j = await (await fetch("https://api.llama.fi/protocol/" + p.slug)).json();
        const amt = new Map(), usd = new Map();
        Object.keys(j.chainTvls || {}).forEach((ch) => {
          if (/-/.test(ch)) return; // borrowed/staking iwm
          const c = j.chainTvls[ch]; if (!c || !Array.isArray(c.tokens) || !Array.isArray(c.tokensInUsd)) return;
          c.tokens.slice(-32).forEach((d) => { const m = amt.get(d.date) || {}; Object.keys(d.tokens || {}).forEach((k) => { m[k] = (m[k] || 0) + d.tokens[k]; }); amt.set(d.date, m); });
          c.tokensInUsd.slice(-32).forEach((d) => { const m = usd.get(d.date) || {}; Object.keys(d.tokens || {}).forEach((k) => { m[k] = (m[k] || 0) + d.tokens[k]; }); usd.set(d.date, m); });
        });
        const days = [...amt.keys()].filter((d) => usd.has(d)).sort((a, b) => a - b), inflow = [];
        for (let i = 1; i < days.length; i++) {
          const a0 = amt.get(days[i - 1]), a1 = amt.get(days[i]), u1 = usd.get(days[i]), u0 = usd.get(days[i - 1]); let f = 0;
          new Set([...Object.keys(a0), ...Object.keys(a1)]).forEach((k) => { const d = (a1[k] || 0) - (a0[k] || 0); if (!d) return; const px = a1[k] ? (u1[k] || 0) / a1[k] : a0[k] ? (u0[k] || 0) / a0[k] : 0; if (isFinite(px)) f += d * px; });
          inflow.push(f);
        }
        const sum = (n) => (inflow.length >= n ? inflow.slice(-n).reduce((x, y) => x + y, 0) : null);
        return { name: p.name.replace(/ CEX$/i, ""), assets: p.tvl, d1: sum(1), d7: sum(7), d30: sum(30) };
      };
      const out = [];
      for (let i = 0; i < top.length; i += 3) { const part = await Promise.allSettled(top.slice(i, i + 3).map(flows)); part.forEach((r) => { if (r.status === "fulfilled") out.push(r.value); }); }
      const body = JSON.stringify({ at: Date.now(), ex: out });
      if (out.length) await kv(["SET", "xc:cex", body, "EX", 3600]);
      res.statusCode = 200; return res.end(body);
    }
    if (op === "bot") {
      let u = await kv(["GET", "xc:botname"]);
      if (!u) { const me = await tg("getMe"); u = me.ok ? me.result.username : ""; if (u) await kv(["SET", "xc:botname", u, "EX", 86400]); }
      res.setHeader("Cache-Control", "public, s-maxage=3600");
      return send(200, { bot: u });
    }
    if (op === "login") {
      const u = body.user;
      if (!validLogin(u)) return send(401, { error: "Saxiixa Telegram ma saxna" });
      const st = await status(u.id);
      await saveUser(u, st);
      return send(200, { member: st.member, admin: st.admin, t: st.member || st.admin ? issue(u.id, st) : null, name: u.first_name || "", err: st.err || "" });
    }
    if (op === "check") {
      const o = read(body.t); if (!o) return send(200, { member: false });
      if (Date.now() - o.chk < RECHECK) return send(200, { member: true, admin: !!o.adm, t: body.t });
      const st = await status(o.id);
      const old = await kv(["HGET", "xc:members", String(o.id)]);
      if (old) { try { const r = JSON.parse(old); r.member = st.member; r.admin = st.admin; r.last = Date.now(); await kv(["HSET", "xc:members", String(o.id), JSON.stringify(r)]); } catch (e) { /* ignore */ } }
      return send(200, { member: st.member, admin: st.admin, t: st.member || st.admin ? issue(o.id, st) : null });
    }
    if (op === "track") {
      // Booqasho kasta (bog kasta) — dal, booqde gaar ah (HyperLogLog), bogga
      const ua = String(req.headers["user-agent"] || "");
      if (!ua || /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless|lighthouse|vercel/i.test(ua)) return send(200, { ok: 0 });
      const cc = String(req.headers["x-vercel-ip-country"] || "XX").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2) || "XX";
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      const vid = String(body.v || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32) || crypto.createHash("sha256").update(ip + ua).digest("hex").slice(0, 16);
      const pg = String(body.p || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24) || "other";
      const d = day(), m = d.slice(0, 7), y = d.slice(0, 4);
      const r = await kvp([["PFADD", "xc:u:d:" + d, vid], ["PFADD", "xc:u:m:" + m, vid], ["PFADD", "xc:u:y:" + y, vid], ["PFADD", "xc:u:all", vid],
        ["HINCRBY", "xc:d:" + d, "v", 1], ["HINCRBY", "xc:d:" + d, "p:" + pg, 1], ["HINCRBY", "xc:m:" + m, "v", 1],
        ["EXPIRE", "xc:d:" + d, KEEP], ["EXPIRE", "xc:u:d:" + d, KEEP], ["EXPIRE", "xc:m:" + m, KEEP], ["EXPIRE", "xc:u:m:" + m, KEEP]]);
      const more = [];
      if (r[0] === 1) more.push(["HINCRBY", "xc:d:" + d, "c:" + cc, 1]);
      if (r[1] === 1) more.push(["HINCRBY", "xc:m:" + m, "c:" + cc, 1]);
      if (r[3] === 1) more.push(["HINCRBY", "xc:d:" + d, "new", 1], ["HINCRBY", "xc:m:" + m, "new", 1]);
      if (more.length) await kvp(more);
      return send(200, { ok: 1 });
    }
    if (op === "stats") {
      const o = read(body.t);
      if (!o || !(o.pw && o.adm)) return send(401, { error: "Login" });
      const now = Date.now(), D = [], M = [], Y = [];
      for (let k = 89; k >= 0; k--) D.push(day(now - k * 864e5));
      const t0 = new Date(); for (let k = 59; k >= 0; k--) { const x = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() - k, 1)); M.push(x.toISOString().slice(0, 7)); }
      for (let k = 4; k >= 0; k--) Y.push(String(t0.getUTCFullYear() - k));
      const dk = (a) => a.map((d) => "xc:u:d:" + d);
      const cmds = [].concat(
        D.map((d) => ["HGETALL", "xc:d:" + d]), D.map((d) => ["PFCOUNT", "xc:u:d:" + d]),
        M.map((m) => ["HGETALL", "xc:m:" + m]), M.map((m) => ["PFCOUNT", "xc:u:m:" + m]),
        Y.map((y) => ["PFCOUNT", "xc:u:y:" + y]),
        [["PFCOUNT", "xc:u:all"], ["PFCOUNT"].concat(dk(D.slice(-7))), ["PFCOUNT"].concat(dk(D.slice(-14, -7))), ["PFCOUNT"].concat(dk(D.slice(-30))), ["PFCOUNT"].concat(dk(D.slice(-60, -30)))]);
      const r = await kvp(cmds); let i = 0;
      const dh = D.map(() => hobj(r[i++])), du = D.map(() => +r[i++] || 0), mh = M.map(() => hobj(r[i++])), mu = M.map(() => +r[i++] || 0), yu = Y.map(() => +r[i++] || 0);
      const [all, wau, wau0, mau, mau0] = [r[i++], r[i++], r[i++], r[i++], r[i++]].map((x) => +x || 0);
      const cnt = await tg("getChatMemberCount", { chat_id: CHAT }).catch(() => ({}));
      return send(200, { kv: !!KVU, days: D.map((d, j) => ({ d, u: du[j], h: dh[j] })), months: M.map((m, j) => ({ m, u: mu[j], h: mh[j] })), years: Y.map((y, j) => ({ y, u: yu[j], v: M.filter((m) => m.startsWith(y)).reduce((a, m) => a + (mh[M.indexOf(m)].v || 0), 0) })), all, wau, wau0, mau, mau0, group: cnt && cnt.ok ? cnt.result : null });
    }
    if (op === "hit") {
      const p = PAGES.includes(body.p) ? body.p : null, s = body.s === "gate" ? "gate" : body.s === "member" ? "member" : "view";
      if (p) { await kv(["HINCRBY", "xc:hits:" + day(), p + ":" + s, 1]); await kv(["EXPIRE", "xc:hits:" + day(), 120 * 86400]); }
      const o = read(body.t);
      if (o) { const old = await kv(["HGET", "xc:members", String(o.id)]); if (old) { try { const r = JSON.parse(old); r.last = Date.now(); r.views = (r.views || 0) + 1; await kv(["HSET", "xc:members", String(o.id), JSON.stringify(r)]); } catch (e) { /* ignore */ } } }
      return send(200, { ok: true });
    }
    if (op === "admin") {
      // Password-ka maamulka: Vercel → Environment Variables → ADMIN_PASSWORD (Secret)
      const PW = env("ADMIN_PASSWORD").trim();
      if (!PW) return send(500, { error: "ADMIN_PASSWORD Vercel kuma jiro → Settings → Environment Variables ku dar, kadib Redeploy." });
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x", k = "xc:admtry:" + ip + ":" + new Date().toISOString().slice(0, 13);
      const n = await kv(["INCR", k]); await kv(["EXPIRE", k, 3600]);
      if (n != null && n > 20) return send(429, { error: "Isku day badan (20 jeer). Sug 1 saac." });
      const a1 = crypto.createHash("sha256").update(String(body.pw || "").trim()).digest(), a2 = crypto.createHash("sha256").update(PW).digest();
      if (!crypto.timingSafeEqual(a1, a2)) return send(401, { error: "Password-ku waa khalad" });
      const now = Date.now();
      return send(200, { t: sign({ id: 0, adm: 1, pw: 1, chk: now, exp: now + 30 * 864e5 }) });
    }
    if (op === "list") {
      const o = read(body.t);
      if (!o) return send(401, { error: "Login" });
      if (!(o.pw && o.adm)) { const st = await status(o.id); if (!st.admin) return send(403, { error: "Admin oo kaliya" }); }
      if (!KVU) return send(200, { members: [], days: [], kv: false });
      const raw = (await kv(["HGETALL", "xc:members"])) || [];
      const members = []; for (let i = 0; i < raw.length; i += 2) { try { members.push(JSON.parse(raw[i + 1])); } catch (e) { /* ignore */ } }
      members.sort((a, b) => (b.last || 0) - (a.last || 0));
      const days = [];
      for (let k = 13; k >= 0; k--) {
        const d = day(Date.now() - k * 864e5), h = (await kv(["HGETALL", "xc:hits:" + d])) || [], j = await kv(["HGET", "xc:joins", d]);
        const o2 = { d, joins: +j || 0 }; for (let i = 0; i < h.length; i += 2) o2[h[i]] = +h[i + 1];
        days.push(o2);
      }
      const cnt = await tg("getChatMemberCount", { chat_id: CHAT });
      // Hubinta bot-ka: ma arki karaa kooxda? ma admin baa?
      let bot = { ok: false, msg: "" };
      try {
        const me = await tg("getMe"), ch = await tg("getChat", { chat_id: CHAT });
        const bm = me.ok ? await tg("getChatMember", { chat_id: CHAT, user_id: me.result.id }) : { ok: false, description: me.description };
        bot = { ok: !!(ch.ok && bm.ok && ["administrator", "creator", "member"].includes(bm.result.status)), name: me.ok ? me.result.username : "", chat: ch.ok ? (ch.result.title || "") : "", type: ch.ok ? ch.result.type : "", status: bm.ok ? bm.result.status : "", msg: !ch.ok ? (ch.description || "") : !bm.ok ? (bm.description || "") : "" };
        if (bot.type === "channel" && bot.status !== "administrator") bot.ok = false;
      } catch (e) { bot.msg = String(e.message || e); }
      return send(200, { kv: true, members, days, group: cnt.ok ? cnt.result : null, bot });
    }
    return send(400, { error: "op?" });
  } catch (e) {
    return send(500, { error: String(e && e.message) });
  }
};
module.exports._internal = { validLogin, sign, read };
