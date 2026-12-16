/**
 * Seeds the CustodyChain contract with simulated demo data.
 *
 * Usage:
 *   npm run seed:local     (against `npx hardhat node`)
 *   npm run seed:sepolia   (against the deployed Sepolia contract)
 *
 * Registers ~18 simulated batches across the four custody roles and drives
 * them through different outcomes so every dashboard state is populated:
 *   - 13 normal batches: some fully Completed, some mid-chain (partial)
 *   - 3 deliberately stalled (flagged Stalled after the threshold passes)
 *   - 2 deliberately diverted (owner marks them Diverted)
 *
 * Network behaviour:
 *   - localhost/hardhat: uses EVM time travel (evm_increaseTime) to pass
 *     the stall threshold instantly.
 *   - sepolia: real wall-clock waiting - public chains cannot be time
 *     manipulated. Expect the full seed run to take several minutes due
 *     to block times.
 *
 * Party simulation:
 *   - locally, four distinct accounts play Consumer/Collector/Aggregator/
 *     Recycler;
 *   - on Sepolia there is typically only one funded demo wallet, so that
 *     single address plays all roles. This is fine: the contract treats
 *     addresses as opaque custodians and does not verify role identity
 *     (roles live in off-chain entity profiles). The demo data remains
 *     clearly simulated either way.
 *
 * Contract address resolution: CONTRACT_ADDRESS env var first, else the
 * deployment record written by scripts/deploy.js (deployments/<network>.json).
 *
 * Re-run safety: refuses to run if batches already exist unless SEED_FORCE=1.
 */
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const STALL_THRESHOLD_SECONDS = 60; // must match the deployed contract
const LOCAL_NETWORKS = new Set(["hardhat", "localhost"]);
const SEPOLIA_WAIT_BUFFER_SECONDS = 20; // covers slow blocks when really waiting

