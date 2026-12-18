# CustodyChain

A cloud-blockchain framework prototype for transparent e-waste custody tracking and Extended Producer Responsibility (EPR) compliance in India, mapped to SDG 12, Target 12.5.

CustodyChain models every custody handoff — Consumer → Collector → Aggregator → Recycler — as an individual on-chain transaction. It supports stage-wise stall detection (permissionless `flagStalled`, plus an optional polling keeper) and owner-recorded diversion flags before the end of the chain (simulating leakage into the informal sector).

> **All data in this system is simulated.** No numbers shown in the UI represent real CPCB/MeitY statistics or real industry data.

## Architecture

```
┌────────────────────┐      ┌─────────────────────┐
│  React + Tailwind  │ HTTP │  Express API        │
│  regulator         │────▶│  ethers.js client   │
│  dashboard         │      │        │            │
└────────────────────┘      │        ▼            │
                            │  MongoDB Atlas      │
                            │  (entity profiles)  │
                            └────────┬────────────┘
                                     │ RPC
                                     ▼
                          ┌──────────────────────┐
                          │ CustodyChain.sol     │
                          │ Sepolia testnet      │
                          │ (Hardhat for dev)    │
                          └──────────────────────┘
```

- **Smart contract** (`contracts/CustodyChain.sol`): batch registry, strict stage transitions, stall/diversion flagging, transfer history. Deployed to Sepolia; developed/tested against the local Hardhat Network.
- **Backend** (`backend/`, Express + ethers.js): wraps contract calls, indexes transfer events into MongoDB Atlas, merges on-chain state with off-chain entity profiles, serves dashboard stats.
- **Frontend** (`frontend/`, React + Tailwind CSS): overview dashboard with compliance stats, batch detail timeline, register/transfer forms, entity management.
- **Off-chain store**: MongoDB Atlas holds only data too costly to put on-chain (entity profiles: name, role, simulated location).

## Tool choices

Where a choice was left open, the following were picked and used consistently throughout:

| Choice | Decision | Reason |
|---|---|---|
| Web3 library | **ethers.js v6** | Clean contract abstraction, no extra peer deps |
| RPC provider | **Alchemy** | Free tier, reliable Sepolia endpoint |
| Backend host | **Render** | Free-tier web service, simple env-var config |
| Frontend host | **Vercel** | Free tier, zero-config CRA/Vite deploys |
| Package manager | **npm** | Ships with Node; no extra tooling |

## Development stages

The project was built in six stages:

1. **Stage 1 — Scaffold**: Hardhat project structure, toolchain install, git hygiene, docs.
2. **Stage 2 — Smart contract**: `CustodyChain.sol` (custom errors, NatSpec) + 27 deterministic Chai tests, plus 2 randomized invariant tests in the research extension (29 total).
3. **Stage 3 — Deploy & seed scripts**: `scripts/deploy.js` and `scripts/seed.js`, runnable against both local network and Sepolia.
4. **Stage 4 — Backend**: Express API covering the full route list, MongoDB Atlas wiring, smoke-tested end to end.
5. **Stage 5 — Frontend**: React + Tailwind dashboard wired to the backend.
6. **Stage 6 — Public deployment**: contract live on Sepolia with seeded demo data; backend hosted on Render; frontend hosted on Vercel.

## Local development

See [SETUP.md](SETUP.md) for exact Arch Linux setup instructions.

```bash
npm install          # install dependencies
npx hardhat compile  # compile contracts
npx hardhat test     # run the test suite (29 tests)
npx hardhat node     # local blockchain
```

## Contract deployment & seed data

```bash
npx hardhat node                                   # terminal 1
npm run deploy:local                               # terminal 2: deploy (60s stall threshold)
npm run seed:local                                 # terminal 2: seed demo batches
```

`deploy.js` writes a deployment record to `deployments/<network>.json`; `seed.js` finds the contract through that record or the `CONTRACT_ADDRESS` env var.

The seed script registers 18 simulated batches with every dashboard state represented: 5 fully Completed, 8 mid-chain OnTrack, 3 deliberately Stalled, and 2 deliberately Diverted. Locally it uses four distinct accounts for the custody roles; on Sepolia the single funded demo wallet plays all roles (the contract treats addresses as opaque custodians - roles live in off-chain profiles). Stall flagging needs the batch to sit still past the threshold: instant via EVM time travel locally, real waiting (~80 s) on Sepolia. Re-running against a populated contract is refused unless `SEED_FORCE=1`.

## Backend API

The Express backend (`backend/`) bridges the dashboard to the chain and MongoDB Atlas. It owns one operator wallet (`PRIVATE_KEY`) that submits every transaction; reads are merged on the fly: on-chain batch state + off-chain entity profiles keyed by wallet address.

