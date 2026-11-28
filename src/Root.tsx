import { Suspense, lazy } from "react";
import { Landing } from "./Landing";

// The marketing page ships without the application bundle; the app loads on demand.
const App = lazy(() => import("./App"));
// The public analyzer loads only the analyzer, not the signed-in application.
const TryAnalyzer = lazy(() => import("./TryAnalyzer"));

const loading = <div className="app-loading" role="status" aria-live="polite"><span className="mark" aria-hidden="true"><span /><span /><span /><span /></span>Loading BRIX…</div>;

export default function Root() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return <Landing />;
  if (path === "/analyze") return <Suspense fallback={loading}><TryAnalyzer /></Suspense>;
  return <Suspense fallback={loading}><App /></Suspense>;
}
