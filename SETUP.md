# SETUP.md — CustodyChain on Arch Linux

## Prerequisites

Node.js, npm, and git are the only system-level requirements. Verify versions:

```bash
node -v   # LTS expected; project developed against Node 26.x
npm -v
git --version
```

If missing:

```bash
sudo pacman -S nodejs npm git
```

Notes for Arch specifically:

- Keep Node on a current release compatible with Hardhat. If multiple versions are needed, use `nvm` (`yay -S nvm`) rather than mixing repo packages.
- **Do not install `solc`, Ganache, or Truffle.** Hardhat manages the Solidity compiler version per-project (downloaded automatically into `cache/` on first compile). Hardhat is installed as a local dev dependency only — never globally, never via pacman.

## Project setup

```bash
git clone <repo-url> custodychain   # or use existing checkout
cd custodychain

npm install                         # installs hardhat + toolbox locally (no -g)
```

## Environment variables

Copy the example file and fill in values as later stages require them:

```bash
cp .env.example .env
```

| Variable | Used by | Purpose |
|---|---|---|
| `SEPOLIA_RPC_URL` | hardhat config, deploy scripts | Alchemy/Infura HTTPS endpoint for Sepolia |
| `PRIVATE_KEY` | deploy scripts | Dedicated demo wallet key only — never a personal wallet |
| `CONTRACT_ADDRESS` | backend (Stage 4) | Deployed CustodyChain address |
| `MONGODB_URI` | backend (Stage 4) | MongoDB Atlas connection string |
| `PORT` | backend (Stage 4) | Express listen port |
| `FRONTEND_ORIGIN` | backend (Stage 4) | CORS allow-list value |
| `REACT_APP_API_BASE_URL` | frontend (Stage 5) | Deployed backend URL |

`.env` is git-ignored and must never be committed.

## Common commands (root package)

```bash
npx hardhat compile    # compile contracts
npx hardhat test       # run Chai test suite (29 tests)
npx hardhat node       # start local blockchain on 127.0.0.1:8545

npm run deploy:local   # deploy to the local node (60s stall threshold)
npm run seed:local     # seed 18 demo batches against the local deployment

npm run deploy:sepolia # deploy to Sepolia testnet (Stage 6; needs env vars + faucet-funded demo wallet)
npm run seed:sepolia   # seed the public demo contract on Sepolia
```

## Deploying and seeding locally

```bash
npx hardhat node      # keep this running in its own terminal
npm run deploy:local  # in a second terminal
npm run seed:local
```

- `deploy.js` writes `deployments/localhost.json` containing the contract address.
- `seed.js` resolves the contract from the `CONTRACT_ADDRESS` env var first, then from `deployments/<network>.json`.
- Seeding registers 18 batches: 5 Completed, 8 mid-chain OnTrack, 3 Stalled, 2 Diverted, using four local accounts for the custody roles.
- The seed refuses to run twice against populated data; set `SEED_FORCE=1` to append anyway.

## Backend (Stage 4)

```bash
cd backend
cp .env.example .env   # then fill in the values
npm install
npm run dev            # node --watch src/server.js
```

Environment values:

- `SEPOLIA_RPC_URL` / `PRIVATE_KEY` / `CONTRACT_ADDRESS` - for local development point the RPC at `http://127.0.0.1:8545`, use a throwaway Hardhat account key, and the address from `deployments/localhost.json`. For production these are the Sepolia endpoint and the faucet-funded demo wallet.
- `MONGODB_URI` - MongoDB Atlas connection string: create a free M0 cluster, add a database user, and allow network access from your IP (or `0.0.0.0/0` for cloud hosts like Render).
- `FRONTEND_ORIGIN` - the dashboard origin for CORS; leave empty locally.

A local MongoDB container is a convenient alternative to Atlas while developing:

```bash
docker run -d --name custodychain-mongo -p 27017:27017 mongo:7
# MONGODB_URI=mongodb://127.0.0.1:27017/custodychain
```

With the Hardhat node running, deployed, and seeded, verify the whole stack:

```bash
npm run smoke    # 19 end-to-end checks across every endpoint, exits non-zero on failure
```

## Frontend (Stage 5)

```bash
cd frontend
npm install
npm run dev
```

Open the printed URL (default http://localhost:5173). With `REACT_APP_API_BASE_URL` unset, API calls go to `/api` and are proxied to the backend on port 3001 - so the full local demo is:

```bash
# terminal 1: npx hardhat node
# terminal 2: npm run deploy:local && npm run seed:local   (repo root)
# terminal 3: cd backend  && cp .env.example .env && npm run dev
# terminal 4: cd frontend && npm run dev
```

For a production bundle: `npm run build` (output in `dist/`, preview with `npm run preview`). Set `REACT_APP_API_BASE_URL` to the deployed backend URL when building for Vercel.

## Deploying and seeding on Sepolia

Before touching the public chain, run the pre-flight checks - they verify the RPC endpoint, chain id, wallet balance, and contract address without spending gas:

```bash
npm run preflight:sepolia
```

Generate the dedicated demo wallet (prints its key once for `.env`; never a personal key), then fund the printed address via a Sepolia faucet:

```bash
npm run wallet:create
```

The full go-live sequence lives in the README's "Public deployment runbook (Stage 6)" section. Requires `SEPOLIA_RPC_URL` and `PRIVATE_KEY` in `.env`. Both deploy and seed scripts pre-flight check these variables and fail with a clear message.

Notes for the public chain:

- No EVM time travel exists on Sepolia, so `seed.js` waits in real time (~80 s) once per run for stall flagging; with ~55 transactions total, expect the full seed to take several minutes of block-time waiting.
- With a single funded demo wallet, that one address plays all four custody roles locally distinct accounts play them. The data remains simulated either way; role identity is an off-chain concern by design.
- The resulting address goes into `CONTRACT_ADDRESS` for the backend stage.

## Sepolia demo wallet (Stage 6)

A dedicated wallet will be generated programmatically with ethers.js when deployment begins. It is funded exclusively through a public Sepolia faucet using its public address. Personal wallets or real-funds keys are never used in this project.

## MongoDB Atlas

Create a free-tier Atlas cluster, add a database user, and allow network access from the backend host. The connection string goes into `MONGODB_URI` once Stage 4 starts.
