/** Mirrors the on-chain enums (contracts/CustodyChain.sol). */
export const CATEGORIES = ["Mobile", "Laptop", "Battery", "PCB", "Other"];
export const STAGES = ["Consumer", "Collector", "Aggregator", "Recycler", "Completed"];
export const STATUS_NAMES = ["OnTrack", "Stalled", "Diverted"];
/** The entity role that naturally holds a batch at each stage. */
export const STAGE_ROLES = {
  Consumer: "Consumer",
  Collector: "Collector",
  Aggregator: "Aggregator",
  Recycler: "Recycler",
};
