# Formal State Machine, Invariants and Threat Model

This document defines the custody state machine implemented in
`contracts/CustodyChain.sol`, the invariants enforced on-chain, the
assumptions made by the prototype, and the threat model. It accompanies the
randomized invariant suite in `test/CustodyChain.invariants.test.js`.

## 1. State model

A batch record is a tuple:

```
B = (batchId, wasteCategory, weightKg, stage, status, custodian, createdAt, lastMovedAt)
```

- `batchId ∈ N+`, assigned sequentially from 1.
- `wasteCategory ∈ {Mobile, Laptop, Battery, PCB, Other}`.
- `weightKg ∈ N+` (kilogram units, simulated).
- `stage ∈ {Consumer=0, Collector=1, Aggregator=2, Recycler=3, Completed=4}`.
- `status ∈ {OnTrack=0, Stalled=1, Diverted=2}`.
- `custodian ∈ Address` (nonzero; initially `msg.sender` at registration).
- `createdAt, lastMovedAt ∈ Timestamp` (block timestamps).
- `history(B) = [t_1, …, t_k]`, where each transfer record contains
  `(fromAddress, toAddress, fromStage, toStage, timestamp)`.

Global state:

```
owner ∈ Address                         // deployer / regulator role
stallThresholdSeconds ∈ N+              // 60 in the demo deployment
nextBatchId ∈ N+                        // next id to assign
```

## 2. Transition relation

Let `now = block.timestamp` and `T = stallThresholdSeconds`.

| Transition | Preconditions | Post-state |
|---|---|---|
| `registerBatch(cat, w)` | `w > 0` | new `B` with stage `Consumer`, status `OnTrack`, custodian `msg.sender`, `createdAt = lastMovedAt = now`, empty history |
| `transferCustody(id, to)` | batch exists; `msg.sender == custodian`; `to != 0`; `status != Diverted`; `stage != Completed` | `stage := stage + 1`; `custodian := to`; `status := OnTrack`; `lastMovedAt := now`; append transfer `(msg.sender, to, oldStage, stage)` |
| `flagStalled(id)` | batch exists; `status != Diverted`; `status != Stalled`; `stage != Completed`; `now - lastMovedAt >= T` | `status := Stalled` (stage/custodian unchanged) |
| `markDiverted(id)` | caller is `owner`; batch exists; `status != Diverted` | `status := Diverted` (stage/custodian unchanged; terminal) |

All state-changing functions revert on any failed precondition via custom
errors (`BatchNotFound`, `NotAuthorized`, `InvalidAddress`,
`InvalidStageTransition`, `BatchAlreadyDiverted`, `BatchAlreadyStalled`,
`BatchCompleted`, `StallThresholdNotReached`, `InvalidWeight`).

View functions mirror the state: `getBatch`, `getBatchHistory`,
`getAllBatches`, `getNextStage`, `totalBatches`, `owner`,
`stallThresholdSeconds`.

## 3. Invariants

Each invariant is enforced by construction in the contract and exercised by
tests (existing deterministic suite plus randomized state-machine tests).

| ID | Invariant | Enforcement |
|---|---|---|
| **I1 — Existence** | `batchId` exists iff `1 <= batchId < nextBatchId`. | `_exists` guard on every batch function |
| **I2 — Strict progression** | If a transfer succeeds, `newStage = oldStage + 1`; stages never skip or reverse. Callers cannot pass a target stage. | `Stage(uint8(fromStage) + 1)` in `transferCustody`; `getNextStage`; tests C/D and randomized suite |
| **I3 — Custodian gating** | Only the current custodian can call `transferCustody` for a batch. | `batch.currentCustodian != msg.sender` check |
| **I4 — History integrity** | Every successful transfer appends exactly one record; history length equals numeric stage (0…4) and records are chronological with exact stage pairs. | Only `transferCustody` writes `s_transferHistory`; append-only |
| **I5 — Custodian consistency** | For a batch with `k` transfers, `custodian` equals the `toAddress` of transfer `k`; for `k=0`, it equals the registrant. | Updated atomically in `transferCustody`; randomized suite |
| **I6 — Completion is terminal** | A `Completed` batch cannot transfer or be flagged Stalled. | Explicit `Completed` checks in `transferCustody`, `flagStalled`, `getNextStage` |
| **I7 — Diversion is terminal** | A `Diverted` batch cannot transfer, be flagged Stalled, or be re-diverted. Diversion takes precedence over stalling. | Explicit `Diverted` checks in all three mutation paths |
| **I8 — Stall timing** | `Stalled` is reachable only when `now - lastMovedAt >= T` and stage is not `Completed`; a subsequent successful transfer resets `Stalled` to `OnTrack` and refreshes `lastMovedAt`. | `flagStalled` threshold check; `transferCustody` reset; tests H/I and randomized suite |
| **I9 — Ownership** | Only `owner` can mark a batch `Diverted`; non-owners always revert `NotAuthorized`. | `onlyOwner` modifier; tests E and randomized suite |
| **I10 — Monotonic timestamps** | `createdAt <= transfer timestamps` and history timestamps are nondecreasing; `lastMovedAt` equals the latest transfer timestamp or `createdAt`. | Numeric block timestamps; randomized suite checks against model |
| **I11 — Next stage view** | `getNextStage(id)` returns `stage + 1` for non-Completed batches and reverts `InvalidStageTransition` for Completed. | `getNextStage` implementation; randomized suite |

The randomized suite (`test/CustodyChain.invariants.test.js`) runs 160
deterministic pseudo-random actions over up to 12 batches and checks the
reference model against on-chain state, history, timestamps, status and
`getNextStage` after each action and in full every 20 actions. A second test
checks terminal behavior of Completed and Diverted batches under all action
types after time advances.

