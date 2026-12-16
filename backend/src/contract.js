/**
 * ethers.js integration with the deployed CustodyChain contract.
 *
 * A minimal ABI is embedded here instead of reading Hardhat build artifacts,
 * so the backend deploys to cloud hosts as a self-contained package without
 * needing the contracts/ toolchain at runtime. Keep it in sync with
 * contracts/CustodyChain.sol when the contract changes.
 */
const { ethers } = require("ethers");
const config = require("./config");
const { ApiError } = require("./errors");

const CATEGORY_NAMES = ["Mobile", "Laptop", "Battery", "PCB", "Other"];
const STAGE_NAMES = ["Consumer", "Collector", "Aggregator", "Recycler", "Completed"];
const STATUS_NAMES = ["OnTrack", "Stalled", "Diverted"];

// Inline named tuples - ethers v6 human-readable ABIs do not support
// separate `struct` declarations. Component order must match
// contracts/CustodyChain.sol exactly.
const BATCH_TUPLE =
  "(uint256 batchId, uint8 wasteCategory, uint256 weightKg, uint8 currentStage, uint8 complianceStatus, address currentCustodian, uint256 createdAt, uint256 lastMovedAt)";
const TRANSFER_TUPLE =
  "(uint256 batchId, address fromAddress, address toAddress, uint8 fromStage, uint8 toStage, uint256 timestamp)";

const ABI = [
  // functions
  `function registerBatch(uint8 wasteCategory, uint256 weightKg) returns (uint256 batchId)`,
  `function transferCustody(uint256 batchId, address toAddress)`,
  `function flagStalled(uint256 batchId)`,
  `function markDiverted(uint256 batchId)`,
  `function getBatch(uint256 batchId) view returns (${BATCH_TUPLE} batch)`,
  `function getBatchHistory(uint256 batchId) view returns (${TRANSFER_TUPLE}[] transfers)`,
  `function getAllBatches() view returns (${BATCH_TUPLE}[] batches)`,
  `function getNextStage(uint256 batchId) view returns (uint8)`,
  `function totalBatches() view returns (uint256)`,
  `function stallThresholdSeconds() view returns (uint256)`,
  `function owner() view returns (address)`,
  // events
  "event BatchRegistered(uint256 indexed batchId, address indexed registrant, uint8 wasteCategory, uint256 weightKg, uint256 timestamp)",
  "event CustodyTransferred(uint256 indexed batchId, address indexed from, address indexed to, uint8 fromStage, uint8 toStage, uint256 timestamp)",
  "event ComplianceFlagged(uint256 indexed batchId, uint8 status, uint256 timestamp)",
  // custom errors (so revert data can be decoded into readable names)
  "error InvalidThreshold()",
  "error InvalidWeight()",
  "error InvalidAddress()",
  "error BatchNotFound()",
  "error NotAuthorized()",
  "error InvalidStageTransition()",
  "error BatchAlreadyDiverted()",
  "error BatchAlreadyStalled()",
  "error BatchCompleted()",
  "error StallThresholdNotReached()",
];

const iface = new ethers.Interface(ABI);

const provider = new ethers.JsonRpcProvider(config.rpcUrl);
// NonceManager keeps a local nonce counter for the operator wallet so
// back-to-back transaction submissions never race their own nonce fetch
// ("nonce has already been used") under RPC latency. The bare Wallet is
// kept alongside for synchronous access to the operator address
// (NonceManager exposes no `.address` property).
const wallet = new ethers.Wallet(config.privateKey, provider);
const signer = new ethers.NonceManager(wallet);
const contract = new ethers.Contract(config.contractAddress, ABI, signer);

/** Human-readable name for the connected network. */
async function networkName() {
  const net = await provider.getNetwork();
  if (net.name !== "unknown") return net.name;
  if (net.chainId === 31337n) return "hardhat-local";
  return `chainId ${net.chainId}`;
}

/**
 * Sends a contract transaction and waits for its receipt.
 * Reverts on-chain are translated into a 409 ApiError carrying the decoded
 * custom error name, so the frontend can show precise messages.
 */
async function sendTx(methodFn) {
  let tx;
  try {
    tx = await methodFn();
  } catch (err) {
    // Gas estimation failures surface reverts before mining.
    throw decodeRevert(err);
  }
  const receipt = await tx.wait(1);
  if (receipt.status === 0) {
    throw new ApiError(409, "Transaction reverted on chain", "tx_reverted");
  }
  return receipt;
}

/** Best-effort translation of an ethers error into a readable ApiError. */
function decodeRevert(err) {
  try {
    const raw = err?.info?.error?.data || err?.data;
    if (typeof raw === "string" && raw.startsWith("0x")) {
      const parsed = iface.parseError(raw);
      return new ApiError(409, `Contract rejected the action: ${parsed.name}`, parsed.name);
    }
  } catch {
    /* fall through */
  }
  return new ApiError(502, `Blockchain transaction failed: ${err?.shortMessage || err?.message}`, "chain_error");
}

/** Extracts the first log matching an event name from a receipt. */
function findEvent(receipt, eventName) {
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed && parsed.name === eventName) return parsed.args;
    } catch {
      /* log from another contract - ignore */
    }
  }
  return null;
}

/** Current chain time in seconds (used for stall-age calculations). */
async function chainNowSeconds() {
  const block = await provider.getBlock("latest");
  return Number(block.timestamp);
}

/** Converts a raw Batch struct into a JSON-friendly DTO. */
function toBatchDto(raw, nowSec = Math.floor(Date.now() / 1000)) {
  const createdAtSec = Number(raw.createdAt);
  const lastMovedAtSec = Number(raw.lastMovedAt);
  return {
    batchId: Number(raw.batchId),
    category: CATEGORY_NAMES[Number(raw.wasteCategory)],
    weightKg: Number(raw.weightKg),
    stage: STAGE_NAMES[Number(raw.currentStage)],
    status: STATUS_NAMES[Number(raw.complianceStatus)],
    custodian: raw.currentCustodian,
    createdAt: new Date(createdAtSec * 1000).toISOString(),
    lastMovedAt: new Date(lastMovedAtSec * 1000).toISOString(),
    secondsAtStage: Math.max(0, nowSec - lastMovedAtSec),
  };
}

/** Converts a raw Transfer struct into a JSON-friendly DTO. */
function toTransferDto(raw) {
  return {
    batchId: Number(raw.batchId),
    fromAddress: raw.fromAddress,
    toAddress: raw.toAddress,
    fromStage: STAGE_NAMES[Number(raw.fromStage)],
    toStage: STAGE_NAMES[Number(raw.toStage)],
    timestamp: new Date(Number(raw.timestamp) * 1000).toISOString(),
  };
}

module.exports = {
  ABI,
  iface,
  provider,
  wallet,
  signer,
  contract,
  CATEGORY_NAMES,
  STAGE_NAMES,
  STATUS_NAMES,
  networkName,
  sendTx,
  findEvent,
  chainNowSeconds,
  toBatchDto,
  toTransferDto,
  signer,
};
