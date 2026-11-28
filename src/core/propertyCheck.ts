/**
 * Property Check: brings the listing, the local data and the investor's own entries together
 * and says, for every number that drives the decision, where it came from and how far to trust it.
 * Deterministic: no AI, no network. Inputs are whatever the caller already has.
 */
import type { AnalyzerInputs } from "./investorMath";
import type { MarketContext } from "./marketContext";
import type { ListingSignal, ParsedListing } from "./listingText";
import { ageAndSystemsChecks } from "./listingText";
import type { PhotoFinding } from "./photoCheck";

/** Where a key input's current value came from. */
export type InputSource = "you" | "listing" | "estimate" | "default" | "missing";

export type KeyInput = {
  key: "purchasePrice" | "monthlyRent" | "annualTaxes" | "annualInsurance" | "units" | "rehabBudget";
  label: string;
  source: InputSource;
  value: string;
  note: string;
};

export type PropertyCheck = {
  keyInputs: KeyInput[];
  /** high = every money input is the investor's own or listing-stated; low = rent or taxes are guesses. */
  confidence: "high" | "medium" | "low";
  confidenceLine: string;
  taxEstimate: { annual: number; rate: number; zip: string; entered: number; gap: number | null } | null;
  rentBenchmark: { perUnit: number; label: string } | null;
  checks: ListingSignal[];
  nextSteps: string[];
};

export type PropertyCheckInput = {
  inputs: AnalyzerInputs;
  facts: { yearBuilt?: number; beds?: number; zip?: string };
  /** Where each analyzer input was last set from. Missing keys mean "you" if non-zero, else "missing". */
  sources?: Partial<Record<KeyInput["key"], InputSource>>;
  listing?: ParsedListing | null;
  market?: MarketContext | null;
  photoFindings?: PhotoFinding[];
};

const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Math.round(v));

export function estimateTaxesAtPrice(price: number, market?: MarketContext | null) {
  const rate = market?.effectiveTaxRate;
  if (!rate || rate <= 0 || rate > 0.06 || price <= 0) return null;
  return { annual: Math.round(price * rate), rate, zip: market!.zip };
}

