import { useState } from "react";
import { post } from "../api.js";
import { useApi } from "../hooks.js";
import { useToast } from "../toast.jsx";
import { EmptyState, ErrorState, Loading, SectionCard } from "../components/views.jsx";
import { shortAddress } from "../hooks.js";

const ROLES = ["Consumer", "Collector", "Aggregator", "Recycler"];

const ROLE_STYLES = {
  Consumer: "bg-slate-100 text-slate-700",
  Collector: "bg-sky-50 text-sky-800",
  Aggregator: "bg-indigo-50 text-indigo-800",
  Recycler: "bg-teal-50 text-teal-800",
};

/** Entity profiles: the off-chain registry of simulated chain participants. */
export default function EntitiesPage() {
  const { data, loading, error, refetch } = useApi("/entities");
  const entities = data?.entities ?? [];

  const grouped = ROLES.map((role) => ({
    role,
    list: entities.filter((e) => e.role === role),
  })).filter((g) => g.list.length > 0);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Entities</h1>
        <p className="mt-1 text-sm text-slate-500">
          Simulated profiles for every participant in the custody chain, keyed by wallet address.
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {loading ? (
            <Loading label="Loading entities..." />
          ) : error ? (
            <ErrorState error={error} onRetry={refetch} />
          ) : grouped.length === 0 ? (
            <EmptyState
              title="No entity profiles yet"
              hint="Register the first Consumer, Collector, Aggregator, or Recycler using the form."
            />
          ) : (
            grouped.map(({ role, list }) => (
              <SectionCard key={role} title={`${role}s`} description={`${list.length} registered`}>
                <ul className="divide-y divide-slate-100">
                  {list.map((e) => (
                    <li key={e.address} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                      <span>
                        <span className={`mr-2 inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${ROLE_STYLES[e.role]}`}>
                          {e.role}
                        </span>
                        <span className="font-medium text-slate-900">{e.name}</span>
                        {(e.location?.city || e.location?.state) && (
                          <span className="ml-2 text-sm text-slate-500">
                            {[e.location.city, e.location.state].filter(Boolean).join(", ")}
                          </span>
                        )}
                        {e.notes && <p className="mt-0.5 pl-0.5 text-xs text-slate-400">{e.notes}</p>}
                      </span>
                      <span
                        className="font-mono text-xs text-slate-400"
                        title={e.address}
                      >
                        {shortAddress(e.address)}
                      </span>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            ))
          )}
        </div>

        <CreateEntityCard onCreated={refetch} />
      </div>
    </div>
  );
}

function CreateEntityCard({ onCreated }) {
  const toast = useToast();
  const [form, setForm] = useState({
    address: "",
    name: "",
    role: ROLES[0],
    city: "",
    state: "",
    notes: "",
  });
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState(null);

  function update(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError(null);
    setPending(true);
    try {
      await post("/entities", form);
      toast.success(`Entity "${form.name}" registered`);
      setForm({ address: "", name: "", role: form.role, city: "", state: "", notes: "" });
      onCreated();
    } catch (err) {
      setFormError(err.message);
      toast.error(err.message);
    } finally {
      setPending(false);
    }
  }

  const inputClass =
    "mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-slate-500 focus:outline-none";

  return (
    <SectionCard title="Add entity" description="Profiles make timelines readable by naming each party.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-sm font-medium text-slate-700">
          Wallet address
          <input
            type="text"
            required
            value={form.address}
            onChange={update("address")}
            placeholder="0x..."
            pattern="^0x[0-9a-fA-F]{40}$"
            className={`${inputClass} font-mono text-xs`}
          />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Name
          <input type="text" required value={form.name} onChange={update("name")} placeholder="e.g. GreenLeaf Collectors" className={inputClass} />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Role
          <select value={form.role} onChange={update("role")} className={inputClass}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium text-slate-700">
            City
            <input type="text" value={form.city} onChange={update("city")} placeholder="Pune" className={inputClass} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            State
            <input type="text" value={form.state} onChange={update("state")} placeholder="Maharashtra" className={inputClass} />
          </label>
        </div>

        <label className="block text-sm font-medium text-slate-700">
          Notes
          <textarea rows={2} value={form.notes} onChange={update("notes")} placeholder="Optional context" className={inputClass} />
        </label>

        {formError && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-900">{formError}</p>}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {pending ? "Saving..." : "Add entity"}
        </button>
      </form>
    </SectionCard>
  );
}
