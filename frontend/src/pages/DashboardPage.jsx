import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { get, post } from "../api.js";
import { formatRelative, useApi } from "../hooks.js";
import { useToast } from "../toast.jsx";
import StatCard from "../components/StatCard.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { EmptyState, ErrorState, Loading, SectionCard } from "../components/views.jsx";
import { CATEGORIES, STATUS_NAMES } from "../components/constants.js";

/** Column definitions drive both sorting and rendering of the batch table. */
const COLUMNS = [
  { key: "batchId", label: "Batch ID", sortable: true },
  { key: "category", label: "Category", sortable: true },
  { key: "weightKg", label: "Weight (kg)", sortable: true, numeric: true },
  { key: "stage", label: "Stage", sortable: true },
  { key: "status", label: "Status", sortable: true },
  { key: "lastMovedAt", label: "Last updated", sortable: true },
];

export default function DashboardPage() {
  const stats = useApi("/stats");
  const batches = useApi("/batches");

  const [statusFilter, setStatusFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [sort, setSort] = useState({ key: "batchId", dir: "asc" });

  const rows = useMemo(() => {
    let list = batches.data?.batches ?? [];
    if (statusFilter !== "All") list = list.filter((b) => b.status === statusFilter);
    if (categoryFilter !== "All") list = list.filter((b) => b.category === categoryFilter);
    const sorted = [...list].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const cmp = typeof av === "number" ? av - bv : String(av).localeCompare(String(bv));
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [batches.data, statusFilter, categoryFilter, sort]);

  function toggleSort(key) {
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Compliance overview</h1>
        <p className="mt-1 text-sm text-slate-500">
          Live state of every tracked e-waste batch on the custody chain.
        </p>
      </div>

      {stats.loading ? (
        <Loading label="Loading statistics..." />
      ) : stats.error ? (
        <ErrorState error={stats.error} onRetry={stats.refetch} />
      ) : (
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label="Total batches" value={stats.data.totalBatches} />
          <StatCard label="On track" value={`${stats.data.percentOnTrack}%`} sub={simulatedTag(stats)} />
          <StatCard label="Stalled" value={`${stats.data.percentStalled}%`} />
          <StatCard label="Diverted" value={`${stats.data.percentDiverted}%`} />
          <StatCard
            label="Weight tracked"
            value={`${stats.data.totalWeightKg.toLocaleString()} kg`}
            sub={
              stats.data.avgTimeToCompletionSeconds != null
                ? `avg completion ${Math.round(stats.data.avgTimeToCompletionSeconds / 60)} min`
                : "no completed chains yet"
            }
          />
        </dl>
      )}

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <SectionCard
            title="Batches"
            description="Click a row for the full custody timeline."
            actions={<RefreshButton onClick={batches.refetch} />}
          >
            <div className="mb-4 flex flex-wrap gap-3">
              <Select label="Status" value={statusFilter} onChange={setStatusFilter} options={["All", ...STATUS_NAMES]} />
              <Select label="Category" value={categoryFilter} onChange={setCategoryFilter} options={["All", ...CATEGORIES]} />
            </div>

            {batches.loading ? (
              <Loading label="Loading batches..." />
            ) : batches.error ? (
              <ErrorState error={batches.error} onRetry={batches.refetch} />
            ) : rows.length === 0 ? (
              <EmptyState
                title="No batches match"
                hint="Adjust the filters or register a new batch to get started."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {COLUMNS.map((col) => (
                        <th key={col.key} scope="col" className="px-3 py-2 first:pl-0 last:pr-0">
                          {col.sortable ? (
                            <button
                              onClick={() => toggleSort(col.key)}
                              className="inline-flex items-center gap-1 hover:text-slate-800"
                            >
                              {col.label}
                              <SortMark active={sort.key === col.key} dir={sort.dir} />
                            </button>
                          ) : (
                            col.label
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((b) => (
                      <tr key={b.batchId} className="group hover:bg-slate-50">
                        <td className="px-3 py-3 pl-0 font-mono text-xs font-medium text-slate-900">
                          <Link to={`/batches/${b.batchId}`} className="hover:underline">
                            #{b.batchId}
                          </Link>
                        </td>
                        <td className="px-3 py-3">{b.category}</td>
                        <td className="px-3 py-3 tabular-nums">{b.weightKg}</td>
                        <td className="px-3 py-3 text-slate-600">{b.stage}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={b.status} />
                        </td>
                        <td className="px-3 py-3 pr-0 text-slate-500" title={b.lastMovedAt}>
                          {formatRelative(b.lastMovedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>

        <RegisterBatchCard onRegistered={() => { batches.refetch(); stats.refetch(); }} />
      </div>
    </div>
  );
}

function simulatedTag(stats) {
  return stats.data?.dataSource || undefined;
}

function RefreshButton({ onClick }) {
  return (
    <button
      onClick={onClick}
      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
    >
      Refresh
    </button>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-500">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}

function SortMark({ active, dir }) {
  if (!active) return <span className="text-slate-300">↕</span>;
  return <span className="text-slate-700">{dir === "asc" ? "↑" : "↓"}</span>;
}

/** Registration form: posts to the API, then the parent refreshes lists. */
function RegisterBatchCard({ onRegistered }) {
  const toast = useToast();
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [weightKg, setWeightKg] = useState("");
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError(null);
    setPending(true);
    try {
      const res = await post("/batches", { wasteCategory: category, weightKg: Number(weightKg) });
      toast.success(`Batch #${res.batch.batchId} registered at Consumer stage`);
      setWeightKg("");
      onRegistered(res.batch);
    } catch (err) {
      setFormError(err.message);
      toast.error(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <SectionCard title="Register batch" description="Creates a new batch at the Consumer stage on chain.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-sm font-medium text-slate-700">
          Waste category
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            required
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
          >
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Weight (kg)
          <input
            type="number"
            min="1"
            step="1"
            required
            value={weightKg}
            onChange={(e) => setWeightKg(e.target.value)}
            placeholder="e.g. 12"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none"
          />
        </label>

        {formError && (
          <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-900">{formError}</p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {pending ? "Registering..." : "Register batch"}
        </button>
        <p className="text-xs text-slate-400">
          Submitted as a transaction by the operator wallet; the table refreshes automatically once mined.
        </p>
      </form>
    </SectionCard>
  );
}
