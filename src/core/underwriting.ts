import { FORMULA_REGISTRY_VERSION, executeFormula, formulaInput } from "./formulaRegistry";
import { analyzeBrrrr, analyzeFlip, analyzeRental, inputsFromDeal, rentalVerdict } from "./investorMath";
import { getStrategy, strategyCatalog } from "./strategyCatalog";
import type { DealAnalysis, DealFacts, EconomicFit, StrategyScore, StrategyInsight } from "./types";

const REQUIRED_CORE: Array<keyof DealFacts> = ["address", "listPrice", "annualTaxes", "annualInsurance"];

export function analyzeDeal(deal: DealFacts): DealAnalysis {
  const scores = strategyCatalog.map((strategy) => scoreStrategy(deal, strategy.id));
  const primary = scores.find((score) => score.strategyId === deal.strategyId) ?? scores[0];
  const ranked = [...scores].sort((a, b) => b.score - a.score);
  const missing = missingFields(deal);
  const readiness = clamp(100 - missing.length * 12 - (deal.photoUrls.length + deal.uploadedPhotoNames.length === 0 ? 8 : 0));
  const confidence = clamp(Math.round((primary.confidence + readiness) / 2));
  const affordability = calculateAffordability(deal);
  const financials = calculateFinancials(deal);
  const economics = primary.economics;
  // Data readiness alone never earns a "Visit": the primary strategy's numbers must not fail,
  // and strategies whose economics BRIX can test must actually pass that test.
  const testable = economics.status !== "unknown" || ECONOMICS_REQUIRED.has(getStrategy(primary.strategyId)?.category ?? "");
  const decision: DealAnalysis["decision"] =
    economics.status === "fail" ? "Pass at this price"
    : confidence >= 78 && readiness >= 74 && (economics.status === "pass" || !testable) ? "Visit"
    : confidence >= 55 ? "Research first"
    : "Do not visit yet";

  return {
    decision,
    economics,
    confidence,
    readiness,
    affordability,
    ...financials,
    monthlyPayment: estimateMonthlyPayment(deal),
    estimatedCashNeeded: estimateCashNeeded(deal),
    primaryStrategy: primary,
    strategyScores: ranked,
    strategyInsight: strategyInsight(deal, primary, ranked),
    nextActions: nextActions(deal, missing),
    evidence: evidence(deal),
    missing,
    keyRisks: keyRisks(primary, missing),
    alternativeStrategies: scores.filter((score) => score.strategyId !== primary.strategyId).slice(0, 3).map((score) => `${score.name}: ${score.recommendation} (${score.score}/100)`),
    bullCase: bullCase(deal, primary),
    bearCase: bearCase(deal, primary, missing),
    whatMustBeTrue: whatMustBeTrue(deal, primary),
    failureScenarios: failureScenarios(primary),
  };
}

function calculateFinancials(deal: DealFacts) {
  if (!deal.listPrice) return {};
  // The operating statement (vacancy, management, maintenance and CapEx reserves) comes from the
  // shared investor engine; the headline ratios are executed through the formula registry so every
  // surface reconciles to the same versioned definitions.
  const inputs = inputsFromDeal(deal);
  const rental = analyzeRental(inputs);
  if (!deal.monthlyRent) {
    return { monthlyDebtService: Math.round(rental.monthlyPrincipalAndInterest) };
  }
  const annualNOI = formulaNumber("net_operating_income", "net-operating-income", {
    effective_gross_income: formulaInput(rental.operating.effectiveGrossIncome, "currency", "annual"),
    total_operating_expenses: formulaInput(rental.operating.totalOperatingExpenses, "currency", "annual"),
  }) ?? rental.operating.netOperatingIncome;
  const annualDebtService = rental.annualDebtService;
  const annualCashFlow = annualNOI - annualDebtService;
  return {
    monthlyNOI: Math.round(annualNOI / 12),
    monthlyDebtService: Math.round(rental.monthlyPrincipalAndInterest),
    monthlyCashFlow: Math.round(annualCashFlow / 12),
    dscr: annualDebtService > 0 ? formulaNumber("debt_service_coverage_ratio", "debt-service-coverage-ratio", {
      net_operating_income: formulaInput(annualNOI, "currency", "annual"),
      annual_debt_service: formulaInput(annualDebtService, "currency", "annual"),
    }) : undefined,
    capRate: formulaNumber("capitalization_rate", "capitalization-rate", {
      net_operating_income: formulaInput(annualNOI, "currency", "annual"),
      value_basis: formulaInput(inputs.purchasePrice, "currency", "one_time"),
    }),
    cashOnCash: rental.totalCashInvested > 0 ? formulaNumber("cash_on_cash_return", "cash-on-cash-return", {
      pre_tax_cash_flow: formulaInput(annualCashFlow, "currency", "annual"),
      total_cash_invested: formulaInput(rental.totalCashInvested, "currency", "one_time"),
    }) : undefined,
  };
}

