/**
 * Generates the dedicated CustodyChain demo wallet.
 *
 * The project rules forbid personal or real-funds keys: this script creates
 * a fresh, random keypair whose only purpose is the Sepolia demo. The key is
 * PRINTED ONCE - it is never written to disk by this script. Copy it into
 * .env (git-ignored) and fund ONLY the printed address via a Sepolia faucet.
 *
 * Usage:
 *   npm run wallet:create
 */
const { ethers } = require("ethers");

const wallet = ethers.Wallet.createRandom();

console.log("=====================================================================");
console.log(" New CustodyChain DEMO wallet (Sepolia testnet only)");
console.log("=====================================================================");
console.log("");
console.log("Address     :", wallet.address);
console.log("Private key :", wallet.privateKey);
console.log("");
console.log("1. Copy these lines into .env (never commit that file):");
console.log("");
console.log(`   PRIVATE_KEY=${wallet.privateKey}`);
console.log("");
console.log("2. Fund ONLY the address above with free Sepolia ETH using a faucet:");
console.log("      https://sepoliafaucet.com  (Alchemy account required)");
console.log("      https://cloud.google.com/application/web3/faucet/ethereum/sepolia");
console.log("   Roughly 0.02 ETH comfortably covers deployment + seeding.");
console.log("");
console.log("3. Verify everything with:  npm run preflight:sepolia");
console.log("");
console.log("This key controls no real funds and never should. If it is ever");
console.log("leaked, simply generate a replacement and redeploy.");
console.log("=====================================================================");
