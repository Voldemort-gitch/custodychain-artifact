// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * @title CustodyChain
 * @notice On-chain custody-chain registry for simulated e-waste batches.
 *      Each handoff between parties (Consumer -> Collector -> Aggregator ->
 *      Recycler -> Completed) is an individual transaction recorded on chain,
 *      and stalled or diverted batches are flagged automatically so
 *      compliance problems surface before end-of-chain certification.
 *
 *      Design decision - how the destination address relates to stages:
 *      the next stage is a pure function of the batch's current stage.
 *      `transferCustody` accepts only a batch id and a destination address;
 *      the contract itself computes the target stage as exactly one step
 *      forward in the fixed chain and records `_toAddress` as the custodian
 *      of that new stage. Callers can therefore neither skip nor reverse
 *      stages through this API. Role identity (who is "the collector" etc.)
 *      lives off chain in entity profiles; the contract deliberately stays
 *      minimal and treats addresses as opaque custodians.
 *
 *      Design decision - who may transfer:
 *      only the current custodian of a batch may hand it over. The
 *      registrant of a batch is its first custodian (the Consumer).
 *
 *      Design decision - stalled batches recover on movement:
 *      a Stalled flag means "no handoff happened within the threshold".
 *      Once the current custodian performs a valid transfer, the batch
 *      returns to OnTrack at its new stage with a fresh timer. Diverted
 *      batches are terminal for normal progression and can never be
 *      reset to Stalled or OnTrack by routine activity.
 */