export function scoreStrategy(deal: DealFacts, strategyId: string): StrategyScore {
  const strategy = getStrategy(strategyId) ?? strategyCatalog[0];
  const missing = missingFields(deal);
  const why: string[] = [];
  const risks: string[] = [];
  let score = 50;

  if (deal.address) {
    score += 8;
    why.push("Property has an identifiable address.");
  }
  if (deal.listPrice) {
    score += 10;
    why.push("Purchase price is available for underwriting.");
  }
  if (deal.annualTaxes) {
    score += 6;
    why.push("Tax information is available.");
  }
  if (deal.photoUrls.length || deal.uploadedPhotoNames.length) {
    score += 8;
    why.push("Photos are available for condition review.");
  }

  if (strategy.category === "live_in") {
    if ((deal.beds ?? 0) >= 3) score += 6;
    if ((deal.baths ?? 0) >= 2) score += 6;
    if (/ranch|basement|garage/i.test(deal.sourceText ?? deal.notes.join(" "))) score += 4;
    if (!deal.hoaMonthly) risks.push("HOA cost and restrictions need confirmation when applicable.");
  }

  if (strategy.category === "rental") {
    if (deal.monthlyRent) score += 14;
    else risks.push("Rent support is missing.");
    if (deal.annualInsurance) score += 5;
    else risks.push("Annual insurance quote is missing.");
  }

  if (strategy.category === "renovation") {
    if (deal.rehabBudget) score += 12;
    else risks.push("Renovation scope and budget are missing.");
    if (deal.arv) score += 10;
    else risks.push("After repair value support is missing.");
  }

  if (strategy.category === "financing" && !deal.downPayment) {
    risks.push("Capital stack and financing terms are incomplete.");
  }

  if (missing.length > 0) score -= missing.length * 4;
  const confidence = clamp(score - risks.length * 5);

  // Economic fit from the shared deterministic engine. Data completeness can make a deal
  // *analyzable*; only the numbers can make it a *fit*.
  const economics = economicFit(deal, strategy.id);
  if (economics.status === "pass") {
    score += 10;
    why.unshift(economics.headline);
  } else if (economics.status === "marginal") {
    score = Math.min(score, 70);
    risks.unshift(economics.headline);
  } else if (economics.status === "fail") {
    score = Math.min(score, 35);
    risks.unshift(economics.headline);
  } else {
    // Unproven economics can be at most a "Possible fit".
    score = Math.min(score, 74);
  }

  const finalScore = clamp(score);
  const recommendation = finalScore >= 78 ? "Strong fit" : finalScore >= 62 ? "Possible fit" : finalScore >= 45 ? "Needs verification" : "Weak fit";

  return {
    strategyId: strategy.id,
    name: strategy.name,
    score: finalScore,
    confidence,
    recommendation,
    why: why.length ? why : ["Needs more source-backed facts before BRIX can explain fit."],
    risks,
    missing,
    economics,
  };
}

