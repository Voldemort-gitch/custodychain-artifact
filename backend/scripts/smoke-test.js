/**
 * End-to-end smoke test for the CustodyChain API.
 *
 * Prerequisites (started externally):
 *   - a MongoDB instance reachable at MONGODB_URI (Atlas, or e.g.
 *     `docker run -p 27017:27017 mongo:7` locally)
 *   - a Hardhat node with CustodyChain deployed and seeded:
 *       npx hardhat node
 *       npm run deploy:local && npm run seed:local   (repo root)
 *
 * Usage (from backend/):
 *   npm run smoke
 *
 * Environment overrides (all optional when using the defaults below):
 *   SEPOLIA_RPC_URL, PRIVATE_KEY, CONTRACT_ADDRESS, MONGODB_URI
 *
 * The script exercises every endpoint - happy paths and expected error
 * paths - against the live chain and database, then reports PASS/FAIL.
 */
require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");

// Defaults suitable for a freshly deployed local Hardhat stack. Explicitly
// provided environment variables always win (empty strings fall back too).
process.env.SEPOLIA_RPC_URL ||= "http://127.0.0.1:8545";
process.env.PRIVATE_KEY ||=
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // well-known Hardhat account #0 (throwaway, test-only)
if (!process.env.CONTRACT_ADDRESS) {
  const recordPath = path.join(__dirname, "..", "..", "deployments", "sepolia.json");
  if (fs.existsSync(recordPath)) {
    process.env.CONTRACT_ADDRESS = JSON.parse(fs.readFileSync(recordPath, "utf8")).address;
    console.log(`Using contract at ${process.env.CONTRACT_ADDRESS} from ${recordPath}`);
  }
}
process.env.MONGODB_URI ||= "mongodb://127.0.0.1:27017/custodychain_smoke";

const app = require("../src/app");

const results = [];
let server;
let base;

