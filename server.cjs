#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const engine = require("./engine.cjs");

const PORT = Number(process.env.PORT) || 3281;
const UI_PATH = path.join(__dirname, "ui.html");

engine.startBackgroundLoops();

let cgTickerCache = { ts: 0, items: [] };
async function getCgTicker() {
  if (Date.now() - cgTickerCache.ts < 60000 && cgTickerCache.items.length) return cgTickerCache.items;
  const items = [];
  try {
    const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true", { signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      const d = await r.json();
      if (d.solana) items.push({ sym: "SOL", px: "$" + Number(d.solana.usd).toFixed(2), chg: Number(d.solana.usd_24h_change || 0) });
      if (d.bitcoin) items.push({ sym: "BTC", px: "$" + Math.round(d.bitcoin.usd).toLocaleString(), chg: Number(d.bitcoin.usd_24h_change || 0) });
      if (d.ethereum) items.push({ sym: "ETH", px: "$" + Math.round(d.ethereum.usd).toLocaleString(), chg: Number(d.ethereum.usd_24h_change || 0) });
    }
  } catch {}
  try {
    const r2 = await fetch("https://api.coingecko.com/api/v3/search/trending", { signal: AbortSignal.timeout(4000) });
    if (r2.ok) {
      const t = await r2.json();
      (t.coins || []).slice(0, 6).forEach((c, i) => {
        const it = c.item || {};
        const chg = Number(it.data?.price_change_percentage_24h?.usd || 0);
        if (it.symbol) items.push({ sym: "#" + (i + 1) + " " + it.symbol.toUpperCase(), px: it.data?.price ? ("$" + (Number(it.data.price) >= 1 ? Number(it.data.price).toLocaleString(undefined,{maximumFractionDigits:2}) : Number(it.data.price).toFixed(4))) : "TRENDING", chg });
      });
    }
  } catch {}
  if (items.length) cgTickerCache = { ts: Date.now(), items };
  return cgTickerCache.items;
}

async function getRig4LiveTxs() {
  const map = {};
  try {
    const r = await fetch("http://127.0.0.1:3284/status", { signal: AbortSignal.timeout(1500) });
    if (r.ok) {
      const d = await r.json();
      for (const ex of (d.recentExecs || [])) {
        const sig = ex.tx || ex.sig || ex.liveExitSig || ex.liveBuySig;
        const key = (ex.name || ex.symbol || "").toUpperCase();
        if (sig && sig.length > 30 && key && String(ex.event || "").includes("LIVE")) {
          map[key] = sig;
        }
      }
    }
  } catch {}
  try {
    const p = process.env.RIG4_EXEC_LOG || "";
    if (fs.existsSync(p)) {
      const lines = fs.readFileSync(p, "utf8").trim().split("\n").slice(-80);
      for (const l of lines) {
        try {
          const ex = JSON.parse(l);
          const sig = ex.tx || ex.sig || ex.liveExitSig || ex.liveBuySig;
          const key = (ex.name || ex.symbol || "").toUpperCase();
          if (sig && sig.length > 30 && key && String(ex.event || "").includes("LIVE")) map[key] = sig;
        } catch {}
      }
    }
  } catch {}
  return map;
}


function readBody(req) {
  return new Promise(res => {
    let b = "";
    req.on("data", c => { b += c; if (b.length > 64000) req.destroy(); });
    req.on("end", () => { try { res(JSON.parse(b || "{}")); } catch { res({}); } });
  });
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const json = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify(obj));
  };

  try {
    if (u.pathname === "/api/matrix") {
      const group = u.searchParams.get("group") || "all";
      return json(200, { macro: engine.macroCache, matrix: engine.getMatrix(group), flags: engine.getFlags() });
    }
    if (u.pathname === "/api/xray" || u.pathname === "/api/bubble") {
      const out = await engine.buildPoolXray(u.searchParams.get("pool"));
      return json(out.error ? 400 : 200, out);
    }
    if (u.pathname === "/api/guard") {
      const x = await engine.buildPoolXray(u.searchParams.get("pool"));
      if (x.error) return json(400, x);
      return json(200, {
        pool: x.poolAddr, name: x.poolName, dex: x.dex, baseTok: x.baseTok,
        ...x.guard,
        botNetUsd: x.micro.botNetUsd, orgNetUsd: x.micro.orgNetUsd,
        atomicBots: x.micro.atomicBots, churnBots: x.micro.churnBots,
        decClusters: x.micro.decClusters,
        surfaceTopPct: x.surfaceTopPct, linkedPct: x.linkedPct,
        trueLp: x.trueLp, topMachines: x.micro.topMachines.slice(0, 5)
      });
    }
    if (u.pathname === "/api/dossier") {
      return json(200, await engine.getWalletDossier(u.searchParams.get("addr")));
    }
    if (u.pathname === "/api/backtrace") {
      return json(200, await engine.backtraceSolFunder(u.searchParams.get("addr")));
    }
    if (u.pathname === "/api/cg-ticker") {
      return json(200, { items: await getCgTicker() });
    }
    if (u.pathname === "/api/rig4-txs") {
      return json(200, { txs: await getRig4LiveTxs() });
    }
    if (u.pathname === "/api/copilot") {
      return json(200, engine.getCopilotState());
    }
    if (u.pathname === "/api/flags") {
      if (req.method === "POST") {
        const body = await readBody(req);
        if (body.action === "delete") return json(200, engine.removeFlag(body.type, body.target));
        return json(200, engine.addFlag(body));
      }
      return json(200, engine.getFlags());
    }
    if (fs.existsSync(UI_PATH)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(fs.readFileSync(UI_PATH, "utf8"));
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Claw Digital Long-Tail API Ready — awaiting ui.html");
  } catch (e) {
    json(500, { error: e.message });
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`[LONGTAIL-UI] Claw Digital DEX & Matrix MEV Hunter listening on http://127.0.0.1:${PORT}`);
});
