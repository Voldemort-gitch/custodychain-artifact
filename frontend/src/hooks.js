import { useCallback, useEffect, useState } from "react";
import { get } from "./api";

/**
 * Fetch hook with explicit loading / error / empty handling for every view.
 * `refetch` re-runs the request; mutations across pages call it after
 * completing so lists update without a manual browser refresh.
 */
export function useApi(path) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    get(path)
      .then((body) => alive && (setData(body), setLoading(false)))
      .catch((err) => alive && (setError(err), setLoading(false)));
    return () => {
      alive = false;
    };
  }, [path, tick]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, refetch };
}

/** Human-readable relative time for table columns and timelines. */
export function formatRelative(iso) {
  if (!iso) return "-";
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return `${Math.floor(seconds)}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/** Absolute timestamp rendering for steppers and history entries. */
export function formatDateTime(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Truncates an Ethereum address for compact display. */
export function shortAddress(address) {
  if (!address) return "-";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
