import { AlertTriangle, CheckCircle2, CircleDashed, ClipboardCheck, Info } from "lucide-react";
import type { InputSource, PropertyCheck } from "../core/propertyCheck";

const SOURCE_LABEL: Record<InputSource, string> = {
  you: "Yours",
  listing: "Listing",
  estimate: "Estimate",
  default: "Default",
  missing: "Missing",
};

/** One place that says what the verdict rests on, what the listing and local data reveal, and what to check next. */
export function PropertyCheckCard({ check, onUseTaxEstimate, onUseRentBenchmark }: {
  check: PropertyCheck;
  onUseTaxEstimate?: (annual: number) => void;
  onUseRentBenchmark?: (perUnit: number) => void;
}) {
  const taxRow = check.keyInputs.find((k) => k.key === "annualTaxes");
  const rentRow = check.keyInputs.find((k) => k.key === "monthlyRent");
  return (
    <div className={`analyzer-card property-check confidence-${check.confidence}`}>
      <div className="property-check-head">
        <h5><ClipboardCheck size={16} aria-hidden="true" /> Property check</h5>
        <span className={`confidence-chip ${check.confidence}`}>{check.confidence === "high" ? "Solid inputs" : check.confidence === "medium" ? "Partly verified" : "First read only"}</span>
      </div>
      <p className="property-check-line">{check.confidenceLine}</p>

      <ul className="key-inputs" aria-label="What the numbers rest on">
        {check.keyInputs.map((row) => (
          <li key={row.key}>
            <span className={`source-tag ${row.source}`}>{SOURCE_LABEL[row.source]}</span>
            <div>
              <strong>{row.label}: {row.value}</strong>
              <small>{row.note}</small>
            </div>
          </li>
        ))}
      </ul>

      {(onUseTaxEstimate && check.taxEstimate && taxRow && (taxRow.source === "missing" || taxRow.source === "listing")) || (onUseRentBenchmark && check.rentBenchmark && rentRow?.source === "missing") ? (
        <div className="button-row">
          {onUseTaxEstimate && check.taxEstimate && taxRow && (taxRow.source === "missing" || taxRow.source === "listing") ? (
            <button className="secondary compact" type="button" onClick={() => onUseTaxEstimate(check.taxEstimate!.annual)}>
              Use local tax estimate ({new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(check.taxEstimate.annual)}/yr)
            </button>
          ) : null}
          {onUseRentBenchmark && check.rentBenchmark && rentRow?.source === "missing" ? (
            <button className="secondary compact" type="button" onClick={() => onUseRentBenchmark(check.rentBenchmark!.perUnit)}>
              Start with local median rent
            </button>
          ) : null}
        </div>
      ) : null}

      {check.checks.length ? (
        <>
          <h6>What BRIX found ({check.checks.length})</h6>
          <ul className="flag-list">
            {check.checks.slice(0, 12).map((c) => (
              <li key={c.id} className={`flag flag-${c.severity}`}>
                {c.severity === "high" ? <AlertTriangle size={16} aria-hidden="true" /> : c.severity === "medium" ? <CircleDashed size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}
                <div>
                  <strong>{c.title}</strong>
                  <span>{c.detail}</span>
                  {c.snippet ? <small className="snippet">Listing: "{c.snippet}"</small> : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {check.nextSteps.length ? (
        <>
          <h6>Before you offer</h6>
          <ol className="next-steps">
            {check.nextSteps.map((step) => <li key={step}><CheckCircle2 size={14} aria-hidden="true" /> {step}</li>)}
          </ol>
        </>
      ) : null}
    </div>
  );
}
