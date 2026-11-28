/**
 * Listing text intake: turns text copied from a listing page, or read from a listing
 * screenshot on the user's own device, into property facts with provenance.
 *
 * Rules that keep this honest:
 * - Only values literally present in the text are returned; nothing is inferred into a fact.
 * - Every fact carries the snippet it came from, so the user can see why BRIX believes it.
 * - Portal estimates (Zestimate, Redfin Estimate, payment estimates) are kept apart from facts
 *   and are never used as rent, value or taxes.
 * - "$--" placeholders mean "not shown", not zero.
 */

export type ListingFactKey =
  | "address" | "city" | "state" | "zip"
  | "listPrice" | "priceCut" | "beds" | "baths" | "squareFeet" | "lotSquareFeet"
  | "yearBuilt" | "propertyType" | "units" | "hoaMonthly" | "annualTaxes" | "taxYear"
  | "monthlyRent" | "daysOnMarket" | "pricePerSqft";

export type ListingFact<T = string | number> = { key: ListingFactKey; value: T; snippet: string };

export type PortalEstimate = { label: string; value: number; per: "month" | "once"; snippet: string; note: string };

export type ListingSignal = {
  id: string;
  severity: "high" | "medium" | "info";
  title: string;
  detail: string;
  snippet?: string;
};

export type ParsedListing = {
  facts: Partial<Record<ListingFactKey, ListingFact>>;
  estimates: PortalEstimate[];
  description: string;
  signals: ListingSignal[];
  /** Fields the listing showed as blank ("$--"), so BRIX can say "not shown" instead of "zero". */
  notShown: ListingFactKey[];
};

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)`;

/** OCR and copy-paste clean-up: common recognition slips on listing pages. */
export function normalizeListingText(raw: string): string {
  return raw
    .replace(/\r/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\u00a0/g, " ")
    .replace(/\bsq\s*\.?\s*f(?:t|eet)\b/gi, "sqft")
    .replace(/\bs[qg][a-z]?f[tl]\b/gi, "sqft") // sqft read as saft / sgft / sqfl
    .replace(/\bsaft\b/gi, "sqft")
    .replace(/\bBuilt\s*in\b/gi, "Built in")
    .replace(/\bBuiltin\b/gi, "Built in")
    .replace(/[ \t]+/g, " ");
}

function money(text: string): number | undefined {
  const m = text.replace(/\s/g, "").match(/^\$?(\d[\d,]*(?:\.\d+)?)([kKmM])?$/);
  if (!m) return undefined;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return undefined;
  const mult = m[2] ? (/k/i.test(m[2]) ? 1_000 : 1_000_000) : 1;
  return Math.round(base * mult);
}

function num(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const value = Number(text.replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

function lineOf(text: string, index: number) {
  const start = text.lastIndexOf("\n", index) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? undefined : end).trim();
}

const STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";

function titleCase(value: string) {
  return value.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`);
}

