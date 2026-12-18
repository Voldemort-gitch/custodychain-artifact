/**
 * Express application wiring. Exported without listening so tests and
 * smoke scripts can mount it on an ephemeral port; src/server.js runs it.
 */
const express = require("express");
const cors = require("cors");
const config = require("./config");
const { notFoundHandler, errorHandler, asyncHandler } = require("./errors");
const { networkName, provider, contract, wallet } = require("./contract");
const db = require("./db");

const batchesRouter = require("./routes/batches");
const entitiesRouter = require("./routes/entities");
const statsRouter = require("./routes/stats");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

// CORS: allow the configured frontend origin(s). When FRONTEND_ORIGIN is
// unset (local development), requests are reflected to keep the API usable.
app.use(
  cors({
    origin: config.frontendOrigins.length > 0 ? config.frontendOrigins : true,
  })
);

app.get("/", (req, res) => {
  res.json({
    service: "CustodyChain API",
    endpoints: ["/api/health", "/api/batches", "/api/batches/:id", "/api/entities", "/api/stats"],
  });
});

app.get(
  "/api/health",
  asyncHandler(async (req, res) => {
    let chainOk = true;
    let chain = null;
    try {
      const [name, blockNumber] = await Promise.all([
        networkName(),
        provider.getBlockNumber(),
      ]);
      chain = { network: name, blockNumber, contractAddress: config.contractAddress };
    } catch (err) {
      chainOk = false;
      chain = { reachable: false, error: err.shortMessage || err.message };
    }

    // Forces an actual round trip to MongoDB (unlike an empty address lookup).
    let dbStatus;
    try {
      dbStatus = await db.status();
    } catch {
      dbStatus = { connected: false, mode: "memory-fallback" };
    }
    const database = { connected: dbStatus.connected, mode: dbStatus.mode };

    res.json({
      ok: chainOk,
      degraded: !dbStatus.connected,
      chain,
      database,
      operator: wallet.address,
      uptimeSeconds: Math.floor(process.uptime()),
    });
  })
);

app.use("/api/batches", batchesRouter);
app.use("/api/entities", entitiesRouter);
app.use("/api/stats", statsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
