/** Muted compliance-status badge: emerald/amber/rose tints on white. */
const STYLES = {
  OnTrack: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  Stalled: "bg-amber-50 text-amber-800 ring-amber-600/20",
  Diverted: "bg-rose-50 text-rose-800 ring-rose-600/20",
};

export default function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STYLES[status] || "bg-slate-50 text-slate-700 ring-slate-600/20"}`}
    >
      {status}
    </span>
  );
}
