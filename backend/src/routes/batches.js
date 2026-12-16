/**
 * Batch endpoints: every custody action is forwarded to the chain as a
 * transaction from the backend operator wallet, and every read merges
 * on-chain state with off-chain entity profiles.
 *
 * Operator model note: the contract lets only a batch's current custodian
 * transfer it. The API therefore performs transfers as the configured demo
 * wallet and returns a precise 409 when that wallet is not the custodian -
 * which never happens on the public demo, where the single funded wallet
 * plays all roles.
 */
const express = require("express");
const {
  contract,
  sendTx,
  findEvent,
  iface,
  chainNowSeconds,
  toBatchDto,
  toTransferDto,
  STAGE_NAMES,
  wallet: operatorWallet,
} = require("../contract");
const db = require("../db");
const { ApiError, asyncHandler } = require("../errors");
const {
  requireFields,
  toChecksumAddress,
  parseCategory,
  parseWeightKg,
  parseBatchId,
} = require("../validators");

const router = express.Router();

/** Reads one batch from the chain or raises 404. */
async function loadBatchOr404(batchId) {
  try {
    return await contract.getBatch(batchId);
  } catch (err) {
    const parsed = tryParseError(err);
    if (parsed === "BatchNotFound") throw new ApiError(404, `Batch ${batchId} does not exist`, "not_found");
    throw new ApiError(502, `Chain read failed: ${err.shortMessage || err.message}`, "chain_error");
  }
}

/** Best-effort custom-error decoding for static calls. */
function tryParseError(err) {
  try {
    const raw = err?.info?.error?.data || err?.data;
    if (typeof raw === "string" && raw.startsWith("0x")) return iface.parseError(raw)?.name;
  } catch {
    /* not one of ours */
  }
  return null;
}

/** Attaches entity profiles (when the database is reachable) to DTOs. */
async function attachEntities(batches) {
  let profiles = {};
  try {
    profiles = await db.findEntitiesByAddresses(batches.map((b) => b.custodian));
  } catch (err) {
    console.warn("[db] entity enrichment skipped:", err.message);
  }
  for (const b of batches) {
    b.entity = summarize(profiles[b.custodian]);
  }
  return batches;
}

/** Compact public projection of an entity profile. */
function summarize(profile) {
  if (!profile) return null;
  const { name, role, location } = profile;
  return { name, role, location };
}

// ---------------------------------------------------------------------
// POST /api/batches - register a new batch
// ---------------------------------------------------------------------
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = requireFields(req.body, ["wasteCategory", "weightKg"]);
    const categoryIdx = parseCategory(body.wasteCategory);
    const weightKg = parseWeightKg(body.weightKg);

    const receipt = await sendTx(() => contract.registerBatch(categoryIdx, weightKg));
    const event = findEvent(receipt, "BatchRegistered");
    const batchId = event ? Number(event.batchId) : Number(await contract.totalBatches());

    const raw = await loadBatchOr404(batchId);
    const [dto] = await attachEntities([toBatchDto(raw, await chainNowSeconds())]);

    res.status(201).json({
      batch: dto,
      txHash: receipt.hash,
      blockNumber: receipt.blockNumber,
    });
  })
);

// ---------------------------------------------------------------------
// GET /api/batches - list all batches (optional ?category=&status=&stage=)
// ---------------------------------------------------------------------
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const raws = await contract.getAllBatches();
    const nowSec = await chainNowSeconds();
    let batches = raws.map((r) => toBatchDto(r, nowSec));

    const filter = (value, key) =>
      value && batches.filter((b) => b[key].toLowerCase() === String(value).toLowerCase());
    for (const [param, key] of [
      ["category", "category"],
      ["status", "status"],
      ["stage", "stage"],
    ]) {
      if (req.query[param]) {
        batches = filter(req.query[param], key) || [];
      }
    }

    await attachEntities(batches);
    res.json({ count: batches.length, batches });
  })
);

// ---------------------------------------------------------------------
// GET /api/batches/:id - full detail + transfer history + party profiles
// ---------------------------------------------------------------------
router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const batchId = parseBatchId(req.params.id);
    const raw = await loadBatchOr404(batchId);
    const dto = toBatchDto(raw, await chainNowSeconds());

    const historyRaws = await contract.getBatchHistory(batchId);
    const history = historyRaws.map(toTransferDto);

    // Resolve next stage for UI affordances ("advance to X"); null when
    // the chain has no further move (Completed, or Diverted batches).
    let nextStage = null;
    if (dto.stage !== "Completed" && dto.status !== "Diverted") {
      try {
        nextStage = ["Consumer", "Collector", "Aggregator", "Recycler", "Completed"][
          Number(await contract.getNextStage(batchId))
        ];
      } catch {
        nextStage = null;
      }
    }

    // Entity profiles for everyone involved in this batch's story.
    const involved = [...history.flatMap((h) => [h.fromAddress, h.toAddress]), dto.custodian];
    let profiles = {};
    try {
      profiles = await db.findEntitiesByAddresses(involved);
    } catch (err) {
      console.warn("[db] entity enrichment skipped:", err.message);
    }
    dto.entity = summarize(profiles[dto.custodian]);
    const timeline = history.map((h) => ({
      ...h,
      fromEntity: summarize(profiles[h.fromAddress]),
      toEntity: summarize(profiles[h.toAddress]),
    }));

    res.json({
      batch: dto,
      nextStage,
      history: timeline,
      stallThresholdSeconds: Number(await contract.stallThresholdSeconds()),
    });
  })
);