/** Strategy categories whose economics BRIX can test today; they need passing numbers to earn "Visit". */
const ECONOMICS_REQUIRED = new Set(["rental", "renovation"]);
const RENTAL_STRATEGIES = new Set(["buy_and_hold", "long_term_rental"]);
/** Furnished / nightly strategies need nightly rate, occupancy, furnishing and platform fees; BRIX doesn't model them yet. */
const FURNISHED_STRATEGIES = new Set(["mid_term_rental", "short_term_rental", "hybrid_rental"]);
const FLIP_STRATEGIES = new Set(["fix_and_flip", "value_add"]);
const BRRRR_STRATEGIES = new Set(["brrrr", "hybrid_brrrr"]);

const money = (value: number) => formatCurrency(Math.round(value));

/** Deterministic pass / marginal / fail read for one strategy, using the investor engine and the user's targets. */
export function economicFit(deal: DealFacts, strategyId: string): EconomicFit {
  if (!deal.listPrice) return { status: "unknown", headline: "Add a purchase price to test the numbers." };
  const inputs = inputsFromDeal(deal);

  if (RENTAL_STRATEGIES.has(strategyId)) {
    if (!deal.monthlyRent) return { status: "unknown", headline: "Add rent support to test rental cash flow." };
    const rental = analyzeRental(inputs);
    const verdict = rentalVerdict(inputs, rental);
    const cf = `${money(rental.monthlyCashFlow)}/mo cash flow`;
    const dscr = rental.dscr === null ? "no loan" : `DSCR ${rental.dscr.toFixed(2)}`;
    if (verdict.tone === "strong") return { status: "pass", headline: `Meets your rental targets: ${cf}, ${dscr}.` };
    if (verdict.tone === "workable") return { status: "marginal", headline: `Cash flows but misses some targets: ${cf}, ${dscr}.` };
    return { status: "fail", headline: `Loses money at this price: ${cf}, ${dscr}.` };
  }

  if (FURNISHED_STRATEGIES.has(strategyId)) {
    return { status: "unknown", headline: "BRIX doesn't model furnished or nightly rentals yet (nightly rate, occupancy, furnishing, cleaning and platform fees). Don't rely on long-term rent math for this strategy." };
  }

  if (FLIP_STRATEGIES.has(strategyId)) {
    if (!deal.arv) return { status: "unknown", headline: "Add an after-repair value to test flip profit." };
    const flip = analyzeFlip(inputs);
    if (!flip) return { status: "unknown", headline: "Add an after-repair value to test flip profit." };
    const margin = `${(flip.profitMargin * 100).toFixed(1)}% margin`;
    if (flip.netProfit <= 0) return { status: "fail", headline: `Flip loses ${money(-flip.netProfit)} after all costs (${margin}).` };
    if (flip.profitMargin >= 0.15 && flip.passesSeventyPercentRule) {
      return { status: "pass", headline: `Flip nets ${money(flip.netProfit)} (${margin}) and passes the 70% rule.` };
    }
    return { status: "marginal", headline: `Thin flip: ${money(flip.netProfit)} profit (${margin}); 70% rule max offer ${money(flip.maxAllowableOffer70)}.` };
  }

  if (BRRRR_STRATEGIES.has(strategyId)) {
    if (!deal.arv || !deal.monthlyRent) return { status: "unknown", headline: "Add after-repair value and rent to test the BRRRR refinance." };
    const brrrr = analyzeBrrrr(inputs);
    if (!brrrr) return { status: "unknown", headline: "Add an after-repair value to test the BRRRR refinance." };
    const left = brrrr.allCashRecovered ? "all cash recovered" : `${money(brrrr.cashLeftInDeal)} left in`;
    const cf = `${money(brrrr.monthlyCashFlow)}/mo after refi`;
    if (brrrr.monthlyCashFlow < 0 || (brrrr.dscr !== null && brrrr.dscr < 1)) {
      return { status: "fail", headline: `Refinance doesn't carry: ${cf}, ${left}.` };
    }
    const cocOk = brrrr.allCashRecovered || (brrrr.cashOnCash ?? 0) >= inputs.targetCashOnCashPct / 100;
    const dscrOk = brrrr.dscr === null || brrrr.dscr >= inputs.targetDscr;
    if (cocOk && dscrOk) return { status: "pass", headline: `BRRRR works: ${cf}, ${left}.` };
    return { status: "marginal", headline: `BRRRR is tight: ${cf}, ${left}.` };
  }

  return { status: "unknown", headline: "BRIX doesn't test this strategy's economics yet; verify them with your own numbers." };
}

