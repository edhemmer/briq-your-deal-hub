import { describe, expect, it } from "vitest";
import { analyzeDeal, economicFit } from "../core/underwriting";
import type { DealFacts } from "../core/types";

const base: DealFacts = {
  id: "econ", createdAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z", status: "reviewing",
  address: "1 Main St, DeKalb, IL", county: "DeKalb", strategyId: "buy_and_hold",
  notes: [], photoUrls: ["https://example.com/a.jpg"], uploadedPhotoNames: [], verification: {},
};

describe("economic fit drives strategy fit and the decision", () => {
  it("never recommends visiting a fully documented rental that loses money", () => {
    const deal = { ...base, listPrice: 400000, monthlyRent: 1500, annualTaxes: 9000, annualInsurance: 2000, beds: 3, baths: 2 };
    const analysis = analyzeDeal(deal);
    expect(analysis.monthlyCashFlow).toBeLessThan(0);
    expect(analysis.economics.status).toBe("fail");
    expect(analysis.decision).toBe("Pass at this price");
    expect(analysis.primaryStrategy.recommendation).toBe("Weak fit");
    expect(analysis.keyRisks[0]).toMatch(/Loses money/);
  });

  it("recommends a visit when the same data quality backs a cash-flowing rental", () => {
    const deal = { ...base, listPrice: 120000, monthlyRent: 1700, annualTaxes: 2400, annualInsurance: 1100, beds: 3, baths: 2 };
    const analysis = analyzeDeal(deal);
    expect(analysis.economics.status).toBe("pass");
    expect(analysis.decision).toBe("Visit");
    expect(analysis.primaryStrategy.recommendation).toBe("Strong fit");
  });

  it("fails a flip whose after-repair value does not cover all-in cost", () => {
    const fit = economicFit({ ...base, strategyId: "fix_and_flip", listPrice: 250000, rehabBudget: 60000, arv: 280000, annualTaxes: 5000, annualInsurance: 1500 }, "fix_and_flip");
    expect(fit.status).toBe("fail");
  });

  it("passes a flip with a 15%+ margin that clears the 70% rule", () => {
    const fit = economicFit({ ...base, strategyId: "fix_and_flip", listPrice: 150000, rehabBudget: 40000, arv: 300000, annualTaxes: 4000, annualInsurance: 1500 }, "fix_and_flip");
    expect(fit.status).toBe("pass");
  });

  it("caps strategies BRIX cannot test yet below Strong fit", () => {
    const deal = { ...base, strategyId: "development" as const, listPrice: 300000, annualTaxes: 6000, annualInsurance: 1500 };
    const analysis = analyzeDeal(deal);
    expect(analysis.economics.status).toBe("unknown");
    expect(analysis.primaryStrategy.score).toBeLessThanOrEqual(74);
  });
});

describe("house hack accuracy", () => {
  it("uses the correct HUD floor limit for 3- and 4-unit properties", async () => {
    const { fhaFloorLimit } = await import("../core/dealIntelligence");
    expect(fhaFloorLimit(1)).toBe(541287);
    expect(fhaFloorLimit(2)).toBe(693050);
    expect(fhaFloorLimit(3)).toBe(837700);
    expect(fhaFloorLimit(4)).toBe(1041125);
  });

  it("does not count the owner's own unit as income when its rent is blank", async () => {
    const { analyzeHouseHack } = await import("../core/dealIntelligence");
    const { DEFAULT_ASSUMPTIONS } = await import("../core/investorMath");
    const base = { ...DEFAULT_ASSUMPTIONS, purchasePrice: 400000, monthlyRent: 4000, annualTaxes: 8000, annualInsurance: 2000, rehabBudget: 0, units: 4, ownerUnitRent: 0, vacancyPct: 0 };
    const hh = analyzeHouseHack(base)!;
    expect(hh.rentFromOtherUnits).toBeCloseTo(3000, 0);
    const single = analyzeHouseHack({ ...base, units: 1 })!;
    expect(single.rentFromOtherUnits).toBe(0);
  });
});
