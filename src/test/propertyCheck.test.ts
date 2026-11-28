import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ASSUMPTIONS } from "../core/investorMath";
import { parseListingText } from "../core/listingText";
import { buildPropertyCheck, estimateTaxesAtPrice } from "../core/propertyCheck";
import { economicFit } from "../core/underwriting";
import type { MarketContext } from "../core/marketContext";

const ocr = readFileSync(resolve(process.cwd(), "src/test/fixtures/zillow-226-w-locust-ocr.txt"), "utf8");
const market = { zip: "60115", medianRentByBedroomsToday: { studio: 700, "1": 850, "2": 1050, "3": 1350, "4": 1600, "5": 1800 }, medianGrossRentToday: 1000, effectiveTaxRate: 0.025 } as unknown as MarketContext;
const base = { ...DEFAULT_ASSUMPTIONS, purchasePrice: 199500, monthlyRent: 0, annualTaxes: 0, annualInsurance: 0, rehabBudget: 0, units: 7 };

describe("property check", () => {
  it("labels listing-sourced and missing inputs and calls it a first read", () => {
    const check = buildPropertyCheck({ inputs: base, facts: { yearBuilt: 1950, beds: 8, zip: "60115" }, sources: { purchasePrice: "listing", units: "listing" }, listing: parseListingText(ocr), market });
    const src = Object.fromEntries(check.keyInputs.map((k) => [k.key, k.source]));
    expect(src).toMatchObject({ purchasePrice: "listing", monthlyRent: "missing", annualTaxes: "missing", annualInsurance: "missing", units: "listing" });
    expect(check.confidence).toBe("low");
    expect(check.checks.map((c) => c.id)).toEqual(expect.arrayContaining(["unit_count_check", "student", "sewer"]));
    expect(check.nextSteps.join(" ")).toMatch(/rent roll/);
    expect(check.taxEstimate?.annual).toBe(4988);
  });

  it("flags a likely tax jump when the seller's bill is far below the local rate", () => {
    const check = buildPropertyCheck({ inputs: { ...base, annualTaxes: 2500, monthlyRent: 4000, annualInsurance: 3000 }, facts: {}, market });
    expect(check.checks[0].id).toBe("tax_reassessment");
  });

  it("is high confidence only when the money inputs are the investor's own", () => {
    const check = buildPropertyCheck({ inputs: { ...base, monthlyRent: 4200, annualTaxes: 5000, annualInsurance: 3200 }, facts: {}, market });
    expect(check.confidence).toBe("high");
  });

  it("refuses an implausible local tax rate", () => {
    expect(estimateTaxesAtPrice(200000, { ...market, effectiveTaxRate: 0.2 })).toBeNull();
  });
});

describe("furnished rentals", () => {
  it("are not scored with long-term rent math", () => {
    const deal = { id: "s", createdAt: "", updatedAt: "", status: "reviewing" as const, address: "1 A St", strategyId: "short_term_rental" as const, listPrice: 300000, monthlyRent: 4000, annualTaxes: 5000, annualInsurance: 2000, notes: [], photoUrls: [], uploadedPhotoNames: [], verification: {} };
    expect(economicFit(deal, "short_term_rental").status).toBe("unknown");
  });
});
