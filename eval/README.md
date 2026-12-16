# Evaluation snapshots

These files are point-in-time captures from the public deployment used in the
accompanying paper. All values are simulated.

| File | Source |
|---|---|
| `live-metrics.json` | `GET /api/health`, `GET /api/stats` |
| `live-entities.json` | `GET /api/entities` |

## Capture context

- Captured: **2026-10-09** against the Sepolia deployment
  (`0xC2311870562C7E79c7ddd2Cc2c7dDF60968e9D6D`) with the Render-hosted API.
- Dataset: the seeded 18-batch demo set, with every dashboard state
  represented (Completed, mid-chain OnTrack, deliberately Stalled, and
  deliberately Diverted), plus entity profiles for each custody role.
- The stall threshold in the deployed contract is 60 seconds.

`live-metrics.json` bundles the health and stats responses captured together,
so the `captured_at` field describes the snapshot as a whole. The free-tier
hosting and database services may sleep or degrade between captures; the
snapshot records the state at capture time rather than a live reading.