const CATEGORY_NAMES = ["Mobile", "Laptop", "Battery", "PCB", "Other"];
const STAGE_NAMES = ["Consumer", "Collector", "Aggregator", "Recycler", "Completed"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The deterministic demo plan. `hops` is how many custody transfers each
 * batch receives; fate is applied afterwards.
 */
function buildPlan() {
  return [
    // --- normal progression: completed ---
    { category: 0, weightKg: 1n, hops: 4 },  // Mobile -> Completed
    { category: 1, weightKg: 3n, hops: 4 },  // Laptop -> Completed
    { category: 3, weightKg: 14n, hops: 4 }, // PCB -> Completed
    { category: 2, weightKg: 5n, hops: 4 },  // Battery -> Completed
    { category: 3, weightKg: 11n, hops: 4 }, // PCB -> Completed
    // --- normal progression: partial (mid-chain) ---
    { category: 4, weightKg: 30n, hops: 2 },
    { category: 0, weightKg: 2n, hops: 1 },
    { category: 1, weightKg: 4n, hops: 3 },
    { category: 3, weightKg: 9n, hops: 2 },
    { category: 2, weightKg: 6n, hops: 1 },
    { category: 0, weightKg: 1n, hops: 3 },
    { category: 1, weightKg: 3n, hops: 2 },
    { category: 4, weightKg: 18n, hops: 1 },
    // --- deliberately stalled (registered/advanced early, flagged last,
    //     so one shared wait covers all three) ---
    { category: 0, weightKg: 2n, hops: 0, fate: "stall" },
    { category: 2, weightKg: 7n, hops: 1, fate: "stall" },
    { category: 3, weightKg: 16n, hops: 2, fate: "stall" },
    // --- deliberately diverted ---
    { category: 1, weightKg: 5n, hops: 1, fate: "divert" },
    { category: 4, weightKg: 22n, hops: 2, fate: "divert" },
  ];
}

async function resolveContractAddress() {
  if (process.env.CONTRACT_ADDRESS) {
    return { address: process.env.CONTRACT_ADDRESS, source: "CONTRACT_ADDRESS env var" };
  }
  const file = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  if (fs.existsSync(file)) {
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    return { address: record.address, source: `${path.relative(process.cwd(), file)}` };
  }
  throw new Error(
    `No CustodyChain address found for network "${network.name}". ` +
      "Run scripts/deploy.js first or set CONTRACT_ADDRESS."
  );
}

/** Advances chain time past the stall threshold. */
async function passStallThreshold() {
  if (LOCAL_NETWORKS.has(network.name)) {
    await ethers.provider.send("evm_increaseTime", [STALL_THRESHOLD_SECONDS + 10]);
    await ethers.provider.send("evm_mine", []);
    console.log(`[time] jumped ${STALL_THRESHOLD_SECONDS + 10}s ahead (local EVM time travel)`);
  } else {
    const seconds = STALL_THRESHOLD_SECONDS + SEPOLIA_WAIT_BUFFER_SECONDS;
    console.log(`[time] waiting ${seconds}s in real time for the stall threshold (Sepolia)...`);
    await sleep(seconds * 1000);
    console.log("[time] wait complete");
  }
}

async function main() {
  const isLocal = LOCAL_NETWORKS.has(network.name);
  console.log(`Seeding network: ${network.name}`);

  // ------------------------------------------------------------------
  // Attach to the deployed contract
  // ------------------------------------------------------------------
  const { address, source } = await resolveContractAddress();
  const custody = await ethers.getContractAt("CustodyChain", address);
  const code = await ethers.provider.getCode(address);
  if (code === "0x") {
    throw new Error(`No contract code at ${address} on network "${network.name}".`);
  }
  console.log(`Contract : ${address} (${source})`);

  const threshold = await custody.stallThresholdSeconds();
  console.log(`Threshold: ${threshold}s`);

  const existing = await custody.totalBatches();
  if (existing > 0n && process.env.SEED_FORCE !== "1") {
    throw new Error(
      `Refusing to double-seed: contract already has ${existing} batch(es). ` +
        "Set SEED_FORCE=1 to append more data anyway."
    );
  }

  // ------------------------------------------------------------------
  // Pick the role-playing accounts
  // ------------------------------------------------------------------
  const signers = await ethers.getSigners();
  const owner = signers[0]; // deployer: may markDiverted
  let parties;
  if (isLocal && signers.length >= 5) {
    parties = [signers[1], signers[2], signers[3], signers[4]];
    console.log(`Roles    : 4 distinct local accounts`);
  } else {
    parties = [signers[0], signers[0], signers[0], signers[0]];
    console.log(`Roles    : single demo wallet ${signers[0].address} plays all roles`);
  }
  const [consumer, collector, aggregator, recycler] = parties;

  // ------------------------------------------------------------------
  // Run the plan
  // ------------------------------------------------------------------
  const plan = buildPlan();
  // Process stalled candidates first: their stage timers start now, and
  // everything else below takes long enough (or gets time-jumped) that a
  // single threshold wait at the end flags all of them together.
  plan.sort((a, b) => (b.fate === "stall" ? 1 : 0) - (a.fate === "stall" ? 1 : 0));

  const seededIds = [];
  const stalledIds = [];
  const divertedIds = [];

  let nextId = existing === 0n ? 1n : (await custody.totalBatches()) + 1n;

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i];
    const label = `#${nextId} ${CATEGORY_NAMES[item.category]} ${item.weightKg}kg`;

    const reg = await custody
      .connect(consumer)
      .registerBatch(item.category, item.weightKg);
    await reg.wait();

    const holders = [consumer, collector, aggregator, recycler];
    for (let hop = 0; hop < item.hops; hop++) {
      const from = holders[hop];
      const to = hop < 3 ? holders[hop + 1] : recycler; // final handoff completes the chain
      const tx = await custody.connect(from).transferCustody(nextId, to.address);
      await tx.wait();
    }

    const batch = await custody.getBatch(nextId);
    console.log(
      `${label.padEnd(20)} -> ${STAGE_NAMES[Number(batch.currentStage)]}` +
        (item.fate ? ` (will be ${item.fate})` : "")
    );

    if (item.fate === "stall") stalledIds.push(nextId);
    if (item.fate === "divert") divertedIds.push(nextId);
    seededIds.push(nextId);
    nextId += 1n;
  }

  // ------------------------------------------------------------------
  // Apply fates
  // ------------------------------------------------------------------
  if (divertedIds.length > 0) {
    console.log("\nMarking diverted batches...");
    for (const id of divertedIds) {
      const tx = await custody.connect(owner).markDiverted(id);
      await tx.wait();
      console.log(`  batch #${id} marked Diverted`);
    }
  }

  if (stalledIds.length > 0) {
    console.log("");
    await passStallThreshold();
    console.log("Flagging stalled batches...");
    for (const id of stalledIds) {
      const tx = await custody.connect(owner).flagStalled(id); // callable by anyone
      await tx.wait();
      console.log(`  batch #${id} flagged Stalled`);
    }
  }

  // ------------------------------------------------------------------
  // Summary
  // ------------------------------------------------------------------
  const tally = { OnTrack: 0, Stalled: 0, Diverted: 0 };
  let completedCount = 0;
  for (const id of seededIds) {
    const b = await custody.getBatch(id);
    const status = ["OnTrack", "Stalled", "Diverted"][Number(b.complianceStatus)];
    tally[status]++;
    if (Number(b.currentStage) === 4) completedCount++;
  }

  console.log("\n=== Seed summary ==================================================");
  console.log(`Network          : ${network.name}`);
  console.log(`Contract         : ${address}`);
  console.log(`Batches seeded   : ${seededIds.length}`);
  console.log(`  Completed      : ${completedCount}`);
  console.log(`  OnTrack (live) : ${tally.OnTrack}`);
  console.log(`  Stalled        : ${tally.Stalled}  (ids: ${stalledIds.join(", ") || "-"})`);
  console.log(`  Diverted       : ${tally.Diverted}  (ids: ${divertedIds.join(", ") || "-"})`);
  console.log(`Total on contract: ${await custody.totalBatches()}`);
  console.log("====================================================================");
}

main()
  .then(() => process.exitCode = 0)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
