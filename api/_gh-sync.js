/* =========================================================
   GitHub Actions (bilaash) — xogta FRED oo Cloudflare ku xannibay (HTTP 520)
   GitHub ayaa FRED si caadi ah u gaara (key la'aan, sidii Vercel), natiijadana Upstash (KV) ayuu ku qoraa:
     - xc:fred:<taxane>   -> /api/fed (FED charts, CPI, shaqo, bonds)
     - xc:snap:macro      -> /api/macro
     - xc:snap:liquidity  -> /api/liquidity
     - xc:snap:btc        -> /api/btc
   Cloudflare wuxuu kaliya akhriyaa KV (CPU yar). Waxaa wada: .github/workflows/fred-sync.yml (3 saac kasta)
   ========================================================= */
const KVU = process.env.KV_REST_API_URL, KVT = process.env.KV_REST_API_TOKEN;
if (!KVU || !KVT) { console.error("KV_REST_API_URL / KV_REST_API_TOKEN ma jiraan (GitHub Secrets)"); process.exit(1); }

async function kv(cmd) {
  const r = await fetch(KVU.replace(/\/$/, ""), { method: "POST", headers: { Authorization: "Bearer " + KVT, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
}
function call(handler, query) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: String(b || "") }); } };
    Promise.resolve(handler({ method: "GET", url: "/", query: query || {}, headers: {} }, res)).catch((e) => resolve({ status: 500, body: String(e && e.message) }));
  });
}
const ok = (name, j) => (name === "macro" ? j.walcl && j.walcl.length > 0 : name === "liquidity" ? j.net && j.net.length > 0 : j.weeks && j.weeks.length > 0);

(async () => {
  let bad = 0;
  // 1) FED: dhammaan taxanayaasha (17) -> xc:fred:*
  try { console.log("fred:", (await require("./fed.js").refreshFred(50)).join(", ") || "(dhammaan waa cusub yihiin)"); }
  catch (e) { bad++; console.error("fred ✗", e.message); }
  // 2) Snapshots
  for (const [name, h, q] of [["macro", require("./macro.js"), {}], ["liquidity", require("./_liquidity.js"), {}], ["btc", require("./btc.js"), {}]]) {
    const r = await call(h, q);
    let j = null; try { j = JSON.parse(r.body); } catch (e) {}
    if (r.status === 200 && j && ok(name, j)) { await kv(["SET", "xc:snap:" + name, r.body, "EX", 7 * 86400]); console.log(name + ": ✓", (j.errors || []).join("; ")); }
    else { bad++; console.error(name + ": ✗ HTTP " + r.status, r.body.slice(0, 200)); }
  }
  process.exit(bad > 3 ? 1 : 0);
})();
