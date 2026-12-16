import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { post } from "../api.js";
import { formatDateTime, formatRelative, shortAddress, useApi } from "../hooks.js";
import { useToast } from "../toast.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import StageStepper from "../components/StageStepper.jsx";
import { ErrorState, Loading, SectionCard } from "../components/views.jsx";

/**
 * Batch detail: custody timeline/stepper, live status, transfer form for the
 * next stage party, and the admin-gated compliance actions.
 */
export default function BatchDetailPage() {
  const { id } = useParams();
  const { data, loading, error, refetch } = useApi(`/batches/${id}`);

  if (loading) return <Loading label="Loading batch..." />;
  if (error)
    return (
      <div className="space-y-4">
        <ErrorState error={error} onRetry={refetch} />
        <p className="text-center text-sm">
          <Link to="/" className="text-slate-600 underline hover:text-slate-900">
            Back to overview
          </Link>
        </p>
      </div>
    );

  const { batch, history, nextStage, stallThresholdSeconds } = data;

  return (
    <div className="space-y-8">
      <div>
        <Link to="/" className="text-sm text-slate-500 hover:text-slate-800">
          ← Back to overview
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Batch #{batch.batchId}
          </h1>
          <StatusBadge status={batch.status} />
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
            {batch.category}
          </span>
        </div>
      </div>

      <SectionCard title="Custody chain" description="Each handoff is an individual on-chain transaction.">
        <StageStepper batch={batch} history={history} />
        {batch.status === "Diverted" && (
          <p className="mt-6 rounded-md bg-rose-50 px-4 py-3 text-sm text-rose-900">
            This batch was confirmed diverted to the informal sector. Its state is final and can no
            longer progress.
          </p>
        )}
        {batch.stage === "Completed" && (
          <p className="mt-6 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            Recycling chain completed. EPR certificate may be issued against this batch.
          </p>
        )}
      </SectionCard>

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-3">
        <div className="space-y-8 xl:col-span-2">
          <SectionCard title="Transfer history" description="Oldest first.">
            {history.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                Registered but not yet transferred - the Consumer still holds this batch.
              </p>
            ) : (
              <ol className="divide-y divide-slate-100">
                {[...history].map((h, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <span className="text-sm text-slate-700">
                      <span className="font-mono text-xs">{shortAddress(h.fromAddress)}</span>
                      <span className="mx-2 text-slate-400">→</span>
                      <span className="font-mono text-xs">{shortAddress(h.toAddress)}</span>
                      <span className="ml-2 text-xs text-slate-500">
                        ({h.fromStage} → {h.toStage})
                      </span>
                    </span>
                    <span className="text-xs text-slate-400">{formatDateTime(h.timestamp)}</span>
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>

          <SectionCard title="Batch metadata">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              <Meta label="Current custodian" value={<MonoValue>{batch.custodian}</MonoValue>} />
              <Meta
                label="Registered entity"
                value={batch.entity ? `${batch.entity.name}${batch.entity.location?.city ? ` (${batch.entity.location.city})` : ""}` : "No profile on file"}
              />
              <Meta label="Created" value={formatDateTime(batch.createdAt)} />
              <Meta label="Last moved" value={`${formatRelative(batch.lastMovedAt)} · ${formatDateTime(batch.lastMovedAt)}`} />
              <Meta label="Time at current stage" value={`${Math.floor(batch.secondsAtStage / 60)}m ${batch.secondsAtStage % 60}s`} />
              <Meta label="Stall threshold" value={`${stallThresholdSeconds}s per stage`} />
            </dl>
          </SectionCard>
        </div>

        <div className="space-y-8">
          <TransferCard batchId={batch.batchId} nextStage={nextStage} onDone={refetch} />
          <AdminActionsCard batch={batch} stallThresholdSeconds={stallThresholdSeconds} onDone={refetch} />
        </div>
      </div>
    </div>
  );
}

function Meta({ label, value }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-1 break-words text-sm text-slate-800">{value}</dd>
    </div>
  );
}

function MonoValue({ children }) {
  return <span className="font-mono text-xs">{children}</span>;
}

/** Selects the receiving party for the batch's next legal stage. */
function TransferCard({ batchId, nextStage, onDone }) {
  const toast = useToast();
  const entities = useApi("/entities");
  const [mode, setMode] = useState("profile");
  const [profileAddress, setProfileAddress] = useState("");
  const [manualAddress, setManualAddress] = useState("");
  const [pending, setPending] = useState(false);

  // Parties whose registered role matches the role that naturally holds the
  // next stage (Collector stage -> "Collector" entities, and so on).
  const candidates = useMemo(() => {
    if (!nextStage) return [];
    const list = entities.data?.entities ?? [];
    return list.filter((e) => e.role === nextStage);
  }, [entities.data, nextStage]);

  async function handleSubmit(e) {
    e.preventDefault();
    const toAddress = mode === "profile" ? profileAddress : manualAddress.trim();
    if (!toAddress) return;
    setPending(true);
    try {
      await post(`/batches/${batchId}/transfer`, { toAddress });
      toast.success(`Batch #${batchId} transferred; stage advanced`);
      setManualAddress("");
      setProfileAddress("");
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <SectionCard
      title="Transfer custody"
      description={nextStage ? `Advances this batch to the ${nextStage} stage.` : undefined}
    >
      {!nextStage ? (
        <p className="text-sm text-slate-500">
          No further transfer is possible for this batch right now.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset className="space-y-2" disabled={pending}>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="radio" checked={mode === "profile"} onChange={() => setMode("profile")} />
              Known {nextStage} party
            </label>
            <select
              value={profileAddress}
              onChange={(e) => setProfileAddress(e.target.value)}
              disabled={mode !== "profile"}
              required={mode === "profile"}
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
            >
              <option value="" disabled>
                {candidates.length > 0 ? `Select a registered ${nextStage}...` : `No registered ${nextStage} entities`}
              </option>
              {candidates.map((c) => (
                <option key={c.address} value={c.address}>
                  {c.name}
                  {c.location?.city ? ` - ${c.location.city}` : ""}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2 pt-1 text-sm text-slate-600">
              <input type="radio" checked={mode === "manual"} onChange={() => setMode("manual")} />
              Custom address
            </label>
            <input
              type="text"
              value={manualAddress}
              onChange={(e) => setManualAddress(e.target.value)}
              placeholder="0x..."
              disabled={mode !== "manual"}
              required={mode === "manual"}
              pattern="^0x[0-9a-fA-F]{40}$"
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs focus:border-slate-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
            />
          </fieldset>

          <button
            type="submit"
            disabled={pending || entities.loading}
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {pending ? "Transferring..." : `Transfer to ${nextStage}`}
          </button>
          <p className="text-xs text-slate-400">
            Only the current custodian may transfer a batch; rejected attempts are reported by the API.
          </p>
        </form>
      )}
    </SectionCard>
  );
}

function AdminActionsCard({ batch, stallThresholdSeconds, onDone }) {
  const toast = useToast();
  const [pendingAction, setPendingAction] = useState(null);

  async function run(action, confirmText) {
    if (!window.confirm(confirmText)) return;
    setPendingAction(action);
    try {
      await post(`/batches/${batch.batchId}/${action}`, {});
      toast.success(
        action === "flag-stalled"
          ? `Stall check complete: batch #${batch.batchId} is now flagged Stalled`
          : `Batch #${batch.batchId} marked as Diverted`
      );
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPendingAction(null);
    }
  }

  const actionable = batch.status === "OnTrack" && batch.stage !== "Completed";

  return (
    <SectionCard
      title="Compliance actions"
      description={`A batch stalls automatically once it sits longer than ${stallThresholdSeconds}s at one stage.`}
    >
      <div className="space-y-3">
        <button
          onClick={() =>
            run(
              "flag-stalled",
              `Run the stalled check for batch #${batch.batchId}? It flags the batch only if it has exceeded the ${stallThresholdSeconds}s threshold.`
            )
          }
          disabled={!actionable || pendingAction != null}
          className="w-full rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
        >
          {pendingAction === "flag-stalled" ? "Checking..." : "Flag stalled check"}
        </button>

        <button
          onClick={() =>
            run(
              "mark-diverted",
              `Mark batch #${batch.batchId} as diverted to the informal sector? This is final and blocks all future transfers.`
            )
          }
          disabled={batch.status === "Diverted" || pendingAction != null}
          className="w-full rounded-md border border-rose-300 bg-white px-4 py-2.5 text-sm font-medium text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400"
          title="Owner-gated administrative action on chain"
        >
          {pendingAction === "mark-diverted" ? "Submitting..." : "Mark diverted"}
        </button>
        <p className="text-xs text-slate-400">
          Marking diversion is restricted to the contract owner account.
        </p>
      </div>
    </SectionCard>
  );
}
