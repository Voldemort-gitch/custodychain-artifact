/**
 * Reproducible gas/latency/scale benchmark for CustodyChain (RQ2).
 *
 * Run from the repo root (uses Hardhat's in-process network, no funds/RPC):
 *   npx hardhat run eval/bench.js
 *
 * Outputs: eval/results/benchmark.json
 *
 * Measures:
 *   - gas used per operation (register, transfer, flagStalled, markDiverted)
 *     and per completed batch (register + 4 transfers)
 *   - single-tx local wall latency (Hardhat automine; not Sepolia latency)
 *   - view-call scaling (getAllBatches, getBatch, getBatchHistory)
 *   - local throughput and a theoretical 30M-gas block capacity
 *   - final-certificate-only baseline gas/cost ratio
 *   - centralized in-memory map latency as a non-blockchain reference
 */
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { ethers } = require("hardhat");

const STALL_THRESHOLD = 60;
const SCALES = [18, 50, 100];
const FULL_CHAIN_HOPS = 4;
const BLOCK_GAS_LIMIT = 30_000_000;

// Same 18-batch outcome mix as scripts/seed.js, repeated when scale > 18.
const PLAN_CYCLE = [
  { hops: 4 },
  { hops: 4 },
  { hops: 4 },
  { hops: 4 },
  { hops: 4 },
  { hops: 2 },
  { hops: 1 },
  { hops: 3 },
  { hops: 2 },
  { hops: 1 },
  { hops: 3 },
  { hops: 2 },
  { hops: 1 },
  { hops: 0, fate: "stall" },
  { hops: 1, fate: "stall" },
  { hops: 2, fate: "stall" },
  { hops: 1, fate: "divert" },
  { hops: 2, fate: "divert" },
];

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function summarize(values, digits = 2) {
  if (values.length === 0) return { samples: 0, mean: null, median: null, p95: null, min: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const r = (x) => Number(x.toFixed(digits));
  return {
    samples: values.length,
    mean: r(mean(values)),
    median: r(percentile(sorted, 50)),
    p95: r(percentile(sorted, 95)),
    min: r(sorted[0]),
    max: r(sorted[sorted.length - 1]),
  };
}

async function timedTx(promiseFactory) {
  const t0 = performance.now();
  const tx = await promiseFactory();
  const tSend = performance.now();
  const receipt = await tx.wait();
  const tTotal = performance.now();
  return {
    gasUsed: Number(receipt.gasUsed),
    sendMs: tSend - t0,
    totalMs: tTotal - t0,
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
  };
}

async function timedView(fn, iterations = 30) {
  const samples = [];
  let last;
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now();
    last = await fn();
    samples.push(performance.now() - t0);
  }
  return { summary: summarize(samples, 3), last };
}

