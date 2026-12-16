/**
 * MongoDB (Atlas in production) access layer.
 *
 * The connection is established lazily and retried on demand so a temporary
 * database outage degrades entity endpoints to 503 instead of crashing the
 * whole API - chain reads/writes keep working without the database.
 */
const { MongoClient } = require("mongodb");
const config = require("./config");
const { ApiError } = require("./errors");

const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
let indexesReady = false;

async function connect() {
  if (client.readyState === "connected") return;
  await client.connect();
  await client.db().command({ ping: 1 });
}

/**
 * Returns the entities collection, retrying the connection once. Throws a
 * 503 ApiError when the database is unreachable.
 */
async function entitiesCollection() {
  try {
    await connect();
  } catch {
    try {
      await connect();
    } catch (err) {
      throw new ApiError(503, "Entity database is unavailable", "db_unavailable");
    }
  }
  const col = client.db().collection("entities");
  if (!indexesReady) {
    await col.createIndex({ address: 1 }, { unique: true });
    indexesReady = true;
  }
  return col;
}

/** Fetches many entity profiles by wallet address. Returns {address -> profile}. */
async function findEntitiesByAddresses(addresses) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))];
  if (unique.length === 0) return {};
  const col = await entitiesCollection();
  const docs = await col.find({ addressLower: { $in: unique } }).toArray();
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

module.exports = { entitiesCollection, findEntitiesByAddresses, findEntityByAddress, close };
