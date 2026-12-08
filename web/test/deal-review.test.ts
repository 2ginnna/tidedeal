import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport, demoEconomics, formatBaseUnits, hashDocument, hex, parseUnits, quoteSettlement, REFUND_TERMS,
  reviewReport, reviewTerms, type ContractTerms, type OutcomeAmounts, type Scenario } from "../src/lib/deal-review.ts";
import { analyzeVoyage } from "../src/lib/voyage-model.ts";

const decimals = 6;
const tokens = (value: number) => parseUnits(String(value), decimals, true);
const scenario: Scenario = { id: "TD-2026-001", baselineWaitHours: 12, baselineFuelTons: 66, modeledFuelTons: 46,
  ownerBefore: 1_000, chartererBefore: 9_000 };
const terms: ContractTerms = { ...demoEconomics("5000", decimals), address: "voyage", owner: "owner", charterer: "charterer",
  verifier: "verifier", feeRecipient: "fee-wallet", mint: "mint", deadline: "1796810400", termsHash: "", decimals };
const termsFile = { version: 1, simulation: "Fictional voyage", contract: terms.address, owner: terms.owner, charterer: terms.charterer,
  verifier: terms.verifier, feeRecipient: terms.feeRecipient, mint: terms.mint, deadline: new Date(Number(terms.deadline) * 1_000).toISOString(),
  ownerShareBps: terms.ownerShareBps, feeBps: terms.feeBps, feeCap: "1000", depositCap: "5000", minGainEach: "1", refunds: REFUND_TERMS, scenario };
const amounts: OutcomeAmounts = { ownerBefore: tokens(1_000), chartererBefore: tokens(9_000), compensation: tokens(3_500), fee: tokens(1_000) };
const digest = async (text: string) => hex(await hashDocument(text));

test("terms verification accepts a previously saved minimum shared by both parties", async () => {
  const file = JSON.stringify(termsFile);
  assert.deepEqual(await reviewTerms(file, { ...terms, termsHash: await digest(file) }), scenario);
});

test("terms verification checks wallet, payout, deadline and mint fields even when the file digest matches", async () => {
  for (const [field, changed] of Object.entries({ feeRecipient: "another-wallet", feeBps: 1_500,
    ownerMin: "0", chartererMin: "0", depositCap: "4999", feeCap: "999", mint: "another-mint", contract: "another-voyage" })) {
    const file = JSON.stringify({ ...termsFile, [field]: changed });
    await assert.rejects(reviewTerms(file, { ...terms, termsHash: await digest(file) }), new RegExp(field));
  }
  const invalidDeadline = JSON.stringify({ ...termsFile, deadline: "2000-01-01T00:00:00Z" });
  await assert.rejects(reviewTerms(invalidDeadline, { ...terms, termsHash: await digest(invalidDeadline) }), /deadline/);
});

test("report digest changes when actual outcome amounts change", async () => {
  const report = buildReport(terms, scenario, amounts, "Verified fictional voyage");
  const updated = buildReport(terms, scenario, { ...amounts, fee: tokens(950) }, "Verified fictional voyage");
  assert.notEqual(await digest(report), await digest(updated));
  assert.equal(await reviewReport(report, terms, scenario, amounts, await digest(report)), "Verified fictional voyage");
  await assert.rejects(reviewReport(report, terms, scenario, { ...amounts, fee: tokens(950) }, await digest(report)), /amounts differ/);
});

test("outcome approval rejects a valid hash for a report using another scenario or terms", async () => {
  const report = buildReport(terms, { ...scenario, baselineWaitHours: 16 }, amounts, "Different scenario");
  await assert.rejects(reviewReport(report, terms, scenario, amounts, await digest(report)), /different voyage scenario/);
  const differentTerms = buildReport({ ...terms, termsHash: "other-agreement" }, scenario, amounts, "Different terms");
  await assert.rejects(reviewReport(differentTerms, terms, scenario, amounts, await digest(differentTerms)), /different contract, token mint, or agreement/);
  const oldReport = "Unstructured verification summary";
  await assert.rejects(reviewReport(oldReport, terms, scenario, amounts, await digest(oldReport)), /predates verifiable amounts/);
});

test("16-hour scenario needs 6,000 tokens and exposes a 1,000 token shortfall before draft creation", () => {
  const projection = analyzeVoyage(16);
  const quote = quoteSettlement(tokens(projection.ownerBefore), tokens(projection.chartererBefore), terms);
  assert.equal(quote.total, tokens(6_000));
  assert.equal(quote.shortfall, tokens(1_000));
  assert.equal(quoteSettlement(tokens(projection.ownerBefore), tokens(projection.chartererBefore),
    demoEconomics("6000", decimals)).shortfall, 0n);
});

test("quote rejects no shared gain and preserves base-unit rounding at SPL precision", () => {
  assert.match(quoteSettlement(0n, 0n, terms).issue ?? "", /no positive shared gain/);
  const quote = quoteSettlement(10_000_008n, 90_000_001n, { ...terms, ownerMin: 0n, chartererMin: 0n });
  assert.equal(quote.fee, 10_000_000n);
  assert.equal(quote.ownerNet, 45_000_004n);
  assert.equal(formatBaseUnits(quote.compensation, decimals), "34.999996");
  assert.equal(formatBaseUnits(parseUnits("0", 0), 0), "0");
});