## 4. Assumptions and trust boundaries

| Component | Assumption | Consequence if violated |
|---|---|---|
| Sepolia / EVM | Liveness, finality, honest block timestamps within protocol bounds | Delayed/unavailable writes; threshold measured coarsely (seconds) |
| Contract owner | Acts as regulator; key is controlled | Owner can mark any non-diverted batch Diverted, including Completed batches |
| Demo operator wallet | Single backend key owns/plays roles on the public demo | Key compromise can transfer batches for which operator is custodian; single-wallet demo cannot simulate independent parties |
| Permissionless keeper | At least one keeper polls and calls `flagStalled` after the threshold | No automatic stall flag; chain itself does not schedule calls |
| Backend API | Authenticated operator controls transaction submission | API compromise can submit transactions within the operator's authority |
| MongoDB Atlas | Stores display-only entity profiles; not trusted for custody state | Profile tampering/spoofing possible; chain state remains authoritative |
| Frontend | Untrusted display client | UI can misrender, but cannot bypass contract checks |
| Physical process | Batch weight, category and custody events are simulated inputs | No physical-world verification or sensor attestation |
| RPC provider | Returns correct chain data | Incorrect reads/liveness failure (writes still on-chain) |

## 5. Threat model

### 5.1 Protected assets

1. Custody state and history integrity (who held a batch and when).
2. Stage ordering (no skip/reverse).
3. Compliance flags (Stalled/Diverted) and their preconditions.
4. Availability of read/write paths for the demo.

### 5.2 Adversaries and mitigations

| Threat | Capability | Mitigation in prototype | Residual risk / scope |
|---|---|---|---|
| **T1 Unauthorized transfer** | Any non-custodian calls `transferCustody` | `NotAuthorized` unless `msg.sender == custodian` (I3) | Custodian key compromise remains; auth is address-based |
| **T2 Stage skip/reverse** | Caller tries to jump stages or supply arbitrary stage | Function accepts no stage parameter; next stage derived from current enum (I2) | None through public interface; enum arithmetic bounded by Completed check |
| **T3 Post-diversion movement** | Custodian or keeper tries to move/flag after diversion | `Diverted` terminal checks on transfer/stall/re-divert (I7) | Owner can divert a Completed batch post-hoc; intentional for later discovery |
| **T4 Premature stall flag** | Caller tries to flag before threshold | Timestamp check against `lastMovedAt` (I8) | Block timestamp manipulation bounded by consensus; no fine-grained clock |
| **T5 History tampering** | Nobody can edit/delete on-chain history; attacker claims false off-chain history | History only append-only on-chain; backend reads chain; UI derives timeline from chain | No off-chain signature/audit anchor for entity metadata |
| **T6 Spurious/repeated flags** | Spammer calls `flagStalled` repeatedly | Flag must be eligible; already Stalled/Diverted reverts; spam pays gas | Permissionless griefing only after threshold and only changes Stalled state |
| **T7 Owner abuse / centralization** | Owner marks any batch Diverted | Owner-only check (I9); diversion is explicit and event-logged | Owner can censor/mark honest batches; no appeal/multisig/governance in prototype |
| **T8 Keeper liveness** | No keeper runs | Permissionless design allows anyone to call; API exposes `flag-stalled`; `scripts/keeper.js` provides automated option | Not autonomous on-chain; demo does not enable keeper by default so seeded states remain reproducible |
| **T9 Off-chain profile spoofing** | Caller creates/edits entity profiles or backend DB compromised | Profiles are display-only; chain stores only addresses; fallback seed is fixed | `POST /api/entities` is unauthenticated in the prototype; names/locations can be spoofed |
| **T10 Operator/API compromise** | Attacker controls backend key | Chain enforces custodianship; non-custodian requests fail; amount/category validated | On single-operator demo the key is custodian of seeded batches; use dedicated test key and mode separation |
| **T11 Privacy/pseudonymity** | Observer links wallet addresses to parties via off-chain profiles | Only addresses on-chain; profiles stored off-chain | Addresses are public and correlate across transfers; profiles can deanonymize parties; no ZK/privacy layer |
| **T12 Availability / scale** | RPC/Render/Mongo outage; high batch count | API graceful fallback for profiles; chain reads work if RPC works; bounded request size | Render/Mongo free-tier sleep; `getAllBatches` is O(N) unbounded; stage history grows in storage |
| **T13 Reentrancy / call injection** | Malicious recipient contract | No external calls/value transfers in contract; simple state updates | Addresses are EOAs in demo; no callback surface |

## 6. Out of scope / future work

- Real CPCB/EPR certificate issuance and government API integration.
- Physical IoT/sensor attestation of weight, location or destruction.
- Independent multi-party keys, multisig, threshold signatures and
  hardware-wallet custody.
- Automated detection of diversion (currently owner-confirmed; physical
  leakage is not detected from chain data alone).
- Formal verification with a theorem prover/model checker; current evidence
  is deterministic tests + randomized invariant testing.
- Privacy-preserving credentials (ZK proofs, selective disclosure) and
  GDPR-oriented data minimisation beyond keeping profiles off-chain.
- L2/scaling and pagination for large batch registries.
- Authenticated entity management (current prototype API has no auth).

## 7. Mapping to evaluation questions

- **RQ1:** I8 plus the permissionless keeper enables stage-wise stall
  detection; see `eval/results/rq1_rq3.json` for simulated comparison with
  end-of-chain certification.
- **RQ2:** I2/I4 make each handoff a separate transaction; see
  `eval/results/benchmark.json` for gas/latency scaling and baseline cost.
- **RQ3:** I8 threshold `T` and workload stage durations determine
  true/false positives; see `eval/results/rq1_rq3.json`.
