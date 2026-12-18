/**
 * Upserts the bundled demo entity profiles into MongoDB. Idempotent by
 * addressLower, so it is safe to run against an empty Atlas cluster or an
 * existing database. Uses the database named in MONGODB_URI by default;
 * set MONGODB_DB to override.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { MongoClient } = require("mongodb");

async function main() {
  const uri = (process.env.MONGODB_URI || "").trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required");
  }

  const seedPath = path.join(__dirname, "..", "data", "entities.seed.json");
  const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });

  try {
    await client.connect();
    const db = process.env.MONGODB_DB
      ? client.db(process.env.MONGODB_DB.trim())
      : client.db();
    const col = db.collection("entities");
    await col.createIndex({ address: 1 }, { unique: true });

    for (const entity of seed) {
      const address = entity.address;
      await col.updateOne(
        { addressLower: address.toLowerCase() },
        {
          $set: {
            address,
            addressLower: address.toLowerCase(),
            name: entity.name,
            role: entity.role,
            location: entity.location || { city: "", state: "" },
            notes: entity.notes || "",
          },
          $setOnInsert: { createdAt: new Date() },
        },
        { upsert: true }
      );
    }

    const total = await col.countDocuments();
    console.log(
      `Upserted ${seed.length} demo entity profiles into "${db.databaseName}" (${total} total)`
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
