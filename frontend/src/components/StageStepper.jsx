import { formatDateTime, shortAddress } from "../hooks.js";

const STAGES = ["Consumer", "Collector", "Aggregator", "Recycler", "Completed"];

/**
 * Visual custody chain: one node per stage, filled when reached. Each node
 * shows the party that held the batch at that stage and when it moved on.
 *
 * Derived from the transfer history returned by GET /api/batches/:id:
 * stage k's party is history[k-1].toAddress; the Consumer is
 * history[0].fromAddress.
 */
export default function StageStepper({ batch, history }) {
  const currentIndex = STAGES.indexOf(batch.stage);
  const consumer = history.length > 0 ? history[0].fromAddress : batch.custodian;

  const steps = [
    { name: "Consumer", address: consumer, time: batch.createdAt },
    ...history.map((h) => ({ name: h.toStage, address: h.toAddress, time: h.timestamp })),
  ];
  // When a batch is mid-chain, later stages have no data yet.
  while (steps.length < STAGES.length) {
    steps.push({ name: STAGES[steps.length], address: null, time: null });
  }

  return (
    <ol className="flex flex-col gap-0 sm:flex-row sm:items-start">
      {steps.map((step, i) => {
        const done = i < currentIndex;
        const current = i === currentIndex;
        return (
          <li key={step.name} className="relative flex flex-1 gap-3 pb-6 sm:flex-col sm:gap-2 sm:pb-0">
            {/* connector */}
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute left-[13px] top-7 h-full w-px sm:left-0 sm:top-[15px] sm:h-px sm:w-full ${
                  done ? "bg-slate-700" : "bg-slate-200"
                }`}
              />
            )}
            <span
              aria-hidden="true"
              className={`relative z-10 mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full border text-xs font-semibold ${
                done
                  ? "border-slate-700 bg-slate-700 text-white"
                  : current
                    ? "border-slate-700 bg-white text-slate-700 ring-2 ring-slate-300"
                    : "border-slate-300 bg-white text-slate-400"
              }`}
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <p
                className={`text-sm font-medium ${current ? "text-slate-900" : done ? "text-slate-700" : "text-slate-400"}`}
              >
                {step.name}
                {current && <span className="ml-2 text-xs font-normal text-slate-500">current</span>}
              </p>
              <p className="truncate font-mono text-xs text-slate-500">
                {step.address ? shortAddress(step.address) : "pending"}
              </p>
              <p className="text-xs text-slate-400">{step.time ? formatDateTime(step.time) : ""}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
