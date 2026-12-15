# HUNTR // Claw Digital

**Automated Solana Long-Tail MEV Cluster Co-Pilot & Risk Guardrail Engine**  
Built for the **CoinGecko Long Tail Hackathon — Track 1: Trading & Financial Markets**.

- **Live HTTPS Demo:** https://huntr.74-208-147-73.sslip.io
- **Data Attribution:** [Powered by CoinGecko API](https://www.coingecko.com/en/api)

---

## The Problem
Traders and automated snipers on Solana's long tail see a green candle and trending volume and assume the move is organic. In reality, thin long-tail pools are frequently driven by multi-wallet wash-churn squads (`CHURN_MM`), identical decimal-clip bots (`DEC_CLUSTER`), atomic MEV relayers (`ATOMIC_MEV`), and coordinated dump traps.

**HUNTR** pairs live CoinGecko Pro on-chain discovery with real-time trade/candle forensics and a 1:1 live-tape Co-Pilot:
1. **3-Column Lifecycle Board:** Sorts live Solana pools into **COILING (Stealth MEV)** -> **IGNITION (Active Churn / Co-Pilot)** -> **EXPOSED (Dump & Fake Wash Traps)**.
2. **MEV Topology & X-Ray Modal:** Maps shared SOL funder hubs, linked bot clusters, identical clip sizes, and 1m CoinGecko OHLCV wave phases (`G1 IMPULSE` -> `G2 STAIRCASE` -> `PULL/BLEED`).
3. **Automated Co-Pilot & Guardrail API (`/api/guard`):** Evaluates live 1m candle churn and per-wallet Bot vs. Organic net flow to filter dump traps and model entries/exits with transparent fee accounting.

---

## How CoinGecko API Is Used
CoinGecko Pro API drives 100% of market discovery, pool telemetry, candle structure, and wallet profiling:
- `/onchain/networks/solana/trending_pools` & `/new_pools` — Multi-DEX long-tail pool discovery across PumpSwap, Meteora DAMM v2, Meteora DBC, and Raydium.
- `/onchain/networks/solana/dexes/{dex}/pools` — Venue-specific pool feeds.
- `/onchain/networks/solana/pools/{pool}/trades` — Live swap tape used to classify `ATOMIC_MEV`, `DEC_CLUSTER`, `CHURN_MM`, `MICRO_BUMP`, and `ORGANIC` wallets and compute per-wallet Bot vs. Organic net flow.
- `/onchain/networks/solana/pools/{pool}/ohlcv/minute` — 1-minute OHLCV candles powering the TradingView Lightweight Charts modal, wave phase classifier, and Co-Pilot churn-exit engine.
- `/onchain/wallets/{address}/pnl` — Realized PnL and token-level dossier inspection on any flagged wallet.
- `/global` & `/derivatives/underlyings` — Live macro market context in the header bar.

---

## How Solana Is Used
- **Mainnet Pool & Swap Forensics:** Tracks live Solana DEX pools (PumpSwap, Meteora DAMM v2, Meteora DBC, Raydium) with clickable **Solscan** transaction links on every swap in the live tape.
- **On-Chain SOL Master-Funder Backtracing & Revert %:** Uses read-only Solana JSON-RPC (`SOLANA_RPC_URL`) to trace shared SOL funders across bot clusters and measure transaction revert rates for atomic MEV detection.
- **Jupiter Execution Routing:** One-click **Buy on Jupiter** deep-linking pre-filled with the exact Solana base mint.
- **Bot Guardrail API (`GET /api/guard?pool=<SOLANA_POOL_ADDRESS>`):** Returns a structured JSON risk verdict (`allow`, `signal`, `hunterMode`, `riskScore`, `maxSizeMult`, `reasons`) so external Solana trading bots and AI agents can block wash/dump traps programmatically.

---

## Honest Execution & Risk Transparency
- **1:1 Live Tape Replay (1.20% RT Fee Modeled):** All Co-Pilot stats displayed in the UI are recorded directly from live CoinGecko market ticks with a flat **1.20% round-trip fee** deducted from every closed trade.
- **Visible Risk:** Thin long-tail pools carry real execution risks including sudden LP pulls, slippage gaps, and post-dump illiquidity. HUNTR logs all stop-losses and trap blocks honestly.
- **v2 Roadmap:** CoinGecko Pro API discovery paired with a Yellowstone gRPC sub-second swap-streaming spine for live validator-speed execution.

---

## Quick Start (Zero External npm Dependencies)
Requires **Node.js 18+** and a CoinGecko Pro API key.

```bash
git clone https://github.com/ClawDigital/huntr-claw-digital.git
cd huntr-claw-digital
cp .env.example .env
# Add your COINGECKO_API_KEY to .env
npm start
# Open http://127.0.0.1:3281
```

## API Endpoints
| Endpoint | Description |
| --- | --- |
| `GET /api/matrix?group=all` | Live multi-DEX pool matrix with microstructure scores |
| `GET /api/xray?pool=<addr>` | Full pool X-ray: 1m OHLCV, MEV topology, swap tape, guard verdict |
| `GET /api/guard?pool=<addr>` | Sniper/bot guardrail JSON verdict (`GREEN_ENTER` / `AMBER_ARMED` / `RED_BLOCK`) |
| `GET /api/copilot` | Live Co-Pilot open positions, armed coils, and 1:1 replay ledger |
| `GET /api/dossier?addr=<wallet>` | Wallet PnL + Solana master-funder backtrace |
