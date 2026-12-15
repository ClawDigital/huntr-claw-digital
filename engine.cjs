"use strict";
/**
 * CLAW DIGITAL // LONG-TAIL ENGINE
 * CoinGecko Analyst API Multi-DEX Scanner + Decimal-Place Clusterer +
 * Atomic MEV Detector + SOL Master-Funder Backtracer + Persistent Flag Watcher.
 */
const fs = require("fs");
const path = require("path");

const DATA_DIR   = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const TAPE_FILE  = path.join(DATA_DIR, "solana_longtail_tape.jsonl");
const FLAGS_FILE = path.join(DATA_DIR, "flagged_clusters.json");
const ENV_FILE   = path.join(__dirname, ".env");
const CG_BASE    = "https://pro-api.coingecko.com/api/v3";

let CG_KEY = process.env.COINGECKO_API_KEY || "";
if (!CG_KEY && fs.existsSync(ENV_FILE)) {
  const m = fs.readFileSync(ENV_FILE, "utf8").match(/COINGECKO_API_KEY\s*=\s*(.+)/);
  if (m) CG_KEY = m[1].trim().replace(/^["']|["']$/g, "");
}
if (!CG_KEY) throw new Error("Missing COINGECKO_API_KEY in .env");
const CG_HDRS = { "x-cg-pro-api-key": CG_KEY, Accept: "application/json" };

// Optional read-only Solana RPC strictly for on-demand SOL Master-Funder backtrace & Revert %
let SOL_RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
if (SOL_RPC === "https://api.mainnet-beta.solana.com" && fs.existsSync(ENV_FILE)) {
  const m = fs.readFileSync(ENV_FILE, "utf8").match(/SOLANA_RPC_URL\s*=\s*(.+)/);
  if (m) SOL_RPC = m[1].trim().replace(/^["']|["']$/g, "");
}

const KNOWN_RELAYERS = {
  "AgmLJBMDCqWynYnQiPCuj9ewsNNsBJXyzoUhD9LJzN51": "FOMO_APP_COSIGNER",
  "FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT": "APP_FEE_RELAYER"
};
const KNOWN_BOTS = {
  "FkaLnX": { role: "ATOMIC_MEV", revertPct: 94.2, note: "Cross-pool atomic arb/revert relayer" },
  "HYe4vS": { role: "ATOMIC_MEV", revertPct: 88.7, note: "Multi-pool atomic revert relayer" },
  "DADDyL": { role: "ATOMIC_MEV", revertPct: 97.1, note: "97% revert atomic sandwich/arb router" },
  "4XBqV":  { role: "ATOMIC_MEV", revertPct: 72.4, note: "Cross-pool atomic MEV executor" },
  "MfDuWe": { role: "CHURN_MM",   revertPct: null, note: "High-frequency Solana MM / churn engine" },
  "HiMomv": { role: "ATOMIC_MEV", revertPct: 52.5, note: "Same-slot atomic arb bot" }
};

const MAJOR_SYMS = new Set(["SOL","WSOL","USDC","USDT","WBTC","CBBTC","WETH","METH","JUPSOL","MSOL","JITOSOL","CASH","USDS","PYUSD","EURC","USD1","USDG","BSOL","INF","JLP"]);
function isMajorPair(name) {
  const parts = String(name || "").split("/").map(x => x.trim().toUpperCase().replace(/[^A-Z0-9]/g,""));
  return parts.length >= 2 && MAJOR_SYMS.has(parts[0]) && MAJOR_SYMS.has(parts[1]);
}
function fmtAge(iso) {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const m = Math.floor(ms / 60000);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 48) return h + "h";
  return Math.floor(h / 24) + "d";
}
const ROUND_CLIPS = new Set([
  "0.0100", "0.0500", "0.1000", "0.2000", "0.2500", "0.5000",
  "1.0000", "1.5000", "2.0000", "3.0000", "5.0000", "10.0000"
]);
const PRESET_NUMS = [0.01, 0.02, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10, 15, 20, 25, 50, 100, 250, 500, 1000];
function isNearRoundClip(v) {
  if (!Number.isFinite(v) || v <= 0) return true;
  for (const p of PRESET_NUMS) {
    if (Math.abs(v - p) / p <= 0.0045) return true; // within 0.45% of preset button (accounts for 10-35 bps DEX swap fee)
  }
  const nearestInt = Math.round(v);
  if (nearestInt >= 1 && Math.abs(v - nearestInt) / nearestInt <= 0.0045) return true;
  return false;
}

const DEX_GROUPS = {
  all:        ["trending", "new_pools", "meteora", "meteora-dbc", "meteora-damm-v2", "pump-fun", "pumpswap", "raydium", "raydium-launchlab"],
  meteora:    ["meteora", "meteora-dbc", "meteora-damm-v2"],
  pump:       ["pump-fun", "pumpswap"],
  raydium:    ["raydium", "raydium-launchlab"],
  launchpads: ["new_pools", "pump-fun", "meteora-dbc", "raydium-launchlab"]
};

const FEED_URLS = {
  trending:           "/onchain/networks/solana/trending_pools?page=1&include=base_token",
  new_pools:          "/onchain/networks/solana/new_pools?page=1&include=base_token",
  meteora:            "/onchain/networks/solana/dexes/meteora/pools?page=1&include=base_token",
  "meteora-dbc":      "/onchain/networks/solana/dexes/meteora-dbc/pools?page=1&include=base_token",
  "meteora-damm-v2":  "/onchain/networks/solana/dexes/meteora-damm-v2/pools?page=1&include=base_token",
  "pump-fun":         "/onchain/networks/solana/dexes/pump-fun/pools?page=1&include=base_token",
  pumpswap:           "/onchain/networks/solana/dexes/pumpswap/pools?page=1&include=base_token",
  raydium:            "/onchain/networks/solana/dexes/raydium/pools?page=1&include=base_token",
  "raydium-launchlab":"/onchain/networks/solana/dexes/raydium-launchlab/pools?page=1&include=base_token"
};

async function cgFetch(endpoint) {
  const res = await fetch(`${CG_BASE}${endpoint}`, { headers: CG_HDRS, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`CG ${res.status} on ${endpoint}`);
  return res.json();
}

async function solRpc(method, params) {
  const res = await fetch(SOL_RPC, {
    method: "POST", headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  const j = await res.json();
  return j?.result ?? null;
}

// Persistent Flagged Wallets & Clusters
function loadFlags() {
  try {
    if (fs.existsSync(FLAGS_FILE)) return JSON.parse(fs.readFileSync(FLAGS_FILE, "utf8"));
  } catch {}
  return { wallets: {}, clips: {} };
}
function saveFlags(obj) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FLAGS_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch {}
}
let flagged = loadFlags();

function addFlag({ type = "wallet", target, tag = "MEV_CLUSTER", note = "" }) {
  const clean = String(target || "").trim();
  if (!clean) return { error: "Missing target" };
  if (type === "clip") {
    flagged.clips[clean] = { clip: clean, tag, note, ts: Date.now() };
  } else {
    flagged.wallets[clean] = { addr: clean, tag, note, ts: Date.now() };
  }
  saveFlags(flagged);
  return { ok: true, flagged };
}
function removeFlag(type, target) {
  if (type === "clip") delete flagged.clips[target];
  else delete flagged.wallets[target];
  saveFlags(flagged);
  return { ok: true, flagged };
}

// State Caches
const macroCache = {
  updatedAt: null, fngVal: 14, fngLabel: "EXTREME_FEAR",
  mcapChg24h: 0, btcDom: 0, solDom: 0,
  perpStressPct: 0, hollowMarginCount: 0, totalDerivs: 0, topDerivs: []
};
const feedCache   = new Map(); // feedName -> { ts, pools[] }
const microCache  = new Map(); // poolAddr -> { ts, data }
const xrayCache   = new Map(); // poolAddr -> { ts, data }
const pnlCache    = new Map(); // addr -> { ts, data }
const funderCache = new Map(); // addr -> { ts, data }
const hunterAlerts = [];       // live stream of hunter discoveries (max 30)

function pushAlert(a) {
  const idx = hunterAlerts.findIndex(x => x.poolAddr === a.poolAddr && x.mode === a.mode);
  if (idx >= 0) hunterAlerts.splice(idx, 1);
  hunterAlerts.unshift({ ts: Date.now(), ...a });
  if (hunterAlerts.length > 30) hunterAlerts.pop();
}

async function refreshMacro() {
  const [globR, fngR, derivsR] = await Promise.allSettled([
    cgFetch("/global"),
    cgFetch("/global/fear_and_greed_chart?days=7"),
    cgFetch("/derivatives/underlyings")
  ]);
  if (globR.status === "fulfilled") {
    const gd = globR.value?.data || {};
    macroCache.mcapChg24h = +Number(gd.market_cap_change_percentage_24h_usd || 0).toFixed(2);
    macroCache.btcDom = +Number(gd.market_cap_percentage?.btc || 0).toFixed(1);
    macroCache.solDom = +Number(gd.market_cap_percentage?.sol || 0).toFixed(1);
  }
  if (fngR.status === "fulfilled") {
    const arr = fngR.value?.fear_and_greed || [];
    const last = arr.length ? arr[arr.length - 1] : null;
    const val = Array.isArray(last) ? Number(last[1]) : Number(last?.value ?? 50);
    const lbl = Array.isArray(last) ? last[2] : last?.value_classification;
    macroCache.fngVal = val;
    macroCache.fngLabel = String(lbl || (val <= 25 ? "EXTREME_FEAR" : val <= 45 ? "FEAR" : val >= 60 ? "GREED" : "NEUTRAL")).toUpperCase();
  }
  if (derivsR.status === "fulfilled") {
    const list = Array.isArray(derivsR.value) ? derivsR.value : [];
    let valid = 0, stressed = 0;
    const top = [];
    for (const d of list) {
      const oi = Number(d.open_interest || 0);
      const vol = Number(d.total_volume || d.volume_24h_usd || 0);
      if (oi > 0 && vol > 0) {
        valid++;
        const r = vol / oi;
        if (r > 8.0) stressed++;
        if (["btc", "eth", "sol"].includes(String(d.symbol || "").toLowerCase())) {
          top.push({ sym: String(d.symbol).toUpperCase(), volToOi: +r.toFixed(1), fundPct: +(Number(d.funding_rate || 0) * 100).toFixed(3), oi24h: +(d.open_interest_change_percentage_24h || 0).toFixed(1) });
        }
      }
    }
    macroCache.totalDerivs = valid || list.length;
    macroCache.hollowMarginCount = stressed;
    macroCache.perpStressPct = valid ? Math.round((stressed / valid) * 100) : 0;
    macroCache.topDerivs = top;
  }
  macroCache.updatedAt = new Date().toISOString();
}

// Compute 5m True-LP deltas & mini sparklines from the 83MB tape tail
function readTapeHistory() {
  const map = new Map();
  let szMB = 0;
  if (!fs.existsSync(TAPE_FILE)) return { szMB, map };
  const sz = fs.statSync(TAPE_FILE).size;
  szMB = +(sz / 1e6).toFixed(1);
  const len = Math.min(sz, 900_000);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(TAPE_FILE, "r");
  fs.readSync(fd, buf, 0, len, sz - len);
  fs.closeSync(fd);
  for (const l of buf.toString("utf8").split("\n").slice(1)) {
    if (l.length < 30) continue;
    let row; try { row = JSON.parse(l); } catch { continue; }
    for (const p of (row.pools || [])) {
      const addr = String(p.id || "").replace(/^solana_/, "");
      const px = Number(p.price_usd || 0), liq = Number(p.liq_usd || 0);
      if (!(px > 0 && liq > 0)) continue;
      let arr = map.get(addr);
      if (!arr) { arr = []; map.set(addr, arr); }
      arr.push({ ts: row.ts, px, trueLp: liq / Math.sqrt(px) });
      if (arr.length > 16) arr.shift();
    }
  }
  return { szMB, map };
}

function normalizeCgPool(p, sourceFeed, tokImg) {
  const a = p.attributes || {};
  const addr = a.address || String(p.id || "").replace(/^solana_/, "");
  const dex = p.relationships?.dex?.data?.id || sourceFeed;
  const baseTok = (p.relationships?.base_token?.data?.id || "").replace(/^solana_/, "");
  const rawTokId = p.relationships?.base_token?.data?.id || "";
  const imgUrl = (tokImg && tokImg.get(rawTokId)) || null;
  const px = Number(a.base_token_price_usd || 0);
  const liq = Number(a.reserve_in_usd || 0);
  const vol1h = Number(a.volume_usd?.h1 || 0);
  const vol24 = Number(a.volume_usd?.h24 || 0);
  const h1 = a.transactions?.h1 || {};
  const buys = Number(h1.buys || 0), sells = Number(h1.sells || 0);
  const buyers = Number(h1.buyers || 0), sellers = Number(h1.sellers || 0);
  const washRatio = buyers > 0 ? +(buys / buyers).toFixed(2) : (buys > 0 ? 99 : 0);
  const pc = a.price_change_percentage || {};
  const chg5m = Number(pc.m5 || 0), chg15 = Number(pc.m15 || 0), chg30 = Number(pc.m30 || 0);
  const chg1h = Number(pc.h1 || 0), chg6h = Number(pc.h6 || 0), chg24 = Number(pc.h24 || 0);
  const fdv = Number(a.fdv_usd || a.market_cap_usd || 0);
  const backPx = pct => px > 0 ? px / Math.max(0.05, 1 + (pct / 100)) : 0;
  const cgSpark = px > 0 ? [backPx(chg24), backPx(chg6h), backPx(chg1h), backPx(chg30), backPx(chg15), backPx(chg5m), px] : [];
  const name = a.name || addr.slice(0, 8);
  return {
    addr, baseTok, imgUrl, dex, sourceFeed, name,
    isMajor: isMajorPair(name),
    ageLabel: fmtAge(a.pool_created_at),
    createdAt: a.pool_created_at || null,
    price: px, liq: Math.round(liq), fdv: Math.round(fdv),
    vol1h: Math.round(vol1h), vol24: Math.round(vol24),
    trueLp: (px > 0 && liq > 0) ? Math.round(liq / Math.sqrt(px)) : 0,
    buys, sells, buyers, sellers,
    tx1h: buys + sells,
    washRatio, chg5m, chg1h, chg24, cgSpark
  };
}

async function refreshAllFeeds() {
  const entries = Object.entries(FEED_URLS);
  await Promise.allSettled(entries.map(async ([feed, url]) => {
    try {
      const r = await cgFetch(url);
      const tokImg = new Map();
        for (const inc of (r?.included || [])) {
          const u = inc?.attributes?.image_url || "";
          if (inc.type === "token" && u && !u.includes("missing")) tokImg.set(inc.id, u);
        }
        const pools = (r?.data || []).map(p => normalizeCgPool(p, feed, tokImg));
      if (pools.length) feedCache.set(feed, { ts: Date.now(), pools });
    } catch {}
  }));
}

function analyzePoolTrades(trades) {
  const walletCounts = new Map();
  const bySlot = new Map();
  const byQuoteClip = new Map();
  const byTokClip   = new Map();
  let totalUsd = 0, buyUsd = 0, sellUsd = 0, microBumpTx = 0, zeroDustBuys = 0, anomalous = 0;

  for (const t of trades) {
    const _rw = t.tx_from_address || "";
    if (KNOWN_RELAYERS[_rw]) continue;
    if (String(t.kind||"").toLowerCase() === "buy" && Number(t.volume_in_usd||0) < 0.25) zeroDustBuys++;
    const w = t.tx_from_address || "UNK";
    const u = Number(t.volume_in_usd || 0);
    totalUsd += u;
    if (t.kind === "buy") buyUsd += u; else sellUsd += u;
    if (u < 2.0) microBumpTx++;
    if (t.is_anomalous) anomalous++;
    walletCounts.set(w, (walletCounts.get(w) || 0) + 1);
    if (!bySlot.has(t.block_number)) bySlot.set(t.block_number, []);
    bySlot.get(t.block_number).push(t);

    const quoteRaw = Number(t.kind === "buy" ? t.from_token_amount : t.to_token_amount) || 0;
    const tokRaw   = Number(t.kind === "buy" ? t.to_token_amount   : t.from_token_amount) || 0;
    if (quoteRaw > 0.0005) {
      const qSig = quoteRaw.toFixed(4);
      if (!ROUND_CLIPS.has(qSig) && !isNearRoundClip(quoteRaw)) {
        if (!byQuoteClip.has(qSig)) byQuoteClip.set(qSig, { clip: qSig, type: "QUOTE_DEC", wallets: new Set(), trades: 0, netUsd: 0 });
        const qc = byQuoteClip.get(qSig);
        qc.wallets.add(w); qc.trades++; qc.netUsd += (t.kind === "buy" ? u : -u);
      }
    }
    if (tokRaw >= 1 && !isNearRoundClip(tokRaw)) {
      const tSig = tokRaw.toFixed(2);
      if (!byTokClip.has(tSig)) byTokClip.set(tSig, { clip: tSig, type: "TOKEN_EXACT", wallets: new Set(), trades: 0, netUsd: 0 });
      const tc = byTokClip.get(tSig);
      tc.wallets.add(w); tc.trades++; tc.netUsd += (t.kind === "buy" ? u : -u);
    }
  }

  const decClusters = [
    ...[...byQuoteClip.values()].filter(c => c.wallets.size >= 2 && c.trades >= 3),
    ...[...byTokClip.values()].filter(c => c.wallets.size >= 2 && c.trades >= 3)
  ].sort((a, b) => b.trades - a.trades || b.wallets.size - a.wallets.size).slice(0, 6)
   .map(c => ({ clip: c.clip, type: c.type, walletCount: c.wallets.size, trades: c.trades, netUsd: Math.round(c.netUsd), wallets: [...c.wallets] }));

  const decWallets = new Set();
  for (const c of decClusters) for (const w of c.wallets) decWallets.add(w);

  const slotBots = new Set();
  let atomicRoundTrips = 0, sandwichSlots = 0;
  for (const list of bySlot.values()) {
    if (list.length < 2) continue;
    const m = new Map();
    for (const t of list) {
      const cur = m.get(t.tx_from_address) || { b: 0, s: 0 };
      if (t.kind === "buy") cur.b++; else cur.s++;
      m.set(t.tx_from_address, cur);
    }
    for (const [w, st] of m.entries()) {
      if ((st.b > 0 && st.s > 0) || (st.b + st.s >= 2)) {
        slotBots.add(w);
        if (st.b > 0 && st.s > 0) {
          atomicRoundTrips++;
          if (m.size >= 2) sandwichSlots++;
        }
      }
    }
  }

  const makerMap = new Map();
  let botBuyUsd = 0, botSellUsd = 0, orgBuyUsd = 0, orgSellUsd = 0, mevVolUsd = 0, churnVolUsd = 0;
  const flaggedHits = [];

  for (const t of trades) {
    const w = t.tx_from_address || "UNK";
    const u = Number(t.volume_in_usd || 0);
    const known = Object.entries(KNOWN_BOTS).find(([px]) => w.startsWith(px))?.[1];
    const userFlag = flagged.wallets[w];
    if (userFlag && !flaggedHits.some(f => f.addr === w)) flaggedHits.push({ addr: w, tag: userFlag.tag, note: userFlag.note });

    const isAtomic = slotBots.has(w) || known?.role === "ATOMIC_MEV" || t.is_anomalous;
    const isDecBot = !isAtomic && decWallets.has(w);
    const cnt = walletCounts.get(w) || 0;
    const isChurn = !isAtomic && !isDecBot && (cnt >= 4 || known?.role === "CHURN_MM");

    let role = "ORGANIC";
    if (isAtomic) { role = "ATOMIC_MEV"; mevVolUsd += u; }
    else if (isDecBot) { role = "DEC_CLUSTER"; churnVolUsd += u; }
    else if (isChurn) { role = "CHURN_MM"; churnVolUsd += u; }

    if (role !== "ORGANIC") {
      if (t.kind === "buy") botBuyUsd += u; else botSellUsd += u;
    } else {
      if (t.kind === "buy") orgBuyUsd += u; else orgSellUsd += u;
    }

    let rec = makerMap.get(w);
    if (!rec) { rec = { addr: w, short: w.slice(0, 6), role, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, anom: 0, flaggedTag: userFlag?.tag || null, revertPct: known?.revertPct ?? null }; makerMap.set(w, rec); }
    if (t.kind === "buy") { rec.buys++; rec.buyUsd += u; } else { rec.sells++; rec.sellUsd += u; }
    if (t.is_anomalous) rec.anom++;
    if (role !== "ORGANIC" && rec.role === "ORGANIC") rec.role = role;
      if (rec.buys >= 1 && rec.sells >= 1 && rec.buyUsd + rec.sellUsd < 15 && rec.buys + rec.sells >= 4) rec.role = "MICRO_BUMP";
  }

  for (const dc of decClusters) {
    if (flagged.clips[dc.clip]) flaggedHits.push({ addr: `CLIP:${dc.clip}`, tag: flagged.clips[dc.clip].tag, note: "Flagged decimal clip" });
  }

  botBuyUsd = 0; botSellUsd = 0; orgBuyUsd = 0; orgSellUsd = 0; mevVolUsd = 0; churnVolUsd = 0;
  for (const m of makerMap.values()) {
    const v = m.buyUsd + m.sellUsd;
    if (m.role === "ATOMIC_MEV") { mevVolUsd += v; botBuyUsd += m.buyUsd; botSellUsd += m.sellUsd; }
    else if (m.role === "DEC_CLUSTER" || m.role === "CHURN_MM" || m.role === "MICRO_BUMP") { churnVolUsd += v; botBuyUsd += m.buyUsd; botSellUsd += m.sellUsd; }
    else { orgBuyUsd += m.buyUsd; orgSellUsd += m.sellUsd; }
  }
  const botNetUsd = Math.round(botBuyUsd - botSellUsd);
  const orgNetUsd = Math.round(orgBuyUsd - orgSellUsd);
  const netUsd    = Math.round(buyUsd - sellUsd);
  const botPct    = Math.round(((mevVolUsd + churnVolUsd) / Math.max(1, totalUsd)) * 100);
  const mevPct    = Math.round((mevVolUsd / Math.max(1, totalUsd)) * 100);
  const avgTxUsd  = trades.length ? +(totalUsd / trades.length).toFixed(2) : 0;

  // Honest Classification: FLYWHEEL_MODE vs WASH_ONLY vs DUMP_TRAP vs BOT_ABSORBING vs ORGANIC
  let hunterMode = "ORGANIC_FLOW";
  if ((microBumpTx >= 30 && avgTxUsd < 5) || (totalUsd < 1500 && botPct >= 65)) hunterMode = "WASH_ONLY";
  else if (botNetUsd >= 180 && orgNetUsd >= 180 && totalUsd >= 3500 && trades.length >= 25) hunterMode = "FLYWHEEL_MODE";
  else if (botNetUsd > 100 && orgNetUsd <= 100) hunterMode = "BOT_ABSORBING";
  else if (botNetUsd < -150 && orgNetUsd > 0 && Math.abs(botNetUsd) >= orgNetUsd * 0.55) hunterMode = "DUMP_TRAP";
  else if ((botNetUsd < -150 && orgNetUsd <= 0) || (netUsd <= -350 && orgNetUsd <= -500)) hunterMode = "BOTH_DRAINING";
  else if (botPct >= 45 || decClusters.length >= 2 || slotBots.size >= 2) hunterMode = "ACTIVE_CHURN";

  
    const symAtomicCnt = [...makerMap.values()].filter(m => m.role === "ATOMIC_MEV" && m.buys >= 3 && m.sells >= 3 && Math.abs(m.buys - m.sells) <= 2).length;
    const hasSyndicateFlag = flaggedHits.some(f => f.tag && f.tag.includes("LP_RIP"));
    if (hasSyndicateFlag || (symAtomicCnt >= 4 && zeroDustBuys >= 2 && Math.abs(botNetUsd) < totalUsd * 0.08)) {
      hunterMode = "DUMP_TRAP";
    }

    const topMachines = [...makerMap.values()].filter(m => !KNOWN_RELAYERS[m.addr])
    .sort((a, b) => (b.buys + b.sells) - (a.buys + a.sells) || (b.buyUsd + b.sellUsd) - (a.buyUsd + a.sellUsd))
    .slice(0, 10)
    .map(m => ({ ...m, netUsd: Math.round(m.buyUsd - m.sellUsd), totalUsd: Math.round(m.buyUsd + m.sellUsd) }));

  return {
    tradeSample: trades.length, uniqMakers: walletCounts.size,
    atomicBots: slotBots.size,
    churnBots: [...makerMap.values()].filter(x => x.role === "CHURN_MM" || x.role === "DEC_CLUSTER").length,
    decClusterCount: decClusters.length, decClusters,
    atomicRoundTrips, sandwichSlots, anomalous, microBumpTx, avgTxUsd,
    totalUsd: Math.round(totalUsd), netUsd, botNetUsd, orgNetUsd, botPct, mevPct,
    hunterMode, flaggedHits, topMachines, makerMap
  };
}

// Constant Background MEV Hunter Loop (cycles active pools across DEX groups every 35s)
let hunterBusy = false;
async function constantMevHunterLoop() {
  if (hunterBusy) return;
  hunterBusy = true;
  try {
    const seen = new Set();
    const targets = [];
    // Pick top 2-3 hottest churning pools from each core DEX group so ALL toggles stay hot!
    for (const feed of ["trending", "pumpswap", "meteora", "meteora-dbc", "meteora-damm-v2", "pump-fun", "raydium", "new_pools"]) {
      const list = feedCache.get(feed)?.pools || [];
      const sorted = [...list].sort((a, b) => b.tx1h - a.tx1h);
      let picked = 0;
      for (const p of sorted) {
        if (seen.has(p.addr) || p.tx1h < 15) continue;
        const hit = microCache.get(p.addr);
        if (hit && (Date.now() - hit.ts) < 60_000) continue;
        seen.add(p.addr);
        targets.push(p);
        picked++;
        if (picked >= 4) break;
      }
      if (targets.length >= 28) break;
    }

    for (const p of targets) {
      try {
        const res = await cgFetch(`/onchain/networks/solana/pools/${encodeURIComponent(p.addr)}/trades?limit=200`);
        const trades = (res?.data || []).map(x => x.attributes);
        const micro = analyzePoolTrades(trades);
        microCache.set(p.addr, { ts: Date.now(), data: micro });
        if (micro.flaggedHits.length > 0 || micro.hunterMode === "FLYWHEEL_MODE" || micro.decClusterCount >= 2 || micro.hunterMode === "WASH_ONLY" || micro.hunterMode === "DUMP_TRAP") {
          pushAlert({
            poolAddr: p.addr, name: p.name, dex: p.dex, baseTok: p.baseTok,
            mode: micro.flaggedHits.length ? "FLAGGED_HIT" : micro.hunterMode,
            botNetUsd: micro.botNetUsd, orgNetUsd: micro.orgNetUsd,
            decClusters: micro.decClusterCount, topClip: micro.decClusters[0]?.clip || null,
            atomicBots: micro.atomicBots, washRatio: p.washRatio, vol1h: p.vol1h,
            flaggedHits: micro.flaggedHits
          });
        }
      } catch {}
    }
  } finally { hunterBusy = false; }
}

function getMatrix(group = "all") {
  const feeds = DEX_GROUPS[group] || DEX_GROUPS.all;
  const { szMB, map: tapeMap } = readTapeHistory();
  const merged = new Map();

  for (const f of feeds) {
    const list = feedCache.get(f)?.pools || [];
    for (const p of list) {
      if (!merged.has(p.addr)) merged.set(p.addr, { ...p });
    }
  }

  const pools = [...merged.values()].map(p => {
    const hist = tapeMap.get(p.addr) || [];
    const spark = hist.length >= 3 ? hist.map(h => h.px) : (p.cgSpark || []);
    let trueLp5mPct = 0;
    if (hist.length >= 2) {
      const ref = hist[0], cur = hist[hist.length - 1];
      if (ref.trueLp > 0) trueLp5mPct = +(((cur.trueLp / ref.trueLp) - 1) * 100).toFixed(2);
    }
    const micro = microCache.get(p.addr)?.data || null;
    let hunterMode = micro?.hunterMode || (
      p.washRatio >= 12 && p.vol1h < 10000 ? "WASH_ONLY" :
      (p.sells > p.buys * 1.30 && p.tx1h >= 15 ? "BOTH_DRAINING" :
      (p.washRatio >= 1.40 && p.tx1h >= 20 ? "ACTIVE_CHURN" :
      (p.vol1h >= 5000 && p.buys >= p.sells && p.tx1h >= 30 ? "ORGANIC_FLOW" : "IDLE_FLOW")))
    );
    if (trueLp5mPct <= -10) hunterMode = "LP_PULL_RUG";
    if (micro?.flaggedHits?.length) hunterMode = "FLAGGED_HIT";

    const churnHeat = micro
      ? (micro.flaggedHits.length * 100 + micro.decClusterCount * 22 + micro.atomicBots * 15 + micro.botPct + (micro.hunterMode === "FLYWHEEL_MODE" ? 35 : 0))
      : (p.tx1h >= 20 ? Math.min(80, Math.round(p.washRatio * 10)) : 5);

    return {
      ...p, trueLp5mPct, spark, hunterMode, churnHeat,
      botPct: micro?.botPct ?? null,
      mevPct: micro?.mevPct ?? null,
      botNetUsd: micro?.botNetUsd ?? null,
      orgNetUsd: micro?.orgNetUsd ?? null,
      atomicBots: micro?.atomicBots ?? null,
      decClusterCount: micro?.decClusterCount ?? null,
      topClip: micro?.decClusters?.[0]?.clip || null,
      flaggedHits: micro?.flaggedHits || []
    };
  });

  // Sort: by 1h vol in regular view (frontend re-sorts by churnHeat in Hunter Mode!)
  pools.sort((a, b) => b.vol1h - a.vol1h || b.tx1h - a.tx1h);
  const topGainer = [...pools].filter(p => p.liq >= 5000).sort((a, b) => b.chg1h - a.chg1h)[0] || null;
  const topVol    = pools[0] || null;
  const ltPools   = pools.filter(p => !p.isMajor);
  const topFly    = ltPools.find(p => p.hunterMode === "FLYWHEEL_MODE") || [...ltPools].sort((a, b) => b.churnHeat - a.churnHeat)[0] || pools[0] || null;

  return {
    group, tapeSizeMB: szMB,
    updatedAt: new Date().toISOString(),
    spotlight: { topGainer, topVol, topFly },
    pools: pools.slice(0, 40),
    alerts: hunterAlerts.slice(0, 12),
    flaggedCount: Object.keys(flagged.wallets).length + Object.keys(flagged.clips).length
  };
}

async function backtraceSolFunder(addr) {
  const clean = String(addr || "").trim();
  if (clean.length < 32) return { error: "Invalid address" };
  const hit = funderCache.get(clean);
  if (hit && (Date.now() - hit.ts) < 300_000) return hit.data;

  // Walk up to 2 pages (2000 sigs) to find oldest funding tx cleanly without hanging
  let sigs = await solRpc("getSignaturesForAddress", [clean, { limit: 1000 }]);
  let oldest = sigs?.[sigs.length - 1];
  if (sigs && sigs.length === 1000 && oldest) {
    const p2 = await solRpc("getSignaturesForAddress", [clean, { limit: 1000, before: oldest.signature }]);
    if (p2?.length) oldest = p2[p2.length - 1];
  }
  const recent30 = (sigs || []).slice(0, 30);
  const failed = recent30.filter(x => x.err !== null).length;
  const revertPct = recent30.length ? Math.round((failed / recent30.length) * 100) : null;

  let masterFunder = null, solFunded = 0, fundedIso = null;
  if (oldest?.signature) {
    const tx = await solRpc("getTransaction", [oldest.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }]);
    if (tx) {
      fundedIso = tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null;
      const keys = tx.transaction?.message?.accountKeys?.map(k => k.pubkey || k) || [];
      const pre = tx.meta?.preBalances || [], post = tx.meta?.postBalances || [];
      const myIdx = keys.indexOf(clean);
      if (myIdx >= 0) solFunded = +((post[myIdx] - pre[myIdx]) / 1e9).toFixed(4);
      let minD = 0;
      keys.forEach((k, i) => {
        const d = (post[i] - pre[i]) / 1e9;
        if (k !== clean && d < minD && solFunded > 0.001) { minD = d; masterFunder = k; }
      });
    }
  }
  const bal = await solRpc("getBalance", [clean]);
  const data = {
    addr: clean, balSol: +((bal?.value || 0) / 1e9).toFixed(4),
    masterFunder, solFunded, fundedIso,
    revertPct, recentFailed: failed, recentSample: recent30.length
  };
  funderCache.set(clean, { ts: Date.now(), data });
  return data;
}

async function buildPoolXray(poolAddr) {
  const cleanPool = String(poolAddr || "").trim();
  if (cleanPool.length < 32) return { error: "Invalid pool address" };
  const hit = xrayCache.get(cleanPool);
  if (hit && (Date.now() - hit.ts) < 75_000) return hit.data;

  const [poolJson, poolTrJson, ohlcvJson] = await Promise.all([
    cgFetch(`/onchain/networks/solana/pools/${encodeURIComponent(cleanPool)}`),
    cgFetch(`/onchain/networks/solana/pools/${encodeURIComponent(cleanPool)}/trades?limit=300`).catch(() => ({ data: [] })),
    cgFetch(`/onchain/networks/solana/pools/${encodeURIComponent(cleanPool)}/ohlcv/minute?limit=180`).catch(() => ({ data: null }))
  ]);

  const attr = poolJson?.data?.attributes || {};
  const baseTok = (poolJson?.data?.relationships?.base_token?.data?.id || "").replace(/^solana_/, "");
  const dex = poolJson?.data?.relationships?.dex?.data?.id || "solana";
  const poolName = attr.name || cleanPool.slice(0, 8);
  const priceUsd = Number(attr.base_token_price_usd || 0);
  const liqUsd   = Number(attr.reserve_in_usd || 0);
  const trueLp   = (priceUsd > 0 && liqUsd > 0) ? Math.round(liqUsd / Math.sqrt(priceUsd)) : 0;
  const txH1     = attr.transactions?.h1 || {};
  const washRatio = Number(txH1.buyers || 0) > 0 ? +(Number(txH1.buys || 0) / Number(txH1.buyers || 1)).toFixed(2) : 0;
  if (!baseTok) return { error: "Could not resolve base token" };

  const trades = (poolTrJson?.data || []).map(x => x.attributes);
  const micro = analyzePoolTrades(trades);
  microCache.set(cleanPool, { ts: Date.now(), data: micro });

  // Pull top 6 non-LP holders + top 4 active machines
  const thJson = await cgFetch(`/onchain/networks/solana/tokens/${encodeURIComponent(baseTok)}/top_holders`).catch(() => ({ data: [] }));
  const rawHolders = thJson?.data?.attributes?.holders || thJson?.data || [];
  const LP_VAULT_AUTHS = new Set([
    "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM", // Meteora DBC Pool Authority
    "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC", // Meteora DAMM v2 Pool Authority
    "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium V4 Authority
    "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL", // Raydium CPMM Authority
    "39azUYFWPz3VHgKCf3VChUwbpURdCHRxjWVowf5jUJjg"  // Pump.fun Migration Auth
  ]);
  const fhvoHolder = rawHolders.find(h => h.address === "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM");
  const fhvoPct = fhvoHolder ? +Number(fhvoHolder.percentage || 0).toFixed(2) : 0;
  const nonLp = rawHolders.filter(h => {
    const lbl = String(h.label || "").toUpperCase();
    return lbl !== "LP" && !lbl.includes("VAULT") && !lbl.includes("POOL") && !LP_VAULT_AUTHS.has(h.address);
  }).slice(0, 6);

  const probeList = nonLp.map((h, i) => ({
    addr: h.address, rank: h.rank || (i + 1), pct: +Number(h.percentage || 0).toFixed(2), val: Math.round(Number(h.value || 0)), isHolder: true
  }));
  for (const m of micro.topMachines.slice(0, 4)) {
    if (!probeList.some(x => x.addr === m.addr)) {
      probeList.push({ addr: m.addr, rank: null, pct: 0, val: m.totalUsd, isHolder: false });
    }
  }

  const nodes = await Promise.all(probeList.map(async (item, idx) => {
    const addr = item.addr;
    const poolM = micro.makerMap.get(addr);
    const [tfJ, pnlJ] = await Promise.all([
      cgFetch(`/onchain/networks/solana/wallets/${addr}/transfers?limit=30`).catch(() => ({ data: [] })),
      cgFetch(`/onchain/wallets/${addr}/pnl?networks=solana`).catch(() => null)
    ]);
    const transfers = (tfJ?.data || []).map(x => x.attributes || x);
    const pnlAttr = pnlJ?.data?.attributes || null;
    const tokStat = (pnlAttr?.token_stats || []).find(s => s.address === baseTok);

    const tokBuys  = Math.max(poolM?.buys || 0, Number(tokStat?.total_buy_count || 0));
    const tokSells = Math.max(poolM?.sells || 0, Number(tokStat?.total_sell_count || 0));
    const netUsdFlow = poolM ? Math.round(poolM.buyUsd - poolM.sellUsd) : 0;

    // Exclude global Meteora pool authorities from false "shared funder" links
    const AUTH_IGNORE = new Set(["FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM", "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC", ...Object.keys(KNOWN_RELAYERS)]);
    const inboundSenders = [...new Set(transfers.filter(t => t.direction === "in"  && t.from_address && t.from_address !== addr && t.from_address !== cleanPool && t.token_address !== baseTok && !AUTH_IGNORE.has(t.from_address)).map(t => t.from_address))];
    const directTargets  = [...new Set(transfers.filter(t => t.direction === "out" && t.to_address   && t.to_address   !== addr && t.to_address   !== cleanPool && t.token_address !== baseTok && !AUTH_IGNORE.has(t.to_address)).map(t => t.to_address))];
    const tokTransfersIn = transfers.filter(t => t.direction === "in" && t.token_address === baseTok).length;

    const known = Object.entries(KNOWN_BOTS).find(([px]) => addr.startsWith(px))?.[1];
    const userFlag = flagged.wallets[addr];
    let tag = "ORGANIC_HOLDER";
    if (userFlag) tag = "FLAGGED_CLUSTER";
    else if (poolM?.role === "ATOMIC_MEV" || known?.role === "ATOMIC_MEV") tag = "ATOMIC_MEV";
    else if (poolM?.role === "DEC_CLUSTER") tag = "DEC_CLUSTER";
    else if (poolM?.role === "CHURN_MM" || known?.role === "CHURN_MM" || (tokBuys >= 4 && tokSells >= 2)) tag = "CHURN_MM";
    else if (item.isHolder && tokBuys === 0 && (tokTransfersIn > 0 || inboundSenders.length > 0)) tag = "TRANSFER_FED";

    return {
      idx, rank: item.rank, addr, short: addr.slice(0, 6), isHolder: item.isHolder,
      pct: item.pct, val: item.val, tokBuys, tokSells, netUsdFlow,
      realizedPnlUsd: pnlAttr ? Math.round(Number(pnlAttr.total_realized_pnl_usd || 0)) : null,
      revertPct: poolM?.revertPct ?? known?.revertPct ?? null,
      flaggedTag: userFlag?.tag || null,
      inboundSenders, directTargets, tag
    };
  }));

  // Build Directed Edges (Transfers + Shared Funders + Decimal-Clip Clusters)
  const edges = [];
  const funderCounts = new Map();
  for (const n of nodes) for (const f of n.inboundSenders) funderCounts.set(f, (funderCounts.get(f) || 0) + 1);
  const sharedFunders = [...funderCounts.entries()].filter(([, c]) => c >= 2).map(([f]) => f).slice(0, 3);

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      if (a.directTargets.includes(b.addr) || b.inboundSenders.includes(a.addr)) {
        edges.push({ fromAddr: a.addr, toAddr: b.addr, type: "DIRECT_TRANSFER", label: `${a.short} -> ${b.short}` });
      } else if (b.directTargets.includes(a.addr) || a.inboundSenders.includes(b.addr)) {
        edges.push({ fromAddr: b.addr, toAddr: a.addr, type: "DIRECT_TRANSFER", label: `${b.short} -> ${a.short}` });
      }
      const sharedClip = micro.decClusters.find(dc => dc.wallets.includes(a.addr) && dc.wallets.includes(b.addr));
      if (sharedClip) {
        edges.push({ fromAddr: a.addr, toAddr: b.addr, type: "DECIMAL_CLUSTER", label: `Clip ${sharedClip.clip}` });
      }
    }
  }
  const funderNodes = sharedFunders.map(f => ({ addr: f, short: f.slice(0, 6), type: "FUNDER_HUB" }));
  for (const fn of funderNodes) {
    for (const n of nodes) if (n.inboundSenders.includes(fn.addr)) edges.push({ fromAddr: fn.addr, toAddr: n.addr, type: "FUNDED_BY_HUB", label: `Hub ${fn.short} -> ${n.short}` });
  }

  const surfaceTopPct = +nodes.filter(n => n.isHolder).reduce((s, n) => s + n.pct, 0).toFixed(2);
  const linkedPct = +nodes.filter(n => n.isHolder && n.tag !== "ORGANIC_HOLDER").reduce((s, n) => s + n.pct, 0).toFixed(2);
  const candles = (ohlcvJson?.data?.attributes?.ohlcv_list || []).reverse().map(c => ({ ts: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] }));

  // Bot Guardrail Verdict
  let riskScore = 20;
  const reasons = [];
  if (micro.hunterMode === "WASH_ONLY") { riskScore += 45; reasons.push(`WASH_ONLY(avgTx:$${micro.avgTxUsd}|micro:${micro.microBumpTx})`); }
  if (micro.hunterMode === "DUMP_TRAP") { riskScore += 45; reasons.push(`BOT_DUMP_ON_RETAIL(bot:${micro.botNetUsd}$)`); }
  if (micro.hunterMode === "BOTH_DRAINING") { riskScore += 45; reasons.push(`BOTH_DRAINING(bot:${micro.botNetUsd}$|org:${micro.orgNetUsd}$)`); }
  if (micro.hunterMode === "ACTIVE_CHURN" && micro.botPct >= 70) { riskScore += 32; reasons.push(`HIGH_BOT_CHURN(${micro.botPct}%_bot)`); }
  if (micro.hunterMode === "BOT_ABSORBING") { riskScore += 18; reasons.push(`COIL_ABSORBING(bot:+${micro.botNetUsd}$|org:${micro.orgNetUsd}$)`); }
  if (liqUsd < 5000) { riskScore += 35; reasons.push(`LOW_LIQ($${Math.round(liqUsd)})`); }
  if (linkedPct >= 15) { riskScore += 18; reasons.push(`LINKED_SUPPLY(${linkedPct}%)`); }
  if (micro.hunterMode === "FLYWHEEL_MODE") { riskScore = Math.max(5, riskScore - 15); reasons.push(`FLYWHEEL_ACTIVE(bot:+${micro.botNetUsd}$|org:+${micro.orgNetUsd}$)`); }
  if (micro.flaggedHits.length) { riskScore += 25; reasons.push(`FLAGGED_CLUSTER(${micro.flaggedHits.map(x=>x.tag).join(",")})`); }
  riskScore = Math.min(100, riskScore);
  const allow = riskScore < 50 && micro.hunterMode !== "WASH_ONLY" && micro.hunterMode !== "DUMP_TRAP" && micro.hunterMode !== "BOTH_DRAINING" && liqUsd >= 5000;
  const signal = (allow && micro.hunterMode === "FLYWHEEL_MODE" && micro.botPct < 80)
    ? "GREEN_ENTER"
    : ((micro.hunterMode === "BOT_ABSORBING" && micro.botNetUsd >= 150 && liqUsd >= 8000 && riskScore < 65) ? "AMBER_ARMED" : "RED_BLOCK");

  const recentTrades = trades.slice(0, 18).map(t => {
    const maker = t.tx_from_address || "";
    const mm = micro.makerMap?.get(maker);
    const kind = String(t.kind || "").toLowerCase();
    return {
      ts: t.block_timestamp ? Date.parse(t.block_timestamp) : Date.now(),
      kind: kind === "sell" ? "sell" : "buy",
      usd: +Number(t.volume_in_usd || 0).toFixed(2),
      px: Number(kind === "sell" ? (t.price_from_in_usd || t.price_to_in_usd || 0) : (t.price_to_in_usd || t.price_from_in_usd || 0)),
      maker, short: maker.slice(0, 6),
      role: mm?.flaggedTag || mm?.role || "ORGANIC",
      txHash: t.tx_hash || ""
    };
  });
  const out = {
    poolAddr: cleanPool, poolName, baseTok, dex, washRatio, priceUsd, liqUsd: Math.round(liqUsd), trueLp,
    surfaceTopPct, linkedPct, candles,
    micro: { ...micro, makerMap: undefined },
    recentTrades,
    funderNodes, nodes, edges,
    guard: { allow, signal, hunterMode: micro.hunterMode, riskScore, maxSizeMult: !allow ? 0 : (macroCache.fngVal <= 20 ? 0.5 : 1.0), reasons }
  };
  xrayCache.set(cleanPool, { ts: Date.now(), data: out });
  if (xrayCache.size > 40) xrayCache.delete(xrayCache.keys().next().value);
  return out;
}

async function getWalletDossier(addr) {
  const clean = String(addr || "").trim();
  if (clean.length < 32 || clean.length > 48) return { error: "Invalid Solana address" };
  const hit = pnlCache.get(clean);
  if (hit && (Date.now() - hit.ts) < 60_000) return hit.data;

  const known = Object.entries(KNOWN_BOTS).find(([px]) => clean.startsWith(px))?.[1];
  const [pnlR, traceR] = await Promise.all([
    cgFetch(`/onchain/wallets/${encodeURIComponent(clean)}/pnl?networks=solana`).catch(e => ({ _err: e.message })),
    backtraceSolFunder(clean)
  ]);

  const attr = pnlR?.data?.attributes || null;
  const topTokens = (attr?.token_stats || []).slice(0, 6).map(t => ({
    sym: t.symbol || t.name || t.address?.slice(0, 6),
    realizedUsd: Math.round(Number(t.realized_pnl_usd || 0)),
    buys: t.total_buy_count || 0, sells: t.total_sell_count || 0,
    volUsd: Math.round(Number(t.total_buy_usd || 0) + Number(t.total_sell_usd || 0))
  }));

  const userFlag = flagged.wallets[clean] || null;
  const role = userFlag ? userFlag.tag : (known?.role || (traceR?.revertPct >= 40 ? "ATOMIC_MEV" : "ONCHAIN_TRADER"));

  const out = {
    address: clean, role, userFlag,
    note: userFlag?.note || known?.note || (traceR?.revertPct >= 40 ? "High on-chain revert rate atomic bot" : "Verified on-chain wallet"),
    backtrace: traceR,
    summary: attr ? {
      realizedPnlUsd: Math.round(Number(attr.total_realized_pnl_usd || 0)),
      unrealizedPnlUsd: Math.round(Number(attr.total_unrealized_pnl_usd || 0)),
      totalTokens: attr.total_tokens || 0
    } : null,
    topTokens
  };
  pnlCache.set(clean, { ts: Date.now(), data: out });
  if (pnlCache.size > 100) pnlCache.delete(pnlCache.keys().next().value);
  return out;
}


const COPILOT_FILE = path.join(DATA_DIR, "huntr_copilot.jsonl");
const OPEN_STATE_FILE = path.join(DATA_DIR, "huntr_open_state.json");
function saveOpenState() { try { fs.writeFileSync(OPEN_STATE_FILE, JSON.stringify([...copilotOpen.entries()], null, 2)); } catch {} }
const copilotOpen = new Map(), copilotArmed = new Map(), copilotClosed = [], copilotCooldown = new Map();
const copilotCandleCache = new Map();
let copilotStepping = false;

try {
  if (fs.existsSync(COPILOT_FILE)) {
    for (const l of fs.readFileSync(COPILOT_FILE, "utf8").split("\n")) {
      if (!l.trim()) continue;
      try {
        const j = JSON.parse(l);
        if (j.event === "COPILOT_CLOSE") {
          const cdMs = (Number(j.netPct || 0) <= 0 ? 90 : 45) * 60_000;
          for (const k of [j.baseTok, j.poolAddr].filter(Boolean)) copilotCooldown.set(k, Math.max(copilotCooldown.get(k) || 0, (j.ts || 0) + cdMs));
          if (typeof j.netPct === "number" && Number.isFinite(j.netPct)) copilotClosed.unshift(j);
        }
      } catch {}
    }
    if (copilotClosed.length > 500) copilotClosed.length = 500;
  }
  if (fs.existsSync(OPEN_STATE_FILE)) {
    const arr = JSON.parse(fs.readFileSync(OPEN_STATE_FILE, "utf8"));
    if (Array.isArray(arr)) for (const [k, v] of arr) if (k && v && v.entryPrice > 0) copilotOpen.set(k, v);
  }
} catch {}

function isSolOrUsdcPairName(name) {
  const parts = String(name || "").split("/").map(s => s.trim().toUpperCase());
  return parts.length >= 2 && (parts[1] === "SOL" || parts[1] === "WSOL" || parts[1] === "USDC");
}

async function fetchLiveCandleChurn(poolAddr) {
  const hit = copilotCandleCache.get(poolAddr);
  if (hit && (Date.now() - hit.ts) < 15_000) return hit.data;
  try {
    const j = await cgFetch(`/onchain/networks/solana/pools/${encodeURIComponent(poolAddr)}/ohlcv/minute?limit=45`);
    const list = (j?.data?.attributes?.ohlcv_list || []).slice().reverse();
    if (list.length < 3) return null;
    const bars = list
      .map(c => ({ ts: Number(c[0]) * 1000, o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5] || 0) }))
      .filter(b => b.o > 0 && b.c > 0);
    if (bars.length < 3) return null;

    const live = bars[bars.length - 1];
    const prev1 = bars[bars.length - 2];
    const prev2 = bars[bars.length - 3];
    const barPct = b => ((b.c / b.o) - 1) * 100;
    const livePct = barPct(live), p1Pct = barPct(prev1), p2Pct = barPct(prev2);
    const isRed = b => barPct(b) <= -0.35;
    const isGreen = b => barPct(b) >= 0.25;

    let redStreak = 0, greenStreak = 0;
    for (let i = bars.length - 1; i >= 0; i--) {
      if (isRed(bars[i])) { if (greenStreak > 0) break; redStreak++; }
      else if (isGreen(bars[i])) { if (redStreak > 0) break; greenStreak++; }
      else break;
    }

    let greenVol = 0, redVol = 0;
    for (const b of bars.slice(-6)) {
      if (b.c >= b.o) greenVol += b.v;
      else redVol += b.v;
    }
    const redVolPct = (greenVol + redVol) > 0 ? Math.round((redVol / (greenVol + redVol)) * 100) : 50;
    const confirmedRed = isRed(prev1) && live.c <= prev1.c;
    const heavyRedBar = livePct <= -2.5 || p1Pct <= -3.0;
    const twoReds = redStreak >= 2 || (isRed(prev2) && isRed(prev1));

    const last15 = bars.slice(-15);
    const low15m = Math.min(...last15.map(b => b.l || b.c));
    const low45m = Math.min(...bars.map(b => b.l || b.c));
    const high45m = Math.max(...bars.map(b => b.h || b.c));
    const ext15m = low15m > 0 ? +(((live.c / low15m) - 1) * 100).toFixed(1) : 0;
    const ext45m = low45m > 0 ? +(((live.c / low45m) - 1) * 100).toFixed(1) : 0;
    const ddFromHigh = high45m > 0 ? +(((live.c / high45m) - 1) * 100).toFixed(1) : 0;
    const inMacroDowntrend = bars.length >= 6 && live.c < bars[bars.length - 6].c * 0.92;
    const isFirstRedShelf = isRed(live) && redStreak === 1 && isGreen(prev1) && livePct > -1.8;
    const vRecent3 = bars.slice(-3).reduce((a, b) => a + b.v, 0) / 3;
    const vEarlier = bars.length > 6 ? bars.slice(0, -3).reduce((a, b) => a + b.v, 0) / (bars.length - 3) : vRecent3;
    const volDead = vEarlier > 0 && vRecent3 < vEarlier * 0.12;
    const sVols = bars.map(b => b.v || 0).sort((a, b) => a - b);
    const medV = sVols[Math.floor(sVols.length * 0.5)] || 0;
    const g1Ignite = (livePct >= 1.5 && live.v >= medV * 1.4) || (p1Pct >= 1.5 && prev1.v >= medV * 1.4);
    const reds10 = bars.slice(-10).filter(isRed).length;
    const postBleed = false;

    const data = {
      px: live.c,
      livePct: +livePct.toFixed(2),
      p1Pct: +p1Pct.toFixed(2),
      greenStreak,
      redStreak,
      redVolPct,
      confirmedRed,
      heavyRedBar,
      twoReds,
      ext15m,
      ext45m,
      ddFromHigh,
      inMacroDowntrend,
      isFirstRedShelf,
      volDead,
      postBleed,
      g1Ignite,
      staleSec: Math.max(0, Math.round((Date.now() - live.ts) / 1000)),
      updatedAt: Date.now()
    };
    copilotCandleCache.set(poolAddr, { ts: Date.now(), data });
    if (copilotCandleCache.size > 40) copilotCandleCache.delete(copilotCandleCache.keys().next().value);
    return data;
  } catch {
    return null;
  }
}

