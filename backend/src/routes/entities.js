/**
 * Entity profile endpoints. Profiles hold the data too costly to store
 * on-chain (name, role, simulated location, notes) keyed by wallet address.
 */
const express = require("express");
const { ethers } = require("ethers");
const db = require("../db");
const { ApiError, asyncHandler } = require("../errors");
const {
  ROLES,
  requireFields,
  toChecksumAddress,
  parseRole,
  optionalString,
} = require("../validators");

const router = express.Router();

/** Public projection of a stored profile. */
function toDto(doc) {
  return {
    address: doc.address,
    name: doc.name,
    role: doc.role,
    location: doc.location || { city: "", state: "" },
    notes: doc.notes || "",
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
  };
}

// ---------------------------------------------------------------------
// GET /api/entities - list all simulated entity profiles
// ---------------------------------------------------------------------
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const col = await db.entitiesCollection();
    const docs = await col.find({}).sort({ role: 1, name: 1 }).toArray();
    res.json({ count: docs.length, entities: docs.map(toDto) });
  })
);

// ---------------------------------------------------------------------
// POST /api/entities - create an entity profile
// ---------------------------------------------------------------------
router.post(
  "/",
  asyncHandler(async (req, res) => {
    requireFields(req.body, ["address", "name", "role"]);
    const address = toChecksumAddress(req.body.address);
    const name = optionalString(req.body.name, "name", 120);
    if (!name) throw new ApiError(400, "name must not be empty", "invalid_input");
    const role = parseRole(req.body.role);

    const city = optionalString(req.body.city, "city", 80);
    const state = optionalString(req.body.state, "state", 80);
    const notes = optionalString(req.body.notes, "notes", 500);

    // Sanity-check against ethers so typos surface early.
    ethers.getAddress(address);

    const col = await db.entitiesCollection();
    try {
      const result = await col.insertOne({
        address,
        addressLower: address.toLowerCase(),
        name,
        role,
        location: { city, state },
        notes,
        createdAt: Date.now(),
      });
      res.status(201).json({
        entity: toDto({ _id: result.insertedId, address, name, role, location: { city, state }, notes, createdAt: Date.now() }),
      });
    } catch (err) {
      if (err.code === 11000) {
        throw new ApiError(409, `An entity profile already exists for ${address}`, "duplicate_entity");
      }
      throw err;
    }
  })
);

module.exports = router;
