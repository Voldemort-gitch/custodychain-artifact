/**
 * GET /api/stats - aggregate dashboard numbers.
 *
 * All figures are computed from on-chain state and are clearly simulated
 * demo data; they are never presented as real CPCB/MeitY statistics.
 */
const express = require("express");
const {
  contract,
  chainNowSeconds,
  toBatchDto,
  networkName,
  CATEGORY_NAMES,
  STAGE_NAMES,
} = require("../contract");
const { asyncHandler } = require("../errors");

const router = express.Router();

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const raws = await contract.getAllBatches();
    const nowSec = await chainNowSeconds();
    const batches = raws.map((r) => toBatchDto(r, nowSec));

    const total = batches.length;
    const byStatus = { OnTrack: 0, Stalled: 0, Diverted: 0 };
    let totalWeightKg = 0;
    let completionSecondsSum = 0;
    let completedCount = 0;
    let stalledWeightKg = 0;
    let divertedWeightKg = 0;

    const emptyBucket = (extra = {}) => ({
      batches: 0,
      onTrack: 0,
      stalled: 0,
      diverted: 0,
      totalWeightKg: 0,
      stalledWeightKg: 0,
      divertedWeightKg: 0,
      ...extra,
    });
    const byCategory = Object.fromEntries(
      CATEGORY_NAMES.map((name) => [name, emptyBucket()])
    );
    const byStage = Object.fromEntries(STAGE_NAMES.map((name) => [name, emptyBucket()]));

    for (const b of batches) {
      byStatus[b.status] += 1;
      totalWeightKg += b.weightKg;
      if (b.status === "Stalled") stalledWeightKg += b.weightKg;
      if (b.status === "Diverted") divertedWeightKg += b.weightKg;

      for (const bucket of [byCategory[b.category], byStage[b.stage]]) {
        if (!bucket) continue;
        bucket.batches += 1;
        bucket.totalWeightKg += b.weightKg;
        if (b.status === "OnTrack") bucket.onTrack += 1;
        if (b.status === "Stalled") {
          bucket.stalled += 1;
          bucket.stalledWeightKg += b.weightKg;
        }
        if (b.status === "Diverted") {
          bucket.diverted += 1;
          bucket.divertedWeightKg += b.weightKg;
        }
      }

      if (b.stage === "Completed") {
        completionSecondsSum +=
          (new Date(b.lastMovedAt).getTime() - new Date(b.createdAt).getTime()) / 1000;
        completedCount += 1;
      }
    }

    const pct = (n) => (total === 0 ? 0 : Math.round((n / total) * 1000) / 10);
    const weightPct = (kg) =>
      totalWeightKg === 0 ? 0 : Math.round((kg / totalWeightKg) * 1000) / 10;
    const withLeakageShare = (bucket) => ({
      ...bucket,
      flaggedWeightKg: bucket.stalledWeightKg + bucket.divertedWeightKg,
      leakageWeightPercent: weightPct(bucket.stalledWeightKg + bucket.divertedWeightKg),
    });
    const flaggedBatches = byStatus.Stalled + byStatus.Diverted;
    const flaggedWeightKg = stalledWeightKg + divertedWeightKg;

    res.json({
      totalBatches: total,
      statusCounts: byStatus,
      percentOnTrack: pct(byStatus.OnTrack),
      percentStalled: pct(byStatus.Stalled),
      percentDiverted: pct(byStatus.Diverted),
      totalWeightKg,
      completedBatches: completedCount,
      // Average registration-to-completion duration over Completed batches
      // only; null while no batch has completed the chain yet.
      avgTimeToCompletionSeconds:
        completedCount === 0 ? null : Math.round(completionSecondsSum / completedCount),
      // Explicit simulated leakage signal: flagged weight is stalled (at-risk)
      // plus diverted (confirmed proxy for informal-sector leakage). These are
      // batch weights, not measured physical material loss.
      leakage: {
        definition:
          "Simulated leakage proxy: Stalled weight (at-risk) + Diverted weight (confirmed diversion); weights are batch weights, not measured physical loss.",
        flaggedBatches,
        flaggedWeightKg,
        stalledWeightKg,
        divertedWeightKg,
        percentFlaggedBatches: pct(flaggedBatches),
        percentFlaggedWeight: weightPct(flaggedWeightKg),
        byCategory: Object.fromEntries(
          Object.entries(byCategory).map(([k, v]) => [k, withLeakageShare(v)])
        ),
        byStage: Object.fromEntries(
          Object.entries(byStage).map(([k, v]) => [k, withLeakageShare(v)])
        ),
      },
      stallThresholdSeconds: Number(await contract.stallThresholdSeconds()),
      network: await networkName(),
      contractAddress: contract.target,
      dataSource: "Sepolia on-chain demo data",
      generatedAt: new Date().toISOString(),
    });
  })
);

module.exports = router;
