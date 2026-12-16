/**
 * Pre-flight checks before touching Sepolia, so mistakes fail here instead
 * of as wasted on-chain transactions.
 *
 * Usage (from the repo root):
 *   npm run preflight:local     # expects a local Hardhat node stack
 *   npm run preflight:sepolia   # expects funded demo wallet + Alchemy RPC
 *
 * Reads the same environment variables as hardhat.config.js and the backend
 * (.env at the repo root is loaded automatically).
 */
require("dotenv").config();
const { ethers } = require("ethers");

const EXPECTED_CHAIN_ID = {
  localhost: 31337n,
  sepolia: 11155111n,
};

// Deployment + full seed costs well under 0.01 ETH on Sepolia at typical
// gas prices; 0.005 is the hard floor, 0.02 the comfortable recommendation.
const MIN_BALANCE_ETH = 0.005;
const COMFORT_BALANCE_ETH = 0.02;

const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
}

async function main() {
  const networkName = process.argv.includes("--network")
    ? process.argv[process.argv.indexOf("--network") + 1]
    : "sepolia";
  console.log(`Pre-flight for network: ${networkName}\n`);

  // --- environment variables -----------------------------------------
  const rpcUrl = process.env.SEPOLIA_RPC_URL;
  const privateKey = process.env.PRIVATE_KEY;
  check("SEPOLIA_RPC_URL set", Boolean(rpcUrl));
  check("PRIVATE_KEY set", Boolean(privateKey));

  if (!rpcUrl || !privateKey) {
    finish();
    return;
  }

  // --- RPC reachability + expected chain ------------------------------
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  let net;
  try {
    net = await provider.getNetwork();
    check("RPC reachable", true, `chainId ${net.chainId}`);
  } catch (err) {
    check("RPC reachable", false, err.shortMessage || err.message);
    finish();
    return;
  }

  const expected = EXPECTED_CHAIN_ID[networkName];
  if (expected) {
    check(
      "Connected to the intended chain",
      net.chainId === expected,
      net.chainId === expected ? networkName : `expected ${expected}, got ${net.chainId} - wrong endpoint?`
    );
  }

  // --- wallet ----------------------------------------------------------
  let wallet;
  try {
    wallet = new ethers.Wallet(privateKey, provider);
    check("PRIVATE_KEY valid", true, `operator ${wallet.address}`);
  } catch (err) {
    check("PRIVATE_KEY valid", false, "not a valid private key");
    finish();
    return;
  }

  const balance = await provider.getBalance(wallet.address);
  const balanceEth = Number(ethers.formatEther(balance));
  if (networkName === "localhost") {
    check("Operator balance", balanceEth > 0, `${balanceEth.toFixed(4)} ETH`);
  } else {
    check(
      "Operator balance covers deploy + seed",
      balanceEth >= MIN_BALANCE_ETH,
      `${balanceEth.toFixed(5)} ETH${balanceEth < COMFORT_BALANCE_ETH ? " (recommend topping up to ~0.02 via faucet)" : ""}`
    );
  }

  // --- contract address (optional but recommended) ---------------------
  const contractAddress = process.env.CONTRACT_ADDRESS;
  if (contractAddress) {
    const code = await provider.getCode(contractAddress).catch(() => "0x");
    const deployed = code !== "0x";
    check(
      "CONTRACT_ADDRESS holds deployed code",
      deployed,
      deployed ? contractAddress : `no contract code at ${contractAddress} - run scripts/deploy.js first`
    );
  } else {
    check("CONTRACT_ADDRESS set", false, "optional now; required by the backend and seed script");
  }

  finish();
}

function finish() {
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed > 0) {
    console.log("Fix the failures above before deploying or seeding.");
    process.exitCode = 1;
  } else {
    console.log("Ready for deployment.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
