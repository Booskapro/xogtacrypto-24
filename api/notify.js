/* =========================================================
   Ogeysiisyada Telegram — /api/notify
   cron-job.org ayaa daqiiqad kasta furaya boggan.
   1) Wuxuu akhriyaa /api/live (FOMC, Kalshi) iyo /api/fed (CPI, NFP)
   2) Upstash (xusuusta) ayuu ka hubiyaa waxa horay loo diray
   3) Xog cusub -> fariin af-Soomaali ah ayuu kooxda u diraa
   Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, KV_REST_API_URL, KV_REST_API_TOKEN
   Ikhtiyaari: CRON_SECRET (haddii la dhigo: /api/notify?key=...)
   ========================================================= */
const SITE = (typeof process !== "undefined" && process.env && process.env.SITE_URL) || "https://xogtacrypto.vercel.app";
const MONTHS = ["Janaayo", "Febraayo", "Maarso", "Abriil", "Maajo", "Juun", "Luulyo", "Ogosto", "Sebtember", "Oktoobar", "Nofembar", "Desember"];
const ODDS_STEP = 15; // isbeddel 15% ama ka badan ee fursadda kor u qaadista

function env(...names) { for (const n of names) if (process.env[n]) return process.env[n]; return ""; }
function monthName(ym) { const [y, m] = ym.split("-").map(Number); return MONTHS[m - 1] + " " + y; }
function range(t) { const f = (v) => Number(v).toFixed(2); return t.lo === t.hi ? f(t.lo) + "%" : f(t.lo) + "–" + f(t.hi) + "%"; }
function signK(n) { return (n >= 0 ? "+" : "−") + Math.abs(n).toLocaleString("en-US") + ",000"; }
function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

// ---------- Upstash (xusuusta) ----------
async function kv(cmd) {
  const url = env("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL", "STORAGE_REST_API_URL");
  const token = env("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN", "STORAGE_REST_API_TOKEN");
  if (!url || !token) throw new Error("Upstash lama helin (KV_REST_API_URL / KV_REST_API_TOKEN)");
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error("Upstash: " + j.error);
  return j.result;
}
// Hal codsi oo Upstash ah -> amarro badan (Cloudflare: 50 codsi oo kaliya hawl kasta)
async function kvp(cmds) {
  if (!cmds.length) return [];
  const url = env("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL", "STORAGE_REST_API_URL"), token = env("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN", "STORAGE_REST_API_TOKEN");
  const r = await fetch(url.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  const j = await r.json(); return (Array.isArray(j) ? j : []).map((x) => (x && x.result !== undefined ? x.result : null));
}
const get = (k) => kv(["GET", "xc:" + k]);
const set = (k, v) => kv(["SET", "xc:" + k, String(v)]);
// SET NX: kaliya hal mar ayuu guulaystaa -> fariin laba jeer lama diro
const claim = async (k) => (await kv(["SET", "xc:sent:" + k, Date.now(), "NX", "EX", 60 * 60 * 24 * 120])) === "OK";

// ---------- Telegram ----------
async function send(text, previewUrl) {
  return tg("sendMessage", Object.assign({ text },
    previewUrl ? { link_preview_options: { url: previewUrl, prefer_large_media: true } } : { link_preview_options: { is_disabled: true } }));
}

// TELEGRAM_CHAT_ID: hal ama dhowr (kala qaybi comma): tusaale  @Xogtacrypto24_7,-1001234567890
// + TELEGRAM_CHANNEL_ID (channel-ka wararka, tusaale @XogtaCryptoNews) — kala qaybi comma
const CHATS = () => (env("TELEGRAM_CHAT_ID") + "," + env("TELEGRAM_CHANNEL_ID")).split(",").map((x) => x.trim()).filter((x, i, a) => x && a.indexOf(x) === i);
async function tg(method, body) {
  let ok = 0, err = "";
  for (const chat_id of CHATS()) {
    const r = await fetch("https://api.telegram.org/bot" + env("TELEGRAM_BOT_TOKEN") + "/" + method, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.assign({ parse_mode: "HTML" }, body, { chat_id }))
    });
    const j = await r.json();
    if (j.ok) ok++; else err += chat_id + ": " + j.description + " ";
  }
  if (!ok) throw new Error("Telegram: " + err);
  return { ok, err };
}
// Sawir + qoraal + badhamo. Haddii sawirku fashilmo -> sawirka bogga (og-image), kadibna qoraal oo kaliya.
async function sendPost(caption, img, buttons) {
  const reply_markup = buttons && buttons.length ? { inline_keyboard: [buttons] } : undefined;
  for (const photo of img === false ? [] : [img, SITE + "/og-image.png"].filter(Boolean)) {
    try { return await tg("sendPhoto", { photo, caption: caption.slice(0, 1024), reply_markup }); } catch (e) { /* sawirka xiga */ }
  }
  return tg("sendMessage", { text: caption, reply_markup, link_preview_options: { is_disabled: true } });
}

// Sawirka post-ka: casaan (hoos) ama cagaar (kor) — img/tg-down.jpg, img/tg-up.jpg
const NEG = /\b(fall|falls|fell|drop|drops|dropped|plunge\w*|tumble\w*|slump\w*|crash\w*|sink\w*|slide\w*|declin\w*|loss|losses|lose|lost|outflow\w*|sell-?off|selling|sold|hack\w*|exploit\w*|stole|stolen|breach|ban|bans|banned|lawsuit|sue|sued|fraud|bankrupt\w*|recession|war|attack\w*|strike|missile|sanction\w*|tariff\w*|hike\w*|cut jobs|layoff\w*|fear|warn\w*|risk|liquidat\w*|bearish|weak\w*|lower|down)\b/i;
const dirOf = (txt) => (NEG.test(String(txt || "")) ? "down" : "up");
const dirImg = (d) => SITE + "/img/tg-" + (d === "down" ? "down" : "up") + ".jpg";

// ---------- Filashada (Forecast) iyo hordhaca xogta muhiimka ah ----------
// Jadwalka: fed-data.js (bogga) -> CPI, NFP (lvl 3) iyo shirarka FOMC; KV ayaa lagu kaydiyaa 6 saac
async function calEvents() {
  try { const c = await kv(["GET", "xc:cal:ev"]); if (c) return JSON.parse(c); } catch (e) {}
  let t = null;
  try {
    const A = globalThis.__ASSETS, r = A ? await A.fetch(new Request(SITE + "/fed-data.js")) : await fetch(SITE + "/fed-data.js");
    if (r.ok) t = await r.text();
  } catch (e) {}
  if (!t) return [];
  const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)), now = Date.now(), lo = now - 2 * 864e5, hi = now + 40 * 864e5, ev = [];
  (j.upcoming || []).forEach((e) => { const ms = Date.parse(e.time); if (e.lvl >= 3 && (e.code === "cpi" || e.code === "nfp") && e.period && ms > lo && ms < hi) ev.push({ code: e.code, period: e.period, t: ms }); });
  (j.meetings || []).forEach((m) => { const ms = Date.parse(m.time); if (ms > lo && ms < hi) ev.push({ code: "fomc", period: m.date, t: ms }); });
  ev.sort((a, b) => a.t - b.t);
  await kvp([["SET", "xc:cal:ev", JSON.stringify(ev), "EX", 6 * 3600], ["SET", "xc:cal:hot", JSON.stringify(ev.map((e) => e.t)), "EX", 2 * 864e5]]);
  return ev;
}
const tz = (t, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(t));
const whenLine = (t) => "⏰ Waqtiga: <b>" + tz(t, "Africa/Mogadishu") + "</b> Soomaaliya · " + tz(t, "Europe/Berlin") + " Yurub · " + tz(t, "America/New_York") + " New York";
const fcGet = (fc, code, per) => (fc && fc[code] && fc[code][per]) || null;
const fcTxt = (code, f) => (f ? (f.edge === ">" ? "ka badan " : f.edge === "<" ? "ka yar " : "") + (code === "nfp" ? signK(f.v) : f.v.toFixed(1) + "%") : "—");
const KIND_SO = { hike: "Kor u qaadis", cut: "Dhimis", hold: "Hayn (isma beddelo)" };
// Natiijada vs filashada
function vsLine(code, actual, f) {
  if (!f || actual == null) return "";
  const tol = code === "nfp" ? 10 : 0.05, d = actual - f.v;
  const word = Math.abs(d) <= tol ? "✅ <b>waa sidii la filayay</b>" : d > 0 ? "🔺 <b>ka sarreysa filashada</b>" : "🔻 <b>ka hooseysa filashada</b>";
  return "🎯 Filashada suuqa: <b>" + fcTxt(code, f) + "</b> → " + word + "\n";
}
function msgPre(e, fc, live, fed) {
  const L = (fed && fed.latest) || {}, head = (x) => "📅 <b>MAANTA · " + x + "</b>\n";
  let body = "";
  if (e.code === "cpi") {
    const f = fcGet(fc, "cpi", e.period);
    body = head("SICIR-BARARKA (CPI) · " + monthName(e.period).toUpperCase()) + LINE + "\n\n" +
      "🔸 Kii hore: <b>" + (L.cpi && L.cpi.value != null ? L.cpi.value.toFixed(1) + "%" : "—") + "</b>" + (L.cpi && L.cpi.month ? " (" + monthName(L.cpi.month) + ")" : "") + "\n" +
      "🎯 Filashada suuqa: <b>" + fcTxt("cpi", f) + "</b>" + (f ? " <i>(Kalshi)</i>" : "") + "\n" + whenLine(e.t) + "\n\n" +
      "💡 Haddii ay ka sarreyso filashada → dollar-ku wuu xoogaysan karaa, crypto-guna cadaadis. Haddii ay ka hooseyso → badanaa way u fiican tahay crypto-ga.";
  } else if (e.code === "nfp") {
    const f = fcGet(fc, "nfp", e.period), fu = fcGet(fc, "un", e.period);
    body = head("SHAQADA MAREYKANKA (NFP) · " + monthName(e.period).toUpperCase()) + LINE + "\n\n" +
      "👷 Shaqooyin cusub · kii hore: <b>" + (L.nfp && L.nfp.value != null ? signK(L.nfp.value) : "—") + "</b> · filasho: <b>" + fcTxt("nfp", f) + "</b>\n" +
      "📉 Shaqo la'aanta · kii hore: <b>" + (L.un && L.un.value != null ? L.un.value.toFixed(1) + "%" : "—") + "</b> · filasho: <b>" + fcTxt("un", fu) + "</b>\n" +
      (f || fu ? "<i>Filashada: Kalshi</i>\n" : "") + whenLine(e.t) + "\n\n" +
      "💡 Shaqo badan oo ka sarreysa filashada → FED-ku dulsaarka sare ayuu ku hayn karaa. Shaqo yar → fursadda dhimista ayaa kordhaysa.";
  } else if (e.code === "fomc") {
    const o = live && live.odds && live.odds.markets && live.odds.markets[0];
    const rng = live && live.fomc && live.fomc.range ? range(live.fomc.range) : "—";
    body = head("GO'AANKA FED (FOMC)") + LINE + "\n\n" +
      "🏦 Dulsaarka hadda: <b>" + rng + "</b>\n" +
      "🎯 Filashada suuqa: <b>" + (o ? oddsLabel(o) + " · " + Math.round(o.p) + "%" : "—") + "</b>" + (o ? " <i>(Kalshi)</i>" : "") + "\n" + whenLine(e.t) + "\n\n" +
      "💡 Natiijada iyo bayaanka FED isla markiiba halkan ayaan ku soo dhigi doonnaa.";
  } else return null;
  return body + "\n\n" + '📊 <a href="' + SITE + '/kalandarka.html">Kalandarka</a> · <a href="https://t.me/Xogtacrypto24_7">Telegram</a>';
}

