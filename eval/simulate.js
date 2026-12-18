/**
 * Deterministic simulation for RQ1 (earlier detection vs end-of-chain
 * certification) and RQ3 (sensitivity to stall threshold and stage-duration
 * workload, compared with an end-only certification baseline).
 *
 * Run from repo root:
 *   node eval/simulate.js
 *
 * Output: eval/results/rq1_rq3.json
 *
 * All data is simulated. See the `assumptions` block in the output and
 * eval/README.md for definitions.
 */
const fs = require("node:fs");
const path = require("node:path");

const STAGE_COUNT = 4; // Consumer, Collector, Aggregator, Recycler
const NOMINAL_STAGE_SECONDS = [35, 45, 30, 40]; // demo-scale 4-stage trace
const STALL_THRESHOLD = 60; // deployed demo threshold
const STALL_DELAY_SECONDS = 90; // injected extra delay for a non-compliant stage

function round1(x) {
  return Math.round(x * 10) / 10;
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

function mean(values) {
  return values.length === 0 ? null : round1(values.reduce((a, b) => a + b, 0) / values.length);
}

function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sumBefore(values, index) {
  return values.slice(0, index).reduce((a, b) => a + b, 0);
}

/**
 * RQ1: stage-wise stall detection vs end-of-chain certification.
 *
 * A batch has 4 stages with nominal durations [35,45,30,40]s (total 150s).
 * A non-compliant stage adds an extra delay delta before it resumes/completes.
 *  - Stage-wise: flagStalled can act once elapsed >= T (60s) in that stage.
 *  - End-only: compliance is only examined when the batch completes (or, for
 *    a permanent stall, never; because no final certificate is produced).
 */
function runRq1() {
  const nominalTotal = sum(NOMINAL_STAGE_SECONDS);
  const deltas = [70, 90, 120, 180, 240];
  const rows = [];

  for (const delta of deltas) {
    for (let stage = 0; stage < STAGE_COUNT; stage += 1) {
      const stageStart = sumBefore(NOMINAL_STAGE_SECONDS, stage);
      const timeInStage = NOMINAL_STAGE_SECONDS[stage] + delta;
      const flagged = timeInStage >= STALL_THRESHOLD;
      const stageWiseDetectionTime = flagged ? stageStart + STALL_THRESHOLD : null;
      const completionTime = nominalTotal + delta;
      // A batch longer than the nominal 150s SLA is caught only at completion.
      const endOnlyDetectionTime = completionTime > nominalTotal ? completionTime : null;
      const leadTimeSeconds =
        stageWiseDetectionTime != null && endOnlyDetectionTime != null
          ? endOnlyDetectionTime - stageWiseDetectionTime
          : null;
      rows.push({
        injectedStage: stage,
        injectedStageName: ["Consumer", "Collector", "Aggregator", "Recycler"][stage],
        extraDelaySeconds: delta,
        flaggedByStageWise: flagged,
        stageWiseDetectionTimeSeconds: stageWiseDetectionTime,
        endOnlyDetectionTimeSeconds: endOnlyDetectionTime,
        leadTimeSeconds,
      });
    }
  }

  const permanent = Array.from({ length: STAGE_COUNT }, (_, stage) => {
    const stageStart = sumBefore(NOMINAL_STAGE_SECONDS, stage);
    return {
      stalledStage: stage,
      stalledStageName: ["Consumer", "Collector", "Aggregator", "Recycler"][stage],
      stageWiseDetection: true,
      stageWiseDetectionTimeSeconds: stageStart + STALL_THRESHOLD,
      endOnlyDetection: false,
      note: "End-only certification never sees a batch that never completes",
    };
  });

  return {
    assumptions: {
      nominalStageSeconds: NOMINAL_STAGE_SECONDS,
      nominalTotalSeconds: nominalTotal,
      stallThresholdSeconds: STALL_THRESHOLD,
      sla: "Nominal registration-to-completion duration (150s); end-only check flags batches exceeding it at completion",
      diversionNote:
        "Diverted is a manual owner action in the prototype, not an automatic detector, so RQ1 models stalls only.",
    },
    finiteDelayScenarios: rows,
    finiteDelaySummary: {
      scenarios: rows.length,
      flaggedRate: round1(rows.filter((r) => r.flaggedByStageWise).length / rows.length),
      meanLeadTimeSeconds: mean(rows.map((r) => r.leadTimeSeconds).filter((x) => x != null)),
      minLeadTimeSeconds: Math.min(...rows.map((r) => r.leadTimeSeconds).filter((x) => x != null)),
      maxLeadTimeSeconds: Math.max(...rows.map((r) => r.leadTimeSeconds).filter((x) => x != null)),
    },
    permanentStallScenarios: permanent,
    permanentStallSummary: {
      stageWiseDetectionRate: 1,
      endOnlyDetectionRate: 0,
      meanStageWiseDetectionSecondsFromRegistration: mean(
        permanent.map((p) => p.stageWiseDetectionTimeSeconds)
      ),
    },
  };
}

function generateWorkload(workload, n, stallRate, seed) {
  const rng = mulberry32(seed);
  const batches = [];
  for (let i = 0; i < n; i += 1) {
    const isStalled = rng() < stallRate;
    const stageDurations = Array.from({ length: STAGE_COUNT }, () =>
      round1(workload.normalMinSeconds + rng() * (workload.normalMaxSeconds - workload.normalMinSeconds))
    );
    let stalledStage = null;
    if (isStalled) {
      stalledStage = Math.floor(rng() * STAGE_COUNT);
      stageDurations[stalledStage] = round1(
        stageDurations[stalledStage] + STALL_DELAY_SECONDS
      );
    }
    batches.push({ isStalled, stageDurations, stalledStage });
  }
  return batches;
}

function evaluateThreshold(batches, thresholdSeconds) {
  let truePositives = 0;
  let falseNegatives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  const detectionTimesFromRegistration = [];

  for (const b of batches) {
    if (b.isStalled) {
      const injectedStageDuration = b.stageDurations[b.stalledStage];
      if (injectedStageDuration >= thresholdSeconds) {
        truePositives += 1;
        detectionTimesFromRegistration.push(
          sumBefore(b.stageDurations, b.stalledStage) + thresholdSeconds
        );
      } else {
        falseNegatives += 1;
      }
    } else if (b.stageDurations.some((d) => d >= thresholdSeconds)) {
      falsePositives += 1;
    } else {
      trueNegatives += 1;
    }
  }

  const precision =
    truePositives + falsePositives === 0 ? 0 : truePositives / (truePositives + falsePositives);
  return {
    thresholdSeconds,
    truePositives,
    falseNegatives,
    falsePositives,
    trueNegatives,
    truePositiveRate: round3(truePositives / (truePositives + falseNegatives)),
    falsePositiveRate: round3(falsePositives / (falsePositives + trueNegatives)),
    precision: round3(precision),
    meanDetectionSecondsFromRegistration: mean(detectionTimesFromRegistration),
  };
}

function evaluateEndOnlyBaseline(batches, slaSeconds, thresholdSeconds) {
  let truePositives = 0;
  let falseNegatives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  const detectionTimes = [];
  const leads = [];

  for (const b of batches) {
    const total = sum(b.stageDurations);
    if (b.isStalled) {
      if (total > slaSeconds) {
        truePositives += 1;
        detectionTimes.push(total);
        const stageWiseTime =
          sumBefore(b.stageDurations, b.stalledStage) + thresholdSeconds;
        if (b.stageDurations[b.stalledStage] >= thresholdSeconds) {
          leads.push(total - stageWiseTime);
        }
      } else {
        falseNegatives += 1;
      }
    } else if (total > slaSeconds) {
      falsePositives += 1;
    } else {
      trueNegatives += 1;
    }
  }

  return {
    slaSeconds,
    truePositives,
    falseNegatives,
    falsePositives,
    trueNegatives,
    truePositiveRate: round3(truePositives / (truePositives + falseNegatives)),
    falsePositiveRate: round3(falsePositives / (falsePositives + trueNegatives)),
    precision:
      truePositives + falsePositives === 0
        ? 0
        : round3(truePositives / (truePositives + falsePositives)),
    meanDetectionSecondsFromRegistration: mean(detectionTimes),
    meanLeadVsStageWiseSeconds: mean(leads),
  };
}

/**
 * RQ3: sweep thresholds over three stage-duration workloads.
 * Normal batches have per-stage durations uniform in [min,max].
 * 15% of batches have one injected stall (extra 90s at a random stage).
 * Workload-dependent SLA for end-only baseline = 4 * max normal stage.
 */
function runRq3() {
  const N = 1000;
  const STALL_RATE = 0.15;
  const workloads = [
    { name: "light", normalMinSeconds: 10, normalMaxSeconds: 25 },
    { name: "demo", normalMinSeconds: 25, normalMaxSeconds: 50 },
    { name: "heavy", normalMinSeconds: 50, normalMaxSeconds: 90 },
  ];
  const thresholds = [15, 30, 45, 60, 90, 120, 150, 180, 240];
  const results = [];

  for (const [wi, workload] of workloads.entries()) {
    const batches = generateWorkload(workload, N, STALL_RATE, 20261009 + wi * 97);
    const slaSeconds = STAGE_COUNT * workload.normalMaxSeconds;
    const thresholdRows = thresholds.map((t) => evaluateThreshold(batches, t));
    const baseline = evaluateEndOnlyBaseline(batches, slaSeconds, STALL_THRESHOLD);
    const zeroFpr = thresholdRows.filter((r) => r.falsePositiveRate === 0);

    results.push({
      workload,
      batches: N,
      injectedStallRate: STALL_RATE,
      injectedExtraDelaySeconds: STALL_DELAY_SECONDS,
      slaSeconds,
      endOnlyBaseline: baseline,
      thresholds: thresholdRows,
      recommendedThresholdsAtZeroFalsePositives: zeroFpr.map((r) => r.thresholdSeconds),
    });
  }

  return {
    assumptions: {
      batchesPerWorkload: N,
      injectedStallRate: STALL_RATE,
      injectedExtraDelaySeconds: STALL_DELAY_SECONDS,
      normalStageDistribution:
        "Uniform per-stage duration in the listed [min,max] seconds; all data simulated",
      detectionDefinition:
        "TP = injected stall stage duration >= threshold; FP = a normal batch has any stage duration >= threshold; detection time measured from batch registration",
      endOnlyBaseline:
        "Flags at completion when total duration exceeds SLA = 4 * max normal stage duration; detects neither permanent stalls nor early handoff delays",
    },
    workloads: results,
  };
}

function main() {
  const output = {
    meta: {
      generatedAt: new Date().toISOString(),
      simulation: "deterministic discrete-time, all values simulated",
      researchQuestions: {
        RQ1: "Earlier detection than end-of-chain certification?",
        RQ3: "Sensitivity to threshold and workload vs baselines?",
      },
    },
    rq1: runRq1(),
    rq3: runRq3(),
  };

  const outDir = path.join(__dirname, "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "rq1_rq3.json");
  fs.writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`);

  console.log("RQ1 finite-delay summary:", output.rq1.finiteDelaySummary);
  console.log("RQ1 permanent stalls:", output.rq1.permanentStallSummary);
  for (const w of output.rq3.workloads) {
    const demo = w.thresholds.find((t) => t.thresholdSeconds === 60);
    console.log(
      `RQ3 workload=${w.workload.name}: baseline TPR=${w.endOnlyBaseline.truePositiveRate} FPR=${w.endOnlyBaseline.falsePositiveRate} | T=60 TPR=${demo.truePositiveRate} FPR=${demo.falsePositiveRate} precision=${demo.precision}`
    );
  }
  console.log(`Wrote ${path.relative(process.cwd(), outFile)}`);
}

main();