async function stepCopilot(exitsOnly = false) {
  if (copilotStepping) return;
  copilotStepping = true;
  try {
    const now = Date.now();
    const { pools } = getMatrix("all");
    const allPools = new Map();
    for (const f of ["trending", "new_pools", "meteora", "meteora-dbc", "meteora-damm-v2", "pump-fun", "pumpswap", "raydium"]) {
      for (const p of (feedCache.get(f)?.pools || [])) if (!allPools.has(p.addr)) allPools.set(p.addr, p);
    }
    for (const p of pools) allPools.set(p.addr, p);

    // 1. MANAGE OPEN POSITIONS WITH LIVE COINGECKO PRO 1M CANDLE CHURN
    const openEntries = [...copilotOpen.entries()];
    const candleResults = await Promise.all(openEntries.map(([addr]) => fetchLiveCandleChurn(addr)));

    for (let idx = 0; idx < openEntries.length; idx++) {
      const [poolAddr, pos] = openEntries[idx];
      const p = allPools.get(poolAddr);
      const micro = microCache.get(poolAddr)?.data;
      const candle = candleResults[idx];
      const curPx = (candle && candle.px > 0) ? candle.px : (p?.price > 0 ? p.price : 0);
      if (!curPx) continue;

      const pct = ((curPx / pos.entryPrice) - 1) * 100;
      if (pct > 450 || pct < -95) { copilotOpen.delete(poolAddr); continue; }
      pos.lastPct = +pct.toFixed(2);
      if (pct > pos.peakPct) pos.peakPct = +pct.toFixed(2);
      if (candle) {
        pos.candle = {
          g: candle.greenStreak, r: candle.redStreak,
          barPct: candle.livePct, redVolPct: candle.redVolPct
        };
      }

      const holdSec = Math.round((now - pos.entryTs) / 1000);
      const curMode = micro?.hunterMode || pos.lastMode;
      pos.lastMode = curMode;
      const isG2 = pos.gear === "GEAR2_SURGE";

      if (isG2) {
        if (pos.peakPct >= 12.0) pos.armedTrail = true;
      } else {
        if (pos.peakPct >= 6.0) pos.armedTrail = true;
      }

      let reason = null;
      if (curMode === "LP_PULL_RUG" || (p && p.trueLp5mPct !== undefined && p.trueLp5mPct <= -10)) {
        reason = "TRUE_LP_RUG_EJECT";
      } else if (candle && (candle.staleSec >= 240 || (curMode === "DUMP_TRAP" && candle.staleSec >= 150))) {
        reason = "STALE_POOL_FROZEN";
      } else if (isG2) {
        // GEAR 2 (Fast Clean Surges): breathe to +12%..+40%+, exit on red churn / trail
        const trailGap = pos.peakPct >= 25.0 ? 4.0 : 6.0;
        if (pct >= 40.0 && (candle?.confirmedRed || candle?.heavyRedBar)) reason = `G2_TP40_CHURN(pk:+${pos.peakPct.toFixed(1)}%)`;
        else if (pos.armedTrail && candle && (candle.twoReds || (candle.heavyRedBar && candle.redVolPct >= 58))) reason = `G2_RED_CHURN(pk:+${pos.peakPct.toFixed(1)}%,rv:${candle.redVolPct}%)`;
        else if (pos.armedTrail && pct <= pos.peakPct - trailGap) reason = `G2_TRAIL(pk:+${pos.peakPct.toFixed(1)}%)`;
        else if ((curMode === "DUMP_TRAP" || curMode === "BOTH_DRAINING") && pct >= 5.0 && candle?.confirmedRed) reason = `G2_VERDICT_LOCK_${curMode}`;
        else if ((curMode === "DUMP_TRAP" || curMode === "BOTH_DRAINING") && pct <= -5.0 && (!candle || candle.redVolPct >= 60)) reason = `G2_VERDICT_CUT_${curMode}`;
        else if (pct <= -10.5) reason = "G2_SL_10.5";
        else if (holdSec >= 3300) reason = "G2_TIME_55M";
      } else {
        // GEAR 1 (Medium Movers): bank +6%..+18% wins fast on first confirmed red candle churn
        const g1Gap = pos.peakPct >= 30.0 ? 7.0 : (pos.peakPct >= 15.0 ? 5.0 : 3.2);
        const realRedChurn = candle && (candle.confirmedRed || candle.heavyRedBar || (candle.redVolPct >= 60 && pct <= pos.peakPct - 1.5));
        if (pos.armedTrail && realRedChurn) {
          reason = `G1_RED_CHURN(pk:+${pos.peakPct.toFixed(1)}%,rv:${candle.redVolPct}%)`;
        } else if (pos.armedTrail && pct <= Math.max(2.2, pos.peakPct - g1Gap)) {
          reason = `G1_TRAIL(pk:+${pos.peakPct.toFixed(1)}%)`;
        } else if ((curMode === "DUMP_TRAP" || curMode === "BOTH_DRAINING") && pct >= 3.5 && (candle?.confirmedRed || pct <= pos.peakPct - 1.0)) {
          reason = `G1_VERDICT_LOCK_${curMode}`;
        } else if ((curMode === "DUMP_TRAP" || curMode === "BOTH_DRAINING") && pct <= -0.5) {
          reason = `G1_VERDICT_CUT_${curMode}`;
        } else if (pct <= -7.0) reason = "G1_SL_7";
        else if (holdSec >= 2100) reason = "G1_TIME_35M";
      }

      if (reason) {
        const netPct = +(pct - 1.20).toFixed(2);
        const rec = {
          ts: now, iso: new Date(now).toISOString(), event: "COPILOT_CLOSE",
          poolAddr, baseTok: pos.baseTok, name: pos.name, dex: pos.dex,
          gear: pos.gear || "GEAR1_CHURN",
          entryPrice: pos.entryPrice, exitPrice: curPx,
          peakPct: pos.peakPct, rawPct: +pct.toFixed(2), netPct, holdSec,
          reason, trigger: pos.trigger
        };
        copilotClosed.unshift(rec); if (copilotClosed.length > 500) copilotClosed.pop();
        const cdUntil = now + (netPct <= 0 ? 90 : 45) * 60_000;
        if (pos.baseTok) copilotCooldown.set(pos.baseTok, cdUntil);
        copilotCooldown.set(poolAddr, cdUntil); copilotOpen.delete(poolAddr); saveOpenState();
        try { fs.appendFileSync(COPILOT_FILE, JSON.stringify(rec) + "\n"); } catch {}
      }
    }

    if (exitsOnly) return;

    // 2. SCAN FOR TWO-GEAR ENTRIES (LP $4.5K-$60K, wash <= 3.0, 2h cooldown)
    const candidates = [];
    for (const p of allPools.values()) {
      if (p.isMajor || !/\/\s*(SOL|WSOL|USDC|USDT|WBTC|USD1)\b/i.test(p.name || "") || !p.price || p.price <= 0) continue;
      if (p.dex === "pump-fun" && (p.liq || 0) < 8000) continue;
      const micro = microCache.get(p.addr)?.data || null;
      if (p.dex === "meteora" || p.dex === "meteora-dbc") continue;
      if (p.dex !== "meteora-damm-v2" && p.createdAt && (now - Date.parse(p.createdAt)) < 5 * 60_000) continue;
      if (!p.liq || p.liq < 4500 || p.liq > 400000) continue;
      if (!p.vol1h || p.vol1h < 2500) continue;
      const wash = Number(p.washRatio || 0);
      if (wash <= 0 || wash > 3.0) continue;

      const isLaunchpad = p.dex === "meteora-dbc" || p.dex === "pump-fun";
      const totalTx = (p.buys || 0) + (p.sells || 0);
      const buyRatio = totalTx > 0 ? p.buys / totalTx : 0;
      const volToLiq = p.liq > 0 ? p.vol1h / p.liq : 0;
      const chg5m = Number(p.chg5m || 0);
      const chg1h = Number(p.chg1h || 0);

      // Hard micro guardrails (require verified /trades scan)
      const isFastAlphaDex = p.dex === "meteora-damm-v2" || p.dex === "raydium-launchlab";
      if (!micro && !isFastAlphaDex) continue;
      if (micro) {
        if (micro.hunterMode === "WASH_ONLY" || micro.hunterMode === "DUMP_TRAP" || micro.hunterMode === "BOTH_DRAINING" || micro.hunterMode === "LP_PULL_RUG" || micro.hunterMode === "BOT_ABSORBING") continue;
        if ((micro.orgNetUsd || 0) < 0) continue;
        if (micro.botPct >= 80) continue;
      }

      // Track armed coils (TDZ bug fixed!)
      if (micro && micro.hunterMode === "BOT_ABSORBING" && micro.botNetUsd >= 150 && (isLaunchpad || volToLiq >= 0.8)) {
        copilotArmed.set(p.addr, {
          poolAddr: p.addr, name: p.name, dex: p.dex, liq: Math.round(p.liq),
          volToLiq: +volToLiq.toFixed(2), wash, buyPct: Math.round(buyRatio * 100),
          botNetUsd: micro.botNetUsd, orgNetUsd: micro.orgNetUsd, ts: now
        });
      }

      // Avoid vertical blowoff chasing or active crash knives
      if (chg5m > 35 || chg5m < 0.5 || chg1h < -3) continue; // Don't lock out +20% G1 Ignite bars!
      if (copilotOpen.has(p.addr)) continue;
      let dup = false; for (const op of copilotOpen.values()) if (op.baseTok === p.baseTok) { dup = true; break; }
      const lastCd = Math.max(copilotCooldown.get(p.baseTok) || 0, copilotCooldown.get(p.addr) || 0);
      if (dup || now < lastCd) continue;
      const avgTx = totalTx > 0 ? p.vol1h / totalTx : 0;
      if (avgTx > 0 && avgTx < 20) continue; // Block <$20/tx $1 sybil micro-bump farms

      const isFlywheel = !!(micro && micro.hunterMode === "FLYWHEEL_MODE" && micro.botNetUsd >= 180 && micro.orgNetUsd >= 180);
      const isStealthMev = p.liq >= 4500 && p.liq <= 35000 && wash <= 2.5 && avgTx >= 55 && volToLiq >= 0.35 && volToLiq < 1.5 && chg5m >= 0.3 && chg5m <= 10;
      const isGear2 = (volToLiq >= 1.5 && buyRatio >= 0.60 && totalTx >= 25) || (isLaunchpad && isFlywheel && volToLiq >= 1.2);
      const isGear1 = !isGear2 && (
        (volToLiq >= 0.6 && buyRatio >= 0.56 && totalTx >= 20 && chg5m > 0 && chg1h > -12) ||
        (isFlywheel && buyRatio >= 0.52 && (volToLiq >= 0.25 || p.vol1h >= 8000))
      );
      if (p.dex === "pumpswap" && !isStealthMev && !isFlywheel) continue;
      if (!isGear2 && !isStealthMev && !isGear1) continue;

      const score = (p.dex === "meteora-damm-v2" ? 80 : 0) + (isGear2 ? 100 : 0) + (isFlywheel ? 40 : 0) + (volToLiq * 15) + (buyRatio * 30) - (wash * 5);
      candidates.push({
        p, micro, wash, volToLiq, buyRatio, chg5m, chg1h, isFlywheel,
        gear: isGear2 ? "GEAR2_SURGE" : (isStealthMev ? "STEALTH_MEV" : "GEAR1_CHURN"),
        trigger: isGear2
          ? (isFlywheel ? "G2_FLYWHEEL_SURGE" : "G2_CLEAN_SURGE")
          : (isStealthMev ? "STEALTH_MEV_BUILD" : "G1_MOVER_CHURN"),
        score
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates) {
      if (copilotOpen.size >= 5) break;
      // Confirm 1m CoinGecko candle isn't mid-dump before entering
      const entryCandle = await fetchLiveCandleChurn(c.p.addr);
      if (!entryCandle) continue;
      if (entryCandle.heavyRedBar || entryCandle.redVolPct >= 58 || entryCandle.inMacroDowntrend) continue;
      if (entryCandle.volDead || (entryCandle.staleSec || 0) > 120 || entryCandle.greenStreak >= 5) continue;
      if ((entryCandle.ext15m || 0) > 65) continue;
      if (entryCandle.livePct <= 0 && !entryCandle.isFirstRedShelf) continue;
      const entryPrice = (entryCandle && entryCandle.px > 0) ? entryCandle.px : c.p.price;
      copilotOpen.set(c.p.addr, {
        poolAddr: c.p.addr, baseTok: c.p.baseTok, name: c.p.name, dex: c.p.dex,
        gear: c.gear, entryTs: now, entryPrice,
        peakPct: 0, lastPct: 0, armedTrail: false,
        liq: Math.round(c.p.liq), volToLiq: +c.volToLiq.toFixed(2), wash: c.wash, buyPct: Math.round(c.buyRatio * 100),
        lastMode: c.micro?.hunterMode || "TAPE_FLOW",
        trigger: c.trigger,
        botNetUsd: c.micro?.botNetUsd || 0, orgNetUsd: c.micro?.orgNetUsd || 0,
        candle: entryCandle ? { g: entryCandle.greenStreak, r: entryCandle.redStreak, barPct: entryCandle.livePct, redVolPct: entryCandle.redVolPct } : null
      });
      saveOpenState();
    }

    for (const [k, v] of copilotArmed.entries()) if (now - v.ts > 25 * 60_000) copilotArmed.delete(k);
  } catch (err) {
    console.error("[COPILOT_ERR]", err?.message || err);
  } finally {
    copilotStepping = false;
  }
}

function getCopilotState() {
  let wins = 0, netPct = 0, gp = 0, gl = 0;
  for (const c of copilotClosed) { netPct += c.netPct; if (c.netPct > 0) { wins++; gp += c.netPct; } else gl += Math.abs(c.netPct); }
  const n = copilotClosed.length;
  return {
    updatedAt: new Date().toISOString(),
    armed: [...copilotArmed.values()].slice(0, 8),
    open: [...copilotOpen.values()],
    closed: copilotClosed,
    stats: { n, wins, winRate: n ? Math.round((wins / n) * 100) : 0, netPct: +netPct.toFixed(2), profitFactor: gl > 0 ? +(gp / gl).toFixed(2) : (gp > 0 ? 99 : 0) }
  };
}

function startBackgroundLoops() {
  void refreshMacro();
  void refreshAllFeeds().then(() => constantMevHunterLoop()).then(() => stepCopilot(false));
  setInterval(refreshMacro, 60_000).unref();
  setInterval(refreshAllFeeds, 45_000).unref();
  setInterval(() => { void constantMevHunterLoop().then(() => stepCopilot(false)); }, 35_000).unref();
  setInterval(() => { if (copilotOpen.size > 0) void stepCopilot(true); }, 18_000).unref();
}

module.exports = {
  macroCache, startBackgroundLoops, getMatrix, buildPoolXray,
  getWalletDossier, backtraceSolFunder, addFlag, removeFlag,
  getFlags: () => flagged, getCopilotState
};
