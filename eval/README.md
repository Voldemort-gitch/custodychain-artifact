# Evaluation artifacts

Reproducible evaluation for the CustodyChain research questions. All values
are from simulated demo workloads; gas is deterministic EVM gas from Solidity
0.8.26, and local latency/throughput is Hardhat in-process automine (not
Sepolia network latency).

## Reproduce everything

From the repo root:

```bash
npm run eval:all
# equivalent to:
npm run eval:bench      # npx hardhat run eval/bench.js
npm run eval:simulate   # node eval/simulate.js
npm run eval:summary    # node eval/summarize.js
npm run eval:live       # optional: refresh live snapshots from the deployment
```

Generated files:

| File | Contents |
|---|---|
| `results/benchmark.json` | RQ2: per-op gas, full-chain gas, baseline gas/cost ratio, view-call scaling (18/50/100 batches), local latency/throughput, centralized-memory reference |
| `results/rq1_rq3.json` | RQ1: stage-wise vs end-only detection lead times; RQ3: threshold × workload sensitivity |
| `results/summary.md` | Paper-ready markdown summary with tables |

## Research question definitions

- **RQ1 — Earlier detection than end-of-chain certification?**
  Simulates 4-stage batches with nominal durations `[35, 45, 30, 40]`s and an
  injected extra delay `δ` (70–240s) at one stage. Stage-wise detection uses
  `flagStalled` at the 60s threshold; the end-only baseline checks only at
  completion (and never sees a permanent stall). Diversion is manual in the
  prototype and is not modelled as an automatic detector.
- **RQ2 — Gas, latency and throughput at scale?**
  Benchmarks the real Solidity contracts at 18/50/100 batches on an in-process
  Hardhat network with the same 18-batch outcome mix as the demo seed.
  Compares a full 5-transaction CustodyChain lifecycle against
  `contracts/benchmarks/FinalCertificateBaseline.sol`, a one-transaction
  final-certificate-only baseline. Throughput reports local Hardhat tx/s and
  a theoretical 30M-gas block capacity, not public-chain throughput.
- **RQ3 — Sensitivity to threshold and workload vs baselines?**
  Sweeps stall threshold 15–240s over three stage-duration workloads
  (light 10–25s, demo 25–50s, heavy 50–90s) with 15% injected stalls (+90s),
  1000 batches per workload. Compares TPR/FPR/precision and detection time
  against an end-only SLA baseline (`4 × normalMax` seconds).

## Explicit leakage metric

`GET /api/stats` includes a nested `leakage` object computed from all
on-chain batches:

- `flaggedBatches = Stalled + Diverted`
- `flaggedWeightKg = stalledWeightKg + divertedWeightKg`
- `percentFlaggedWeight = 100 × flaggedWeightKg / totalWeightKg`
- `percentFlaggedBatches = 100 × flaggedBatches / totalBatches`
- `byCategory` and `byStage` breakdowns with the same fields

`stalledWeightKg` is an at-risk proxy and `divertedWeightKg` is confirmed
diversion in the simulated model; these are batch weights, not measured
physical material loss.

## Live snapshots

Point-in-time captures from the public deployment (`npm run eval:live`).
All values are simulated.

| File | Source |
|---|---|
| `live-metrics.json` | `GET /api/health`, `GET /api/stats`, `GET /api/entities` |
| `live-entities.json` | `GET /api/entities` |

Dataset: 18 seeded batches / 159 kg / 13 OnTrack / 3 Stalled / 2 Diverted;
stall threshold 60s. Set `CUSTODYCHAIN_API` to capture from another base URL.