// ---------- Fariimaha ----------
function msgFomc(f, exp) {
  const word = { hike: "KOR U QAADAY", cut: "DHIMAY", hold: "HAYAY (isma beddelin)" }[f.action];
  const icon = { hike: "🔺", cut: "🔻", hold: "⏸" }[f.action];
  const why = {
    hike: "Amaahdu way qaalisay. Badanaa dollar-ku wuu xoogaystaa, crypto-ga iyo saamiyaduna cadaadis ayay la kulmaan.",
    cut: "Amaahdu way jabtay. Badanaa dollar-ku wuu daciifaa, crypto-ga iyo saamiyaduna way kacaan.",
    hold: "Qiimaha amaahdu isma beddelin. FED-ku wuxuu sugayaa xog dheeraad ah oo ku saabsan sicir-bararka iyo shaqada."
  }[f.action];
  return "🔴 <b>CUSUB · GO'AANKA FED</b>\n\n" + icon + " FED-ku dulsaarka wuu <b>" + word + "</b>\n" +
    "Dulsaarka hadda: <b>" + range(f.range) + "</b>\n" +
    (exp && exp.kind ? "🎯 Suuqu wuxuu filayay: <b>" + exp.label + " (" + Math.round(exp.p) + "%)</b> → " + (exp.kind === f.action ? "✅ <b>sidii la filayay</b>" : "⚠️ <b>la yaab!</b> suuqu ma filayn") + "\n" : "") +
    "\n" + why + "\n\n" +
    '📄 <a href="' + esc(f.link) + '">Bayaanka rasmiga ah</a>\n👉 ' + SITE;
}
function msgCpi(c, core, fc) {
  const d = c.prev != null ? c.value - c.prev : 0;
  const dir = Math.abs(d) < 0.05 ? "wuu sii joogay" : d > 0 ? "🔺 wuu kacay" : "🔻 wuu dhacay";
  const view = c.value > 2.5
    ? "Sicir-bararku wali wuu ka sarreeyaa hadafka FED (2%). Taasi waxay FED-ka ku riixaysaa inuu dulsaarka sare ku hayo ama kor u qaado."
    : "Sicir-bararku wuxuu ku dhow yahay hadafka FED (2%). Taasi waxay u fududaynaysaa in dulsaarka la dhimo.";
  return "🔴 <b>CUSUB · SICIR-BARARKA (CPI) " + monthName(c.month).toUpperCase() + "</b>\n\n" +
    "📊 Sannadle: <b>" + c.value.toFixed(1) + "%</b>" + (c.prev != null ? " (bishii hore " + c.prev.toFixed(1) + "%)" : "") + " · " + dir + "\n" +
    vsLine("cpi", c.value, fc) +
    (core && core.month === c.month ? "🔹 Aasaasiga (cunto iyo shidaal la'aan): <b>" + core.value.toFixed(1) + "%</b>\n" : "") +
    "\n" + view + "\n\n👉 " + SITE;
}
function msgNfp(n, u, fc) {
  const view = n.value >= 100
    ? "Suuq shaqo oo xoog leh: FED-ku wuxuu u janjeeri karaa inuu dulsaarka sare ku hayo ama kor u qaado. Badanaa dollar-ka ayuu xoojiyaa."
    : n.value < 50 ? "Shaqo abuurku wuu gaabiyay: taasi waxay FED-ka ku riixi kartaa inuu dulsaarka dhimo."
    : "Shaqo abuurku waa dhexdhexaad: cadaadis xoog leh oo dhinac ah ma jiro.";
  return "🔴 <b>CUSUB · SHAQADA (NFP) " + monthName(n.month).toUpperCase() + "</b>\n\n" +
    "👷 Shaqooyin cusub: <b>" + signK(n.value) + "</b>" + (n.prev != null ? " (bishii hore " + signK(n.prev) + ")" : "") + "\n" +
    vsLine("nfp", n.value, fc) +
    (u && u.month === n.month ? "📉 Shaqo la'aanta: <b>" + u.value.toFixed(1) + "%</b>" + (u.prev != null ? " (bishii hore " + u.prev.toFixed(1) + "%)" : "") + "\n" : "") +
    "\n" + view + "\n\n👉 " + SITE;
}
function oddsLabel(m) {
  if (m.kind === "hold") return "Hayn";
  const more = m.bps % 25 !== 0, base = ((more ? m.bps - 1 : m.bps) / 100).toFixed(2) + "%";
  return m.kind === "hike" ? (more ? "Kor ka badan +" : "Kor +") + base : (more ? "Dhimis ka badan −" : "Dhimis −") + base;
}
function msgOdds(o, hike, prev) {
  const d = new Date(o.close);
  const when = d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
  const list = o.markets.filter((m, i) => i < 3 || m.p >= 2).map((m) => "• " + oddsLabel(m) + ": <b>" + m.p.toFixed(0) + "%</b>").join("\n");
  return "📊 <b>FILASHADA SUUQA WAY ISBEDDESHAY</b>\n\n" +
    "Fursadda in FED-ku dulsaarka kor u qaado (" + when + "): <b>" + prev.toFixed(0) + "% → " + hike.toFixed(0) + "%</b>\n\n" + list +
    '\n\nIsha: <a href="' + esc(o.url) + '">Kalshi</a>\n👉 ' + SITE;
}

// ---------- Wararka FED ----------
const NEWS_GAP_MIN = 1;
const NEWS_MIN_IMP = +(process.env.NEWS_MIN_IMPORTANCE || 7); // bot-ku wuxuu diraa kaliya wararka culus (7-10)          // ugu yaraan 5 daqiiqo u dhexeeya war kasta
const NEWS_MAX_AGE_H = 2;        // kaliya wararka 6-dii saac ee u dambeeyay
// ---------- Ilaha wararka (link toos ah) ----------
const FED_WORDS = /\b(Fed|FOMC|Federal Reserve|Warsh|Powell|rate (hike|cut)s?|interest rates?|Treasury yields?|CPI|inflation|consumer prices|payrolls|jobs report|unemployment|PCE|GDP|tariffs?|recession)\b/i;
const BING = (q) => "https://www.bing.com/news/search?q=" + encodeURIComponent(q) + "&format=rss&setlang=en-US&cc=US";
const FEEDS = [
  { url: BING('"Federal Reserve" OR FOMC OR Warsh OR "Fed rate"'), src: null },
  { url: "https://www.cnbc.com/id/20910258/device/rss/rss.html", src: "CNBC" },
  { url: "https://www.fxstreet.com/rss/news", src: "FXStreet" },
  { url: "https://www.cnbc.com/id/100003114/device/rss/rss.html", src: "CNBC", cat: "top" },
  { url: "https://www.coindesk.com/arc/outboundfeeds/rss/", src: "CoinDesk", cat: "btc" },
  { url: "https://cointelegraph.com/rss", src: "Cointelegraph", cat: "btc" },
  { url: BING("bitcoin OR ethereum OR crypto ETF OR stablecoin"), src: null, cat: "btc" },
  { url: BING('"artificial intelligence" OR OpenAI OR Nvidia OR "AI chips" OR Anthropic'), src: null, cat: "ai" },
  { url: "https://t.me/s/WatcherGuru", src: "Watcher Guru", cat: "top", tg: "WatcherGuru" }
];
// Telegram channel-ka dadweynaha (t.me/s/…): fariimaha u dambeeyay
function parseTg(html, ch) {
  return String(html).split('data-post="').slice(1).map((b) => {
    const id = b.slice(0, b.indexOf('"'));
    const m = /tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/.exec(b), t = /<time[^>]*datetime="([^"]+)"/.exec(b);
    if (!m || !t) return null;
    const text = decode(m[1].replace(/<br\s*\/?>/g, " ")).replace(/@\w+/g, "").replace(/^\s*(JUST IN|BREAKING|NEW)\s*:\s*/i, "").replace(/\s+/g, " ").trim();
    const im = /message_photo_wrap[^>]*background-image:url\('([^']+)'\)/.exec(b);
    return text ? { title: text.slice(0, 280), link: "https://t.me/" + id, date: t[1], desc: "", img: im ? im[1] : "" } : null;
  }).filter(Boolean).slice(-15);
}
const FED_RSS = ["https://www.federalreserve.gov/feeds/press_monetary.xml", "https://www.federalreserve.gov/feeds/speeches.xml"];
const SKIP_FED = /enforcement action|termination of enforcement|discount rate|request for comment|applications|approval of|bank holding/i;

function decode(s) {
  return String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, "").trim();
}
function pickImg(raw) {
  const r = String(raw || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  const pats = [/<media:content[^>]*url="([^"]+)"/i, /<media:thumbnail[^>]*url="([^"]+)"/i, /<enclosure[^>]*url="([^"]+\.(?:jpe?g|png|webp)[^"]*)"/i,
    /<News:Image>\s*([^<\s]+)\s*<\/News:Image>/i, /<img[^>]+src="(https?:[^"]+)"/i];
  for (const p of pats) { const m = p.exec(r); if (m && /^https?:/i.test(m[1]) && !/\.(gif|svg)(\?|$)/i.test(m[1]) && !/pixel|tracking|feedburner|1x1/i.test(m[1])) return /bing\.com\/th/.test(m[1]) ? m[1] + "&w=800&h=450&c=14" : m[1]; }
  return "";
}
function parseRss(xml) {
  return (String(xml).match(/<item>[\s\S]*?<\/item>/g) || []).map((it) => {
    const tag = (t) => { const m = new RegExp("<" + t + "[^>]*>([\\s\\S]*?)</" + t + ">").exec(it); return m ? decode(m[1]) : ""; };
    return { title: tag("title"), link: tag("link"), date: tag("pubDate"), source: tag("News:Source") || tag("source"), desc: tag("description").slice(0, 600), img: pickImg(it) };
  });
}
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }
// Bing wuxuu link-ga dhabta ah ku qariyaa "url=" -> soo saar
function realLink(l) {
  try { const u = new URL(l); const r = u.searchParams.get("url"); if (r && /^https?:/i.test(r)) return r; } catch (e) {}
  return l;
}
function siteName(l) { try { return new URL(l).hostname.replace(/^www\./, ""); } catch (e) { return ""; } }