export function parseListingText(raw: string): ParsedListing {
  const text = normalizeListingText(raw);
  const facts: ParsedListing["facts"] = {};
  const estimates: PortalEstimate[] = [];
  const notShown: ListingFactKey[] = [];
  const set = (key: ListingFactKey, value: string | number | undefined, snippet: string) => {
    if (value === undefined || value === "" || (typeof value === "number" && !Number.isFinite(value))) return;
    if (!facts[key]) facts[key] = { key, value, snippet: snippet.slice(0, 160) };
  };

  // Address: "226 W Locust St, Dekalb, IL 60115"
  const addr = text.match(new RegExp(String.raw`(\d{1,6}\s+[A-Za-z0-9 .'#-]{2,60}?),\s*([A-Za-z .'-]{2,40}?),\s*(${STATES})\s+(\d{5})(?:-\d{4})?`));
  if (addr) {
    set("address", addr[1].replace(/\s+/g, " ").trim(), addr[0]);
    set("city", titleCase(addr[2].trim()), addr[0]);
    set("state", addr[3], addr[0]);
    set("zip", addr[4], addr[0]);
  }

  // Portal estimates first, so their dollar figures are never mistaken for price or rent.
  const estimatePatterns: Array<{ re: RegExp; label: string; per: PortalEstimate["per"]; note: string }> = [
    { re: /rent\s*zestimate\S*\s*:?\s*(\$[\d,]+)/i, label: "Rent Zestimate", per: "month", note: "Zillow's automated rent guess. Use it as a starting point only; confirm with 3+ real rent comps." },
    { re: /(\$[\d,]+)\s*\n?\s*rent\s*zestimate/i, label: "Rent Zestimate", per: "month", note: "Zillow's automated rent guess. Use it as a starting point only; confirm with 3+ real rent comps." },
    { re: /(?<!rent\s)zestimate\S*\s*:?\s*(\$[\d,]+)/i, label: "Zestimate", per: "once", note: "Zillow's automated value guess, not an appraisal." },
    { re: /(\$[\d,]+)\s*\n?\s*(?:\S+\s)?zestimate/i, label: "Zestimate", per: "once", note: "Zillow's automated value guess, not an appraisal." },
    { re: /redfin\s*estimate\s*:?\s*(\$[\d,]+)/i, label: "Redfin Estimate", per: "once", note: "Redfin's automated value guess, not an appraisal." },
    { re: /est(?:imated)?\.?\s*(?:payment\s*)?:?\s*(\$[\d,]+)\s*\/\s*mo/i, label: "Portal payment estimate", per: "month", note: "The portal's mortgage-payment estimate, built on its own rate and down payment. It is not rent, and BRIX recalculates your payment itself." },
  ];
  const estimateSpans: Array<[number, number]> = [];
  for (const p of estimatePatterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    const value = money(m[1]);
    estimateSpans.push([m.index, m.index + m[0].length]);
    if (value && !estimates.some((e) => e.label === p.label)) estimates.push({ label: p.label, value, per: p.per, snippet: m[0].trim(), note: p.note });
  }
  if (/\$\s*-{1,3}\s*\n?\s*(?:\S+\s)?zestimate/i.test(text) || /zestimate\S*\s*:?\s*\$\s*-{1,3}/i.test(text)) {
    estimates.push({ label: "Zestimate", value: 0, per: "once", snippet: "$-- Zestimate", note: "Zillow shows no automated value for this property." });
  }
  const inEstimate = (index: number) => estimateSpans.some(([a, b]) => index >= a && index < b);

  // Price cut: "Price cut: $17K"
  const cut = text.match(/price\s*(?:cut|drop|reduced|change)\s*:?\s*-?\s*(\$[\d,.]+[kKmM]?)/i);
  if (cut) set("priceCut", money(cut[1]), cut[0]);

  // List price: labeled first, then the first standalone dollar line.
  const labeled = text.match(/(?:list(?:ing)?\s*price|asking(?:\s*price)?|price)\s*:?\s*(\$\d[\d,]{4,})/i);
  if (labeled && !/cut|drop|reduced/i.test(labeled[0])) set("listPrice", money(labeled[1]), labeled[0]);
  if (!facts.listPrice) {
    const lines = text.split("\n");
    for (const line of lines) {
      const m = line.trim().match(/^\$(\d{1,3}(?:,\d{3}){1,2})(?:\s|$)/);
      if (!m) continue;
      if (/\/\s*(?:mo|month|sqft|yr|year)|hoa|tax|zestimate|estimate|cut|rent/i.test(line)) continue;
      const v = money(m[1]);
      if (v && v >= 10_000) { set("listPrice", v, line.trim()); break; }
    }
  }

  // Beds / baths / square feet / lot
  const beds = text.match(new RegExp(String.raw`${NUM}\s*(?:beds?|bedrooms?|bd|br)\b`, "i"));
  if (beds) set("beds", num(beds[1]), beds[0]);
  const baths = text.match(new RegExp(String.raw`${NUM}\s*(?:baths?|bathrooms?|ba)\b`, "i"));
  if (baths) set("baths", num(baths[1]), baths[0]);
  const lot = text.match(new RegExp(String.raw`${NUM}\s*(sqft|acres?|ac)\s*lot|lot\s*(?:size)?\s*:?\s*${NUM}\s*(sqft|acres?|ac)`, "i"));
  if (lot) {
    const value = num(lot[1] ?? lot[3]);
    const unit = (lot[2] ?? lot[4] ?? "").toLowerCase();
    if (value) set("lotSquareFeet", Math.round(unit.startsWith("ac") ? value * 43_560 : value), lot[0]);
  }
  const sqftRe = new RegExp(String.raw`${NUM}\s*sqft\b(?!\s*lot)`, "gi");
  for (const m of text.matchAll(sqftRe)) {
    const before = text.slice(Math.max(0, m.index! - 2), m.index!);
    if (/\$|\//.test(before)) continue; // "$91/sqft"
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 6);
    if (/^\s*lot/i.test(after)) continue;
    const v = num(m[1]);
    if (v && v >= 200) { set("squareFeet", v, lineOf(text, m.index!)); break; }
  }
  const ppsf = text.match(/\$\s*([\d,]+)\s*\/\s*sqft/i);
  if (ppsf) set("pricePerSqft", num(ppsf[1]), ppsf[0]);

  // Year built
  const built = text.match(/(?:built\s*in|year\s*built\s*:?)\s*(1[89]\d{2}|20\d{2})/i);
  if (built) set("yearBuilt", Number(built[1]), built[0]);

  // Property type and unit count
  const typeMatch = text.match(/\b(single[\s-]*family(?:\s*residence)?|multi[\s-]*family|duplex|triplex|fourplex|quadplex|condo(?:minium)?|townhouse|townhome|manufactured|mobile home|apartment)\b/i);
  if (typeMatch) set("propertyType", titleCase(typeMatch[1].replace(/\s*-\s*/g, " ")), lineOf(text, typeMatch.index!));
  const unitWord: Record<string, number> = { duplex: 2, triplex: 3, fourplex: 4, quadplex: 4 };
  const unitsMatch = text.match(/\b(\d{1,3})[\s-]*(?:units?|unit\s+(?:building|property))\b/i) ?? text.match(/(?:number\s*of\s*units|total\s*units|units)\s*:?\s*(\d{1,3})\b/i);
  if (unitsMatch) set("units", Number(unitsMatch[1]), lineOf(text, unitsMatch.index!));
  else if (typeMatch && unitWord[typeMatch[1].toLowerCase()]) set("units", unitWord[typeMatch[1].toLowerCase()], typeMatch[0]);

  // HOA: "$-- HOA" means not shown; "$45/mo HOA" or "HOA: $45 monthly"
  if (/\$\s*-{1,3}\s*hoa\b/i.test(text) || /hoa\s*(?:dues|fee)?\s*:?\s*\$\s*-{1,3}/i.test(text)) notShown.push("hoaMonthly");
  const hoa = text.match(/(?:hoa|association)\s*(?:dues|fee)?\s*:?\s*\$([\d,]+)\s*(?:\/\s*mo|monthly|per month|\/\s*month)?/i) ?? text.match(/\$([\d,]+)\s*(?:\/\s*mo\s*)?hoa\b/i);
  if (hoa && !inEstimate(hoa.index!)) {
    const v = num(hoa[1]);
    const yearly = /annual|\/\s*yr|per year|yearly/i.test(hoa[0]);
    if (v !== undefined) set("hoaMonthly", yearly ? Math.round(v / 12) : v, hoa[0]);
  }

  // Taxes: "Annual tax amount: $4,812", "Property taxes $4,812 (2025)", "Tax: $4,812/yr"
  const tax = text.match(/(?:annual\s*tax(?:\s*amount)?|property\s*tax(?:es)?|tax(?:es)?\s*(?:\(\d{4}\))?)\s*:?\s*\$([\d,]{3,})(?:\s*\/\s*(?:yr|year))?(?:\s*\(?\s*(20\d{2})\s*\)?)?/i);
  if (tax && !/assess|value/i.test(tax[0])) {
    set("annualTaxes", num(tax[1]), tax[0]);
    const yr = tax[2] ?? text.match(/tax\s*year\s*:?\s*(20\d{2})/i)?.[1];
    if (yr) set("taxYear", Number(yr), tax[0]);
  }

  // Rent stated by the listing (actual or scheduled rents), never a portal estimate.
  const rent = text.match(/(?:gross\s*(?:monthly\s*)?(?:rent|income)|total\s*(?:monthly\s*)?rents?|current\s*rents?|rental\s*income|monthly\s*rent)\s*:?\s*\$([\d,]{3,})(\s*\/\s*(?:mo|month|yr|year)|\s*(?:monthly|annually|per year|per month))?/i);
  if (rent && !inEstimate(rent.index!) && !/zestimate/i.test(rent[0])) {
    const v = num(rent[1]);
    const yearly = /yr|year|annual/i.test(rent[2] ?? "") || (v !== undefined && v > 25_000);
    if (v) set("monthlyRent", yearly ? Math.round(v / 12) : v, rent[0]);
  }

  const dom = text.match(/(\d{1,4})\s*days?\s*on\s*(?:zillow|redfin|market|realtor(?:\.com)?)/i) ?? text.match(/(?:days\s*on\s*market|time\s*on\s*(?:redfin|zillow))\s*:?\s*(\d{1,4})/i);
  if (dom) set("daysOnMarket", Number(dom[1]), dom[0]);

  const description = extractDescription(text);
  const signals = listingSignals(text, description, facts, estimates);
  return { facts, estimates, description, signals, notShown };
}