export function buildPropertyCheck({ inputs, facts, sources = {}, listing, market, photoFindings = [] }: PropertyCheckInput): PropertyCheck {
  const sourceOf = (key: KeyInput["key"], value: number): InputSource => sources[key] ?? (value > 0 ? "you" : "missing");
  const units = Math.max(1, Math.round(inputs.units));

  const tax = estimateTaxesAtPrice(inputs.purchasePrice, market);
  const taxEstimate = tax ? { ...tax, entered: inputs.annualTaxes, gap: inputs.annualTaxes > 0 ? tax.annual - inputs.annualTaxes : null } : null;

  const bedsPerUnit = facts.beds && units === 1 ? Math.min(5, Math.round(facts.beds)) : undefined;
  const byBeds = bedsPerUnit !== undefined && market ? market.medianRentByBedroomsToday[String(bedsPerUnit) as "1"] : null;
  const benchmark = byBeds ?? market?.medianGrossRentToday ?? null;
  const rentBenchmark = benchmark && market ? { perUnit: benchmark, label: byBeds ? `${bedsPerUnit}-bed median, ZIP ${market.zip}` : `Median rent, ZIP ${market.zip}` } : null;

  const priceSrc = sourceOf("purchasePrice", inputs.purchasePrice);
  const rentSrc = sourceOf("monthlyRent", inputs.monthlyRent);
  const taxSrc = sourceOf("annualTaxes", inputs.annualTaxes);
  const insSrc = sourceOf("annualInsurance", inputs.annualInsurance);
  const unitsSrc = sources.units ?? "you";
  const rehabSrc = sourceOf("rehabBudget", inputs.rehabBudget);

  const keyInputs: KeyInput[] = [
    { key: "purchasePrice", label: "Price", source: priceSrc, value: inputs.purchasePrice > 0 ? usd(inputs.purchasePrice) : "Not set", note: priceSrc === "listing" ? "Asking price from the listing. Your offer price is what matters." : priceSrc === "missing" ? "Add the price." : "Your number." },
    {
      key: "monthlyRent", label: "Rent", source: rentSrc,
      value: inputs.monthlyRent > 0 ? `${usd(inputs.monthlyRent)}/mo` : "Not set",
      note: rentSrc === "listing" ? "Stated by the listing. Ask for the rent roll and leases to confirm."
        : rentSrc === "estimate" ? "BRIX estimate from Census rents. Replace with 3+ real comps or actual leases."
        : rentSrc === "missing" ? (rentBenchmark ? `No rent yet. Local benchmark: about ${usd(rentBenchmark.perUnit)}/unit (${rentBenchmark.label}).` : "No rent yet. Get the rent roll or 3+ comps.")
        : "Your number. Make sure it's backed by leases or 3+ comps.",
    },
    {
      key: "annualTaxes", label: "Property taxes", source: taxSrc,
      value: inputs.annualTaxes > 0 ? `${usd(inputs.annualTaxes)}/yr` : "Not set",
      note: taxSrc === "estimate" ? `BRIX estimate: ${(tax?.rate ?? 0) * 100 > 0 ? `${((tax?.rate ?? 0) * 100).toFixed(2)}% local effective rate × price` : "local rate × price"}. Confirm with the county.`
        : taxSrc === "missing" ? (tax ? `Not set. At the local rate, about ${usd(tax.annual)}/yr at this price.` : "Not set. Pull the county tax bill.")
        : taxSrc === "listing" ? "Seller's current bill. Many counties reassess after a sale."
        : "Your number.",
    },
    {
      key: "annualInsurance", label: "Insurance", source: insSrc,
      value: inputs.annualInsurance > 0 ? `${usd(inputs.annualInsurance)}/yr` : "Not set",
      note: insSrc === "missing" ? "Get a landlord (DP-3) quote. Listings never show this." : insSrc === "estimate" ? "Placeholder. Replace with a real quote." : "Your number. Make sure it's a landlord policy quote.",
    },
    {
      key: "units", label: "Units", source: unitsSrc, value: String(units),
      note: unitsSrc === "listing" ? "Listing's claim. Confirm the legal unit count with the city." : "Your number.",
    },
    {
      key: "rehabBudget", label: "Repairs", source: rehabSrc,
      value: inputs.rehabBudget > 0 ? usd(inputs.rehabBudget) : "$0",
      note: rehabSrc === "estimate" ? "Rough range from photos. Get a contractor walk-through." : inputs.rehabBudget > 0 ? "Your number." : "None entered. Fine only if inspection agrees.",
    },
  ];

  // Confidence: driven by the numbers that move cash flow most.
  const weak = (s: InputSource) => s === "missing" || s === "estimate" || s === "default";
  const weakMoney = [rentSrc, taxSrc, insSrc].filter(weak).length;
  const confidence: PropertyCheck["confidence"] = priceSrc === "missing" || rentSrc === "missing" || weakMoney >= 2 ? "low" : weakMoney === 1 || rentSrc === "listing" || unitsSrc === "listing" ? "medium" : "high";
  const weakNames = keyInputs.filter((k) => ["monthlyRent", "annualTaxes", "annualInsurance"].includes(k.key) && weak(k.source)).map((k) => k.label.toLowerCase());
  const confidenceLine = priceSrc === "missing" || rentSrc === "missing"
    ? `Add ${listJoin([priceSrc === "missing" ? "the price" : "", rentSrc === "missing" ? "rent" : ""].filter(Boolean))} to get a read. ${weakNames.filter((n) => n !== "rent").length ? `${capitalize(listJoin(weakNames.filter((n) => n !== "rent")))} still need${weakNames.filter((n) => n !== "rent").length === 1 ? "s" : ""} confirming too.` : ""}`.trim()
    : confidence === "high"
    ? "Every number that drives cash flow is yours or stated by the listing and confirmed."
    : weakNames.length
      ? `The verdict leans on ${listJoin(weakNames)} that ${weakNames.length === 1 ? "isn't" : "aren't"} confirmed yet. Treat it as a first read, not a decision.`
      : "Some key numbers come from the listing and still need confirming.";

  const checks: ListingSignal[] = [];
  if (taxEstimate && taxEstimate.gap !== null && taxEstimate.entered > 0 && taxEstimate.gap > Math.max(500, taxEstimate.entered * 0.2)) {
    checks.push({ id: "tax_reassessment", severity: "medium", title: `Taxes could rise about ${usd(taxEstimate.gap)}/yr after purchase`, detail: `Homes in ZIP ${taxEstimate.zip} pay about ${(taxEstimate.rate * 100).toFixed(2)}% of value in property tax (Census). At ${usd(inputs.purchasePrice)} that's about ${usd(taxEstimate.annual)}/yr, versus ${usd(taxEstimate.entered)} entered. Check whether the current bill reflects an old assessment or a homestead exemption.` });
  }
  if (listing) checks.push(...listing.signals.filter((s) => !(s.id === "no_rent" && inputs.monthlyRent > 0) && !(s.id === "no_taxes" && inputs.annualTaxes > 0)));
  checks.push(...ageAndSystemsChecks(facts.yearBuilt));
  const severePhotos = photoFindings.flatMap((f) => (f.observations ?? []).filter((o) => o.severity === "high").map((o) => ({ area: f.area, ...o })));
  for (const o of severePhotos.slice(0, 4)) {
    checks.push({ id: `photo_${o.area}_${o.issue}`, severity: "high", title: `Photo: ${o.issue}`, detail: `${o.detail} (${o.area}). Verify in person.` });
  }
  const seen = new Set<string>();
  const deduped = checks.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  deduped.sort((a, b) => rank(a.severity) - rank(b.severity));

  const nextSteps: string[] = [];
  if (rentSrc !== "you") nextSteps.push(units > 1 ? "Get the rent roll, current leases and deposits held." : "Pull 3+ rent comps for the same bed/bath count nearby.");
  if (taxSrc !== "you") nextSteps.push("Pull the county tax bill and ask the assessor how a sale changes it.");
  if (insSrc !== "you") nextSteps.push("Get a landlord (DP-3) insurance quote.");
  if (unitsSrc === "listing" || deduped.some((c) => c.id === "unit_count_check" || c.id === "non_conforming")) nextSteps.push("Confirm the legal unit count, zoning and rental license with the city.");
  if (deduped.some((c) => c.id === "student")) nextSteps.push("Check the city's unrelated-occupant limit and rental inspection rules.");
  if (facts.yearBuilt && new Date().getFullYear() - facts.yearBuilt >= 40) nextSteps.push("Book an inspection with a sewer scope; ask the age of roof, furnace and water heater.");
  if (severePhotos.length) nextSteps.push("Have a contractor price the issues the photos flagged.");

  return { keyInputs, confidence, confidenceLine, taxEstimate, rentBenchmark, checks: deduped, nextSteps: nextSteps.slice(0, 6) };
}

function rank(s: ListingSignal["severity"]) {
  return s === "high" ? 0 : s === "medium" ? 1 : 2;
}

function capitalize(value: string) {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

function listJoin(items: string[]) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
