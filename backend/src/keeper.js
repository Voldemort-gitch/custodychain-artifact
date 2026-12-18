/**
 * Permissionless stall-keeper selection logic.
 *
 * The smart contract makes `flagStalled` callable by anyone once a batch has
 * stayed at its current stage for at least the threshold. A keeper (scheduled
 * job or cron) simply polls batches and submits the flag for eligible ones.
 */

const COMPLETED_STAGE = "Completed";

/**
 * Returns batch ids that are OnTrack, not Completed, and have exceeded the
 * stall threshold at their current stage. Batches already Stalled or Diverted
 * are excluded so repeated polls are cheap and idempotent.
 *
 * @param {Array<{batchId:number,status:string,stage:string,secondsAtStage:number}>} batches
 * @param {number} thresholdSeconds
 * @returns {number[]}
 */
function selectStallCandidates(batches, thresholdSeconds) {
  if (!Array.isArray(batches)) return [];
  const threshold = Number(thresholdSeconds);
  if (!Number.isFinite(threshold) || threshold <= 0) return [];
  return batches
    .filter(
      (b) =>
        b &&
        b.status === "OnTrack" &&
        b.stage !== COMPLETED_STAGE &&
        Number(b.secondsAtStage) >= threshold
    )
    .map((b) => Number(b.batchId));
}

module.exports = { selectStallCandidates, COMPLETED_STAGE };
