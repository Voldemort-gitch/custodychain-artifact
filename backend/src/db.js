/**
 * Entity profile storage. MongoDB (Atlas in production) is the primary store;
 * when Atlas is unreachable, bundled seed profiles and in-memory writes keep
 * the demo API usable instead of returning 503. Writes made while in fallback
 * mode persist for the lifetime of the process only.
 */
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { MongoClient } = require("mongodb");
const config = require("./config");

const RETRY_INTERVAL_MS = 15_000;
const seedPath = path.join(__dirname, "..", "data", "entities.seed.json");
const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));

function toStoredEntity(doc) {
  const address = doc.address;
  return {
    _id: doc._id || `seed:${address.toLowerCase()}`,
    address,
    addressLower: address.toLowerCase(),
    name: doc.name,
    role: doc.role,
    location: doc.location || { city: "", state: "" },
    notes: doc.notes || "",
    createdAt: doc.createdAt ? new Date(doc.createdAt) : null,
  };
}

const fallbackEntities = seed.map(toStoredEntity);
const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 3000 });
let indexesReady = false;
let nextRetryAt = 0;

async function connect() {
  if (client.readyState === "connected") return;
  await client.connect();
  await client.db().command({ ping: 1 });
}

/**
 * Returns the entities collection when MongoDB is reachable, or null when it
 * is not. Failed connection attempts are rate-limited so repeated requests do
 * not each wait on a full connection timeout.
 */
async function tryCollection() {
  if (Date.now() < nextRetryAt) return null;
  try {
    await connect();
  } catch {
    nextRetryAt = Date.now() + RETRY_INTERVAL_MS;
    return null;
  }
  const col = client.db().collection("entities");
  if (!indexesReady) {
    try {
      await col.createIndex({ address: 1 }, { unique: true });
      indexesReady = true;
    } catch {
      nextRetryAt = Date.now() + RETRY_INTERVAL_MS;
      return null;
    }
  }
  return col;
}

function sortedFallback() {
  return [...fallbackEntities].sort(
    (a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)
  );
}

/** Storage probe for /api/health. */
async function status() {
  try {
    await connect();
    return { connected: true, mode: "mongodb" };
  } catch {
    nextRetryAt = Date.now() + RETRY_INTERVAL_MS;
    return { connected: false, mode: "memory-fallback" };
  }
}

/** Lists all entity profiles, using the in-memory fallback when Atlas is down. */
async function listEntities() {
  const col = await tryCollection();
  if (col) {
    try {
      return await col.find({}).sort({ role: 1, name: 1 }).toArray();
    } catch {
      /* fall through to in-memory copy */
    }
  }
  return sortedFallback();
}

/** Inserts one profile; duplicates surface with Mongo's code 11000. */
async function insertEntity(doc) {
  const col = await tryCollection();
  if (col) {
    try {
      const result = await col.insertOne(doc);
      return { ...doc, _id: result.insertedId };
    } catch (err) {
      if (err.code === 11000) throw err;
      nextRetryAt = Date.now() + RETRY_INTERVAL_MS;
    }
  }
  const addressLower = doc.addressLower || doc.address.toLowerCase();
  if (fallbackEntities.some((e) => e.addressLower === addressLower)) {
    const err = new Error("duplicate entity");
    err.code = 11000;
    throw err;
  }
  const stored = { ...doc, addressLower, _id: randomUUID() };
  fallbackEntities.push(stored);
  return stored;
}

/** Fetches many entity profiles by wallet address. Returns {address -> profile}. */
async function findEntitiesByAddresses(addresses) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))];
  if (unique.length === 0) return {};
  const col = await tryCollection();
  if (col) {
    try {
      const docs = await col.find({ addressLower: { $in: unique } }).toArray();
      return Object.fromEntries(docs.map((d) => [d.address, d]));
    } catch {
      /* fall through to in-memory copy */
    }
  }
  const docs = fallbackEntities.filter((d) => unique.includes(d.addressLower));
  return Object.fromEntries(docs.map((d) => [d.address, d]));
}

/** Fetches a single entity profile or null. */
async function findEntityByAddress(address) {
  const map = await findEntitiesByAddresses([address]);
  return map[address] || null;
}

async function close() {
  await client.close();
}

module.exports = {
  status,
  listEntities,
  insertEntity,
  findEntitiesByAddresses,
  findEntityByAddress,
  close,
};