async function fetchNews() {
  const ua = { headers: { "User-Agent": "Mozilla/5.0 (compatible; XogtaCrypto/1.0; +https://xogtacrypto.vercel.app)" } };
  const get = (u) => fetch(u, ua).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const texts = await Promise.all(FEEDS.map((f) => get(f.url)).concat(FED_RSS.map(get)));
  const list = [];
  FEEDS.forEach((f, i) => (f.tg ? parseTg(texts[i], f.tg) : parseRss(texts[i])).forEach((n) => {
    const link = realLink(n.link);
    if (/news\.google\.com/.test(link)) return;
    if (!f.cat && f.src && !FED_WORDS.test(n.title)) return; // ilaha guud: kaliya wararka FED
    list.push({ title: n.title.replace(/ - [^-]{2,40}$/, ""), link, date: n.date, desc: n.desc, img: n.img || "", source: f.src || n.source || siteName(link), cat: f.cat || "fed", official: false });
  }));
  texts.slice(FEEDS.length).forEach((x) => parseRss(x).forEach((n) => {
    if (SKIP_FED.test(n.title)) return;
    list.push({ title: n.title, link: n.link, date: n.date, desc: n.desc, source: "Federal Reserve", cat: "fed", official: true });
  }));
  const seen = new Set();
  return list.filter((n) => {
    if (!n.title || !n.link || isNaN(Date.parse(n.date))) return false;
    const k = n.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (seen.has(k)) return false; seen.add(k); return true;
  });
}


