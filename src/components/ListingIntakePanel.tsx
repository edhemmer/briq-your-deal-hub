import { useRef, useState } from "react";
import { ClipboardPaste, ImageUp, ScanText, X } from "lucide-react";
import { parseListingText, type ListingFactKey, type ParsedListing } from "../core/listingText";

type Status = { kind: "idle" } | { kind: "reading"; done: number; total: number } | { kind: "error"; message: string };

const FACT_LABELS: Partial<Record<ListingFactKey, string>> = {
  address: "Address", city: "City", state: "State", zip: "ZIP",
  listPrice: "Price", priceCut: "Price cut", beds: "Beds", baths: "Baths", squareFeet: "Sq ft",
  lotSquareFeet: "Lot (sq ft)", yearBuilt: "Year built", propertyType: "Type", units: "Units",
  hoaMonthly: "HOA / mo", annualTaxes: "Taxes / yr", taxYear: "Tax year", monthlyRent: "Rent / mo",
  daysOnMarket: "Days on market", pricePerSqft: "$ / sq ft",
};
const MONEY_KEYS = new Set<ListingFactKey>(["listPrice", "priceCut", "hoaMonthly", "annualTaxes", "monthlyRent", "pricePerSqft"]);

function show(key: ListingFactKey, value: string | number) {
  if (typeof value === "number" && MONEY_KEYS.has(key)) return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
  if (typeof value === "number" && key !== "yearBuilt" && key !== "taxYear") return value.toLocaleString("en-US");
  return String(value);
}

/**
 * "Start from the listing": screenshots (read on this device) or copied listing text.
 * Shows exactly what BRIX found, with the snippet for each value, before anything is used.
 */
export function ListingIntakePanel({ onApply, applied }: { onApply: (listing: ParsedListing) => void; applied: ParsedListing | null }) {
  const [open, setOpen] = useState(!applied);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [preview, setPreview] = useState<ParsedListing | null>(null);
  const [screenText, setScreenText] = useState("");
  const [shotCount, setShotCount] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  async function readFiles(files: FileList | null) {
    if (!files?.length) return;
    setStatus({ kind: "reading", done: 0, total: files.length });
    try {
      const { readListingScreenshots } = await import("../core/listingOcr");
      const ocr = await readListingScreenshots(Array.from(files), (done, total) => setStatus({ kind: "reading", done, total }));
      if (!ocr.trim()) throw new Error("No text found in those images.");
      // Screen text stays out of the paste box; it's combined with anything pasted for parsing only.
      const shots = [screenText, ocr].filter(Boolean).join("\n");
      setScreenText(shots);
      setShotCount((n) => n + files.length);
      setPreview(parseListingText([text.trim(), shots].filter(Boolean).join("\n")));
      setStatus({ kind: "idle" });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error && error.message ? `Couldn't read the screenshot: ${error.message}` : "Couldn't read the screenshot. Try pasting the listing text instead." });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  if (!open) {
    return (
      <button className="listing-intake-reopen secondary compact" type="button" onClick={() => setOpen(true)}>
        <ScanText size={16} aria-hidden="true" /> {applied ? "Update from listing" : "Start from a listing"}
      </button>
    );
  }

  const facts = preview ? (Object.entries(preview.facts) as Array<[ListingFactKey, NonNullable<ParsedListing["facts"][ListingFactKey]>]>) : [];

  return (
    <section className="listing-intake" aria-label="Start from a listing">
      <div className="listing-intake-head">
        <div>
          <p className="eyebrow">Start from the listing</p>
          <h4>Screenshot it or paste it. BRIX reads the facts and shows you where each one came from.</h4>
        </div>
        {applied ? <button className="icon-button" type="button" aria-label="Close" onClick={() => setOpen(false)}><X size={18} /></button> : null}
      </div>

      <div className="listing-intake-inputs">
        <button className="secondary" type="button" onClick={() => fileRef.current?.click()} disabled={status.kind === "reading"}>
          <ImageUp size={18} aria-hidden="true" /> {status.kind === "reading" ? `Reading ${Math.min(status.done + 1, status.total)} of ${status.total}…` : shotCount ? `${shotCount} screenshot${shotCount === 1 ? "" : "s"} read · add more` : "Add listing screenshots"}
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(event) => void readFiles(event.target.files)} />
        <label className="field listing-intake-text">
          <span><ClipboardPaste size={14} aria-hidden="true" /> Or paste the listing text</span>
          <textarea
            rows={4}
            value={text}
            placeholder="On Zillow, Redfin or Realtor.com, select the page text, copy it, and paste it here."
            onChange={(event) => { const next = event.target.value; setText(next); const all = [next.trim(), screenText].filter(Boolean).join("\n"); setPreview(all ? parseListingText(all) : null); }}
          />
        </label>
      </div>
      <p className="analyzer-footnote">Screenshots are read on this device and never uploaded. Portal estimates (like Zestimates or "Est. $/mo" payments) are shown separately and never used as rent or value.</p>
      {status.kind === "error" ? <p className="error" role="alert">{status.message}</p> : null}

      {preview ? (
        <div className="listing-found">
          <h5>Found in the listing ({facts.length})</h5>
          {facts.length ? (
            <dl className="listing-facts">
              {facts.map(([key, fact]) => (
                <div key={key} title={`From: "${fact.snippet}"`}>
                  <dt>{FACT_LABELS[key] ?? key}</dt>
                  <dd>{show(key, fact.value)}</dd>
                </div>
              ))}
            </dl>
          ) : <p className="quiet">No listing facts recognized yet. Try a clearer screenshot or paste more of the page.</p>}
          {preview.notShown.includes("hoaMonthly") ? <p className="analyzer-footnote">HOA shows as "$--" on the listing: not stated, not zero.</p> : null}
          {preview.estimates.filter((e) => e.value > 0).length ? (
            <div className="listing-estimates">
              <h5>Portal estimates (not used)</h5>
              {preview.estimates.filter((e) => e.value > 0).map((e) => (
                <p key={e.label}><strong>{e.label}: {show("listPrice", e.value)}{e.per === "month" ? "/mo" : ""}</strong> {e.note}</p>
              ))}
            </div>
          ) : null}
          <div className="button-row">
            <button className="primary" type="button" disabled={!facts.length} onClick={() => { onApply(preview); setOpen(false); }}>
              Use these facts
            </button>
            <button className="secondary" type="button" onClick={() => { setPreview(null); setText(""); setScreenText(""); setShotCount(0); }}>Clear</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