```bash
cd backend
cp .env.example .env    # fill in; for local dev point SEPOLIA_RPC_URL at the Hardhat node
npm install
npm run start           # or: npm run dev (node --watch)
npm run smoke           # end-to-end check of every endpoint against a local stack
npm run test:unit       # keeper unit tests (node:test, no chain needed)
npm run keeper -- --once --dry-run   # permissionless stall keeper (optional; not enabled on Render)
# WARNING: do not run keeper against the live demo — it will flag the 8 seeded OnTrack batches once they age past 60s and change the curated 13/3/2 dashboard state.
```

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Chain reachability, database connectivity, operator address |
| POST | `/api/batches` | Register a batch (`wasteCategory`, `weightKg`) |
| GET | `/api/batches` | List batches, entity-enriched; filters `?status=&stage=&category=` |
| GET | `/api/batches/:id` | Full detail + transfer timeline + party profiles |
| POST | `/api/batches/:id/transfer` | Custody transfer (`toAddress`) |
| POST | `/api/batches/:id/flag-stalled` | Permissionless stall check |
| POST | `/api/batches/:id/mark-diverted` | Owner-only administrative action |
| GET / POST | `/api/entities` | Manage simulated entity profiles |
| GET | `/api/stats` | Totals, status percentages, tracked weight, avg time-to-completion, explicit leakage proxy (`leakage` object) |

Behaviour worth knowing:

- **Operator model**: transfers are custodian-gated on chain, so the API returns a precise `409 not_custodian` if a batch's current holder is another wallet. On the public demo the single demo wallet plays all roles; this *does* reject transfers from a seeded batch once custody has moved to another address. Use a custom recipient equal to the current custodian, or transfer only a freshly registered batch, during a demo.
- **Graceful degradation**: if Atlas is unreachable, entity endpoints serve the bundled seed profiles from an in-memory fallback (writes last until restart) while chain reads/writes keep working; `/api/health` reports `degraded` and `database.mode: "memory-fallback"`.
- **On-chain reverts** are decoded into named errors (`threshold_not_reached`, `already_diverted`, ...) as 409 responses before gas is wasted where possible.

### Backend deployment (Render, used in Stage 6)

