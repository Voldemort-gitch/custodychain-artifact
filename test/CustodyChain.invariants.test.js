const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { expect } = require("chai");
const { ethers } = require("hardhat");

const STALL_THRESHOLD = 60;
const STAGE = { CONSUMER: 0, COLLECTOR: 1, AGGREGATOR: 2, RECYCLER: 3, COMPLETED: 4 };
const STATUS = { ON_TRACK: 0, STALLED: 1, DIVERTED: 2 };
const STATUS_NAMES = ["OnTrack", "Stalled", "Diverted"];

function makeRng(seed = 0x5eed1234) {
  let state = seed >>> 0;
  return {
    next() {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 0x100000000;
    },
    int(n) {
      return Math.floor(this.next() * n);
    },
  };
}

describe("CustodyChain state-machine invariants (randomized)", function () {
  async function fixture() {
    const signers = await ethers.getSigners(); // owner + 4 acting parties
    const [owner] = signers;
    const factory = await ethers.getContractFactory("CustodyChain", owner);
    const custody = await factory.deploy(STALL_THRESHOLD);
    await custody.waitForDeployment();
    return { custody, owner, signers, signerByAddress: new Map(signers.map((s) => [s.address, s])) };
  }

  /**
   * Checks every externally observable invariant against the reference model.
   * The reference model is updated only after an on-chain action succeeds, so
   * any divergence means the contract broke an invariant.
   */
  async function assertAllInvariants(custody, model, signers) {
    const latest = await time.latest();
    expect(await custody.totalBatches()).to.equal(BigInt(model.length));
    const raws = await custody.getAllBatches();
    expect(raws.length).to.equal(model.length);

    for (let i = 0; i < model.length; i += 1) {
      const batchId = i + 1;
      const m = model[i];
      const raw = raws[i];
      const history = await custody.getBatchHistory(BigInt(batchId));

      expect(Number(raw.batchId)).to.equal(batchId);
      expect(Number(raw.wasteCategory)).to.equal(m.category);
      expect(raw.weightKg).to.equal(BigInt(m.weightKg));
      expect(Number(raw.currentStage)).to.equal(m.stage);
      expect(Number(raw.complianceStatus)).to.equal(m.status);
      expect(raw.currentCustodian).to.equal(m.custodian);
      expect(Number(raw.createdAt)).to.equal(m.createdAt);
      expect(Number(raw.lastMovedAt)).to.equal(m.lastMovedAt);

      // Every transfer advances exactly one stage; history length == stage.
      expect(history.length).to.equal(m.stage);
      expect(m.stage).to.be.at.least(0).and.at.most(STAGE.COMPLETED);
      for (let j = 0; j < history.length; j += 1) {
        const h = history[j];
        const expected = m.transfers[j];
        expect(Number(h.batchId)).to.equal(batchId);
        expect(h.fromAddress).to.equal(expected.from);
        expect(h.toAddress).to.equal(expected.to);
        expect(Number(h.fromStage)).to.equal(j);
        expect(Number(h.toStage)).to.equal(j + 1);
        expect(Number(h.timestamp)).to.equal(expected.timestamp);
        expect(Number(h.timestamp)).to.be.at.least(Number(raw.createdAt));
        if (j > 0) expect(Number(h.timestamp)).to.be.at.least(m.transfers[j - 1].timestamp);
      }
      if (m.transfers.length > 0) {
        expect(m.lastMovedAt).to.equal(m.transfers[m.transfers.length - 1].timestamp);
      } else {
        expect(m.lastMovedAt).to.equal(m.createdAt);
      }

      // Next-stage view mirrors stage + 1 and reverts at Completed.
      if (m.stage < STAGE.COMPLETED) {
        expect(Number(await custody.getNextStage(BigInt(batchId)))).to.equal(m.stage + 1);
      } else {
        await expect(custody.getNextStage(BigInt(batchId))).to.be.revertedWithCustomError(
          custody,
          "InvalidStageTransition"
        );
      }

      // Compliance-state invariants.
      if (m.status === STATUS.STALLED) {
        expect(m.stage).to.be.lessThan(STAGE.COMPLETED);
        expect(m.lastMovedAt + STALL_THRESHOLD).to.be.at.most(latest);
      }
      if (m.status === STATUS.DIVERTED) {
        // Status is terminal and independent of stage; no timestamp claim needed.
        expect(STATUS_NAMES[m.status]).to.equal("Diverted");
      }
    }

    // All model custodians remain valid signers used by this test.
    for (const m of model) {
      expect(signers.some((s) => s.address === m.custodian)).to.equal(true);
    }
  }

  async function assertBatchInvariants(custody, batchId, model) {
    const m = model[batchId - 1];
    const raw = await custody.getBatch(BigInt(batchId));
    const history = await custody.getBatchHistory(BigInt(batchId));
    expect(Number(raw.currentStage)).to.equal(m.stage);
    expect(Number(raw.complianceStatus)).to.equal(m.status);
    expect(raw.currentCustodian).to.equal(m.custodian);
    expect(Number(raw.lastMovedAt)).to.equal(m.lastMovedAt);
    expect(history.length).to.equal(m.transfers.length);
  }

  it("preserves stage, custody, history and compliance invariants over 160 random actions", async function () {
    const { custody, owner, signers, signerByAddress } = await loadFixture(fixture);
    const model = [];
    const rng = makeRng();

    async function registerBatch(signer, category, weightKg) {
      const batchId = model.length + 1;
      const tx = await custody.connect(signer).registerBatch(category, weightKg);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt.blockNumber);
      const raw = await custody.getBatch(BigInt(batchId));
      model.push({
        category,
        weightKg,
        stage: STAGE.CONSUMER,
        status: STATUS.ON_TRACK,
        custodian: signer.address,
        createdAt: Number(raw.createdAt),
        lastMovedAt: Number(raw.lastMovedAt),
        transfers: [],
        registeredAtBlock: block.number,
      });
      return batchId;
    }

    // Start with four batches from distinct parties so every action type is reachable.
    for (let i = 0; i < 4; i += 1) {
      await registerBatch(signers[i + 1], rng.int(5), 1 + rng.int(50));
    }
    await assertAllInvariants(custody, model, signers);

    for (let step = 0; step < 160; step += 1) {
      // Advance chain time in varied increments so stall thresholds are exercised.
      if (step % 11 === 0) await time.increase(STALL_THRESHOLD + 10);
      else if (step % 3 === 0) await time.increase(1 + rng.int(25));

      const roll = rng.next();
      const batchId = 1 + rng.int(model.length);
      const m = model[batchId - 1];

      if (roll < 0.2 && model.length < 12) {
        // ---- registerBatch ----
        const signer = signers[rng.int(signers.length)];
        await registerBatch(signer, rng.int(5), 1 + rng.int(60));
      } else if (roll < 0.58) {
        // ---- transferCustody (success or expected revert path) ----
        const sender =
          rng.next() < 0.65
            ? signerByAddress.get(m.custodian)
            : signers[rng.int(signers.length)];
        const recipient = signers[rng.int(signers.length)];

        let expectedError = null;
        if (sender.address !== m.custodian) expectedError = "NotAuthorized";
        else if (m.status === STATUS.DIVERTED) expectedError = "BatchAlreadyDiverted";
        else if (m.stage === STAGE.COMPLETED) expectedError = "InvalidStageTransition";

        const call = custody.connect(sender).transferCustody(BigInt(batchId), recipient.address);
        if (expectedError) {
          await expect(call).to.be.revertedWithCustomError(custody, expectedError);
        } else {
          const receipt = await (await call).wait();
          const block = await ethers.provider.getBlock(receipt.blockNumber);
          const fromStage = m.stage;
          m.stage += 1;
          m.custodian = recipient.address;
          m.status = STATUS.ON_TRACK; // movement clears a prior Stalled flag
          m.lastMovedAt = block.timestamp;
          m.transfers.push({
            from: sender.address,
            to: recipient.address,
            timestamp: block.timestamp,
          });
          expect(fromStage).to.equal(m.transfers.length - 1);
        }
      } else if (roll < 0.82) {
        // ---- flagStalled (permissionless) ----
        const caller = signers[rng.int(signers.length)];
        const latest = await time.latest();
        const elapsed = latest - m.lastMovedAt;
        // Skip the narrow pre-block timestamp boundary so expectations are exact.
        if (!(elapsed > STALL_THRESHOLD - 3 && elapsed < STALL_THRESHOLD)) {
          let expectedError = null;
          if (m.status === STATUS.DIVERTED) expectedError = "BatchAlreadyDiverted";
          else if (m.status === STATUS.STALLED) expectedError = "BatchAlreadyStalled";
          else if (m.stage === STAGE.COMPLETED) expectedError = "BatchCompleted";
          else if (elapsed < STALL_THRESHOLD - 2) expectedError = "StallThresholdNotReached";

          const call = custody.connect(caller).flagStalled(BigInt(batchId));
          if (expectedError) {
            await expect(call).to.be.revertedWithCustomError(custody, expectedError);
          } else {
            await (await call).wait();
            m.status = STATUS.STALLED;
          }
        }
      } else {
        // ---- markDiverted (owner only) ----
        const caller = rng.next() < 0.5 ? owner : signers[rng.int(signers.length)];
        let expectedError = null;
        if (caller.address !== owner.address) expectedError = "NotAuthorized";
        else if (m.status === STATUS.DIVERTED) expectedError = "BatchAlreadyDiverted";

        const call = custody.connect(caller).markDiverted(BigInt(batchId));
        if (expectedError) {
          await expect(call).to.be.revertedWithCustomError(custody, expectedError);
        } else {
          await (await call).wait();
          m.status = STATUS.DIVERTED;
        }
      }

      await assertBatchInvariants(custody, batchId, model);
      if (step % 20 === 19) await assertAllInvariants(custody, model, signers);
    }

    await assertAllInvariants(custody, model, signers);
  });

  it("diverted and completed batches are terminal regardless of later calls", async function () {
    const { custody, owner, signers } = await loadFixture(fixture);
    const [alice, bob, carol] = [signers[1], signers[2], signers[3]];

    // Completed batch: 4 transfers -> Completed.
    await custody.connect(alice).registerBatch(0, 10n);
    await custody.connect(alice).transferCustody(1n, bob.address);
    await custody.connect(bob).transferCustody(1n, carol.address);
    await custody.connect(carol).transferCustody(1n, alice.address);
    await custody.connect(alice).transferCustody(1n, bob.address);

    // Diverted batch at Consumer stage.
    await custody.connect(alice).registerBatch(1, 5n);
    await custody.connect(owner).markDiverted(2n);

    const completedBefore = await custody.getBatch(1n);
    const divertedBefore = await custody.getBatch(2n);

    // Completed: no transfer, no stall flag, history unchanged.
    await expect(custody.connect(bob).transferCustody(1n, carol.address))
      .to.be.revertedWithCustomError(custody, "InvalidStageTransition");
    await expect(custody.flagStalled(1n))
      .to.be.revertedWithCustomError(custody, "BatchCompleted");

    // Diverted: no transfer, no stall flag, no second diversion.
    await expect(custody.connect(alice).transferCustody(2n, bob.address))
      .to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");
    await expect(custody.flagStalled(2n))
      .to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");
    await expect(custody.connect(owner).markDiverted(2n))
      .to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");

    // Even after time passes, both states remain immutable.
    await time.increase(STALL_THRESHOLD + 100);
    await expect(custody.flagStalled(1n))
      .to.be.revertedWithCustomError(custody, "BatchCompleted");
    await expect(custody.flagStalled(2n))
      .to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");

    const completedAfter = await custody.getBatch(1n);
    const divertedAfter = await custody.getBatch(2n);
    expect(completedAfter.currentStage).to.equal(completedBefore.currentStage);
    expect(completedAfter.complianceStatus).to.equal(completedBefore.complianceStatus);
    expect(completedAfter.currentCustodian).to.equal(completedBefore.currentCustodian);
    expect(divertedAfter.currentStage).to.equal(divertedBefore.currentStage);
    expect(divertedAfter.complianceStatus).to.equal(divertedBefore.complianceStatus);
    expect((await custody.getBatchHistory(1n)).length).to.equal(4n);
    expect((await custody.getBatchHistory(2n)).length).to.equal(0n);
  });
});