export function missingFields(deal: DealFacts) {
  const labels: string[] = [];
  for (const field of REQUIRED_CORE) {
    if (!deal[field]) labels.push(label(field));
  }
  const strategy = getStrategy(deal.strategyId);
  if (strategy?.category === "rental" && !deal.monthlyRent) labels.push("Monthly rent support");
  if (strategy?.category === "rental" && !deal.annualInsurance) labels.push("Annual insurance");
  if (strategy?.category === "renovation" && !deal.rehabBudget) labels.push("Rehab budget");
  if (strategy?.category === "renovation" && !deal.arv) labels.push("After repair value");
  return [...new Set(labels)];
}

function nextActions(deal: DealFacts, missing: string[]) {
  const actions = missing.slice(0, 4).map((item) => `Add or verify ${item.toLowerCase()}.`);
  if (!deal.photoUrls.length && !deal.uploadedPhotoNames.length) actions.push("Add listing or field photos for condition review.");
  if (!deal.county) actions.push("Confirm county and tax source.");
  return actions.length ? actions : ["Compare strategy scores and decide whether to visit, pass, or pursue."];
}

function evidence(deal: DealFacts) {
  const items = [];
  if (deal.sourceUrl) items.push("Listing URL saved.");
  if (deal.listPrice) items.push(`Price captured: ${formatCurrency(deal.listPrice)}.`);
  if (deal.annualTaxes) items.push(`Annual taxes captured: ${formatCurrency(deal.annualTaxes)}.`);
  if (deal.beds || deal.baths) items.push(`Beds/baths captured: ${deal.beds ?? "?"}/${deal.baths ?? "?"}.`);
  return items.length ? items : ["No source-backed facts have been captured yet."];
}

function keyRisks(primary: StrategyScore, missing: string[]) {
  return [...new Set([...primary.risks, ...missing.map((item) => `${item} is not verified.`)])].slice(0, 8);
}

function bullCase(deal: DealFacts, primary: StrategyScore) {
  const strategy = getStrategy(primary.strategyId);
  return [
    primary.why[0] ?? "The property may fit the selected strategy if the missing facts verify.",
    strategy?.successCriteria[0] ? `Success path: ${strategy.successCriteria[0]}.` : "The selected strategy can work if core assumptions verify.",
    deal.listPrice ? `Pricing can be evaluated from the captured purchase price of ${formatCurrency(deal.listPrice)}.` : "Pricing upside cannot be confirmed until the purchase price is verified.",
  ];
}

function bearCase(deal: DealFacts, primary: StrategyScore, missing: string[]) {
  const strategy = getStrategy(primary.strategyId);
  return [
    ...(primary.economics.status === "fail" || primary.economics.status === "marginal" ? [primary.economics.headline] : []),
    missing.length ? `Decision quality is limited by missing data: ${missing.slice(0, 3).join(", ")}.` : "Remaining risk depends on source quality and inspection findings.",
    strategy?.failureScenarios[0] ? `Failure path: ${strategy.failureScenarios[0]}.` : "The strategy can fail if assumptions are too optimistic.",
    !deal.annualInsurance ? "Insurance is not verified, so carrying cost may be understated." : "Insurance is available but should still be verified against the final use.",
  ];
}

function whatMustBeTrue(deal: DealFacts, primary: StrategyScore) {
  const strategy = getStrategy(primary.strategyId);
  return [
    ...(strategy?.assumptions.slice(0, 3) ?? []),
    deal.annualTaxes ? "Annual taxes remain close to the captured amount." : "Annual taxes must be verified from an official or county source.",
    deal.annualInsurance ? "Insurance is obtainable at the entered annual premium." : "An insurance quote must confirm insurability and annual premium.",
  ].slice(0, 6);
}

function failureScenarios(primary: StrategyScore) {
  const strategy = getStrategy(primary.strategyId);
  return strategy?.failureScenarios.slice(0, 6) ?? ["Required data fails verification.", "Costs exceed the user's risk tolerance."];
}

