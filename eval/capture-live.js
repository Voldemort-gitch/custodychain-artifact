/**
 * Captures fresh point-in-time snapshots from the public deployment into
 * eval/live-metrics.json and eval/live-entities.json.
 *
 * Usage from repo root:
 *   npm run eval:live
 *   CUSTODYCHAIN_API=https://staging.example.com/api npm run eval:live
 */
const fs = require("node:fs");
const path = require("node:path");

const API_BASE = (process.env.CUSTODYCHAIN_API || "https://custodychain-api.onrender.com/api").replace(/\/$/, "");
const OUT_DIR = path.join(__dirname);
const FRONTEND_URL = process.env.CUSTODYCHAIN_FRONTEND || "https://custodychain-xi.vercel.app";

async function getJson(route) {
  const res = await fetch(`${API_BASE}${route}`);
  if (!res.ok) throw new Error(`GET ${route} -> HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const [health, stats, entities] = await Promise.all([
    getJson("/health"),
    getJson("/stats"),
    getJson("/entities"),
  ]);
  const capturedAt = new Date().toISOString();
  const address = health.chain?.contractAddress || stats.contractAddress;
  const network = health.chain?.network || stats.network;
  const etherscan = network === "sepolia" && address
    ? `https://sepolia.etherscan.io/address/${address}`
    : null;

  const metrics = {
    captured_at: capturedAt,
    health,
    stats,
    entities,
    contract: {
      address,
      network,
      blockNumber: health.chain?.blockNumber ?? null,
      stallThresholdSeconds: stats.stallThresholdSeconds ?? null,
      etherscan,
    },
    urls: {
      frontend: FRONTEND_URL,
      api: API_BASE,
      health: `${API_BASE}/health`,
      stats: `${API_BASE}/stats`,
      entities: `${API_BASE}/entities`,
      etherscan,
    },
  };
  const entitySnapshot = {
    captured_at: capturedAt,
    count: entities.count,
    entities: entities.entities,
  };

  fs.writeFileSync(path.join(OUT_DIR, "live-metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT_DIR, "live-entities.json"), `${JSON.stringify(entitySnapshot, null, 2)}\n`);
  console.log(
    `Captured ${capturedAt}: ${stats.totalBatches} batches, ${entities.count} entities, ` +
      `${health.database?.connected ? "database connected" : "database DEGRADED"}` +
      `${stats.leakage ? ", leakage metrics present" : ", NO leakage metrics"}`
  );
}

main().catch((err) => {
  console.error("capture-live failed:", err.message);
  process.exit(1);
});
