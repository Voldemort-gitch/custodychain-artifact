/**
 * Central environment configuration. Fails fast at startup with a clear
 * message when required variables are missing - nothing is hardcoded to
 * localhost so the same image runs in development and on Render.
 */
require("dotenv").config();

const REQUIRED = ["SEPOLIA_RPC_URL", "PRIVATE_KEY", "CONTRACT_ADDRESS", "MONGODB_URI"];

const missing = REQUIRED.filter((name) => !process.env[name] || process.env[name].trim() === "");
if (missing.length > 0) {
  console.error(
    `Missing required environment variables: ${missing.join(", ")}\n` +
      "Copy backend/.env.example to backend/.env and fill in the values."
  );
  process.exit(1);
}

const config = {
  rpcUrl: process.env.SEPOLIA_RPC_URL.trim(),
  privateKey: process.env.PRIVATE_KEY.trim(),
  contractAddress: process.env.CONTRACT_ADDRESS.trim(),
  mongoUri: process.env.MONGODB_URI.trim(),
  port: Number.parseInt(process.env.PORT || "3001", 10),
  // Comma-separated list of allowed browser origins; empty string disables CORS restrictions.
  frontendOrigins: (process.env.FRONTEND_ORIGIN || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
};

module.exports = config;
