const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");
const { expect } = require("chai");
const { ethers } = require("hardhat");

// Enum mirrors of contracts/CustodyChain.sol (enums are uint8 on the ABI).
const CATEGORY = { MOBILE: 0, LAPTOP: 1, BATTERY: 2, PCB: 3, OTHER: 4 };
const STAGE = { CONSUMER: 0, COLLECTOR: 1, AGGREGATOR: 2, RECYCLER: 3, COMPLETED: 4 };
const STATUS = { ON_TRACK: 0, STALLED: 1, DIVERTED: 2 };

const STALL_THRESHOLD = 60; // seconds - matches the planned demo deployment range

describe("CustodyChain", function () {
  /**
   * Fresh deployment per test. The fixture gives every test an identical,
   * independent starting point so tests stay deterministic.
   */
  async function deployCustodyChainFixture() {
    const [owner, consumer, collector, aggregator, recycler, other] =
      await ethers.getSigners();

    const factory = await ethers.getContractFactory("CustodyChain", owner);
    const custody = await factory.deploy(STALL_THRESHOLD);
    await custody.waitForDeployment();

    return { custody, owner, consumer, collector, aggregator, recycler, other };
  }

  /** Registers a batch as `signer` and returns the transaction receipt. */
  async function register(custody, signer, category, weightKg) {
    const tx = await custody.connect(signer).registerBatch(category, weightKg);
    return tx.wait();
  }

  /** Registers a batch and hands it through `hops` [[from, to]] pairs. */
  async function registerAndAdvance(custody, registrant, hops, category = CATEGORY.MOBILE, weightKg = 10n) {
    const receipt = await register(custody, registrant, category, weightKg);
    const batchId = 1n;
    for (const [from, to] of hops) {
      const hop = await custody.connect(from).transferCustody(batchId, to.address);
      await hop.wait();
    }
    return batchId;
  }

  async function getBlockTimestamp(receipt) {
    const block = await ethers.provider.getBlock(receipt.blockNumber);
    return block.timestamp;
  }

  // ------------------------------------------------------------------
  // B. Batch registration
  // ------------------------------------------------------------------
  describe("registration (B)", function () {
    it("stores the full initial data model correctly", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);

      const receipt = await register(custody, consumer, CATEGORY.MOBILE, 10n);
      const createdAt = await getBlockTimestamp(receipt);

      const batch = await custody.getBatch(1n);
      expect(batch.batchId).to.equal(1n);
      expect(Number(batch.wasteCategory)).to.equal(CATEGORY.MOBILE);
      expect(batch.weightKg).to.equal(10n);
      expect(Number(batch.currentStage)).to.equal(STAGE.CONSUMER);
      expect(Number(batch.complianceStatus)).to.equal(STATUS.ON_TRACK);
      expect(batch.currentCustodian).to.equal(consumer.address);
      expect(batch.createdAt).to.equal(createdAt); // timestamp populated
      expect(batch.lastMovedAt).to.equal(createdAt);

      expect(await custody.totalBatches()).to.equal(1n);
    });

    it("emits BatchRegistered", async function () {
      const { custody, collector } = await loadFixture(deployCustodyChainFixture);

      await expect(custody.connect(collector).registerBatch(CATEGORY.BATTERY, 7n))
        .to.emit(custody, "BatchRegistered")
        .withArgs(1n, collector.address, BigInt(CATEGORY.BATTERY), 7n, anyValue);
    });

    it("reverts on zero weight with InvalidWeight", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      await expect(
        custody.connect(consumer).registerBatch(CATEGORY.PCB, 0n)
      ).to.be.revertedWithCustomError(custody, "InvalidWeight");
    });

    it("rejects out-of-range category values at the ABI layer", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      // Solidity's ABI decoder validates enum ranges before user code
      // runs, so an out-of-range category reverts without a custom error.
      await expect(
        custody.connect(consumer).registerBatch(5, 10n) // beyond WasteCategory.Other
      ).to.be.reverted;
    });
  });

  // ------------------------------------------------------------------
  // A. Full normal lifecycle
  // ------------------------------------------------------------------
  describe("normal lifecycle (A)", function () {
    it("walks Consumer -> Collector -> Aggregator -> Recycler -> Completed across four parties", async function () {
      const { custody, consumer, collector, aggregator, recycler } =
        await loadFixture(deployCustodyChainFixture);

      const receipt = await register(custody, consumer, CATEGORY.LAPTOP, 12n);
      const batchId = 1n;

      const hops = [
        [consumer, collector],
        [collector, aggregator],
        [aggregator, recycler],
        [recycler, aggregator], // final handoff completes the chain
      ];
      const expectedFromStages = [
        STAGE.CONSUMER,
        STAGE.COLLECTOR,
        STAGE.AGGREGATOR,
        STAGE.RECYCLER,
      ];
      const expectedToStages = [
        STAGE.COLLECTOR,
        STAGE.AGGREGATOR,
        STAGE.RECYCLER,
        STAGE.COMPLETED,
      ];

      let lastTimestamp = await getBlockTimestamp(receipt);
      for (let i = 0; i < hops.length; i++) {
        const [from, to] = hops[i];
        const hopTx = custody.connect(from).transferCustody(batchId, to.address);

        // Every handoff emits CustodyTransferred with the exact stage pair.
        await expect(hopTx)
          .to.emit(custody, "CustodyTransferred")
          .withArgs(
            batchId,
            from.address,
            to.address,
            BigInt(expectedFromStages[i]),
            BigInt(expectedToStages[i]),
            anyValue
          );

        const hopReceipt = await (await hopTx).wait();
        const ts = await getBlockTimestamp(hopReceipt);
        expect(ts).to.be.gte(lastTimestamp);
        lastTimestamp = ts;

        const batch = await custody.getBatch(batchId);
        expect(Number(batch.currentStage), `hop ${i}`).to.equal(expectedToStages[i]);
        expect(batch.currentCustodian, `hop ${i}`).to.equal(to.address);
        expect(Number(batch.complianceStatus), `hop ${i}`).to.equal(STATUS.ON_TRACK);
      }

      const history = await custody.getBatchHistory(batchId);
      expect(history.length).to.equal(4n);
    });

    it("emits CustodyTransferred with correct parameters", async function () {
      const { custody, consumer, collector } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await expect(custody.connect(consumer).transferCustody(1n, collector.address))
        .to.emit(custody, "CustodyTransferred")
        .withArgs(
          1n,
          consumer.address,
          collector.address,
          BigInt(STAGE.CONSUMER),
          BigInt(STAGE.COLLECTOR),
          anyValue
        );
    });
  });

  // ------------------------------------------------------------------
  // C/D. Strict stage transitions
  //
  // NOTE ON STRUCTURE: the contract signature
  // `transferCustody(batchId, toAddress)` deliberately has no target-stage
  // parameter - the contract computes the next stage itself. Skipping
  // (Consumer -> Aggregator) and backwards moves therefore have no API
  // surface to express them; these tests pin that invariant down:
  //   - the only computable next stage is exactly current + 1, and
  //   - walking the chain lands on every intermediate stage in order
  //     (no gaps), verified in the lifecycle test above, and
  //   - the one reachable invalid move (transferring past Completion)
  //     reverts.
  // ------------------------------------------------------------------
  describe("strict stage transitions (C, D)", function () {
    it("computes exactly-one-step-next stages, making skips unreachable (C)", async function () {
      const { custody, consumer, collector } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      // From Consumer the only possible destination stage is Collector;
      // there is no parameter by which a caller could request Aggregator.
      expect(Number(await custody.getNextStage(1n))).to.equal(STAGE.COLLECTOR);

      await custody.connect(consumer).transferCustody(1n, collector.address);
      expect(Number(await custody.getNextStage(1n))).to.equal(STAGE.AGGREGATOR);
    });

    it("reverts transferring a Completed batch with InvalidStageTransition (D)", async function () {
      const { custody, consumer, collector, aggregator, recycler } =
        await loadFixture(deployCustodyChainFixture);
      await registerAndAdvance(custody, consumer, [
        [consumer, collector],
        [collector, aggregator],
        [aggregator, recycler],
        [recycler, consumer],
      ]);

      await expect(
        custody.connect(consumer).transferCustody(1n, collector.address)
      ).to.be.revertedWithCustomError(custody, "InvalidStageTransition");

      await expect(custody.getNextStage(1n)).to.be.revertedWithCustomError(
        custody,
        "InvalidStageTransition"
      );
    });

    it("reverts when a non-custodian tries to move someone else's batch (D)", async function () {
      const { custody, consumer, collector, other } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await expect(
        custody.connect(other).transferCustody(1n, collector.address)
      ).to.be.revertedWithCustomError(custody, "NotAuthorized");
    });

    it("reverts transfers to the zero address with InvalidAddress", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await expect(
        custody.connect(consumer).transferCustody(1n, ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(custody, "InvalidAddress");
    });

    it("reverts with BatchNotFound for unknown batch ids", async function () {
      const { custody, consumer, collector } = await loadFixture(deployCustodyChainFixture);

      await expect(
        custody.connect(consumer).transferCustody(999n, collector.address)
      ).to.be.revertedWithCustomError(custody, "BatchNotFound");
      await expect(custody.getNextStage(999n)).to.be.revertedWithCustomError(
        custody,
        "BatchNotFound"
      );
      await expect(custody.getBatch(999n)).to.be.revertedWithCustomError(
        custody,
        "BatchNotFound"
      );
    });
  });

  // ------------------------------------------------------------------
  // E/F/G. Diversion
  // ------------------------------------------------------------------
  describe("diversion (E, F, G)", function () {
    it("reverts markDiverted by a non-owner with NotAuthorized (E)", async function () {
      const { custody, consumer, other } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await expect(
        custody.connect(other).markDiverted(1n)
      ).to.be.revertedWithCustomError(custody, "NotAuthorized");
    });

    it("lets the owner set Diverted and emits ComplianceFlagged (F)", async function () {
      const { custody, owner, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.BATTERY, 4n);

      await expect(custody.connect(owner).markDiverted(1n))
        .to.emit(custody, "ComplianceFlagged")
        .withArgs(1n, BigInt(STATUS.DIVERTED), anyValue);

      const batch = await custody.getBatch(1n);
      expect(Number(batch.complianceStatus)).to.equal(STATUS.DIVERTED);
    });

    it("blocks further custody progression of a diverted batch (G)", async function () {
      const { custody, owner, consumer, collector } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await custody.connect(owner).markDiverted(1n);

      await expect(
        custody.connect(consumer).transferCustody(1n, collector.address)
      ).to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");
    });

    it("never silently resets a diverted batch back to Stalled", async function () {
      const { custody, owner, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await custody.connect(owner).markDiverted(1n);

      // Even long past the stall threshold, diversion wins.
      await time.increase(STALL_THRESHOLD * 10);
      await expect(
        custody.connect(owner).flagStalled(1n)
      ).to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");

      const batch = await custody.getBatch(1n);
      expect(Number(batch.complianceStatus)).to.equal(STATUS.DIVERTED);
    });

    it("rejects repeated diversion with BatchAlreadyDiverted", async function () {
      const { custody, owner, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await custody.connect(owner).markDiverted(1n);

      await expect(
        custody.connect(owner).markDiverted(1n)
      ).to.be.revertedWithCustomError(custody, "BatchAlreadyDiverted");
    });

    it("reverts markDiverted on unknown batches", async function () {
      const { custody, owner } = await loadFixture(deployCustodyChainFixture);
      await expect(custody.connect(owner).markDiverted(42n))
        .to.be.revertedWithCustomError(custody, "BatchNotFound");
    });
  });

  // ------------------------------------------------------------------
  // H/I. Stall detection
  // ------------------------------------------------------------------
  describe("stall detection (H, I)", function () {
    it("reverts flagStalled before the threshold elapses (H)", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await expect(custody.connect(consumer).flagStalled(1n))
        .to.be.revertedWithCustomError(custody, "StallThresholdNotReached");
    });

    it("flags a batch Stalled once the threshold passes (H)", async function () {
      const { custody, consumer, other } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      await time.increase(STALL_THRESHOLD);

      // Callable by anyone, not just the owner.
      await expect(custody.connect(other).flagStalled(1n))
        .to.emit(custody, "ComplianceFlagged")
        .withArgs(1n, BigInt(STATUS.STALLED), anyValue);

      const batch = await custody.getBatch(1n);
      expect(Number(batch.complianceStatus)).to.equal(STATUS.STALLED);
    });

    it("resets a stalled batch to OnTrack once custody actually moves", async function () {
      const { custody, consumer, collector } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await time.increase(STALL_THRESHOLD);
      await custody.connect(consumer).flagStalled(1n);

      await custody.connect(consumer).transferCustody(1n, collector.address);

      const batch = await custody.getBatch(1n);
      expect(Number(batch.complianceStatus)).to.equal(STATUS.ON_TRACK);
    });

    it("rejects re-flagging an already-stalled batch with BatchAlreadyStalled", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await time.increase(STALL_THRESHOLD);
      await custody.connect(consumer).flagStalled(1n);

      await expect(custody.connect(consumer).flagStalled(1n))
        .to.be.revertedWithCustomError(custody, "BatchAlreadyStalled");
    });

    it("never stalls a completed batch, however late (I)", async function () {
      const { custody, consumer, collector, aggregator, recycler } =
        await loadFixture(deployCustodyChainFixture);
      await registerAndAdvance(custody, consumer, [
        [consumer, collector],
        [collector, aggregator],
        [aggregator, recycler],
        [recycler, consumer],
      ]);
      expect(Number((await custody.getBatch(1n)).currentStage)).to.equal(STAGE.COMPLETED);

      await time.increase(STALL_THRESHOLD * 100);
      await expect(custody.connect(consumer).flagStalled(1n))
        .to.be.revertedWithCustomError(custody, "BatchCompleted");

      expect(Number((await custody.getBatch(1n)).complianceStatus)).to.equal(STATUS.ON_TRACK);
    });
  });

  // ------------------------------------------------------------------
  // J. Transfer history
  // ------------------------------------------------------------------
  describe("batch history (J)", function () {
    it("is empty immediately after registration", async function () {
      const { custody, consumer } = await loadFixture(deployCustodyChainFixture);
      await register(custody, consumer, CATEGORY.MOBILE, 10n);

      const history = await custody.getBatchHistory(1n);
      expect(history.length).to.equal(0n);
    });

    it("records every transfer with all expected fields, oldest first", async function () {
      const { custody, consumer, collector, aggregator, recycler } =
        await loadFixture(deployCustodyChainFixture);
      const regReceipt = await register(custody, consumer, CATEGORY.PCB, 30n);

      const hops = [
        [consumer, collector],
        [collector, aggregator],
        [aggregator, recycler],
      ];
      const expectedPairs = [
        [STAGE.CONSUMER, STAGE.COLLECTOR],
        [STAGE.COLLECTOR, STAGE.AGGREGATOR],
        [STAGE.AGGREGATOR, STAGE.RECYCLER],
      ];

      let lastTs = await getBlockTimestamp(regReceipt);
      for (let i = 0; i < hops.length; i++) {
        const r = await (await custody.connect(hops[i][0]).transferCustody(1n, hops[i][1].address)).wait();
        lastTs = Math.max(lastTs, await getBlockTimestamp(r));
      }

      const history = await custody.getBatchHistory(1n);
      expect(history.length).to.equal(3n);

      for (let i = 0; i < 3; i++) {
        const t = history[i];
        expect(t.batchId).to.equal(1n);
        expect(t.fromAddress).to.equal(hops[i][0].address);
        expect(t.toAddress).to.equal(hops[i][1].address);
        expect(Number(t.fromStage)).to.equal(expectedPairs[i][0]);
        expect(Number(t.toStage)).to.equal(expectedPairs[i][1]);
        expect(t.timestamp).to.be.gte(BigInt(lastTs) - 1000n); // sane timestamps
        if (i > 0) {
          expect(t.timestamp).to.be.gte(history[i - 1].timestamp); // chronological
        }
      }
    });

    it("reverts history reads on unknown batches", async function () {
      const { custody } = await loadFixture(deployCustodyChainFixture);
      await expect(custody.getBatchHistory(77n))
        .to.be.revertedWithCustomError(custody, "BatchNotFound");
    });
  });

  // ------------------------------------------------------------------
  // K. getAllBatches
  // ------------------------------------------------------------------
  describe("getAllBatches (K)", function () {
    it("returns all registered batches with correct data", async function () {
      const { custody, consumer, collector, aggregator } = await loadFixture(deployCustodyChainFixture);

      await register(custody, consumer, CATEGORY.MOBILE, 10n);
      await register(custody, collector, CATEGORY.LAPTOP, 20n);
      await register(custody, aggregator, CATEGORY.OTHER, 33n);

      const all = await custody.getAllBatches();
      expect(all.length).to.equal(3n);
      expect(await custody.totalBatches()).to.equal(3n);

      const expected = [
        { id: 1n, cat: CATEGORY.MOBILE, w: 10n, who: consumer },
        { id: 2n, cat: CATEGORY.LAPTOP, w: 20n, who: collector },
        { id: 3n, cat: CATEGORY.OTHER, w: 33n, who: aggregator },
      ];
      for (let i = 0; i < 3; i++) {
        expect(all[i].batchId).to.equal(expected[i].id);
        expect(Number(all[i].wasteCategory)).to.equal(expected[i].cat);
        expect(all[i].weightKg).to.equal(expected[i].w);
        expect(all[i].currentCustodian).to.equal(expected[i].who.address);
        expect(Number(all[i].currentStage)).to.equal(STAGE.CONSUMER);
        expect(Number(all[i].complianceStatus)).to.equal(STATUS.ON_TRACK);
        expect(all[i].createdAt).to.be.gt(0n);
      }
    });

    it("returns an empty list before anything is registered", async function () {
      const { custody } = await loadFixture(deployCustodyChainFixture);
      const all = await custody.getAllBatches();
      expect(all.length).to.equal(0n);
    });
  });
});