contract CustodyChain {
    // ------------------------------------------------------------------
    // Enums
    // ------------------------------------------------------------------

    /// @notice Categories of tracked e-waste.
    enum WasteCategory {
        Mobile,
        Laptop,
        Battery,
        PCB,
        Other
    }

    /// @notice Fixed custody stages, in mandatory progression order.
    ///     The numeric order IS the legal transfer order; a batch may only
    ///     ever move from stage N to stage N+1.
    enum Stage {
        Consumer,
        Collector,
        Aggregator,
        Recycler,
        Completed
    }

    /// @notice Automated compliance states for a batch.
    enum ComplianceStatus {
        OnTrack,
        Stalled,
        Diverted
    }

    // ------------------------------------------------------------------
    // Structs
    // ------------------------------------------------------------------

    /// @notice Full on-chain state of one tracked e-waste batch.
    struct Batch {
        uint256 batchId;
        WasteCategory wasteCategory;
        uint256 weightKg;
        Stage currentStage;
        ComplianceStatus complianceStatus;
        /// @dev Address currently responsible for the batch. The registrant
        ///      is the initial custodian (the Consumer stage party).
        address currentCustodian;
        /// @dev Block timestamp when the batch was registered.
        uint256 createdAt;
        /// @dev Block timestamp of registration or of the most recent
        ///      custody transfer, used for stall detection.
        uint256 lastMovedAt;
    }

    /// @notice One recorded custody handoff for a batch.
    struct Transfer {
        uint256 batchId;
        address fromAddress;
        address toAddress;
        Stage fromStage;
        Stage toStage;
        uint256 timestamp;
    }

    // ------------------------------------------------------------------
    // Custom errors
    // ------------------------------------------------------------------

    /// @dev Constructor received a zero stall threshold, which would make
    ///      every batch instantly stailable.
    error InvalidThreshold();

    /// @dev Caller passed a non-positive weight.
    ///      Note: out-of-range waste category values never reach this
    ///      contract - Solidity's ABI decoder rejects them during
    ///      decoding, so no separate InvalidCategory error is needed.
    error InvalidWeight();

    /// @dev Caller passed the zero address as a new custodian.
    error InvalidAddress();

    /// @dev Referenced batch does not exist.
    error BatchNotFound();

    /// @dev Caller is not permitted to perform this action (not the owner
    ///      for administrative actions, or not the current custodian for
    ///      a custody transfer).
    error NotAuthorized();

    /// @dev The requested move is not the exact next stage in the chain
    ///      (covers transfers attempted past Completion).
    error InvalidStageTransition();

    /// @dev Action requires a batch that has not already been marked
    ///      Diverted. Diversion is terminal.
    error BatchAlreadyDiverted();

    /// @dev Stall flagging was attempted on a batch already marked Stalled.
    error BatchAlreadyStalled();

    /// @dev Stall flagging was attempted on a completed batch.
    error BatchCompleted();

    /// @dev The batch's current residence time at its stage is still below
    ///      `stallThresholdSeconds`.
    error StallThresholdNotReached();

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    /// @notice Emitted when a new batch enters the custody chain.
    /// @param batchId Id assigned to the new batch.
    /// @param registrant Address that registered the batch and became its
    ///        first custodian (the Consumer).
    /// @param wasteCategory Declared category of the e-waste.
    /// @param weightKg Declared weight in kilograms.
    /// @param timestamp Block time of registration.
    event BatchRegistered(
        uint256 indexed batchId,
        address indexed registrant,
        WasteCategory wasteCategory,
        uint256 weightKg,
        uint256 timestamp
    );

    /// @notice Emitted on every successful custody handoff.
    /// @param batchId Affected batch.
    /// @param from Previous custodian (the caller).
    /// @param to New custodian.
    /// @param fromStage Stage the batch moved out of.
    /// @param toStage Exactly-one-step-next stage the batch moved into.
    /// @param timestamp Block time of the handoff.
    event CustodyTransferred(
        uint256 indexed batchId,
        address indexed from,
        address indexed to,
        Stage fromStage,
        Stage toStage,
        uint256 timestamp
    );

    /// @notice Emitted when automated or manual compliance marking changes
    ///     a batch's status.
    /// @param batchId Affected batch.
    /// @param status The newly applied compliance status (Stalled or
    ///        Diverted).
    /// @param timestamp Block time of the marking.
    event ComplianceFlagged(
        uint256 indexed batchId,
        ComplianceStatus status,
        uint256 timestamp
    );

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------

    /// @notice Address allowed to mark batches diverted (simulated
    ///     regulator/owner account). Set to the deployer.
    address public owner;

    /// @notice Seconds a batch may sit at one stage before it can be
    ///     flagged as stalled. Chosen short (~60-120 s) so stalling is
    ///     demonstrable live in demo runs.
    uint256 public immutable stallThresholdSeconds;

    /// @dev Id the next registered batch will receive. Ids start at 1, so
    ///      0 can serve as a sentinel for "no batch".
    uint256 private s_nextBatchId;

    /// @dev batchId -> full batch state.
    mapping(uint256 => Batch) private s_batches;

    /// @dev batchId -> chronological list of custody transfers.
    mapping(uint256 => Transfer[]) private s_transferHistory;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    /**
     * @notice Deploys the registry with a configurable stall threshold.
     * @param _stallThresholdSeconds Seconds without a handoff after which
     *        a batch becomes stailable. Use ~60-120 for live demos.
     * @custom:error InvalidThreshold If `_stallThresholdSeconds` is zero.
     */
    constructor(uint256 _stallThresholdSeconds) {
        if (_stallThresholdSeconds == 0) revert InvalidThreshold();
        owner = msg.sender;
        stallThresholdSeconds = _stallThresholdSeconds;
        s_nextBatchId = 1;
    }

    // ------------------------------------------------------------------
    // External functions (state-changing)
    // ------------------------------------------------------------------

    /**
     * @notice Registers a new batch starting at the Consumer stage with
     *      OnTrack compliance. The caller becomes the first custodian.
     * @param _wasteCategory Category of the e-waste.
     * @param _weightKg Weight of the batch in kilograms; must be positive.
     * @return batchId Id assigned to the newly created batch.
     * @custom:error InvalidWeight If `_weightKg` is zero.
     */
    function registerBatch(
        WasteCategory _wasteCategory,
        uint256 _weightKg
    ) external returns (uint256 batchId) {
        if (_weightKg == 0) revert InvalidWeight();

        batchId = s_nextBatchId++;

        s_batches[batchId] = Batch({
            batchId: batchId,
            wasteCategory: _wasteCategory,
            weightKg: _weightKg,
            currentStage: Stage.Consumer,
            complianceStatus: ComplianceStatus.OnTrack,
            currentCustodian: msg.sender,
            createdAt: block.timestamp,
            lastMovedAt: block.timestamp
        });

        emit BatchRegistered(
            batchId,
            msg.sender,
            _wasteCategory,
            _weightKg,
            block.timestamp
        );
    }

    /**
     * @notice Hands custody of a batch to `_toAddress`, moving it exactly
     *      one stage forward in the fixed chain. Only the batch's current
     *      custodian may call this. A successful transfer resets a Stalled
     *      batch to OnTrack with a fresh stage timer; Diverted batches can
     *      never be transferred.
     * @param _batchId Batch to transfer.
     * @param _toAddress Receiving custodian; must be non-zero.
     * @custom:error BatchNotFound If the batch does not exist.
     * @custom:error NotAuthorized If the caller is not the current
     *          custodian.
     * @custom:error InvalidAddress If `_toAddress` is the zero address.
     * @custom:error BatchAlreadyDiverted If the batch is marked Diverted.
     * @custom:error InvalidStageTransition If the batch is already
     *          Completed (there is no next stage).
     */
    function transferCustody(
        uint256 _batchId,
        address _toAddress
    ) external {
        if (!_exists(_batchId)) revert BatchNotFound();
        Batch storage batch = s_batches[_batchId];
        if (batch.currentCustodian != msg.sender) revert NotAuthorized();
        if (_toAddress == address(0)) revert InvalidAddress();
        if (batch.complianceStatus == ComplianceStatus.Diverted) {
            revert BatchAlreadyDiverted();
        }
        if (batch.currentStage == Stage.Completed) {
            revert InvalidStageTransition();
        }

        Stage fromStage = batch.currentStage;
        // Strict progression by construction: the enum order defines the
        // legal chain, and only current + 1 is ever reachable.
        Stage toStage = Stage(uint8(fromStage) + 1);

        batch.currentStage = toStage;
        batch.currentCustodian = _toAddress;
        batch.lastMovedAt = block.timestamp;
        batch.complianceStatus = ComplianceStatus.OnTrack;

        s_transferHistory[_batchId].push(
            Transfer({
                batchId: _batchId,
                fromAddress: msg.sender,
                toAddress: _toAddress,
                fromStage: fromStage,
                toStage: toStage,
                timestamp: block.timestamp
            })
        );

        emit CustodyTransferred(
            _batchId,
            msg.sender,
            _toAddress,
            fromStage,
            toStage,
            block.timestamp
        );
    }

    /**
     * @notice Flags a batch as Stalled once it has remained at its current
     *      stage for at least `stallThresholdSeconds`. Callable by anyone,
     *      simulating a scheduled/permissionless compliance check.
     *      Completed and Diverted batches are never eligible; an existing
     *      Stalled flag is not silently reapplied.
     * @param _batchId Batch to inspect and flag.
     * @custom:error BatchNotFound If the batch does not exist.
     * @custom:error BatchAlreadyDiverted If the batch is Diverted
     *          (diversion always takes precedence over stalling).
     * @custom:error BatchAlreadyStalled If the batch is already Stalled.
     * @custom:error BatchCompleted If the batch is Completed.
     * @custom:error StallThresholdNotReached If the threshold has not yet
     *          elapsed since registration or the last transfer.
     */
    function flagStalled(uint256 _batchId) external {
        if (!_exists(_batchId)) revert BatchNotFound();
        Batch storage batch = s_batches[_batchId];
        if (batch.complianceStatus == ComplianceStatus.Diverted) {
            revert BatchAlreadyDiverted();
        }
        if (batch.complianceStatus == ComplianceStatus.Stalled) {
            revert BatchAlreadyStalled();
        }
        if (batch.currentStage == Stage.Completed) revert BatchCompleted();
        if (block.timestamp - batch.lastMovedAt < stallThresholdSeconds) {
            revert StallThresholdNotReached();
        }

        batch.complianceStatus = ComplianceStatus.Stalled;

        emit ComplianceFlagged(_batchId, ComplianceStatus.Stalled, block.timestamp);
    }

    /**
     * @notice Marks a batch as confirmed diverted to the informal sector.
     *      Owner-only, simulating a regulator's administrative action.
     *      Diversion is terminal: such batches can no longer be
     *      transferred or re-stalled. May be applied even to Completed
     *      batches, reflecting post-hoc discovery of diversion.
     * @param _batchId Batch to mark.
     * @custom:error NotAuthorized If the caller is not the owner.
     * @custom:error BatchNotFound If the batch does not exist.
     * @custom:error BatchAlreadyDiverted If the batch is already Diverted.
     */
    function markDiverted(uint256 _batchId) external onlyOwner {
        if (!_exists(_batchId)) revert BatchNotFound();
        Batch storage batch = s_batches[_batchId];
        if (batch.complianceStatus == ComplianceStatus.Diverted) {
            revert BatchAlreadyDiverted();
        }

        batch.complianceStatus = ComplianceStatus.Diverted;

        emit ComplianceFlagged(_batchId, ComplianceStatus.Diverted, block.timestamp);
    }

    // ------------------------------------------------------------------
    // View functions
    // ------------------------------------------------------------------

    /**
     * @notice Returns the full state of a single batch.
     * @param _batchId Batch to read.
     * @return The stored Batch struct.
     * @custom:error BatchNotFound If the batch does not exist.
     */
    function getBatch(uint256 _batchId) external view returns (Batch memory) {
        if (!_exists(_batchId)) revert BatchNotFound();
        return s_batches[_batchId];
    }

    /**
     * @notice Returns the complete chronological custody history of a
     *      batch. Empty immediately after registration (registration is
     *      not itself a handoff).
     * @param _batchId Batch whose history to read.
     * @return Array of Transfer records, oldest first.
     * @custom:error BatchNotFound If the batch does not exist.
     */
    function getBatchHistory(
        uint256 _batchId
    ) external view returns (Transfer[] memory) {
        if (!_exists(_batchId)) revert BatchNotFound();
        return s_transferHistory[_batchId];
    }

    /**
     * @notice Returns all registered batches in ascending id order.
     *      Intentionally unpaginated: acceptable at prototype/demo scale
     *      (~15-20 seeded batches); revisit pagination if batch counts
     *      grow beyond that.
     * @return Array of all Batch structs.
     */
    function getAllBatches() external view returns (Batch[] memory) {
        uint256 total = s_nextBatchId - 1;
        Batch[] memory all = new Batch[](total);
        for (uint256 i = 0; i < total; i++) {
            all[i] = s_batches[i + 1];
        }
        return all;
    }

    /**
     * @notice Returns the exact stage a batch's next transfer would move
     *      into. Exposed so tests, scripts, and UIs can demonstrate the
     *      strict-progression invariant: because callers never supply the
     *      target stage, skipping or reversing stages is structurally
     *      impossible through the public API.
     * @param _batchId Batch to inspect.
     * @return The computed next Stage.
     * @custom:error BatchNotFound If the batch does not exist.
     * @custom:error InvalidStageTransition If the batch is Completed.
     */
    function getNextStage(
        uint256 _batchId
    ) external view returns (Stage) {
        if (!_exists(_batchId)) revert BatchNotFound();
        Stage current = s_batches[_batchId].currentStage;
        if (current == Stage.Completed) revert InvalidStageTransition();
        return Stage(uint8(current) + 1);
    }

    /**
     * @notice Total number of batches ever registered.
     * @return Count of batches; valid ids run from 1 to this value.
     */
    function totalBatches() external view returns (uint256) {
        return s_nextBatchId - 1;
    }

    // ------------------------------------------------------------------
    // Internal helpers
    // ------------------------------------------------------------------

    /**
     * @dev Checks whether a batch id has been registered. Ids start at 1,
     *      so id 0 is always nonexistent.
     */
    function _exists(uint256 _batchId) internal view returns (bool) {
        return _batchId != 0 && _batchId < s_nextBatchId;
    }
}
