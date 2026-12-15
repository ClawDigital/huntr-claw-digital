# HUNTR // CLAW DIGITAL

**Are you fast enough?**
Automation owns the trenches. **HUNTR** exposes the Solana microstructure you can't see—**let the Co-Pilot fly while you ride.**

A real-time Solana microstructure X-ray and automated Co-Pilot terminal powered by the **CoinGecko Pro API**. Built to separate real organic demand from multi-wallet MEV squads, artificial staircases, and $2 bump-wash traps across Meteora, PumpSwap, Raydium, and launchpads.

---

### Core Features

- **Three-Stage Microstructure Board**
  - **Coiling · Stealth MEV:** Detects quiet multi-wallet loading and bot accumulation before breakout.
  - **Ignition · Live Runners:** Tracks active green 1-minute staircases and automated Co-Pilot exits.
  - **Exposed · Rugs & Wash:** Flags active dump traps, bot unloading, and $2 micro-wash spam in real time.
- **Pool X-Ray & MEV Topology:** Click any pool for 1-minute CoinGecko Pro OHLCV candles overlaid with signal entries/exits, a live wallet topology graph separating bot volume from organic flow, and clickable Solscan swap verification.
- **Honest Forward-Tested Co-Pilot (4.0% Fee/Slippage Tax):** Every live signal is timestamped off CoinGecko's feed and penalized with a 4.0% round-trip fee and slippage haircut to reflect real-world Solana execution friction.
- **CoinGecko Pro Live Ticker:** Streams live SOL/BTC/ETH pricing, 24h market cap shifts, and CoinGecko Trending tokens directly in the desk header.
- **Sniper Guardrail API (`/api/guard`):** Exposes real-time pool safety, bot-vs-organic net flow, atomic MEV wallet counts, and wash-cluster flags as a clean JSON endpoint for wallets, bots, and routers.

---

### Quick Start

~~~bash
cp .env.example .env
# Add your COINGECKO_PRO_API_KEY in .env
npm install
node server.cjs
~~~

Open `http://127.0.0.1:3281`.

---

### API Endpoints

- `GET /api/matrix?group=all` — Live 3-column pool classifications & macro stats
- `GET /api/xray?pool=<POOL_ADDR>` — Full OHLCV candles, MEV topology, and mainnet swap tape
- `GET /api/guard?pool=<POOL_ADDR>` — Lightweight Sniper Guardrail JSON verdict
- `GET /api/copilot` — Live forward-tested Co-Pilot positions and verified ledger
- `GET /api/cg-ticker` — Live CoinGecko Pro market & trending ticker feed

---

*Built by [Claw Digital](https://github.com/ClawDigital) · Powered by CoinGecko Pro API.*
