/**
 * Minimal request validators - hand-rolled to keep dependencies light for a
 * prototype of this size.
 */
const { ethers } = require("ethers");
const { ApiError } = require("./errors");
const { CATEGORY_NAMES } = require("./contract");

const ROLES = ["Consumer", "Collector", "Aggregator", "Recycler"];

/**
 * Ensures every field in `fields` is present (non-empty) on body[key].
 * Returns the trimmed values as an object.
 */
function requireFields(body, fields) {
  const out = {};
  for (const field of fields) {
    const value = body?.[field];
    if (value === undefined || value === null || `${value}`.trim() === "") {
      throw new ApiError(400, `Missing required field: ${field}`, "invalid_input");
    }
    out[field] = typeof value === "string" ? value.trim() : value;
  }
  return out;
}

/** Validates and returns the checksummed form of an Ethereum address. */
function toChecksumAddress(value, field = "address") {
  try {
    return ethers.getAddress(value);
  } catch {
    throw new ApiError(400, `${field} is not a valid Ethereum address`, "invalid_address");
  }
}

/** Accepts a category by name (case-insensitive) or enum index; returns the index. */
function parseCategory(value) {
  if (typeof value === "number" && Number.isInteger(value)) {
    if (value >= 0 && value < CATEGORY_NAMES.length) return value;
  } else if (typeof value === "string") {
    const idx = CATEGORY_NAMES.findIndex((n) => n.toLowerCase() === value.toLowerCase());
    if (idx >= 0) return idx;
  }
  throw new ApiError(400, `wasteCategory must be one of: ${CATEGORY_NAMES.join(", ")}`, "invalid_category");
}

/** Batch weights are whole kilograms on chain. */
function parseWeightKg(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 1_000_000) {
    throw new ApiError(400, "weightKg must be a positive whole number of kilograms", "invalid_weight");
  }
  return n;
}

/** Parses a :id route parameter into a positive integer batch id. */
function parseBatchId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new ApiError(400, "Batch id must be a positive integer", "invalid_batch_id");
  }
  return id;
}

/** Validates an entity role against the four custody roles. */
function parseRole(value) {
  const role = ROLES.find((r) => r.toLowerCase() === String(value).toLowerCase());
  if (!role) {
    throw new ApiError(400, `role must be one of: ${ROLES.join(", ")}`, "invalid_role");
  }
  return role;
}

/** Optional string field with a sane length cap. */
function optionalString(value, field, maxLen = 200) {
  if (value === undefined || value === null) return "";
  const s = String(value).trim();
  if (s.length > maxLen) {
    throw new ApiError(400, `${field} must be at most ${maxLen} characters`, "invalid_input");
  }
  return s;
}

module.exports = {
  ROLES,
  requireFields,
  toChecksumAddress,
  parseCategory,
  parseWeightKg,
  parseBatchId,
  parseRole,
  optionalString,
};
