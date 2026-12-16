import { createContext, useCallback, useContext, useRef, useState } from "react";

/**
 * Minimal toast system: success/error notifications stacked top-right,
 * auto-dismissed after a few seconds. Kept dependency-free on purpose so
 * styling stays consistent with the rest of the dashboard.
 */
const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idRef = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (type, message) => {
      const id = ++idRef.current;
      setToasts((list) => [...list, { id, type, message }]);
      setTimeout(() => dismiss(id), 4500);
    },
    [dismiss]
  );

  const notify = {
    success: (msg) => push("success", msg),
    error: (msg) => push("error", msg),
  };

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="fixed right-6 top-6 z-50 flex w-96 max-w-[calc(100vw-3rem)] flex-col gap-2">
        {toasts.map((t) => (
          <button
            key={t.id}
            onClick={() => dismiss(t.id)}
            className={`rounded-md border px-4 py-3 text-left text-sm shadow-sm transition-opacity ${
              t.type === "error"
                ? "border-rose-200 bg-white text-rose-900"
                : "border-emerald-200 bg-white text-emerald-900"
            }`}
            role="status"
          >
            {t.message}
          </button>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