- New **Web Service** from the repository, root directory `backend/`
- Build command: `npm install` · Start command: `npm start`
- Environment variables: `SEPOLIA_RPC_URL`, `PRIVATE_KEY`, `CONTRACT_ADDRESS`, `MONGODB_URI`, `FRONTEND_ORIGIN` (set `PORT` only if you do not want Render's default)

## Frontend dashboard

React 19 + Tailwind CSS 4, built with Vite. Plain regulator-facing styling: slate/white palette, no gradients or decoration; a footer disclaimer marks all figures as simulated.

```bash
cd frontend
npm install
npm run dev      # dev server with API proxy to http://127.0.0.1:3001
npm run build    # production bundle in dist/
```

The API base URL is read from `REACT_APP_API_BASE_URL`; when unset during development, calls go to the relative `/api` path which Vite proxies to the local backend.

Views:

| View | Route | Covers |
|---|---|---|
| Overview dashboard | `/` | Stat cards (total, % on-track/stalled/diverted, weight, avg completion), sortable + filterable batch table, register-batch form |
| Batch detail | `/batches/:id` | Consumer→Collector→Aggregator→Recycler stepper with per-stage party/timestamps, transfer history, metadata |
| Transfer custody | on batch detail | Party selector filtered by the next stage's role, or custom address; live stage update after mining |
| Compliance actions | on batch detail | Admin-gated "Flag stalled check" / "Mark diverted" with confirmations |
| Entities | `/entities` | List profiles grouped by role + create form |

Every view has explicit loading, error (with retry), and empty states; mutations confirm via toasts and refresh affected lists without a manual browser reload. Rejected actions surface the backend's precise messages (e.g. custodian-gating or stall-threshold rejections).

### Frontend deployment (Vercel, used in Stage 6)

- Import the repository, root directory `frontend/` (Vite is auto-detected)
- Build command: `npm run build` · Output directory: `dist`
- Environment variable: `REACT_APP_API_BASE_URL=https://<render-backend>/api`

## Deployment

The live deployment follows the sequence below; repeat it to redeploy from scratch.

1. **RPC endpoint** - create an Alchemy app for Ethereum Sepolia and copy its HTTPS URL into `SEPOLIA_RPC_URL`.
2. **Demo wallet** - run `npm run wallet:create`, paste the printed `PRIVATE_KEY` line into `.env`, then fund the printed address via a faucet ([sepoliafaucet.com](https://sepoliafaucet.com), [Google Cloud Web3 faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia)). About 0.02 ETH covers deploy + seed. This key must be the dedicated demo key - never a personal wallet.
3. **Pre-flight** - `npm run preflight:sepolia` verifies the RPC, chain id, balance, and contract address before any gas is spent.
4. **Deploy the contract** - `npm run deploy:sepolia`; the address lands in `deployments/sepolia.json`.
5. **Database** - create a free Atlas M0 cluster; allow network access from `0.0.0.0/0` (Render's egress IPs vary); copy the connection string as `MONGODB_URI`. Then seed the demo entity profiles into Atlas: `cd backend && npm run seed:entities` (idempotent upsert of `backend/data/entities.seed.json`).
6. **Backend on Render** - create a Blueprint from this repo (`render.yaml` provisions it: root dir `backend/`, start `npm start`, health check `/api/health`) or follow [the manual steps](#backend-deployment-render-used-in-stage-6). Fill in the secret env vars in the dashboard. Do not set a fixed `PORT` - Render injects its own and health checks bind to it.
7. **Seed the demo data** - set `CONTRACT_ADDRESS` from step 4, then `npm run seed:sepolia`. Expect roughly 10-15 minutes: ~55 transactions plus real-time stall-threshold waits.
8. **Frontend on Vercel** - import the repo with root directory `frontend/` (`vercel.json` handles the build output and SPA rewrites); set `REACT_APP_API_BASE_URL=https://<render-url>/api`. The variable is baked in at build time, so redeploy after changing it.
9. **Close the loop** - add the Vercel URL to `FRONTEND_ORIGIN` on Render and redeploy the backend so CORS accepts the dashboard origin.

Redeploying later: repeat steps 3-4 (a fresh contract means re-seeding), then update `CONTRACT_ADDRESS` on Render.

## Public demo URL

- Frontend: **https://custodychain-xi.vercel.app**
- Backend API: **https://custodychain-api.onrender.com** (health: `/api/health`)

The Sepolia deployment is seeded with 18 simulated batches and entity profiles for every custody role; free-tier services may take ~50 s to wake on the first request after idle.

## Contributions

1. **End-to-end custody chain modeling** — each handoff is a discrete `transferCustody` transaction recorded on-chain with sender, receiver, stage pair, and timestamp; there is no single final attestation.
2. **Stage-wise compliance verification** — permissionless `flagStalled` marks batches that exceed the stage time limit (`stallThresholdSeconds`) as `Stalled` (the optional `backend/scripts/keeper.js` polls and submits eligible flags); `markDiverted` is an owner action that records confirmed diversion. Both statuses are visible before end-of-chain certificate issuance.
3. **Informal-sector leakage measurement** — `/api/stats` reports an explicit `leakage` proxy: flagged batches/weight, stalled (at-risk) vs diverted (confirmed) weight, percentage of batches/weight flagged, and by-category/by-stage breakdowns. These are batch weights in a simulated model, not measured physical loss.

## Repository layout

```
contracts/   CustodyChain.sol - batch registry, stage transitions, compliance flagging
scripts/     deploy.js, seed.js, preflight.js, create-wallet.js
test/        Hardhat + Chai suite: 27 deterministic tests + 2 randomized invariant tests
backend/     Express API (src/routes, src/keeper.js, src/contract.js, src/db.js), keeper CLI, smoke/unit tests
frontend/    React + Tailwind dashboard (Vite)
eval/        Reproducible RQ1–RQ3 evaluation scripts, results and live snapshots
docs/        Formal state machine/invariants/threat model + paper figures
```

## Research evaluation

Reproduce the research experiments from the repo root:

```bash
npm run eval:all        # bench + simulate + markdown summary
npm run test:unit --prefix backend   # keeper unit tests
npx hardhat test        # 29 tests incl. randomized invariants
```

- **Formal model & threat model**: [`docs/formal-model.md`](docs/formal-model.md)
- **Evaluation methodology**: [`eval/README.md`](eval/README.md)
- **Paper-ready tables**: [`eval/results/summary.md`](eval/results/summary.md)

Highlights from simulated workloads (details in the links above):

- **RQ1 (earlier detection)**: stage-wise detection precedes end-only certification by mean 173.8s across finite-delay scenarios (range 50–330s); permanent stalls are detected 100% stage-wise vs 0% by an end-only baseline.
- **RQ2 (gas/scale)**: ~718k gas per full 5-transaction lifecycle (register + 4 handoffs) vs ~136k gas for a final-certificate-only baseline (5.27–5.29×); view aggregation scales linearly (≈3→20ms local at 18→100 batches across runs); local Hardhat throughput varies by run (observed ≈425–906 tx/s, not public-network latency).
- **RQ3 (threshold sensitivity)**: 60s threshold achieves zero false positives on light/demo workloads but must be raised to ≥120s on the heavy workload (normal stage times 50–90s).

`eval/live-metrics.json` and `eval/live-entities.json` are fresh point-in-time
snapshots captured from the public deployment (`npm run eval:live`) after
the September/October outage fix and the `leakage` rollout: 18 batches, 7
entities, Atlas connected, and leakage `flaggedBatches=5`,
`flaggedWeightKg=52` (25 stalled + 27 diverted; 27.8% of batches, 32.7% of
weight). All values are simulated.

## License

Released under the MIT License. See [LICENSE](LICENSE).