function extractDescription(text: string) {
  const m = text.match(/(?:what'?s\s*special|about\s*this\s*home|description|public\s*remarks|overview)\s*\n([\s\S]{20,2000})/i);
  if (!m) return "";
  const stop = m[1].search(/\n(?:request\s*a\s*tour|show\s*more|facts\s*&|contact\s*agent|schedule|message\b|as early as)/i);
  return (stop >= 0 ? m[1].slice(0, stop) : m[1]).replace(/\s*\n\s*/g, " ").trim();
}

type SignalRule = { id: string; re: RegExp; severity: ListingSignal["severity"]; title: string; detail: string };

/** Listing-language cues. Each one is a reason to look closer, not a conclusion. */
const LANGUAGE_RULES: SignalRule[] = [
  { id: "student", re: /\bstudent\s*(?:housing|rental|tenants?)|steps\s*from\s*.{0,40}universit|near\s*campus\b/i, severity: "medium", title: "Student rental", detail: "Plan for 10-12 month leases with summer turnover, higher wear, and a vacancy assumption of at least 8%-10%. Check the city's limit on unrelated occupants and its rental registration or inspection rules, and how enrollment at the nearby school is trending." },
  { id: "as_is", re: /\bas[\s-]*is\b/i, severity: "medium", title: "Sold as-is", detail: "The seller won't make repairs. Budget for a full inspection and assume the rehab number has to cover whatever it finds." },
  { id: "cash_only", re: /\bcash\s*(?:only|buyers?\s*only)\b|\bno\s*(?:fha|va|financing)\b|\bwill\s*not\s*qualify\s*for\s*financ/i, severity: "high", title: "Cash or limited financing only", detail: "Usually signals a condition problem that fails lender standards. Expect to need cash or a hard-money loan, and inspect hard." },
  { id: "investor_special", re: /\binvestor\s*special|\bhandyman|\bfixer[\s-]*upper|\bneeds\s*(?:work|tlc|updating|rehab)|\btlc\b|\bsweat\s*equity|\bbring\s*your\s*(?:tools|contractor|vision)/i, severity: "medium", title: "Needs work", detail: "The listing says repairs are needed. Price the rehab from a contractor walk-through, not the photos." },
  { id: "foundation", re: /\bfoundation\s*(?:issue|problem|repair|crack)|\bstructural\b|\bsettl(?:ing|ement)\b/i, severity: "high", title: "Foundation or structure mentioned", detail: "Get a structural engineer, not just a general inspector, before you rely on any rehab number." },
  { id: "water", re: /\bwater\s*damage|\bmold\b|\bmildew|\bleak(?:s|ing)?\b|\bwet\s*basement|\bseepage/i, severity: "high", title: "Water or mold mentioned", detail: "Find the source before pricing the fix. Ask for any remediation reports and insurance claims history." },
  { id: "fire", re: /\bfire\s*damage|\bsmoke\s*damage/i, severity: "high", title: "Fire or smoke damage", detail: "Insurance and financing get harder. Confirm what was repaired, by whom, and under which permits." },
  { id: "tenant", re: /\btenant[\s-]*occupied|\btenants?\s*in\s*place|\bcurrently\s*(?:rented|leased)|\bdo\s*not\s*disturb\s*(?:the\s*)?(?:tenant|occupant)/i, severity: "info", title: "Tenants in place", detail: "Ask for the rent roll, leases, deposits held and payment history. You inherit the leases; verify rents before you underwrite them." },
  { id: "distressed_sale", re: /\bshort\s*sale|\bbank[\s-]*owned|\breo\b|\bforeclosure|\bauction|\bhud\s*home/i, severity: "medium", title: "Distressed sale", detail: "Expect longer closings, as-is terms and limited disclosures. Get the title commitment early." },
  { id: "estate", re: /\bestate\s*sale|\bprobate|\btrust\s*sale/i, severity: "info", title: "Estate or probate sale", detail: "Sellers often have little knowledge of the property's history. Lean on inspection rather than disclosures." },
  { id: "septic_well", re: /\bseptic\b|\bprivate\s*well|\bwell\s*water/i, severity: "info", title: "Septic or well", detail: "Add a septic inspection and a water test; lenders often require both." },
  { id: "non_conforming", re: /\bnon[\s-]*conforming|\billegal\s*(?:unit|apartment)|\bin[\s-]*law\s*(?:unit|suite)|\bnot\s*permitted|\bunpermitted|\bconverted\s*to/i, severity: "high", title: "Possible unpermitted or non-conforming use", detail: "Confirm the legal unit count and permits with the city before counting that rent. Unpermitted units can be ordered vacated." },
  { id: "flood", re: /\bflood\s*(?:zone|insurance|plain)/i, severity: "medium", title: "Flood mentioned", detail: "Get a flood insurance quote before you offer; it can change the deal." },
];

function listingSignals(text: string, description: string, facts: ParsedListing["facts"], estimates: PortalEstimate[]): ListingSignal[] {
  const signals: ListingSignal[] = [];
  for (const rule of LANGUAGE_RULES) {
    const m = rule.re.exec(text);
    if (m) signals.push({ id: rule.id, severity: rule.severity, title: rule.title, detail: rule.detail, snippet: lineOf(text, m.index) });
  }

  // Internal consistency: claimed units vs. size and bedrooms.
  const units = facts.units?.value as number | undefined;
  const sqft = facts.squareFeet?.value as number | undefined;
  const beds = facts.beds?.value as number | undefined;
  if (units && units >= 2 && sqft && sqft / units < 450) {
    signals.push({
      id: "unit_count_check",
      severity: "high",
      title: `${units} units in ${sqft.toLocaleString("en-US")} sq ft?`,
      detail: `That's about ${Math.round(sqft / units)} sq ft per unit${beds ? ` with ${beds} bedrooms total` : ""}, which usually means rented rooms rather than ${units} separate legal apartments. Confirm the legal unit count, zoning and rental license with the city before you count ${units} rents.`,
      snippet: facts.units?.snippet,
    });
  }

  const cut = facts.priceCut?.value as number | undefined;
  const price = facts.listPrice?.value as number | undefined;
  if (cut && price) {
    const pct = cut / (price + cut);
    signals.push({ id: "price_cut", severity: "info", title: `Price already cut ${Math.round(pct * 100)}% (${formatUsd(cut)})`, detail: "A recent cut often means the seller is motivated. It's leverage for your offer; ask how long it's been listed and whether other offers fell through." });
  }
  const dom = facts.daysOnMarket?.value as number | undefined;
  if (dom && dom >= 60) signals.push({ id: "stale", severity: "info", title: `${dom} days on market`, detail: "Long market time usually means a pricing or condition problem, and room to negotiate." });

  if (estimates.some((e) => e.label === "Zestimate" && e.value === 0)) {
    signals.push({ id: "no_avm", severity: "info", title: "No automated value from the portal", detail: "Common for multi-unit and unusual properties. Value it from income and from sold comps of similar buildings." });
  }
  if (!facts.monthlyRent) {
    signals.push({ id: "no_rent", severity: "high", title: "Listing shows no rents", detail: "Ask the agent for the rent roll and leases. Until you have them, BRIX can only estimate rent from local data." });
  }
  if (!facts.annualTaxes) {
    signals.push({ id: "no_taxes", severity: "medium", title: "Taxes not shown", detail: "Pull the county tax bill. BRIX estimates taxes at your purchase price from local data in the meantime." });
  }
  void description;
  return signals;
}

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}

/** Things to check at inspection because of the building's age. Possibilities, never findings. */
export function ageAndSystemsChecks(yearBuilt?: number, now = new Date().getFullYear()): ListingSignal[] {
  if (!yearBuilt || yearBuilt < 1700 || yearBuilt > now + 1) return [];
  const out: ListingSignal[] = [];
  const age = now - yearBuilt;
  if (yearBuilt < 1950) out.push({ id: "knob_tube", severity: "medium", title: "Possible knob-and-tube wiring", detail: "Common before about 1950. Many insurers won't cover it, and replacement often runs $8,000-$20,000+. Ask the inspector to check the attic and basement runs." });
  if (yearBuilt < 1960) out.push({ id: "galvanized_castiron", severity: "medium", title: "Possible galvanized water pipes and cast-iron drains", detail: "Typical before the 1960s and often near end of life. Check water pressure and rust, and price a repipe if found." });
  if (yearBuilt < 1980) out.push({ id: "sewer", severity: "medium", title: "Get a sewer scope", detail: "Clay or Orangeburg sewer laterals are common in homes this age. A $150-$300 camera inspection can save a $10,000+ surprise." });
  if (yearBuilt >= 1950 && yearBuilt <= 1990) out.push({ id: "panel", severity: "info", title: "Check the electrical panel brand", detail: "Federal Pacific (Stab-Lok) and Zinsco panels from this era are known fire risks and hard to insure." });
  if (yearBuilt < 1980) out.push({ id: "asbestos", severity: "info", title: "Asbestos possible", detail: "Pipe wrap, floor tile and popcorn ceilings from before 1980 may contain asbestos. Test before demolition." });
  if (yearBuilt >= 1965 && yearBuilt <= 1973) out.push({ id: "aluminum", severity: "medium", title: "Possible aluminum branch wiring", detail: "Used in some homes built 1965-1973; a known fire risk at connections. Ask the inspector." });
  if (yearBuilt >= 1978 && yearBuilt <= 1995) out.push({ id: "polybutylene", severity: "medium", title: "Possible polybutylene plumbing", detail: "Gray plastic supply lines from this era fail without warning and some insurers exclude them." });
  if (age >= 25) out.push({ id: "big_systems", severity: "info", title: "Ask the age of the roof, furnace, A/C and water heater", detail: `At ${age} years old, original systems are past their usual lifespan. Each one you'll replace soon belongs in the rehab budget or the CapEx reserve.` });
  return out;
}
