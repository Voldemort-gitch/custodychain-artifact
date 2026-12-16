/**
 * API entry point: validates configuration, starts listening, and shuts
 * down gracefully on SIGTERM/SIGINT (Render sends SIGTERM on redeploy).
 */
const config = require("./config");
const app = require("./app");
const db = require("./db");

const server = app.listen(config.port, () => {
  console.log("CustodyChain API");
  console.log(`  port      : ${config.port}`);
  console.log(`  contract  : ${config.contractAddress}`);
  console.log(`  rpc       : ${config.rpcUrl.replace(/\/\/[^@]*@/, "//<credentials>@")}`);
  console.log(`  mongo     : ${config.mongoUri.replace(/\/\/[^@]*@/, "//<credentials>@")}`);
  console.log(`  cors      : ${config.frontendOrigins.length > 0 ? config.frontendOrigins.join(", ") : "reflecting any origin (set FRONTEND_ORIGIN in production)"}`);
});

async function shutdown(signal) {
  console.log(`\n${signal} received - shutting down`);
  server.close(async () => {
    try {
      await db.close();
    } catch {
      /* already closed */
    }
    process.exit(0);
  });
  // Force-exit if connections do not drain in time.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
