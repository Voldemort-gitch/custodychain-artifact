const test = require("node:test");
const assert = require("node:assert/strict");
const { selectStallCandidates } = require("../src/keeper");

const batch = (batchId, overrides = {}) => ({
  batchId,
  status: "OnTrack",
  stage: "Collector",
  secondsAtStage: 0,
  ...overrides,
});

test("selects only OnTrack non-Completed batches at or past threshold", () => {
  const batches = [
    batch(1, { secondsAtStage: 59 }), // not yet
    batch(2, { secondsAtStage: 60 }), // exactly at threshold
    batch(3, { secondsAtStage: 61, stage: "Consumer" }),
    batch(4, { secondsAtStage: 999, status: "Stalled" }),
    batch(5, { secondsAtStage: 999, status: "Diverted" }),
    batch(6, { secondsAtStage: 999, stage: "Completed" }),
  ];
  assert.deepEqual(selectStallCandidates(batches, 60), [2, 3]);
});

test("is idempotent after candidates move to Stalled", () => {
  const batches = [batch(1, { secondsAtStage: 75 })];
  assert.deepEqual(selectStallCandidates(batches, 60), [1]);
  batches[0].status = "Stalled";
  assert.deepEqual(selectStallCandidates(batches, 60), []);
});

test("returns empty for empty, invalid, or non-positive threshold input", () => {
  assert.deepEqual(selectStallCandidates([], 60), []);
  assert.deepEqual(selectStallCandidates(null, 60), []);
  assert.deepEqual(selectStallCandidates([batch(1, { secondsAtStage: 60 })], 0), []);
  assert.deepEqual(selectStallCandidates([batch(1, { secondsAtStage: 60 })], "abc"), []);
});