// ================= BLS (rasmi, degdeg) =================
// CPI iyo NFP waxay soo baxaan 8:30 New York (14:30 Berlin). BLS API wuu cusboonaadaa isla daqiiqadda.
// cron-job.org daqiiqad kasta ayuu bogga furaa -> daaqadda sii-deynta ayaa BLS la weydiiyaa.
// BLS_API_KEY (bilaash, ikhtiyaari): daqiiqad kasta 8:30-9:30; la'aanteed: 8:30-8:40 daqiiqad kasta + 8:45/9:00/9:15/9:30.
const BLS = { cpi: "CUUR0000SA0", core: "CUUR0000SA0L1E", cpiSa: "CUSR0000SA0", coreSa: "CUSR0000SA0L1E", pay: "CES0000000001", un: "LNS14000000" };
function nyNow() {
  const p = {}; new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return { wd: p.weekday, min: (+p.hour % 24) * 60 + +p.minute };
}
function blsWindow() {
  const t = nyNow(); if (t.wd === "Sat" || t.wd === "Sun") return false;
  if (env("BLS_API_KEY")) return t.min >= 510 && t.min <= 570;
  return (t.min >= 510 && t.min <= 520) || [525, 540, 555, 570].includes(t.min);
}
const ym = (y, m) => y + "-" + String(m).padStart(2, "0");
const shiftYm = (k, d) => { const [y, m] = k.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 1)); return ym(t.getUTCFullYear(), t.getUTCMonth() + 1); };
async function fetchBls() {
  const key = env("BLS_API_KEY"), y = new Date().getUTCFullYear();
  const body = { seriesid: Object.values(BLS), startyear: String(y - 2), endyear: String(y) };
  if (key) body.registrationkey = key;
  const r = await fetch("https://api.bls.gov/publicAPI/" + (key ? "v2" : "v1") + "/timeseries/data/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (j.status !== "REQUEST_SUCCEEDED") throw new Error("BLS: " + ((j.message || []).join(" ") || j.status));
  const M = {};
  j.Results.series.forEach((se) => { const m = new Map(); se.data.forEach((d) => { if (/^M(0[1-9]|1[0-2])$/.test(d.period) && d.value !== "-") m.set(ym(d.year, +d.period.slice(1)), +d.value); }); M[se.seriesID] = m; });
  const r1 = (v) => Math.round(v * 10) / 10;
  const yoy = (m, k) => (m.has(k) && m.has(shiftYm(k, -12)) ? r1((m.get(k) / m.get(shiftYm(k, -12)) - 1) * 100) : null);
  const mom = (m, k) => (m.has(k) && m.has(shiftYm(k, -1)) ? r1((m.get(k) / m.get(shiftYm(k, -1)) - 1) * 100) : null);
  const last = (m) => [...m.keys()].sort().pop();
  const out = { at: Date.now() };
  const c = M[BLS.cpi], ck = c && last(c);
  if (ck) {
    out.cpi = { month: ck, value: yoy(c, ck), prev: yoy(c, shiftYm(ck, -1)), mom: mom(M[BLS.cpiSa], ck), prevMom: mom(M[BLS.cpiSa], shiftYm(ck, -1)) };
    out.core = { month: ck, value: yoy(M[BLS.core], ck), prev: yoy(M[BLS.core], shiftYm(ck, -1)), mom: mom(M[BLS.coreSa], ck) };
  }
  const pay = M[BLS.pay], pk = pay && last(pay);
  if (pk) {
    const ch = (k) => (pay.has(k) && pay.has(shiftYm(k, -1)) ? Math.round(pay.get(k) - pay.get(shiftYm(k, -1))) : null);
    out.nfp = { month: pk, value: ch(pk), prev: ch(shiftYm(pk, -1)) };
    const u = M[BLS.un]; if (u && u.has(pk)) out.un = { month: pk, value: u.get(pk), prev: u.get(shiftYm(pk, -1)) ?? null };
  }
  return out;
}
const pp = (v) => (v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + "%");
function msgCpiBls(c, core, fc) {
  const d = c.prev != null ? c.value - c.prev : 0;
  const dir = Math.abs(d) < 0.05 ? "➖ isma beddelin" : d > 0 ? "🔺 wuu kacay" : "🔻 wuu dhacay";
  const view = d > 0.05
    ? "Sicir-bararku wuu kordhay. Taasi waxay FED-ka ku riixaysaa inuu dulsaarka sare ku hayo ama kor u qaado → dollar-ku wuu xoogaysan karaa, crypto-ga iyo saamiyaduna cadaadis ayay la kulmi karaan."
    : d < -0.05
    ? "Sicir-bararku wuu yaraaday. Taasi waxay u fududaynaysaa FED-ka inuu dulsaarka dhimo → badanaa way u fiican tahay crypto-ga iyo saamiyada."
    : "Sicir-bararku wuu sii joogay. Suuqu wuxuu eegi doonaa aasaasiga (core) iyo hadalka FED-ka.";
  return "⚡ <b>HADDA LA DAABACAY · SICIR-BARARKA (CPI)</b>\n<b>" + monthName(c.month) + "</b>\n" + LINE + "\n\n" +
    "📊 Natiijada (sannadle): <b>" + c.value.toFixed(1) + "%</b>" + (c.prev != null ? " · kii hore " + c.prev.toFixed(1) + "%" : "") + " · " + dir + "\n" +
    vsLine("cpi", c.value, fc) +
    (c.mom != null ? "📅 Bishan kaliya: <b>" + pp(c.mom) + "</b>" + (c.prevMom != null ? " (hore " + pp(c.prevMom) + ")" : "") + "\n" : "") +
    (core && core.value != null ? "🔹 Aasaasiga (cunto iyo shidaal la'aan): <b>" + core.value.toFixed(1) + "%</b>" + (core.prev != null ? " (hore " + core.prev.toFixed(1) + "%)" : "") + (core.mom != null ? " · bishan " + pp(core.mom) : "") + "\n" : "") +
    "🎯 Hadafka FED: 2%\n\n💡 " + view + "\n\n" +
    '🏛 <b>Isha:</b> <a href="https://www.bls.gov/cpi/">BLS (rasmi)</a>\n' + LINE + "\n" +
    '📊 <a href="' + SITE + '">Xogta Crypto 24/7</a> · <a href="https://t.me/Xogtacrypto24_7">Telegram</a>';
}
function msgNfpBls(n, u, fc, fu) {
  const view = n.value >= 150
    ? "Suuq shaqo oo xoog leh → FED-ku wuxuu u janjeeri karaa dulsaar sare. Badanaa dollar-ka ayuu xoojiyaa, crypto-guna cadaadis ayuu la kulmi karaa."
    : n.value < 50 ? "Shaqo abuurku wuu gaabiyay → fursadda in FED-ku dulsaarka dhimo way kordhaysaa. Badanaa way u fiican tahay crypto-ga."
    : "Shaqo abuurku waa dhexdhexaad: cadaadis xoog leh oo dhinac ah ma jiro.";
  return "⚡ <b>HADDA LA DAABACAY · SHAQADA MAREYKANKA (NFP)</b>\n<b>" + monthName(n.month) + "</b>\n" + LINE + "\n\n" +
    "👷 Shaqooyin cusub: <b>" + signK(n.value) + "</b>" + (n.prev != null ? " · kii hore " + signK(n.prev) : "") + "\n" +
    vsLine("nfp", n.value, fc) +
    (u && u.value != null ? "📉 Shaqo la'aanta: <b>" + u.value.toFixed(1) + "%</b>" + (u.prev != null ? " · kii hore " + u.prev.toFixed(1) + "%" : "") + "\n" + vsLine("un", u.value, fu) : "") +
    "\n💡 " + view + "\n\n" +
    '🏛 <b>Isha:</b> <a href="https://www.bls.gov/ces/">BLS (rasmi)</a>\n' + LINE + "\n" +
    '📊 <a href="' + SITE + '">Xogta Crypto 24/7</a> · <a href="https://t.me/Xogtacrypto24_7">Telegram</a>';
}

// ---------- Turjumaadda ----------
// 1) AI (Claude) haddii ANTHROPIC_API_KEY uu Vercel ku jiro -> af-Soomaali dabiici ah
// 2) Haddii kale: turjumaad mashiin oo bilaash ah (MyMemory), oo la hubiyo
const BAD_SO = /\b(xasan sheekh|khayre|farmaajo|somaliland|puntland|muqdisho|al-shabaab|xamar|dahabshiil|hormuud|world remit|xawaala)\b/i;
let TR_WHY = "";
function trOk(src, so) {
  if (!so) return false;
  const r = so.length / Math.max(1, src.length);
  TR_WHY = "";
  if (r < 0.4 || r > 2.6) { TR_WHY = "dherer " + r.toFixed(2); return false; }
  if (BAD_SO.test(so) && !BAD_SO.test(src) && !/somal/i.test(src)) { TR_WHY = "magac Soomaali"; return false; }
  // Ingiriis lama aqbalo: haddii erayada badankoodu la mid yihiin asalka
  const ws = (x) => String(x).toLowerCase().match(/[a-z]{3,}/g) || [], sw = new Set(ws(src)), ow = ws(so);
  if (ow.length > 2 && ow.filter((w) => sw.has(w)).length / ow.length > 0.6) { TR_WHY = "Ingiriis"; return false; }
  const sn = so.replace(/(\d),(\d)/g, "$1.$2");
  for (const n of (src.match(/\d+(?:\.\d+)?/g) || [])) if (sn.indexOf(n) === -1 && so.indexOf(n) === -1 && sn.indexOf(n.replace(".", ",")) === -1) { TR_WHY = "tiro " + n; return false; }
  return true;
}
const AI_RULES = [
  "You are an experienced Somali news editor (BBC Somali / VOA Somali style) writing for crypto and market traders.",
  "Do NOT translate word by word. Read the English news, understand it, then WRITE it fresh in natural, simple Somali that an ordinary Somali reader understands immediately.",
  "Return ONLY JSON: {\"t\":\"<Somali headline, max ~14 words>\",\"s\":\"<1-2 short Somali sentences: what happened and why it matters for markets>\",\"i\":<importance 1-10>,\"c\":\"<fed|macro|btc|ai|stocks|privacy|world>\",\"d\":\"<up|down>\",\"m\":<true|false>}.",
  "c: btc = anything about crypto, Bitcoin, Ethereum, altcoins, stablecoins, crypto ETFs, exchanges, blockchain; stocks = stock market, indexes (S&P 500, Nasdaq, Dow), company shares, earnings, IPOs; fed = Federal Reserve / interest rates; macro = economy data; ai = AI/tech not about markets; world = politics, war, elections.",
  "m = true only if the story is about MONEY MOVING: prices rising or falling, inflows/outflows, buying/selling, liquidations, market value, earnings or share moves, funds raised; otherwise false.",
  "d = direction of the news for markets/crypto: \"up\" if money is flowing IN or growing (big inflows into stocks/crypto/ETFs, buying, prices rise, gains, approvals, rate cuts, adoption), \"down\" if money is wiped out or flowing OUT (liquidations, losses, outflows, selling, prices fall, hacks/theft, bans, lawsuits, war, rate hikes). Always exactly \"up\" or \"down\".",
  "Importance: 9-10 = Fed decision, CPI/jobs surprise, war or major attack, market crash/surge, huge hack; 7-8 = important Fed speech, big company/AI/crypto news that moves markets; 1-6 = routine, opinion, small company, analysis.",
  "Headline in Somali news-website style (like BBC Somali): 6-10 words; start with the main subject (asset, company, person or market), then what happened, using the 'X oo ...' form. GOOD: 'Bitcoin oo ka sare maray $60,000', 'Saamiyada Mareykanka iyo Nvidia oo kor u kacay', 'BlackRock oo iibsatay $500M oo Bitcoin ah', 'Ethereum oo hoos ugu dhacay $1,600'. BAD: questions, 'Sababta ...', long sentences with several clauses. No quotation marks, no column or newsletter names (e.g. Hodler's Digest), no English words except names, tickers and the kept terms.",
  "Summary: max 2 short sentences in plain words: what happened, and what it means for prices or money. If the source uses technical jargon, explain it simply in Somali instead of copying it.",
  "Style rules: short sentences; active voice (\"X ayaa ...\"); no English word order; no literal idioms. Explain finance idioms by meaning: risk appetite = xiisaha maalgashadayaasha / dadka diyaarka u ah khatarta (NEVER 'rabitaanka cuntada'); outflows = lacag ka baxday; inflows = lacag soo gashay; sell-off = iibin xoog leh; rally = kor u kac xoog leh; bearish = hoos u dhac la filayo; bullish = kor u kac la filayo; hackers = haakarro / tuugo internet; exploit = jabsi; listing / IPO = suuqa saamiyada ku soo biiray (IPO); stake = saami.",
  "Keep in English: company and person names, tickers, ETF, IPO, stablecoin, Bitcoin, Ethereum, crypto, AI, Nasdaq, SEC. Keep every number, $ amount and % exactly. Write 'FED' for the Federal Reserve.",
  "Use common Somali terms: dulsaar = interest rate, sicir-barar = inflation, suuqa saamiyada = stock market, dahab = gold, shidaal = oil, shaqo la'aan = unemployment, maalgashadayaal = investors, lacag = money/funds.",
  "Examples. BAD: 'Bixinta Bitcoin ETF waxay muujinaysaa rabitaanka cuntada ee crypto sii yaraanaya'. GOOD: 'Lacag ayaa ka baxaysa Bitcoin ETF-yada: maalgashadayaashu waxay ka cararayaan khatarta crypto'.",
  "BAD: 'Hackers-ka Kuuriyada Woqooyi waxay adeegsadeen nidaamka Sky's stablecoin, iyagoo balaayiin galiyay halis'. GOOD: 'Haakarro Kuuriyada Waqooyi ah ayaa jabsaday nidaamka stablecoin-ka Sky, balaayiin doollar ayaa khatar ku jira'.",
  "Do not invent facts that are not in the source. Never mention Somali companies, people or places unless they are in the source."
].join("\n");
function parseAi(raw) {
  if (!raw) return null;
  const m = String(raw).match(/\{[\s\S]*\}/);
  try { const j = JSON.parse(m ? m[0] : raw); if (j && j.t) return { t: String(j.t).trim(), s: j.s ? String(j.s).trim() : "", i: Math.max(1, Math.min(10, +j.i || 5)), c: String(j.c || "").toLowerCase(), d: /^(up|down)$/.test(j.d) ? j.d : "", m: j.m === true || j.m === "true" ? true : j.m === false || j.m === "false" ? false : null }; } catch (e) {}
  // JSON go'an (jawaab la jaray): ka soo saar "t" iyo "s" haddii ay dhammaystiran yihiin; JSON ceyriin weligii cinwaan ma noqdo
  const str = String(raw), get = (k) => { const x = str.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"')); try { return x ? JSON.parse('"' + x[1] + '"').trim() : ""; } catch (e) { return ""; } };
  if (/^\s*[\[{`]/.test(str) || /"t"\s*:/.test(str)) { const t = get("t"); return t ? { t, s: get("s"), i: 5, c: "" } : null; }
  const line = str.trim().split("\n")[0].replace(/^["“*]+|["”*]+$/g, "").trim();
  return line ? { t: line, s: "", i: 5, c: "" } : null;
}
const AI_ERR = {};
// Kayd bilaash ah: Google Translate (cinwaan oo kaliya; muhiimadda waxaa go'aamiya erayada degdegga ah)
async function gtSomali(text) {
  try {
    const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=so&dt=t&q=" + encodeURIComponent(text.slice(0, 450)));
    const j = await r.json(); const so = (j && j[0] || []).map((x) => x[0]).join("").trim();
    if (!so) { AI_ERR.gt = "madhan"; return null; }
    return { t: so, s: "", i: /\b(rate (hike|cut)|war|attack|crash|plunge|surge|emergency|record|default|hack(ed|ers?)?|exploit|stole|tariffs?|recession|bankrupt|ETF|SEC|ban|all-time high|billion|Fed (raises|cuts|holds)|Powell|CPI|inflation|jobs report)\b/i.test(text) ? 8 : 6, c: "" };
  } catch (e) { AI_ERR.gt = String(e.message || e).slice(0, 100); return null; }
}
// Model kasta xad gooni ah ayuu leeyahay (Free tier): Flash-Lite ~500/maalin, Flash ~20/maalin.
// Qoraalka -> Flash-Lite (badan); tifaftirka -> Flash (tayo sare). Model 429 ah 30 daqiiqo waa la dhaafaa.
const GM_WRITE = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.8-flash"];
const GM_REVIEW = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
async function geminiSomali(text, sys, models) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) { AI_ERR.gemini = "GEMINI_API_KEY Vercel kuma jiro"; return null; }
  const list = [process.env.GEMINI_MODEL].concat(models || GM_WRITE).filter(Boolean).filter((m, i, a) => a.indexOf(m) === i);
  const errs = [];
  let off = []; try { off = (await kv(["MGET"].concat(list.map((m) => "xc:gem:off:" + m)))) || []; } catch (e) {}
  let tries = 0;
  for (const [mi, model] of list.entries()) {
    if (off[mi]) { errs.push(model + ": xad"); continue; }
    if (++tries > 2) break; // Cloudflare: ugu badnaan 2 model hal mar
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
        method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sys || AI_RULES }] }, contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: "application/json" } })
      });
      const j = await r.json();
      if (!r.ok || j.error) {
        const m = r.status + " " + ((j.error && (j.error.status || "")) || "");
        errs.push(model + ": " + m);
        if (r.status === 429) { try { await kv(["SET", "xc:gem:off:" + model, 1, "EX", 1800]); } catch (e) {} }
        if (r.status === 404) { try { await kv(["SET", "xc:gem:off:" + model, 1, "EX", 86400]); } catch (e) {} }
        continue;
      }
      const parts = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
      const o = parseAi(parts && parts.map((x) => x.text || "").join(""));
      if (o) { o.model = model; return o; }
      errs.push(model + ": jawaab madhan");
    } catch (e) { errs.push(model + ": " + String(e.message || e).slice(0, 60)); }
  }
  AI_ERR.gemini = errs.join(" | ").slice(0, 300);
  return null;
}
async function claudeSomali(text, sys) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5", max_tokens: 500, system: sys || AI_RULES, messages: [{ role: "user", content: text }] })
    });
    const j = await r.json();
    return parseAi(j && j.content && j.content[0] && j.content[0].text);
  } catch (e) { return null; }
}
// Natiijo: { t, s, i, c, ai:1 } ama null. Bot-ku wuxuu isticmaalaa AI oo kaliya (Google Translate af-Soomaali xun ayuu qoraa).
// Kayd: xc:tr5 (AI). Khalad -> 10 daqiiqo kadib mar kale. Xad maalinle ah si Gemini bilaashka ahi u filnaado.
const AI_DAILY_MAX = +(process.env.AI_DAILY_MAX || 500);
const FORCE_TR = { on: false }; // tijaabo: iska dhaaf kaydka khaladka
async function translateNews(title, desc, kvf) {
  const key = "xc:tr5:" + hash(title);
  try { const c = await kvf(["GET", key]); if (c && !(c === "-" && FORCE_TR.on)) { if (c === "-") return null; const o = JSON.parse(c); if (o && o.t && !/^\s*[{\[]|"t"\s*:/.test(o.t)) return o; } } catch (e) {}
  const dk = "xc:ai:" + new Date().toISOString().slice(0, 10);
  let used = 0; try { used = +(await kvf(["GET", dk])) || 0; } catch (e) {}
  if (used >= AI_DAILY_MAX) { AI_ERR.cap = "xadka maalinlaha AI (" + AI_DAILY_MAX + ") waa dhammaaday"; return null; }
  try { await kvf(["INCR", dk]); await kvf(["EXPIRE", dk, 172800]); } catch (e) {}
  const src = "Headline: " + title + (desc ? "\nSummary: " + desc.slice(0, 600) : "");
  let o = null;
  if (process.env.AI_PROVIDER === "claude") o = await claudeSomali(src); // ikhtiyaari: Claude marka hore
  if (!o) o = await geminiSomali(src, AI_RULES, GM_WRITE);
  if (!o || !trOk(title, o.t)) o = (await claudeSomali(src)) || o;
  if (o && !trOk(title, o.t)) { AI_ERR.check = TR_WHY + " | " + String(o.t).slice(0, 80); o = null; }
  if (o) o.ai = 1;
  try {
    await kvf(o ? ["SET", key, JSON.stringify(o), "EX", 60 * 60 * 24 * 14] : ["SET", key, "-", "EX", 180]);
    if (o) await kvf(["SET", "xc:tr3:" + hash(title), o.t, "EX", 60 * 60 * 24 * 14]);
  } catch (e) {}
  return o;
}
// Tallaabada 2aad: tifaftire Soomaali ah ayaa hubiya qoraalka ka hor inta aan Telegram la dirin
const AI_REVIEW = [
  "You are a senior Somali copy editor at a news agency (BBC Somali / VOA Somali standard).",
  "You get the English source and a Somali draft as JSON {t,s,i,c}. Check it line by line and correct it:",
  "1) facts: everything must match the source; remove anything not in the source; numbers, $ and % exactly as in the source;",
  "2) meaning: no literal word-by-word translation, no wrong idioms (e.g. 'risk appetite' is NOT 'rabitaanka cuntada'); the reader must understand it at once;",
  "3) Somali grammar, spelling and natural word order; short clear sentences; the headline must be news-website style: 6-10 words, subject first, 'X oo ...' form (e.g. 'Bitcoin oo ka sare maray $60,000'), no questions and no 'Sababta ...';",
  "4) keep names, tickers and terms like ETF, IPO, stablecoin, Bitcoin, AI, Nasdaq, SEC in English; 'FED' for the Federal Reserve.",
  "If the draft is already correct, return it unchanged. Return ONLY the final JSON with the same keys {\"t\",\"s\",\"i\",\"c\"}."
].join("\n");
async function reviewSomali(title, desc, o, kvf) {
  const dk = "xc:ai:" + new Date().toISOString().slice(0, 10);
  let used = 0; try { used = +(await kvf(["GET", dk])) || 0; } catch (e) {}
  if (used >= AI_DAILY_MAX) return null;
  try { await kvf(["INCR", dk]); } catch (e) {}
  const src = "ENGLISH SOURCE:\nHeadline: " + title + (desc ? "\nSummary: " + desc.slice(0, 600) : "") + "\n\nSOMALI DRAFT:\n" + JSON.stringify({ t: o.t, s: o.s, i: o.i, c: o.c });
  let r = null;
  if (process.env.AI_PROVIDER === "claude") r = await claudeSomali(src, AI_REVIEW);
  if (!r) r = await geminiSomali(src, AI_REVIEW, GM_REVIEW);
  if (!r) r = await claudeSomali(src, AI_REVIEW);
  if (!r || !trOk(title, r.t)) { AI_ERR.review = "hubinta labaad ma suurtoobin" + (r ? ": " + TR_WHY : ""); return null; }
  const out = Object.assign({}, o, { t: r.t, s: r.s || o.s, ai: 1, rv: 1 });
  try { await kvf(["SET", "xc:tr5:" + hash(title), JSON.stringify(out), "EX", 60 * 60 * 24 * 14]); await kvf(["SET", "xc:tr3:" + hash(title), out.t, "EX", 60 * 60 * 24 * 14]); } catch (e) {}
  return out;
}
// Shaandheyn bilaash ah (AI la'aan): warka aan lahayn erayo muhiim ah AI looma diro -> Gemini ma dhammaado
const HOT = /\b(rate (hike|cut)|rates?|war|attack|strike|missile|crash|plunge|tumble|soar|surge|record|all-time high|emergency|default|hack(ed|ers?)?|exploit|stole|stolen|breach|tariffs?|sanction|recession|bankrupt|lawsuit|ETF|SEC|CFTC|ban|billion|trillion|Fed|FOMC|Powell|Warsh|CPI|inflation|jobs report|payrolls|unemployment|GDP|Treasury|Trump|Bitcoin|BTC|Ethereum|ETH|Strategy|Saylor|BlackRock|Nvidia|OpenAI|Anthropic|Apple|Microsoft|Tesla|Google|Meta|IPO|stablecoin|liquidat\w*)\b|JUST IN|BREAKING/i;

// ================= X (Twitter) — akoonnada la doortay =================
// Wuxuu shaqeeyaa kaliya marka X_BEARER_TOKEN uu Vercel ku jiro (X API, developer.x.com).
// Kharashka yareynta: daqiiqad kasta HAL akoon ayaa la eegaa (wareeg) -> akoon kasta ~7 daqiiqo kasta.
// Tweet-yada waxaa lagu kaydiyaa KV (xc:xfeed) -> bot-ka iyo bogga wararka (news.js) labaduba way isticmaalaan.
const X_USERS = (process.env.X_ACCOUNTS || "BullTheoryio,Polymarket,TheStreet,Kalshi,WatcherGuru,randgroup,tokenterminal").split(",").map((x) => x.trim().replace(/^@/, "")).filter(Boolean);
async function pollX() {
  const tok = env("X_BEARER_TOKEN"); if (!tok) return [];
  const H = { headers: { Authorization: "Bearer " + tok } };
  let ids = null; try { ids = JSON.parse((await kv(["GET", "xc:xids"])) || "null"); } catch (e) {}
  if (!ids || Object.keys(ids).length !== X_USERS.length) {
    const j = await (await fetch("https://api.x.com/2/users/by?usernames=" + X_USERS.join(","), H)).json();
    ids = {}; (j.data || []).forEach((u) => { ids[u.username] = u.id; });
    await kv(["SET", "xc:xids", JSON.stringify(ids), "EX", 7 * 864e2 * 10]);
  }
  const names = Object.keys(ids); if (!names.length) return [];
  const turn = Number(await kv(["INCR", "xc:xturn"])) || 0, user = names[turn % names.length];
  const since = await kv(["GET", "xc:xsince:" + user]);
  const r = await fetch("https://api.x.com/2/users/" + ids[user] + "/tweets?max_results=5&exclude=retweets,replies&tweet.fields=created_at" + (since ? "&since_id=" + since : ""), H);
  const j = await r.json(); const tw = j.data || [];
  if (tw.length) await kv(["SET", "xc:xsince:" + user, tw[0].id]);
  let feed = []; try { feed = JSON.parse((await kv(["GET", "xc:xfeed"])) || "[]"); } catch (e) {}
  const add = tw.map((t) => ({ title: String(t.text).replace(/https?:\/\/t\.co\/\w+/g, "").replace(/@\w+/g, "").replace(/^\s*(JUST IN|BREAKING|NEW)\s*:\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 280),
    link: "https://x.com/" + user + "/status/" + t.id, date: t.created_at, desc: "", source: "@" + user + " (X)", cat: "top", official: false })).filter((n) => n.title.length > 15);
  feed = add.concat(feed).filter((n) => Date.now() - Date.parse(n.date) < 48 * 3600e3).slice(0, 80);
  await kv(["SET", "xc:xfeed", JSON.stringify(feed), "EX", 3 * 864e2 * 100]);
  return feed;
}
async function loadNews() {
  const cut = Date.now() - NEWS_MAX_AGE_H * 3600e3;
  let xs = []; try { xs = await pollX(); } catch (e) { xs = []; }
  return xs.concat(await fetchNews()).filter((n) => Date.parse(n.date) > cut)
    .sort((a, b) => (b.official - a.official) || (Date.parse(b.date) - Date.parse(a.date))); // rasmiga + kan ugu cusub marka hore
}

const LINE = "━━━━━━━━━━━━━━";
const URGENT = /\b(rate (hike|cut)|hikes?|cuts?|surge|plunge|crash|war|attack|emergency|record|unexpected|more than expected|less than expected|hotter|cooler|tariffs?|default)\b/i;
// Telegram: kaliya wararka crypto iyo saamiyada (NEWS_CATS); soo koobidda toddobaadlaha / ra'yiga / falanqaynta lama diro
const NEWS_CATS = (process.env.NEWS_CATS || "btc,stocks").split(",").map((x) => x.trim()).filter(Boolean);
const SKIP_NEWS = /hodler'?s digest|weekly (recap|roundup|wrap)|round-?up|newsletter|podcast|opinion|op-ed|explained|how to |what is |price (prediction|analysis)|\bAMA\b|sponsored/i;
const MONEY = /\$\s?\d|\b(billion|million|trillion|inflows?|outflows?|price|prices|rall(y|ies)|surge\w*|soar\w*|plunge\w*|jump\w*|tumble\w*|fell|falls?|rose|rises?|gains?|loss(es)?|bought|buys?|sold|sells?|selling|liquidat\w*|market cap|earnings|shares|stocks?|ETFs?|record high|all-time high)\b/i;
async function msgNews(n) {
  if (!n.official && !n.test && !HOT.test(n.title + " " + (n.desc || "").slice(0, 200))) return "skip";
  if (SKIP_NEWS.test(n.title)) return "skip";
  let so = await translateNews(n.title, n.desc, kv);
  if (!so) return null; // Ingiriis / af-Soomaali xun lama diro -> mar kale ayaa la isku dayi doonaa
  if (!n.official && !n.test && so.i < NEWS_MIN_IMP) return "skip";
  if (!NEWS_CATS.includes(so.c || n.cat)) return "skip"; // kaliya crypto + saamiyada
  if (!so.rv) so = (await reviewSomali(n.title, n.desc, so, kv)) || so; // tifaftir ka hor Telegram
  const CAT = { fed: "🏛 FED", macro: "📊 DHAQAALAHA", btc: "₿ CRYPTO", ai: "🤖 AI", stocks: "📈 SAHAMKA", privacy: "🔐 PRIVACY", world: "🌍 ADDUUNKA" };
  const tag = CAT[so.c] || CAT[n.cat] || "📰 WARKA";
  const head = n.official ? "🏛 <b>FEDERAL RESERVE · RASMI</b>" : (so.i >= 9 || URGENT.test(n.title) ? "⚡ <b>WAR DEGDEG AH · " : "<b>") + tag + "</b>";
  const id = hash(n.link), src = n.source || siteName(n.link);
  const page = SITE + "/wararka.html?id=" + id;
  const text = head + "\n\n" +
    "<b>" + esc(so.t.toLocaleUpperCase("so")) + "</b>\n" + (so.s ? "\n" + esc(so.s.slice(0, 600)) + "\n" : "") + "\n" +
    "🗞 " + esc(src) + "\n" +
    '📊 <a href="' + page + '">Xogta Crypto 24/7</a> · <a href="https://t.me/Xogtacrypto24_7">Telegram</a>';
  // Bogga web-ka (wararka.html?id=) wuxuu akhriyaa kaydkan
  const post = { id, title: n.title, title_so: so.t, sum_so: so.s || "", img: n.img || "", link: n.link, source: src, cat: so.c || n.cat || "", imp: so.i, date: new Date(Date.parse(n.date) || Date.now()).toISOString(), official: !!n.official };
  // Sawirka: warka lacagta (kor/hoos) -> cagaar/casaan; warka kale -> sawirka warka asalka, haddii kale logo-ga Xogta
  const money = so.m != null ? so.m : MONEY.test(n.title);
  const img = money ? dirImg(so.d || dirOf(n.title + " " + (n.desc || "").slice(0, 300))) : (n.img || SITE + "/og-image.png");
  return { text, img, page, post, buttons: [{ text: "📖 Ku akhri web-ka", url: page }, { text: "🗞 Isha asalka", url: n.link }] };
}

// ================= Liquidations waaweyn (OKX — API bilaash ah oo server-ka ka shaqeeya) =================
const LIQ_MIN = +(process.env.LIQ_MIN_USD || 1000000);     // amar kasta oo ka weyn -> war
const LIQ_GAP_MIN = 5;
const LIQ_COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "SUI", "HYPE", "ADA", "LINK", "AVAX", "LTC"];
const usd = (v) => v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + Math.round(v / 1e3) + "K" : "$" + Math.round(v);
const px = (p) => "$" + (p >= 100 ? Math.round(p).toLocaleString("en-US") : p >= 1 ? p.toFixed(2) : p.toPrecision(4));
async function okxCt() {
  try { const c = await kv(["GET", "xc:okxct"]); if (c) return JSON.parse(c); } catch (e) {}
  const j = await (await fetch("https://www.okx.com/api/v5/public/instruments?instType=SWAP")).json();
  const m = {}; (j.data || []).forEach((x) => { m[x.instId] = [+x.ctVal, x.ctValCcy === "USD" ? 1 : 0]; });
  if (Object.keys(m).length) await kv(["SET", "xc:okxct", JSON.stringify(m), "EX", 86400]);
  return m;
}
async function liqRows(lastTs) {
  const ct = await okxCt();
  const res = await Promise.all(LIQ_COINS.map((c) => fetch("https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&state=filled&instFamily=" + c + "-USDT")
    .then((r) => r.json()).catch(() => null)));
  const rows = []; let maxTs = lastTs;
  res.forEach((j) => (j && j.data || []).forEach((g) => {
    const k = ct[g.instId]; if (!k) return;
    (g.details || []).forEach((d) => {
      const ts = +d.ts, p = +d.bkPx, sz = +d.sz; if (!ts || !p || !sz) return;
      if (ts > maxTs) maxTs = ts;
      if (ts <= lastTs) return;
      rows.push({ c: g.instId.split("-")[0], long: d.posSide ? d.posSide === "long" : d.side === "sell", p, v: k[1] ? sz * k[0] : sz * k[0] * p, ts });
    });
  }));
  return { rows, maxTs };
}
// Xog daqiiqad-daqiiqad ah (KV, 24 saac) -> wadarta 15 daq / 30 daq / 1 saac / 24 saac
const WINS = [
  { k: "15m", min: 15, name: "15 daqiiqo", lim: +(process.env.LIQ_15M_USD || 8e6), bar: "1m", n: 15 },
  { k: "30m", min: 30, name: "30 daqiiqo", lim: +(process.env.LIQ_30M_USD || 12e6), bar: "1m", n: 30 },
  { k: "1h", min: 60, name: "60 daqiiqo", lim: +(process.env.LIQ_1H_USD || 15e6), bar: "1m", n: 60 },
  { k: "24h", min: 1440, name: "24 saac", lim: +(process.env.LIQ_24H_USD || 1e8), bar: "15m", n: 96 }
];
function addBuckets(hist, rows) {
  const by = {}; hist.forEach((b) => { by[b.m] = b; });
  rows.forEach((r) => {
    const m = Math.floor(r.ts / 60e3) * 60e3, b = by[m] || (by[m] = { m, v: 0, l: 0, t: null });
    b.v += r.v; if (r.long) b.l += r.v;
    if (!b.t || r.v > b.t.v) b.t = { c: r.c, long: r.long, v: Math.round(r.v), p: r.p };
  });
  return Object.values(by).filter((b) => Date.now() - b.m < 1441 * 60e3).sort((x, y) => x.m - y.m)
    .map((b) => ({ m: b.m, v: Math.round(b.v), l: Math.round(b.l), t: b.t }));
}
function winSum(hist, w) {
  const bs = hist.filter((b) => Date.now() - b.m < w.min * 60e3);
  const v = bs.reduce((s, b) => s + b.v, 0), l = bs.reduce((s, b) => s + b.l, 0);
  const top = bs.reduce((m, b) => (b.t && (!m || b.t.v > m.v) ? b.t : m), null);
  return { w, v, l, top, bs };
}
// Sawir casaan ah (sida BREAKING): qiimaha BTC + tiirarka liquidations -> QuickChart PNG
async function liqChart(s) {
  const w = s.w; let c = [];
  // Hyperliquid (Cloudflare wuu u ogol yahay); OKX waa kayd
  try { const st = w.bar === "15m" ? 15 * 60e3 : 60e3, now = Date.now();
    const r = await (await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin: "BTC", interval: w.bar === "15m" ? "15m" : "1m", startTime: now - w.n * st, endTime: now } }) })).json();
    if (Array.isArray(r)) c = r.slice(-w.n).map((k) => [k.t, k.o, k.h, k.l, k.c]); } catch (e) {}
  if (c.length < 5) try { const j = await (await fetch("https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=" + w.bar + "&limit=" + w.n)).json(); c = (j.data || []).slice().reverse(); } catch (e) {}
  if (c.length < 5) return null;
  const step = w.bar === "15m" ? 15 * 60e3 : 60e3, t0 = +c[0][0], bars = c.map(() => 0);
  s.bs.forEach((b) => { const i = Math.floor((b.m - t0) / step); if (i >= 0 && i < bars.length) bars[i] += b.v; });
  const mx = Math.max.apply(null, bars) || 1;
  const cfg = { type: "bar", data: { labels: c.map(() => ""), datasets: [
    { type: "line", data: c.map((x) => +x[4]), borderColor: "#ff2a2a", borderWidth: 6, pointRadius: 0, fill: false, lineTension: 0.1, yAxisID: "p" },
    { type: "bar", data: bars.map((v) => Math.round(v)), backgroundColor: "rgba(255,42,42,0.30)", yAxisID: "v" }] },
    options: { legend: { display: false }, layout: { padding: 28 },
      title: { display: true, text: "LIQUIDATIONS · " + w.name.toUpperCase() + " · " + usd(s.v), fontColor: "#ff6b6b", fontSize: 26 },
      scales: { xAxes: [{ display: false, gridLines: { display: false } }],
        yAxes: [{ id: "p", gridLines: { color: "rgba(255,42,42,0.12)" }, ticks: { display: false } }, { id: "v", display: false, ticks: { min: 0, max: mx * 3 } }] } } };
  return "https://quickchart.io/chart?w=800&h=450&bkg=%23120404&c=" + encodeURIComponent(JSON.stringify(cfg));
}
function liqText(s, test) {
  return (test ? "🧪 <b>TUSAALE</b> (tijaabo)\n\n" : "") + "🚨 <b>DEGDEG:</b> <b>" + usd(s.v) + "</b> oo liquidations crypto ah ayaa la tirtiray <b>" + s.w.name + "</b> gudahood.\n\n" +
    "🔴 Long la xiray: <b>" + usd(s.l) + "</b>\n🟢 Short la xiray: <b>" + usd(s.v - s.l) + "</b>\n" +
    (s.top ? "💥 Amarka ugu weyn: <b>" + s.top.c + " " + (s.top.long ? "LONG" : "SHORT") + " " + usd(s.top.v) + "</b> @ " + px(s.top.p) + "\n" : "") +
    "\n<i>" + (s.l >= s.v / 2 ? "Long-yada ayaa la xiray → qiimaha ayaa hoos u dhacay." : "Short-yada ayaa la xiray → qiimaha ayaa kor u kacay.") + " Isha: Coinalyze (Binance, Bybit, OKX, Hyperliquid)</i>";
}
async function pollLiq(out) {
  const lastTs = Number(await get("liq:ts")) || 0;
  const { rows, maxTs } = await liqRows(lastTs);
  if (maxTs > lastTs) await set("liq:ts", maxTs);
  let hist = []; try { hist = JSON.parse((await get("liq:hist2")) || "[]"); } catch (e) {}
  hist = addBuckets(hist, lastTs ? rows : []);
  await set("liq:hist2", JSON.stringify(hist));
  if (!lastTs) { out.skipped.push("liq (bilow)"); return; }
  const sums = WINS.map((w) => winSum(hist, w));
  out.liq = {}; sums.forEach((x) => { out.liq[x.w.k] = Math.round(x.v); });
  if (Date.now() - (Number(await get("liq:last")) || 0) < LIQ_GAP_MIN * 60e3) return;
  // Muddo kasta: mar kale kaliya marka muddadaas laba jeer ay dhaafto, ama wadartu labanlaabanto
  const cand = [];
  for (const x of sums) {
    if (x.v < x.w.lim) continue;
    const lt = Number(await get("liq:last:" + x.w.k)) || 0, lv = Number(await get("liq:lastv:" + x.w.k)) || 0;
    if (Date.now() - lt >= Math.max(30, x.w.min * 2) * 60e3 || x.v >= lv * 2) cand.push(x);
  }
  if (!cand.length) return;
  const s = cand.sort((a, b) => b.v / b.w.lim - a.v / a.w.lim)[0];
  try {
    await sendPost(liqText(s), dirImg("down") /* liquidations = lacag la tirtiray -> had iyo jeer casaan */, []);
    await set("liq:last", Date.now()); await set("liq:last:" + s.w.k, Date.now()); await set("liq:lastv:" + s.w.k, s.v);
    out.sent.push("liq " + s.w.k + ": " + usd(s.v));
  } catch (e) { out.errors.push("liq: " + e.message); }
}

// ================= Portfolio-yada: marka ay BTC/ETH iibsadaan ama iibiyaan -> war (Telegram + web) =================
const PF_NAME = { strategy: "Strategy (Michael Saylor)", bitmine: "Bitmine (Tom Lee)", usgov: "Dowladda Mareykanka", ibit: "BlackRock IBIT" };
const PF_MIN = { BTC: 1, ETH: 10 };
async function pollPf(out, base) {
  const last = Number(await get("pf:chk")) || 0;
  if (Date.now() - last < 15 * 60e3) return; // 15 daqiiqo mar
  await set("pf:chk", Date.now());
  let j = null; try { j = await (await fetch(base + "/api/member?op=pf")).json(); } catch (e) { return; }
  if (!j || !j.ok || !j.items) return;
  for (const k of Object.keys(j.items)) {
    const it = j.items[k], prev = Number(await get("pfq:" + k));
    await set("pfq:" + k, it.qty);
    if (!prev) { out.skipped.push("pf " + k + " (bilow)"); continue; }
    const d = it.qty - prev;
    if (Math.abs(d) < (PF_MIN[it.coin] || 1)) continue;
    if (!(await claim("pf:" + k + ":" + Math.round(it.qty)))) continue;
    const buy = d > 0, nm = PF_NAME[k] || it.name, icon = it.coin === "BTC" ? "🟠" : "🔷", q = (x) => Math.round(Math.abs(x)).toLocaleString("en-US");
    const title = nm + (buy ? " ayaa iibsatay " : " ayaa iibisay ") + q(d) + " " + it.coin;
    const text = icon + " <b>" + (buy ? "IIB CUSUB" : "IIBIN") + " · " + esc(nm.toUpperCase()) + "</b>\n\n" +
      "<b>" + esc(title) + "</b>" + (it.px ? " (≈" + usd(Math.abs(d) * it.px) + ")" : "") + "\n\n" +
      "💼 Hadda waxay haysaa: <b>" + q(it.qty) + " " + it.coin + "</b>" + (it.px ? " (" + usd(it.qty * it.px) + ")" : "") + "\n" +
      (it.avg ? "📊 Celceliska iibka: <b>" + px(it.avg) + "</b>" + (it.px ? " · " + (it.px >= it.avg ? "🟢 faa'iido " : "🔴 khasaare ") + usd(Math.abs(it.qty * (it.px - it.avg))) : "") + "\n" : "") +
      "\n<i>Isha: warbixinta rasmiga ah (CoinGecko Treasuries)</i>";
    const page = SITE + "/portfolio#pf-" + k;
    try {
      await sendPost(text, dirImg(buy ? "up" : "down"), [{ text: "💼 Portfolio live", url: page }]);
      const item = { id: "pf" + k + Math.round(it.qty), title, title_so: title, sum_so: "Hadda waxay haysaa " + q(it.qty) + " " + it.coin + (it.avg ? ", celceliska iibka " + px(it.avg) : "") + ".",
        link: page, source: "Xogta Crypto · Portfolio", cat: "btc", imp: 8, date: new Date().toISOString(), official: false };
      await kv(["LPUSH", "xc:pfnews", JSON.stringify(item)]); await kv(["LTRIM", "xc:pfnews", 0, 19]);
      out.sent.push("pf: " + title);
    } catch (e) { await kv(["DEL", "xc:sent:pf:" + k + ":" + Math.round(it.qty)]); out.errors.push("pf: " + e.message); }
  }
}


// ================= Hawlaha (Cloudflare Free: hal hawl yar daqiiqaddii · CPU < 10 ms · < 50 codsi) =================
async function taskFed(out, base) {
    const [live, fed] = await Promise.all([
    fetch(base + "/api/live").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(base + "/api/fed").then((r) => (r.ok ? r.json() : null)).catch(() => null)
  ]);

  // Markii ugu horraysay: xasuuso xogta hadda jirta, ha dirin (si xog duug ah loo dirin)
  const first = (await kv(["SET", "xc:init", Date.now(), "NX"])) === "OK";

  const jobs = [];
  // Jadwalka + filashada (Kalshi): cusbooneysii marka xog muhiim ah ay dhow tahay (26 saac), haddii kale 6 saac kasta
  let cal = [], fc = {};
  try { cal = await calEvents(); } catch (e) { out.errors.push("cal: " + e.message); }
  const CAL = require("./_cal.js")._internal, nowT = Date.now();
  try {
    fc = await CAL.load();
    const near = cal.some((e) => nowT > e.t - 26 * 3600e3 && nowT < e.t);
    const age = fc.updated ? nowT - Date.parse(fc.updated) : Infinity;
    if (age > (near ? 15 * 60e3 : 6 * 3600e3)) fc = await CAL.refresh();
  } catch (e) { out.errors.push("kalshi: " + e.message); }
  // FOMC: xafid filashada suuqa ka hor go'aanka (kadib suuqa Kalshi wuu xirmaa)
  const nextFomc = cal.find((e) => e.code === "fomc" && e.t > nowT && e.t - nowT < 3 * 864e5);
  const top = live && live.odds && live.odds.markets && live.odds.markets[0];
  if (nextFomc && top && top.kind) await kv(["SET", "xc:fcfomc:" + nextFomc.period, JSON.stringify({ kind: top.kind, label: oddsLabel(top), p: top.p }), "EX", 10 * 864e5]);
  // Hordhac: 30–75 daqiiqo ka hor (filashada + kii hore)
  for (const e of cal) { const d = e.t - nowT; if (d > 30 * 60e3 && d < 75 * 60e3) jobs.push(["pre:" + e.code + ":" + e.period, () => msgPre(e, fc, live, fed)]); }
  // Natiijo duug ah lama diro: kaliya 2 saac gudahood kadib daabacaadda
  const fresh = (code, per) => cal.some((e) => e.code === code && e.period === per && nowT >= e.t - 5 * 60e3 && nowT - e.t < 2 * 3600e3);
  // BLS (rasmi, degdeg) — marka hore
  if (blsWindow()) {
    try {
      const b = await fetchBls();
      let prev = null; try { prev = JSON.parse((await kv(["GET", "xc:bls"])) || "null"); } catch (e) {}
      await kv(["SET", "xc:bls", JSON.stringify(b), "EX", 60 * 60 * 24 * 40]);
      // Kaliya marka bil cusub hadda soo baxdo (xog duug ah lama diro)
      if (prev && b.cpi && b.cpi.value != null && (!prev.cpi || prev.cpi.month !== b.cpi.month)) jobs.push(["cpi:" + b.cpi.month, () => msgCpiBls(b.cpi, b.core, fcGet(fc, "cpi", b.cpi.month))]);
      if (prev && b.nfp && b.nfp.value != null && (!prev.nfp || prev.nfp.month !== b.nfp.month)) jobs.push(["nfp:" + b.nfp.month, () => msgNfpBls(b.nfp, b.un, fcGet(fc, "nfp", b.nfp.month), fcGet(fc, "un", b.nfp.month))]);
      if (!prev) out.skipped.push("bls (bilow)");
      out.bls = { cpi: b.cpi && b.cpi.month, nfp: b.nfp && b.nfp.month };
    } catch (e) { out.errors.push(String(e.message || e)); }
  }
  if (live && live.fomc && live.fomc.action && Date.now() - Date.parse(live.fomc.date) < 3 * 864e5) {
    const fd = live.fomc.date.slice(0, 10);
    let exp = null; try { exp = JSON.parse((await kv(["GET", "xc:fcfomc:" + fd])) || "null"); } catch (e) {}
    jobs.push(["fomc:" + fd, () => msgFomc(live.fomc, exp)]);
  }
  if (fed && fed.latest) {
    const L = fed.latest;
    // FRED (kayd haddii BLS la waayo): kaliya haddii ay dhowaan soo baxday (xog saacado daahday lama diro)
    if (L.cpi && fresh("cpi", L.cpi.month)) jobs.push(["cpi:" + L.cpi.month, () => msgCpi(L.cpi, L.core, fcGet(fc, "cpi", L.cpi.month))]);
    if (L.nfp && fresh("nfp", L.nfp.month)) jobs.push(["nfp:" + L.nfp.month, () => msgNfp(L.nfp, L.un, fcGet(fc, "nfp", L.nfp.month))]);
  }
  for (const [key, build] of jobs) {
    if (!(await claim(key))) { out.skipped.push(key); continue; }
    if (first) { out.skipped.push(key + " (bilow)"); continue; }
    try { const m = build(); if (!m) { out.skipped.push(key); continue; } await send(m); out.sent.push(key); }
    catch (e) { await kv(["DEL", "xc:sent:" + key]); out.errors.push(key + ": " + e.message); }
  }

  // Filashada: kaliya marka fursadda kor u qaadistu 15% ama ka badan isbeddesho
  if (live && live.odds && live.odds.markets && live.odds.markets.length) {
    const o = live.odds;
    const hike = o.markets.filter((m) => m.kind === "hike").reduce((s, m) => s + m.p, 0);
    const lastEvent = await get("odds:event");
    const last = Number(await get("odds:hike"));
    if (lastEvent !== o.event || isNaN(last)) {
      await set("odds:event", o.event); await set("odds:hike", hike); out.skipped.push("odds (bilow)");
    } else if (Math.abs(hike - last) >= ODDS_STEP) {
      await set("odds:hike", hike);
      if (!first) { try { await send(msgOdds(o, hike, last)); out.sent.push("odds"); } catch (e) { await set("odds:hike", last); out.errors.push("odds: " + e.message); } }
    }
  }
  // FRED (Cloudflare): hal taxane halkan + hawsha ?task=fred (2) -> bogga FED wuxuu buuxsamaa ~2–3 saac gudahood
  if (process.env.CF_CRON) { try { out.fred = await require("./fed.js").refreshFred(1); } catch (e) { out.errors.push("fred: " + e.message); } }
}
async function taskNewsLegacy(out) {
    // Wararka: hal war mar kasta, ugu yaraan 5 daqiiqo u dhexeeya
  const news = await loadNews();
  const newsFirst = (await kv(["SET", "xc:news:init2", Date.now(), "NX"])) === "OK";
  if (newsFirst) {
    for (const n of news) await kv(["SET", "xc:sent:news:" + hash(n.link), 1, "EX", 60 * 60 * 72]);
    out.skipped.push("news x" + news.length + " (bilow)");
  } else {
    const last = Number(await get("news:last")) || 0;
    if (Date.now() - last >= NEWS_GAP_MIN * 60e3) {
      let tries = 0;
      for (const n of news) {
        const key = "xc:sent:news:" + hash(n.link);
        if (await kv(["GET", key])) continue;
        let text = null;
        try { text = await msgNews(n); } catch (e) { text = null; }
        if (!text) { out.skipped.push("news (turjumaad sug): " + n.title.slice(0, 50)); if (++tries >= 4) break; continue; }
        if (text === "skip") { await kv(["SET", key, "low", "EX", 60 * 60 * 72]); out.skipped.push("news (muhiim ma aha): " + n.title.slice(0, 50)); if (++tries >= 4) break; continue; }
        if ((await kv(["SET", key, Date.now(), "NX", "EX", 60 * 60 * 72])) !== "OK") continue;
        try {
          await kv(["SET", "xc:post:" + text.post.id, JSON.stringify(text.post), "EX", 60 * 60 * 24 * 60]);
          await sendPost(text.text, text.img, text.buttons); await set("news:last", Date.now()); out.sent.push("news: " + n.title.slice(0, 60));
        }
        catch (e) { await kv(["DEL", key]); out.errors.push("news: " + e.message); }
        break; // hal war oo kaliya daqiiqaddan
      }
    } else out.skipped.push("news (sug)");
  }

}
// --- Wararka (Cloudflare): ilaha waxaa la akhriyaa qayb-qayb -> KV; dirista waa hawl gooni ah ---
const SRCS = FEEDS.map((f, i) => Object.assign({ i }, f)).concat(FED_RSS.map((u, j) => ({ i: FEEDS.length + j, url: u, official: true })));
function parseSrc(f, text) {
  const list = [];
  (f.tg ? parseTg(text, f.tg) : parseRss(text)).forEach((n) => {
    if (f.official) { if (!SKIP_FED.test(n.title)) list.push({ title: n.title, link: n.link, date: n.date, desc: (n.desc || "").slice(0, 400), source: "Federal Reserve", cat: "fed", official: true }); return; }
    const link = realLink(n.link); if (/news\.google\.com/.test(link)) return;
    if (!f.cat && f.src && !FED_WORDS.test(n.title)) return;
    list.push({ title: n.title.replace(/ - [^-]{2,40}$/, ""), link, date: n.date, desc: (n.desc || "").slice(0, 400), img: n.img || "", source: f.src || n.source || siteName(link), cat: f.cat || "fed", official: false });
  });
  return list.filter((n) => n.title && n.link && !isNaN(Date.parse(n.date)) && Date.now() - Date.parse(n.date) < 36 * 3600e3)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 20);
}
async function taskFeeds(out, per) {
  const plain = SRCS.filter((x) => !x.official), ptr = (+(await kv(["INCRBY", "xc:feedptr", per])) || per) - per;
  const pick = SRCS.filter((x) => x.official).concat(Array.from({ length: per }, (_, j) => plain[(ptr + j) % plain.length]));
  const ua = { headers: { "User-Agent": "Mozilla/5.0 (compatible; XogtaCrypto/1.0)" } };
  const texts = await Promise.all(pick.map((f) => fetch(f.url, ua).then((r) => (r.ok ? r.text() : "")).catch(() => "")));
  const cmds = [];
  pick.forEach((f, i) => { if (texts[i]) { const l = parseSrc(f, texts[i]); cmds.push(["SET", "xc:feed:" + f.i, JSON.stringify(l), "EX", 3 * 86400]); out.skipped.push("feed " + (f.src || "Fed") + ": " + l.length); } });
  await kvp(cmds);
}
async function loadFeedsKV() {
  const r = await kvp(SRCS.map((f) => ["GET", "xc:feed:" + f.i]));
  let list = []; r.forEach((v) => { try { list = list.concat(JSON.parse(v || "[]")); } catch (e) {} });
  const seen = new Set();
  return list.filter((n) => { const k = n.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; });
}
async function taskSend(out) {
  const cut = Date.now() - NEWS_MAX_AGE_H * 3600e3;
  const news = (await loadFeedsKV()).filter((n) => Date.parse(n.date) > cut).sort((a, b) => (b.official - a.official) || (Date.parse(b.date) - Date.parse(a.date)));
  if (!news.length) { out.skipped.push("news (madhan)"); return; }
  if ((await kv(["SET", "xc:news:init3", Date.now(), "NX"])) === "OK") {
    await kvp(news.map((n) => ["SET", "xc:sent:news:" + hash(n.link), 1, "EX", 60 * 60 * 72])); out.skipped.push("news x" + news.length + " (bilow)"); return;
  }
  const top = news.slice(0, 40), st = await kvp(top.map((n) => ["GET", "xc:sent:news:" + hash(n.link)]).concat([["GET", "xc:news:last"]]));
  if (Date.now() - (+st[top.length] || 0) < NEWS_GAP_MIN * 60e3) { out.skipped.push("news (sug)"); return; }
  const low = []; let tries = 0;
  for (let i = 0; i < top.length; i++) {
    if (st[i]) continue;
    const n = top[i], key = "xc:sent:news:" + hash(n.link);
    if (!n.official && !HOT.test(n.title + " " + (n.desc || "").slice(0, 200))) { low.push(["SET", key, "low", "EX", 60 * 60 * 72]); continue; }
    let text = null; try { text = await msgNews(n); } catch (e) { text = null; }
    if (!text) { out.skipped.push("news (turjumaad sug): " + n.title.slice(0, 50)); break; }
    if (text === "skip") { low.push(["SET", key, "low", "EX", 60 * 60 * 72]); out.skipped.push("news (muhiim ma aha): " + n.title.slice(0, 50)); if (++tries >= 2) break; continue; }
    if ((await kv(["SET", key, Date.now(), "NX", "EX", 60 * 60 * 72])) !== "OK") continue;
    try {
      await kv(["SET", "xc:post:" + text.post.id, JSON.stringify(text.post), "EX", 60 * 60 * 24 * 60]);
      await sendPost(text.text, text.img, text.buttons); await set("news:last", Date.now()); out.sent.push("news: " + n.title.slice(0, 60));
    } catch (e) { await kv(["DEL", key]); out.errors.push("news: " + e.message); }
    break;
  }
  if (low.length) await kvp(low);
}
// --- Liquidations Telegram: xogta Coinalyze (4 suuq) ee KV ku jirta (codsi dibadeed ma jiro) ---
async function taskLiqAlert(out) {
  let c = null; try { c = JSON.parse((await kv(["GET", "xc:liqs"])) || "null"); } catch (e) {}
  if (!c || !c.m || Date.now() - c.at > 20 * 60e3) { out.skipped.push("liq (xog ma jirto)"); return; }
  const hist = c.m.map(([k, l, sh]) => ({ m: k * 60e3, v: l + sh, l, t: null })), sums = WINS.map((w) => winSum(hist, w));
  out.liq = {}; sums.forEach((x) => { out.liq[x.w.k] = Math.round(x.v); });
  const ks = ["liq:last"].concat(...WINS.map((w) => ["liq:last:" + w.k, "liq:lastv:" + w.k])), vals = await kvp(ks.map((k) => ["GET", "xc:" + k])), V = {};
  ks.forEach((k, i) => { V[k] = +vals[i] || 0; });
  if (Date.now() - V["liq:last"] < LIQ_GAP_MIN * 60e3) return;
  const cand = sums.filter((x) => x.v >= x.w.lim && (Date.now() - V["liq:last:" + x.w.k] >= Math.max(30, x.w.min * 2) * 60e3 || x.v >= V["liq:lastv:" + x.w.k] * 2));
  if (!cand.length) return;
  const s = cand.sort((a, b) => b.v / b.w.lim - a.v / a.w.lim)[0];
  try {
    await sendPost(liqText(s), dirImg("down") /* liquidations = lacag la tirtiray -> had iyo jeer casaan */, []);
    await kvp([["SET", "xc:liq:last", Date.now()], ["SET", "xc:liq:last:" + s.w.k, Date.now()], ["SET", "xc:liq:lastv:" + s.w.k, s.v]]);
    out.sent.push("liq " + s.w.k + ": " + usd(s.v));
  } catch (e) { out.errors.push("liq: " + e.message); }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const out = { sent: [], skipped: [], errors: [] };
  try {
    const secret = env("CRON_SECRET");
    if (secret && (req.query || {}).key !== secret) return res.status(401).json({ error: "key" });
    if (!env("TELEGRAM_BOT_TOKEN") || !env("TELEGRAM_CHAT_ID")) return res.status(200).json({ error: "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID lama helin" });

    // Tijaabo: /api/notify?test=liq ama ?test=news -> hal fariin TUSAALE ah (xog dhab ah), 5 daqiiqo mar
    const test = String((req.query || {}).test || "");
    if (test === "liq" || test === "news") {
      if ((await kv(["SET", "xc:test", Date.now(), "NX", "EX", 300])) !== "OK") return res.status(200).json({ test, error: "sug 5 daqiiqo" });
      const T = "🧪 <b>TUSAALE</b> (tijaabo)\n\n";
      if (test === "liq") {
        // Muddada: ?w=15m | 30m | 1h | 24h (default 1h). 24h waxay u baahan tahay xogta la ururiyay.
        const w = WINS.find((x) => x.k === String(req.query.w || "1h")) || WINS[2];
        // Xogta Coinalyze (4 suuq) ee KV ku jirta
        let c = null; try { c = JSON.parse((await kv(["GET", "xc:liqs"])) || "null"); } catch (e) {}
        const hist = c && c.m ? c.m.map(([k, l, sh]) => ({ m: k * 60e3, v: l + sh, l, t: null })) : [];
        const s = winSum(hist, w);
        if (!s.v) return res.status(200).json({ test, error: "xog ma jirto" });
        const img = dirImg("down") /* liquidations = lacag la tirtiray -> had iyo jeer casaan */;
        await sendPost(liqText(s, true), img, []);
        return res.status(200).json({ test, w: w.k, total: Math.round(s.v), img: !!img });
      }
      const all = (await (process.env.CF_CRON ? loadFeedsKV() : loadNews())).filter((n) => HOT.test(n.title)); let tries = 0; FORCE_TR.on = true;
      for (const n of all) {
        const m = await msgNews(Object.assign({}, n, { test: true })).catch(() => null);
        if (m && m !== "skip") {
          await kv(["SET", "xc:post:" + m.post.id, JSON.stringify(m.post), "EX", 60 * 60 * 24 * 60]);
          await sendPost(T + m.text, m.img, m.buttons);
          return res.status(200).json({ test, sent: n.title, img: m.img || "og-image" });
        }
        if (++tries >= 5) break;
      }
      return res.status(200).json({ test, error: "turjumaad lama helin", ai: AI_ERR });
    }

    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const base = "https://" + host;
    // Cloudflare cron: ?task=feeds|send|fed|liq|liqa|pf (hal hawl). Task la'aan: wax walba (Vercel)
    const task = String((req.query || {}).task || "");
    const run = async (name, fn) => { try { await fn(); } catch (e) { out.errors.push(name + ": " + String(e.message || e)); } };
    if (task) {
      out.task = task;
      if (task === "feeds") await run("feeds", () => taskFeeds(out, 3));
      else if (task === "send") await run("send", () => taskSend(out));
      else if (task === "fed") await run("fed", () => taskFed(out, base));
      else if (task === "liq") await run("liq", () => fetch(base + "/api/member?op=liq&cron=1").then((r) => r.json()).then((j) => { out.liq = j && (j.ok ? "ok" : j.error); }));
      else if (task === "liqa") await run("liqa", () => taskLiqAlert(out));
      else if (task === "alts") await run("alts", () => fetch(base + "/api/alts?cron=1").then((r) => r.json()).then((j) => { out.alts = j && (j.error ? j.error + " " + (j.detail || "") : j.have); }));
      else if (task === "fred") await run("fred", async () => { out.fred = await require("./fed.js").refreshFred(2); });
      else if (task === "pf") { await run("pf", () => pollPf(out, base)); await run("liqh", () => fetch(base + "/api/member?op=liqh&cron=1").then((r) => r.json()).then((j) => { out.liqh = j && j.did; })); }
    } else {
      await run("fed", () => taskFed(out, base));
      await run("news", () => taskNewsLegacy(out));
      await run("pf", () => pollPf(out, base));
      await run("liq", () => pollLiq(out));
    }

    if (Object.keys(AI_ERR).length) out.ai = AI_ERR;
    return res.status(200).json(out);
  } catch (e) {
    out.errors.push(String(e.message || e));
    return res.status(200).json(out);
  }
};
module.exports._internal = { loadFeedsKV, translateNews, reviewSomali, HOT, pollPf, pickImg, parseTg, pollLiq, msgFomc, msgCpi, msgNfp, msgOdds, parseRss, msgNews, trOk, realLink, fetchBls, msgCpiBls, msgNfpBls, blsWindow, parseAi, msgPre, calEvents, vsLine };