async function runScale(scale, signers) {
  const [owner, consumer, collector, aggregator, recycler] = signers;
  const parties = [consumer, collector, aggregator, recycler];

  const custody = await (await ethers.getContractFactory("CustodyChain", owner)).deploy(
    STALL_THRESHOLD
  );
  await custody.waitForDeployment();
  const custodyAddress = await custody.getAddress();

  const baseline = await (
    await ethers.getContractFactory("FinalCertificateBaseline", owner)
  ).deploy();
  await baseline.waitForDeployment();

  const gas = { registerBatch: [], transferCustody: [], flagStalled: [], markDiverted: [] };
  const latency = { registerBatch: [], transferCustody: [], flagStalled: [], markDiverted: [] };
  const stalledIds = [];
  const baselineGas = [];
  const baselineLatency = [];

  const setupStart = performance.now();
  for (let i = 0; i < scale; i += 1) {
    const plan = PLAN_CYCLE[i % PLAN_CYCLE.length];
    const category = i % 5;
    const weightKg = 1 + ((i * 7) % 30);
    const batchId = i + 1;

    const reg = await timedTx(() =>
      custody.connect(consumer).registerBatch(category, weightKg)
    );
    gas.registerBatch.push(reg.gasUsed);
    latency.registerBatch.push(reg.totalMs);

    const holders = [consumer, collector, aggregator, recycler];
    for (let hop = 0; hop < plan.hops; hop += 1) {
      const from = holders[hop];
      const to = hop < 3 ? holders[hop + 1] : recycler; // final hop completes
      const tr = await timedTx(() =>
        custody.connect(from).transferCustody(batchId, to.address)
      );
      gas.transferCustody.push(tr.gasUsed);
      latency.transferCustody.push(tr.totalMs);
    }

    if (plan.fate === "stall") stalledIds.push(batchId);
    if (plan.fate === "divert") {
      const dv = await timedTx(() => custody.connect(owner).markDiverted(batchId));
      gas.markDiverted.push(dv.gasUsed);
      latency.markDiverted.push(dv.totalMs);
    }
  }

  if (stalledIds.length > 0) {
    await ethers.provider.send("evm_increaseTime", [STALL_THRESHOLD + 10]);
    await ethers.provider.send("evm_mine", []);
    for (const id of stalledIds) {
      const fl = await timedTx(() => custody.connect(owner).flagStalled(id));
      gas.flagStalled.push(fl.gasUsed);
      latency.flagStalled.push(fl.totalMs);
    }
  }

  // Final-certificate-only baseline for the same batch count.
  const baselineStart = performance.now();
  for (let i = 0; i < scale; i += 1) {
    const b = await timedTx(() =>
      baseline.connect(consumer).issueCertificate(i % 5, 1 + ((i * 7) % 30))
    );
    baselineGas.push(b.gasUsed);
    baselineLatency.push(b.totalMs);
  }
  const baselineMs = performance.now() - baselineStart;
  const setupMs = performance.now() - setupStart - baselineMs;
  const totalOps =
    gas.registerBatch.length +
    gas.transferCustody.length +
    gas.markDiverted.length +
    gas.flagStalled.length;

  // Sequential so competing view-call loops do not distort per-call latency.
  const getBatch1 = await timedView(() => custody.getBatch(1n));
  const getAll = await timedView(() => custody.getAllBatches());
  const history1 = await timedView(() => custody.getBatchHistory(1n));
  const historyCompleted = await timedView(() => custody.getBatchHistory(4n));

  const fullChainGasMean = mean(gas.registerBatch) + FULL_CHAIN_HOPS * mean(gas.transferCustody);
  const baselineMeanGas = mean(baselineGas);

  return {
    batches: scale,
    custodyAddress,
    txCounts: {
      registerBatch: gas.registerBatch.length,
      transferCustody: gas.transferCustody.length,
      flagStalled: gas.flagStalled.length,
      markDiverted: gas.markDiverted.length,
      total: totalOps,
    },
    gas: {
      opGas: Object.fromEntries(
        Object.entries(gas).map(([op, values]) => [op, summarize(values, 0)])
      ),
      fullChainGasMean: Number(fullChainGasMean.toFixed(1)),
      fullChainGasBreakdownPct: {
        registerBatch: Number(((mean(gas.registerBatch) / fullChainGasMean) * 100).toFixed(1)),
        transfers: Number(
          (((FULL_CHAIN_HOPS * mean(gas.transferCustody)) / fullChainGasMean) * 100).toFixed(1)
        ),
      },
    },
    baselineFinalCertificate: {
      issueCertificateGas: summarize(baselineGas, 0),
      gasSavingsVsCustodyChainPct: Number(
        ((1 - baselineMeanGas / fullChainGasMean) * 100).toFixed(1)
      ),
      custodyChainVsBaselineCostRatio: Number((fullChainGasMean / baselineMeanGas).toFixed(2)),
      localLatencyMs: summarize(baselineLatency, 3),
    },
    localLatencyMs: Object.fromEntries(
      Object.entries(latency).map(([op, values]) => [op, summarize(values, 3)])
    ),
    localThroughput: {
      setupSeconds: Number((setupMs / 1000).toFixed(2)),
      txPerSecond: Number(((totalOps / setupMs) * 1000).toFixed(1)),
      note: "Hardhat in-process automine; not representative of public Sepolia throughput",
    },
    views: {
      getBatch1: getBatch1.summary,
      getAllBatches: getAll.summary,
      getBatchHistory1: history1.summary,
      getBatchHistoryCompleted: historyCompleted.summary,
    },
    theoretical: {
      fullBatchesPer30MGasBlock: Math.floor(BLOCK_GAS_LIMIT / fullChainGasMean),
      txPerFullBatch: 1 + FULL_CHAIN_HOPS,
    },
  };
}

async function runCentralizedBaseline() {
  const N = 2000;
  const map = new Map();
  const samples = [];
  for (let i = 0; i < N; i += 1) {
    const t0 = performance.now();
    map.set(i + 1, {
      batchId: i + 1,
      stage: "Completed",
      custodian: "0x0000000000000000000000000000000000000000",
      history: [0, 1, 2, 3],
    });
    samples.push((performance.now() - t0) * 1000); // microseconds
  }
  return {
    note: "In-memory JS Map write; reference lower bound only (no durability, tamper-evidence, or multi-party trust)",
    operations: N,
    writeLatencyMicroseconds: summarize(samples, 3),
  };
}

async function main() {
  const signers = await ethers.getSigners();
  const results = {
    meta: {
      generatedAt: new Date().toISOString(),
      network: "hardhat-in-process",
      stallThresholdSeconds: STALL_THRESHOLD,
      blockGasLimitAssumption: BLOCK_GAS_LIMIT,
      scales: SCALES,
      notes: [
        "Gas is deterministic EVM gas used by the deployed Solidity 0.8.26 contracts (optimizer runs=200).",
        "Local latency and throughput are Hardhat in-process automine measurements, not Sepolia network latency.",
        "FinalCertificateBaseline records only one end-of-chain certificate per batch (no handoff history).",
      ],
    },
    scales: [],
    centralizedBaseline: await runCentralizedBaseline(),
  };

  for (const scale of SCALES) {
    const r = await runScale(scale, signers);
    results.scales.push(r);
    console.log(
      `scale ${String(scale).padStart(3)}: full-chain gas ${r.gas.fullChainGasMean}, ` +
        `baseline ${r.baselineFinalCertificate.issueCertificateGas.mean}, ` +
        `ratio ${r.baselineFinalCertificate.custodyChainVsBaselineCostRatio}x, ` +
        `local tx/s ${r.localThroughput.txPerSecond}, ` +
        `getAllBatches ${r.views.getAllBatches.mean}ms`
    );
  }

  const outDir = path.join(__dirname, "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "benchmark.json");
  fs.writeFileSync(outFile, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`Wrote ${path.relative(process.cwd(), outFile)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
