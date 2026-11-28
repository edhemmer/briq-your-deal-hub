import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ageAndSystemsChecks, parseListingText } from "../core/listingText";

const ocr = readFileSync(resolve(process.cwd(), "src/test/fixtures/zillow-226-w-locust-ocr.txt"), "utf8");

describe("listing screenshot text (real OCR of a Zillow app screenshot)", () => {
  const parsed = parseListingText(ocr);
  const v = (k: keyof typeof parsed.facts) => parsed.facts[k]?.value;

  it("reads the facts shown on the screen", () => {
    expect(v("listPrice")).toBe(199500);
    expect(v("priceCut")).toBe(17000);
    expect(v("beds")).toBe(8);
    expect(v("baths")).toBe(3);
    expect(v("squareFeet")).toBe(2198);
    expect(v("lotSquareFeet")).toBe(9583);
    expect(v("yearBuilt")).toBe(1950);
    expect(v("pricePerSqft")).toBe(91);
    expect(v("propertyType")).toBe("Multi Family");
    expect(v("units")).toBe(7);
    expect(v("address")).toBe("226 W Locust St");
    expect(v("city")).toBe("Dekalb");
    expect(v("state")).toBe("IL");
    expect(v("zip")).toBe("60115");
  });

  it("does not invent values the listing left blank", () => {
    expect(parsed.facts.hoaMonthly).toBeUndefined();
    expect(parsed.notShown).toContain("hoaMonthly");
    expect(parsed.facts.monthlyRent).toBeUndefined();
    expect(parsed.facts.annualTaxes).toBeUndefined();
  });

  it("raises the cues an investor needs to chase", () => {
    const ids = parsed.signals.map((s) => s.id);
    expect(ids).toContain("student");
    expect(ids).toContain("unit_count_check");
    expect(ids).toContain("price_cut");
    expect(ids).toContain("no_rent");
    expect(ids).toContain("no_taxes");
  });
});

describe("copied listing text", () => {
  it("keeps portal estimates out of rent and price", () => {
    const parsed = parseListingText(`$325,000\n3 bd 2 ba 1,600 sqft\n12 Oak Ave, Sycamore, IL 60178\nEst. $2,310/mo\nRent Zestimate®: $1,950/mo\nZestimate®: $331,400\nAnnual tax amount: $7,412 (2025)\nHOA: $35 monthly\n41 days on Zillow`);
    expect(parsed.facts.listPrice?.value).toBe(325000);
    expect(parsed.facts.monthlyRent).toBeUndefined();
    expect(parsed.estimates.find((e) => e.label === "Rent Zestimate")?.value).toBe(1950);
    expect(parsed.estimates.find((e) => e.label === "Portal payment estimate")?.value).toBe(2310);
    expect(parsed.facts.annualTaxes?.value).toBe(7412);
    expect(parsed.facts.taxYear?.value).toBe(2025);
    expect(parsed.facts.hoaMonthly?.value).toBe(35);
    expect(parsed.facts.daysOnMarket?.value).toBe(41);
  });

  it("reads stated rents and duplex unit counts", () => {
    const parsed = parseListingText("Duplex for sale $240,000. Gross monthly rent: $2,600. Tenant occupied, as-is.");
    expect(parsed.facts.units?.value).toBe(2);
    expect(parsed.facts.monthlyRent?.value).toBe(2600);
    expect(parsed.signals.map((s) => s.id)).toEqual(expect.arrayContaining(["tenant", "as_is"]));
  });
});

describe("age and systems checks", () => {
  it("lists era-specific checks for a 1950 building", () => {
    const ids = ageAndSystemsChecks(1950, 2026).map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(["galvanized_castiron", "sewer", "panel", "asbestos", "big_systems"]));
    expect(ids).not.toContain("knob_tube");
    expect(ids).not.toContain("polybutylene");
  });
});
