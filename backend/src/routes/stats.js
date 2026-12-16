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

    for (const b of batches) {
      byStatus[b.status] += 1;
      totalWeightKg += b.weightKg;
      if (b.stage === "Completed") {
        completionSecondsSum +=
          (new Date(b.lastMovedAt).getTime() - new Date(b.createdAt).getTime()) / 1000;
        completedCount += 1;
      }
    }

    const pct = (n) => (total === 0 ? 0 : Math.round((n / total) * 1000) / 10);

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
      stallThresholdSeconds: Number(await contract.stallThresholdSeconds()),
      network: await networkName(),
      contractAddress: contract.target,
      dataSource: "Sepolia on-chain demo data",
      generatedAt: new Date().toISOString(),
    });
  })
);

module.exports = router;