async function main() {
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;

  // --- health ---------------------------------------------------------
  const health = await get("/api/health");
  expect(
    "health ok",
    health.status === 200 && health.body.ok === true && health.body.database.connected === true,
    JSON.stringify(health.body)
  );

  // --- entities -------------------------------------------------------
  // Fresh random address every run so repeated smoke runs never collide
  // with profiles left over in the database.
  const entityAddress = new (require("ethers").Wallet)(
    require("ethers").Wallet.createRandom().privateKey
  ).address;
  const created = await post("/api/entities", {
    address: entityAddress,
    name: "GreenLeaf Collectors",
    role: "collector",
    city: "Pune",
    state: "Maharashtra",
    notes: "Simulated collection cooperative",
  });
  expect("create entity", created.status === 201 && created.body.entity.role === "Collector", JSON.stringify(created.body));

  const dup = await post("/api/entities", { address: entityAddress, name: "Dup", role: "Recycler" });
  expect("duplicate entity rejected", dup.status === 409, JSON.stringify(dup.body));

  const badAddr = await post("/api/entities", { address: "0xdeadbeef", name: "X", role: "Recycler" });
  expect("invalid entity address rejected", badAddr.status === 400, JSON.stringify(badAddr.body));

  const list = await get("/api/entities");
  expect(
    "entity list contains created profile",
    list.status === 200 &&
      list.body.entities.some((e) => e.address.toLowerCase() === entityAddress.toLowerCase()),
    JSON.stringify(list.body)
  );

  // --- batches: list & detail ------------------------------------------
  const batches = await get("/api/batches");
  const statuses = new Set(batches.body.batches.map((b) => b.status));
  expect(
    "batch list has seeded data",
    batches.status === 200 &&
      batches.body.count >= 18 &&
      ["Stalled", "Diverted", "OnTrack"].every((s) => statuses.has(s)),
    `count=${batches.body.count} statuses=${[...statuses].join(",")}`
  );

  const stalledOnly = await get("/api/batches?status=stalled");
  expect(
    "status filter works",
    stalledOnly.body.batches.length > 0 &&
      stalledOnly.body.batches.every((b) => b.status === "Stalled"),
    `count=${stalledOnly.body.batches.length}`
  );

  const detail1 = await get("/api/batches/1");
  const d1 = detail1.body;
  expect(
    "batch detail (stalled #1)",
    detail1.status === 200 &&
      d1.batch.status === "Stalled" &&
      d1.batch.stage === "Consumer" &&
      Array.isArray(d1.history) &&
      typeof d1.stallThresholdSeconds === "number",
    JSON.stringify({ status: d1.batch?.status, history: d1.history?.length })
  );

  const detailCompleted = await get("/api/batches/4");
  expect(
    "completed batch detail has full history",
    detailCompleted.body.batch.stage === "Completed" &&
      detailCompleted.body.history.length === 4 &&
      detailCompleted.body.history.every((h) => h.fromStage && h.toStage),
    JSON.stringify({ hist: detailCompleted.body.history?.length })
  );

  const missing = await get("/api/batches/99999");
  expect("unknown batch -> 404", missing.status === 404, JSON.stringify(missing.body));

  // --- stats ------------------------------------------------------------
  const stats = await get("/api/stats");
  const s = stats.body;
  expect(
    "stats aggregate",
    stats.status === 200 &&
      s.totalBatches >= 18 &&
      s.percentOnTrack + s.percentStalled + s.percentDiverted <= 100.01 &&
      s.totalWeightKg > 0,
    JSON.stringify(s)
  );

  expect(
    "stats leakage metrics",
    s.leakage &&
      s.leakage.flaggedWeightKg === s.leakage.stalledWeightKg + s.leakage.divertedWeightKg &&
      s.leakage.flaggedWeightKg > 0 &&
      s.leakage.percentFlaggedWeight >= 0 &&
      s.leakage.percentFlaggedWeight <= 100 &&
      Object.keys(s.leakage.byCategory).length > 0 &&
      Object.keys(s.leakage.byStage).length > 0,
    JSON.stringify(s.leakage)
  );

  // --- lifecycle through the API ----------------------------------------
  const reg = await post("/api/batches", { wasteCategory: "mobile", weightKg: 3 });
  const newId = reg.body.batch?.batchId;
  expect(
    "register via API",
    reg.status === 201 && reg.body.batch.stage === "Consumer" && Number.isInteger(newId),
    JSON.stringify(reg.body)
  );

  const badWeight = await post("/api/batches", { wasteCategory: "Mobile", weightKg: -5 });
  expect("negative weight rejected", badWeight.status === 400, JSON.stringify(badWeight.body));

  const collectorAddr = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // Hardhat account #1
  const tx1 = await post(`/api/batches/${newId}/transfer`, { toAddress: collectorAddr });
  expect(
    "transfer via API advances one stage",
    tx1.status === 200 && tx1.body.batch.stage === "Collector" && tx1.body.txHash,
    JSON.stringify(tx1.body)
  );

  // Operator is no longer custodian once it handed over: gating must surface.
  const gated = await post(`/api/batches/${newId}/transfer`, { toAddress: collectorAddr });
  expect(
    "custodian-gating surfaces as 409",
    gated.status === 409 && gated.body.error.code === "not_custodian",
    JSON.stringify(gated.body)
  );

  const earlyFlag = await post(`/api/batches/${newId}/flag-stalled`, {});
  expect(
    "early stall flag rejected",
    earlyFlag.status === 409 && earlyFlag.body.error.code === "threshold_not_reached",
    JSON.stringify(earlyFlag.body)
  );

  const divert = await post(`/api/batches/${newId}/mark-diverted`, {});
  expect(
    "owner diverts via API",
    divert.status === 200 && divert.body.batch.status === "Diverted",
    JSON.stringify(divert.body)
  );

  const afterDivert = await post(`/api/batches/${newId}/transfer`, { toAddress: collectorAddr });
  expect(
    "diverted batch refuses transfers",
    afterDivert.status === 409 && afterDivert.body.error.code === "already_diverted",
    JSON.stringify(afterDivert.body)
  );

  const detailAfter = await get(`/api/batches/${newId}`);
  expect(
    "detail enriches parties with entity profiles",
    detailAfter.body.history.every((h) => h.fromAddress && h.toAddress) &&
      detailAfter.body.nextStage === null,
    JSON.stringify({ next: detailAfter.body.nextStage })
  );
}

// --- tiny helpers -----------------------------------------------------
async function get(pathname) {
  const res = await fetch(base + pathname);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function post(pathname, body) {
  const res = await fetch(base + pathname, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function expect(name, condition, context) {
  const ok = Boolean(condition);
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${context}`}`);
  if (!ok) process.exitCode = 1;
}

main()
  .then(() => {
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} smoke checks passed`);
    server.close();
    setTimeout(() => process.exit(failed > 0 ? 1 : 0), 100).unref();
  })
  .catch((err) => {
    console.error("Smoke test crashed:", err);
    server?.close();
    process.exit(1);
  });
