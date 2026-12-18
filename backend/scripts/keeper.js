#!/usr/bin/env node
/**
 * Permissionless stall keeper for CustodyChain.
 *
 * Polls on-chain batches and calls `flagStalled(batchId)` for any OnTrack
 * batch that has stayed at its current stage for at least the contract's
 * `stallThresholdSeconds`. This simulates the scheduled compliance job that
 * makes stage-wise stall detection automatic in production.
 *
 * Usage (from backend/):
 *   node scripts/keeper.js --once
 *   node scripts/keeper.js --once --dry-run
 *   node scripts/keeper.js --interval 30000
 *
 * Requires the same chain env vars as the API:
 *   SEPOLIA_RPC_URL, PRIVATE_KEY, CONTRACT_ADDRESS
 * (MONGODB_URI is also required by shared config, but is not used by the
 * keeper.)
 */
require("dotenv").config();
const {
  contract,
  chainNowSeconds,
  toBatchDto,
  sendTx,
} = require("../src/contract");
const { selectStallCandidates } = require("../src/keeper");

const BENIGN_REVERTS = new Set([
  "BatchAlreadyStalled",
  "BatchAlreadyDiverted",
  "BatchCompleted",
  "StallThresholdNotReached",
]);

function parseArgs(argv) {
  const opts = { once: false, dryRun: false, intervalMs: 30_000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--once") opts.once = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--interval") {
      const next = Number(argv[i + 1]);
      if (!Number.isFinite(next) || next < 1000) {
        throw new Error("--interval requires milliseconds >= 1000");
      }
      opts.intervalMs = next;
      i += 1;
    }
  }
  return opts;
}

async function runOnce({ dryRun }) {
  const [raws, nowSec, threshold] = await Promise.all([
    contract.getAllBatches(),
    chainNowSeconds(),
    contract.stallThresholdSeconds(),
  ]);
  const batches = raws.map((r) => toBatchDto(r, nowSec));
  const candidates = selectStallCandidates(batches, Number(threshold));
  const stamp = new Date().toISOString();

  if (candidates.length === 0) {
    console.log(`[${stamp}] keeper: no eligible batches (threshold ${threshold}s)`);
    return { scanned: batches.length, flagged: 0, skipped: 0, candidates: [] };
  }

  console.log(
    `[${stamp}] keeper: ${candidates.length} eligible batch(es) after ${threshold}s threshold: ${candidates.join(", ")}`
  );
  let flagged = 0;
  let skipped = 0;
  for (const batchId of candidates) {
    if (dryRun) {
      console.log(`  batch #${batchId}: would call flagStalled (dry run)`);
      continue;
    }
    try {
      const receipt = await sendTx(() => contract.flagStalled(batchId));
      flagged += 1;
      console.log(`  batch #${batchId}: flagged Stalled tx=${receipt.hash}`);
    } catch (err) {
      // Another keeper or user may have won the race; skip benign reverts.
      if (BENIGN_REVERTS.has(err.code)) {
        skipped += 1;
        console.log(`  batch #${batchId}: skipped (${err.code})`);
      } else {
        console.error(`  batch #${batchId}: failed (${err.message})`);
      }
    }
  }
  return { scanned: batches.length, flagged, skipped, candidates };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.once) {
    await runOnce(opts);
    return;
  }

  console.log(`keeper: polling every ${opts.intervalMs}ms (Ctrl+C to stop)`);
  let stopped = false;
  const stop = () => {
    stopped = true;
    console.log("\nkeeper: stopping");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopped) {
    try {
      await runOnce(opts);
    } catch (err) {
      console.error("keeper: poll failed:", err.message);
    }
    if (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, opts.intervalMs));
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("keeper fatal:", err.message);
    process.exit(1);
  });
}

module.exports = { parseArgs, runOnce };
