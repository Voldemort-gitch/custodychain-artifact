/**
 * Deploys the CustodyChain contract.
 *
 * Usage:
 *   npx hardhat run scripts/deploy.js --network localhost
 *   npx hardhat run scripts/deploy.js --network sepolia   (needs SEPOLIA_RPC_URL + PRIVATE_KEY in .env)
 *
 * The demo stall threshold is 60 seconds so stalling is visibly
 * demonstrable during live runs. On success, the deployment record is
 * written to deployments/<network>.json and scripts/seed.js will find it
 * automatically (or override with CONTRACT_ADDRESS).
 */
const fs = require("fs");
const path = require("path");
const { ethers, network } = require("hardhat");

const STALL_THRESHOLD_SECONDS = 60; // demo value: short so stalls show up live
const LOCAL_NETWORKS = new Set(["hardhat", "localhost"]);

async function main() {
  if (network.name === "sepolia") {
    const { SEPOLIA_RPC_URL, PRIVATE_KEY } = process.env;
    if (!SEPOLIA_RPC_URL || !PRIVATE_KEY) {
      throw new Error(
        "Sepolia deployment requires SEPOLIA_RPC_URL and PRIVATE_KEY in .env " +
          "(see .env.example). Use only the dedicated demo wallet key funded " +
          "via a Sepolia faucet - never a personal wallet."
      );
    }
  }

  const [deployer] = await ethers.getSigners();
  const balance = await ethers.provider.getBalance(deployer.address);

  console.log(`Network : ${network.name}`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Balance : ${ethers.formatEther(balance)} ETH`);
  console.log(`Stall threshold: ${STALL_THRESHOLD_SECONDS}s`);

  const factory = await ethers.getContractFactory("CustodyChain", deployer);
  const custody = await factory.deploy(STALL_THRESHOLD_SECONDS);
  await custody.waitForDeployment();

  const address = await custody.getAddress();
  const receipt = custody.deploymentTransaction()
    ? await custody.deploymentTransaction().wait()
    : null;

  console.log("\nCustodyChain deployed to:", address);
  if (receipt) {
    console.log("Tx hash :", receipt.hash);
    console.log("Block   :", receipt.blockNumber);
  }

  // Persist a small deployment record for seed.js and later stages.
  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    network: network.name,
    address,
    deployer: deployer.address,
    stallThresholdSeconds: STALL_THRESHOLD_SECONDS,
    txHash: receipt ? receipt.hash : null,
    blockNumber: receipt ? receipt.blockNumber : null,
    deployedAt: new Date().toISOString(),
  };
  const file = path.join(dir, `${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  console.log(`Deployment record written to ${path.relative(process.cwd(), file)}`);

  console.log("\nNext steps:");
  const seedScript = LOCAL_NETWORKS.has(network.name) ? "seed:local" : "seed:sepolia";
  console.log(`  - Seed demo data:       npm run ${seedScript}`);
  console.log(`  - Or set CONTRACT_ADDRESS=${address} for backend/scripts.`);
}

main()
  .then(() => process.exitCode = 0)
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
