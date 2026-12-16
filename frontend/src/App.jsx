import { NavLink, Route, Routes } from "react-router-dom";
import { ToastProvider } from "./toast.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import BatchDetailPage from "./pages/BatchDetailPage.jsx";
import EntitiesPage from "./pages/EntitiesPage.jsx";

function Layout({ children }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <NavLink to="/" className="text-lg font-semibold tracking-tight text-slate-900">
            CustodyChain
            <span className="ml-3 rounded bg-slate-100 px-2 py-0.5 align-middle text-xs font-medium text-slate-500">
              E-Waste EPR Prototype
            </span>
          </NavLink>
          <nav className="flex items-center gap-1 text-sm font-medium">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `rounded-md px-3 py-2 ${isActive ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:text-slate-900"}`
              }
            >
              Overview
            </NavLink>
            <NavLink
              to="/entities"
              className={({ isActive }) =>
                `rounded-md px-3 py-2 ${isActive ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:text-slate-900"}`
              }
            >
              Entities
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <p className="mx-auto max-w-7xl px-6 py-4 text-xs text-slate-400">
          Academic proof-of-concept mapped to SDG 12 (Target 12.5). All batches, entities, and figures
          are simulated demonstration data - not real CPCB or MeitY statistics.
        </p>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/batches/:id" element={<BatchDetailPage />} />
          <Route path="/entities" element={<EntitiesPage />} />
          <Route path="*" element={<DashboardPage />} />
        </Routes>
      </Layout>
    </ToastProvider>
  );
}
