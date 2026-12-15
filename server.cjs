#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const engine = require("./engine.cjs");

const PORT = Number(process.env.PORT) || 3281;
const UI_PATH = path.join(__dirname, "ui.html");

engine.startBackgroundLoops();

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
