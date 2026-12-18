/**
 * Builds a concise paper-ready markdown summary from generated experiment
 * results: eval/results/summary.md
 *
 * Run after eval/bench.js and eval/simulate.js:
 *   node eval/summarize.js
 */
const fs = require("node:fs");
const path = require("node:path");

const resultsDir = path.join(__dirname, "results");
const bench = JSON.parse(fs.readFileSync(path.join(resultsDir, "benchmark.json"), "utf8"));
const sim = JSON.parse(fs.readFileSync(path.join(resultsDir, "rq1_rq3.json"), "utf8"));

const lines = [];
const p = (s = "") => lines.push(s);

p("# CustodyChain evaluation summary");
p();
p(`Generated: ${new Date().toISOString()}`);
p();
p(
  "All figures are from simulated demo workloads. Gas is EVM gas on Solidity 0.8.26 " +
    "(optimizer runs=200). Local latency/throughput is Hardhat in-process automine, not Sepolia network latency. " +
    "The final-certificate baseline records only one end-of-chain certificate per batch and no custody history."
);
p();

// ---------------- RQ1 ----------------
p("## RQ1 — Earlier detection than end-of-chain certification");
p();
p(`- Finite-delay scenarios: ${sim.rq1.finiteDelaySummary.scenarios} stage × delay combinations; flagged rate **${sim.rq1.finiteDelaySummary.flaggedRate}**; mean lead time **${sim.rq1.finiteDelaySummary.meanLeadTimeSeconds}s** (range ${sim.rq1.finiteDelaySummary.minLeadTimeSeconds}–${sim.rq1.finiteDelaySummary.maxLeadTimeSeconds}s).`);
p(`- Permanent stalls: stage-wise detection **${sim.rq1.permanentStallSummary.stageWiseDetectionRate * 100}%** (mean ${sim.rq1.permanentStallSummary.meanStageWiseDetectionSecondsFromRegistration}s after registration); end-only detection **${sim.rq1.permanentStallSummary.endOnlyDetectionRate * 100}%** because a batch that never completes never reaches certificate issuance.`);
p();
p("Mean lead time by injected extra delay (averaged over the four stages):");
p();
p("| Extra delay (s) | Mean lead time vs end-only (s) |");
p("|---:|---:|");
const byDelta = new Map();
for (const r of sim.rq1.finiteDelayScenarios) {
  if (r.leadTimeSeconds == null) continue;
  if (!byDelta.has(r.extraDelaySeconds)) byDelta.set(r.extraDelaySeconds, []);
  byDelta.get(r.extraDelaySeconds).push(r.leadTimeSeconds);
}
for (const [delta, vals] of [...byDelta.entries()].sort((a, b) => a[0] - b[0])) {
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  p(`| ${delta} | ${mean.toFixed(1)} |`);
}
p();

// ---------------- RQ2 ----------------
p("## RQ2 — Gas, latency and throughput at scale");
p();
const first = bench.scales[0];
p("Per-operation gas (from the 18-batch scale):");
p();
p("| Operation | Mean gas | Mean local latency (ms) |");
p("|---|---:|---:|");
for (const op of ["registerBatch", "transferCustody", "flagStalled", "markDiverted"]) {
  p(
    `| \`${op}\` | ${first.gas.opGas[op].mean} | ${first.localLatencyMs[op].mean} |`
  );
}
p();
p(`- Full completed batch (register + 4 transfers): **${first.gas.fullChainGasMean} gas** (${first.gas.fullChainGasBreakdownPct.registerBatch}% register / ${first.gas.fullChainGasBreakdownPct.transfers}% transfers).`);
p(`- Final-certificate-only baseline: **${first.baselineFinalCertificate.issueCertificateGas.mean} gas** per batch → CustodyChain costs **${first.baselineFinalCertificate.custodyChainVsBaselineCostRatio}×** the gas of an end-only certificate for 4 handoffs of visibility.`);
p(`- Theoretical full batches per 30M-gas block (upper bound, ignoring tx overhead): **${first.theoretical.fullBatchesPer30MGasBlock}**.`);
p();
p("| Batches | Full-chain gas/batch | getAllBatches mean (ms) | getBatch #1 mean (ms) | History (Completed) mean (ms) | Local tx/s (Hardhat) |");
p("|---:|---:|---:|---:|---:|---:|");
for (const s of bench.scales) {
  p(
    `| ${s.batches} | ${s.gas.fullChainGasMean} | ${s.views.getAllBatches.mean} | ${s.views.getBatch1.mean} | ${s.views.getBatchHistoryCompleted.mean} | ${s.localThroughput.txPerSecond} |`
  );
}
p();
p(
  `Centralized in-memory reference (not tamper-evident/durable): mean write **${bench.centralizedBaseline.writeLatencyMicroseconds.mean} µs** over ${bench.centralizedBaseline.operations} operations.`
);
p();

// ---------------- RQ3 ----------------
p("## RQ3 — Sensitivity to threshold and workload vs baselines");
p();
p(
  `Simulated ${sim.rq3.assumptions.batchesPerWorkload} batches per workload, ` +
    `${sim.rq3.assumptions.injectedStallRate * 100}% with an injected +${sim.rq3.assumptions.injectedExtraDelaySeconds}s stall. ` +
    "Threshold detector flags a stalled stage at the threshold; the end-only baseline flags at completion when cycle time exceeds 4×normal-max SLA."
);
p();
p("| Workload (normal stage s) | End-only TPR / FPR / mean detect (s) | T=60 TPR / FPR / precision | T=120 TPR / FPR | Zero-FPR thresholds (s) |");
p("|---|---|---|---|---|");
for (const w of sim.rq3.workloads) {
  const t60 = w.thresholds.find((t) => t.thresholdSeconds === 60);
  const t120 = w.thresholds.find((t) => t.thresholdSeconds === 120);
  const b = w.endOnlyBaseline;
  p(
    `| ${w.workload.name} (${w.workload.normalMinSeconds}–${w.workload.normalMaxSeconds}s) | ` +
      `${b.truePositiveRate} / ${b.falsePositiveRate} / ${b.meanDetectionSecondsFromRegistration} | ` +
      `${t60.truePositiveRate} / ${t60.falsePositiveRate} / ${t60.precision} | ` +
      `${t120 ? `${t120.truePositiveRate} / ${t120.falsePositiveRate}` : "n/a"} | ` +
      `${w.recommendedThresholdsAtZeroFalsePositives.join(", ")} |`
  );
}
p();
p(
  "Reading: the 60s demo threshold gives zero false positives when normal stage times stay below 60s " +
    "(light/demo workloads) and detects all injected stalls; on the heavy workload (normal stages 50–90s) " +
    "the threshold must be raised to ≥120s to avoid near-universal false alarms."
);
p();

const outFile = path.join(resultsDir, "summary.md");
fs.writeFileSync(outFile, `${lines.join("\n")}\n`);
console.log(`Wrote ${path.relative(process.cwd(), outFile)}`);