/**
 * Shared guard logic for the three action endpoints below: verifies the
 * batch exists and can legally receive the requested action, returning
 * precise errors before any gas is spent.
 */
async function assertActionable(batchId) {
  const raw = await loadBatchOr404(batchId);
  const status = Number(raw.complianceStatus);
  const stage = Number(raw.currentStage);
  if (status === 2) throw new ApiError(409, `Batch ${batchId} is Diverted; its state is final`, "already_diverted");
  return { raw, status, stage };
}

// ---------------------------------------------------------------------
// POST /api/batches/:id/transfer - record a custody transfer
// ---------------------------------------------------------------------
router.post(
  "/:id/transfer",
  asyncHandler(async (req, res) => {
    const batchId = parseBatchId(req.params.id);
    const { toAddress } = requireFields(req.body, ["toAddress"]);
    const to = toChecksumAddress(toAddress, "toAddress");

    const { raw } = await assertActionable(batchId);
    if (Number(raw.currentStage) === 4) {
      throw new ApiError(409, `Batch ${batchId} is already Completed`, "already_completed");
    }
    if (raw.currentCustodian.toLowerCase() !== operatorWallet.address.toLowerCase()) {
      throw new ApiError(
        409,
        `Operator wallet ${operatorWallet.address} is not the current custodian of batch ${batchId} (${raw.currentCustodian}). Transfers are custodian-gated on chain.`,
        "not_custodian"
      );
    }

    const receipt = await sendTx(() => contract.transferCustody(batchId, to));
    const updated = toBatchDto(await loadBatchOr404(batchId), await chainNowSeconds());
    await attachEntities([updated]);

    const transferEvent = findEvent(receipt, "CustodyTransferred");
    res.json({
      batch: updated,
      transfer: transferEvent
        ? {
            from: transferEvent.from,
            to: transferEvent.to,
            // Event args for enum stages arrive as BigInt - JSON cannot
            // serialize BigInt, so convert to stage names here.
            fromStage: STAGE_NAMES[Number(transferEvent.fromStage)],
            toStage: STAGE_NAMES[Number(transferEvent.toStage)],
          }
        : null,
      txHash: receipt.hash,
      blockNumber: receipt.blockNumber,
    });
  })
);

// ---------------------------------------------------------------------
// POST /api/batches/:id/flag-stalled - permissionless compliance check
// ---------------------------------------------------------------------
router.post(
  "/:id/flag-stalled",
  asyncHandler(async (req, res) => {
    const batchId = parseBatchId(req.params.id);
    const { raw, status } = await assertActionable(batchId);
    if (status === 1) {
      throw new ApiError(409, `Batch ${batchId} is already Stalled`, "already_stalled");
    }
    if (Number(raw.currentStage) === 4) {
      throw new ApiError(409, `Batch ${batchId} is Completed and cannot be stalled`, "completed");
    }
    const nowSec = await chainNowSeconds();
    const elapsed = nowSec - Number(raw.lastMovedAt);
    const threshold = Number(await contract.stallThresholdSeconds());
    if (elapsed < threshold) {
      throw new ApiError(
        409,
        `Stall threshold not reached: batch has been at its stage for ${elapsed}s of ${threshold}s`,
        "threshold_not_reached"
      );
    }

    const receipt = await sendTx(() => contract.flagStalled(batchId));
    const updated = toBatchDto(await loadBatchOr404(batchId), await chainNowSeconds());
    await attachEntities([updated]);
    res.json({ batch: updated, txHash: receipt.hash, blockNumber: receipt.blockNumber });
  })
);

// ---------------------------------------------------------------------
// POST /api/batches/:id/mark-diverted - owner-only administrative action
// ---------------------------------------------------------------------
router.post(
  "/:id/mark-diverted",
  asyncHandler(async (req, res) => {
    const batchId = parseBatchId(req.params.id);
    await assertActionable(batchId);

    const owner = await contract.owner();
    if (owner.toLowerCase() !== operatorWallet.address.toLowerCase()) {
      throw new ApiError(
        403,
        `Only the contract owner (${owner}) may mark batches diverted; the operator is ${operatorWallet.address}`,
        "not_owner"
      );
    }

    const receipt = await sendTx(() => contract.markDiverted(batchId));
    const updated = toBatchDto(await loadBatchOr404(batchId), await chainNowSeconds());
    await attachEntities([updated]);
    res.json({ batch: updated, txHash: receipt.hash, blockNumber: receipt.blockNumber });
  })
);

module.exports = router;