function strategyInsight(deal: DealFacts, selected: StrategyScore, ranked: StrategyScore[]): StrategyInsight {
  const best = ranked[0] ?? selected;
  const selectedRule = getStrategy(selected.strategyId);
  const bestRule = getStrategy(best.strategyId);
  const gap = Math.max(0, best.score - selected.score);
  const isSelectedBest = best.strategyId === selected.strategyId || gap <= 3;
  const headline = isSelectedBest
    ? `${selected.name} is currently the strongest fit.`
    : `${best.name} may fit better than ${selected.name}.`;
  const explanation = isSelectedBest
    ? "The selected strategy ranks at or near the top based on the facts currently captured."
    : `BRIX ranks ${best.name} ${gap} points higher because the property appears to match more of that strategy's current success signals. Treat this as a prompt to verify, not a recommendation to switch blindly.`;
  const tradeoffs = [
    ...(selectedRule ? [`Selected strategy: ${selectedRule.plainEnglish}`] : []),
    ...(bestRule && best.strategyId !== selected.strategyId ? [`Alternative strategy: ${bestRule.plainEnglish}`] : []),
    selected.risks[0] ? `${selected.name} risk: ${selected.risks[0]}` : `${selected.name} needs source-backed inputs before confidence increases.`,
    best.risks[0] ? `${best.name} risk: ${best.risks[0]}` : `${best.name} has fewer visible gaps from the current data.`,
  ].slice(0, 5);
  const verification = [
    ...(bestRule?.verification.slice(0, 4) ?? []),
    ...(deal.photoUrls.length || deal.uploadedPhotoNames.length ? [] : ["Listing or field photos"]),
    ...(deal.county ? [] : ["County and tax source"]),
  ];

  return {
    selected,
    best,
    isSelectedBest,
    scoreGap: gap,
    headline,
    explanation,
    tradeoffs: [...new Set(tradeoffs)].slice(0, 6),
    verification: [...new Set(verification)].slice(0, 6),
  };
}

function estimateMonthlyPayment(deal: DealFacts) {
  const principalAndInterest = estimateMonthlyPrincipalAndInterest(deal);
  if (principalAndInterest === undefined) return undefined;
  return Math.round(principalAndInterest + (deal.annualTaxes ?? 0) / 12 + (deal.annualInsurance ?? 0) / 12 + (deal.hoaMonthly ?? 0));
}

function estimateMonthlyPrincipalAndInterest(deal: DealFacts) {
  if (!deal.listPrice) return undefined;
  return Math.round(analyzeRental(inputsFromDeal(deal)).monthlyPrincipalAndInterest);
}

function estimateCashNeeded(deal: DealFacts) {
  if (!deal.listPrice) return undefined;
  return Math.round(analyzeRental(inputsFromDeal(deal)).totalCashInvested);
}

function calculateAffordability(deal: DealFacts) {
  if (!deal.listPrice) return 0;
  const cash = estimateCashNeeded(deal) ?? 0;
  const inputs = inputsFromDeal(deal);
  const down = inputs.cashPurchase ? deal.listPrice : deal.listPrice * (inputs.downPaymentPct / 100);
  return clamp(Math.round(100 - Math.max(0, cash - down) / Math.max(deal.listPrice, 1) * 100));
}

function label(field: string) {
  if (field === "listPrice") return "Purchase price";
  if (field === "annualTaxes") return "Annual taxes";
  if (field === "annualInsurance") return "Annual insurance";
  return field.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
}

function clamp(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function formulaNumber(formulaId: string, calculationId: string, inputs: Parameters<typeof executeFormula>[0]["inputs"]) {
  const result = executeFormula({
    formulaId,
    formulaVersion: "latest",
    registryVersion: FORMULA_REGISTRY_VERSION,
    calculationId,
    workspaceId: "local-preview",
    inputs,
    requestedAt: "2026-07-29T00:00:00.000Z",
  });
  return result.status === "calculated" ? result.displayResult : undefined;
}

export function formatCurrency(value?: number) {
  if (value === undefined) return "Missing";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}
