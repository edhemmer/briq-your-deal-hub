import { useMemo, useState } from "react";
import { ArrowRight, Lock } from "lucide-react";
import { DealAnalyzer } from "./components/DealAnalyzer";
import type { DealLike } from "./core/investorMath";

/**
 * Public, no-account Deal Analyzer. All math runs in the browser with the same deterministic
 * engine signed-in users get; nothing is stored. Saving requires a free account.
 */
export function TryAnalyzer() {
  const [address, setAddress] = useState("");
  const [zip, setZip] = useState("");
  const deal = useMemo<DealLike>(() => ({ address: address.trim() || undefined, zip: /^\d{5}$/.test(zip) ? zip : undefined }), [address, zip]);

  return (
    <main className="try-analyzer">
      <header className="try-header">
        <a className="brand" href="/" aria-label="BRIX home">
          <div className="mark" aria-hidden="true"><span /><span /><span /><span /></div>
          <div><strong>BRIX</strong><small>Real estate</small></div>
        </a>
        <a className="secondary compact" href="/app">Sign in</a>
      </header>

      <section className="try-intro">
        <p className="landing-kicker">Free deal analyzer</p>
        <h1>Run the numbers on any property.</h1>
        <p className="quiet">Enter the price and rent. BRIX fills in today's loan rates and realistic reserves, then tells you plainly whether it works and what it would take.</p>
        <div className="try-fields">
          <label className="field">
            <span>Address (optional)</span>
            <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="123 Main St, DeKalb, IL" autoComplete="street-address" />
          </label>
          <label className="field">
            <span>ZIP (for local rent and vacancy)</span>
            <input value={zip} onChange={(event) => setZip(event.target.value.replace(/\D/g, "").slice(0, 5))} inputMode="numeric" placeholder="60115" autoComplete="postal-code" />
          </label>
        </div>
      </section>

      <DealAnalyzer
        deal={deal}
        canSave={false}
        saveState="idle"
        onSave={() => undefined}
        publicMode
        onListingApplied={(facts) => {
          const line = [facts.address, facts.city, facts.state].filter(Boolean).join(", ");
          if (line) setAddress(line);
          if (facts.zip) setZip(facts.zip);
        }}
      />

      <section className="try-save" aria-label="Save this deal">
        <Lock size={18} aria-hidden="true" />
        <div>
          <strong>Keep this deal.</strong>
          <span>A free account saves your numbers, photos and notes to one private deal file on every device.</span>
        </div>
        <a className="primary" href="/account">Create free account <ArrowRight size={18} /></a>
      </section>
    </main>
  );
}

export default TryAnalyzer;
