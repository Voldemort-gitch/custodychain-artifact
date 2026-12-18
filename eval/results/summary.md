# CustodyChain evaluation summary

Generated: 2026-12-18T10:24:11.879Z

All figures are from simulated demo workloads. Gas is EVM gas on Solidity 0.8.26 (optimizer runs=200). Local latency/throughput is Hardhat in-process automine, not Sepolia network latency. The final-certificate baseline records only one end-of-chain certificate per batch and no custody history.

## RQ1 — Earlier detection than end-of-chain certification

- Finite-delay scenarios: 20 stage × delay combinations; flagged rate **1**; mean lead time **173.8s** (range 50–330s).
- Permanent stalls: stage-wise detection **100%** (mean 116.3s after registration); end-only detection **0%** because a batch that never completes never reaches certificate issuance.

Mean lead time by injected extra delay (averaged over the four stages):

| Extra delay (s) | Mean lead time vs end-only (s) |
|---:|---:|
| 70 | 103.8 |
| 90 | 123.8 |
| 120 | 153.8 |
| 180 | 213.8 |
| 240 | 273.8 |

## RQ2 — Gas, latency and throughput at scale

Per-operation gas (from the 18-batch scale):

| Operation | Mean gas | Mean local latency (ms) |
|---|---:|---:|
| `registerBatch` | 158557 | 2.414 |
| `transferCustody` | 139888 | 2.298 |
| `flagStalled` | 33304 | 2.474 |
| `markDiverted` | 32903 | 1.969 |

- Full completed batch (register + 4 transfers): **718110.2 gas** (22.1% register / 77.9% transfers).
- Final-certificate-only baseline: **135723 gas** per batch → CustodyChain costs **5.29×** the gas of an end-only certificate for 4 handoffs of visibility.
- Theoretical full batches per 30M-gas block (upper bound, ignoring tx overhead): **41**.

| Batches | Full-chain gas/batch | getAllBatches mean (ms) | getBatch #1 mean (ms) | History (Completed) mean (ms) | Local tx/s (Hardhat) |
|---:|---:|---:|---:|---:|---:|
| 18 | 718110.2 | 3.228 | 0.557 | 0.884 | 425 |
| 50 | 717669.2 | 9.771 | 1.135 | 0.585 | 708.2 |
| 100 | 717961.3 | 20.166 | 1.128 | 1.383 | 531.6 |

Centralized in-memory reference (not tamper-evident/durable): mean write **0.151 µs** over 2000 operations.

## RQ3 — Sensitivity to threshold and workload vs baselines

Simulated 1000 batches per workload, 15% with an injected +90s stall. Threshold detector flags a stalled stage at the threshold; the end-only baseline flags at completion when cycle time exceeds 4×normal-max SLA.

| Workload (normal stage s) | End-only TPR / FPR / mean detect (s) | T=60 TPR / FPR / precision | T=120 TPR / FPR | Zero-FPR thresholds (s) |
|---|---|---|---|---|
| light (10–25s) | 1 / 0 / 159.2 | 1 / 0 / 1 | 0 / 0 | 30, 45, 60, 90, 120, 150, 180, 240 |
| demo (25–50s) | 0.985 / 0 / 239.7 | 1 / 0 / 1 | 0.803 / 0 | 60, 90, 120, 150, 180, 240 |
| heavy (50–90s) | 0.652 / 0 / 383.1 | 1 / 0.995 / 0.162 | 1 / 0 | 120, 150, 180, 240 |

Reading: the 60s demo threshold gives zero false positives when normal stage times stay below 60s (light/demo workloads) and detects all injected stalls; on the heavy workload (normal stages 50–90s) the threshold must be raised to ≥120s to avoid near-universal false alarms.

