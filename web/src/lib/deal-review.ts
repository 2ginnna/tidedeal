export const DEMO_TERMS = { ownerShareBps: 5_000, feeBps: 1_000, feeCap: "1000", minimum: "1" } as const;
export const REFUND_TERMS = "Mutual approval or charterer refund at expiry, including disputes. No payout once disputed or expired.";

export type Economics = {
  depositCap: bigint;
  feeCap: bigint;
  ownerMin: bigint;
  chartererMin: bigint;
  ownerShareBps: number;
  feeBps: number;
};

export type ContractTerms = Economics & {
  address: string;
  mint: string;
  owner: string;
  charterer: string;
  verifier: string;
  feeRecipient: string;
  deadline: string;
  decimals: number;
  termsHash: string;
};

export type Scenario = {
  id: string;
  baselineWaitHours: number;
  baselineFuelTons: number;
  modeledFuelTons: number;
  ownerBefore: number;
  chartererBefore: number;
};

export type OutcomeAmounts = { ownerBefore: bigint; chartererBefore: bigint; compensation: bigint; fee: bigint };

export const hex = (bytes: number[]) => bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");

export async function hashDocument(document: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(document))));
}

export function parseUnits(input: string, decimals: number, signed = false) {
  const text = input.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text) || text.length > 42) throw new Error("Enter a decimal amount without separators.");
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  if (negative && !signed) throw new Error("Enter a non-negative token amount.");
  if (fraction.length > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  const maximum = signed ? (1n << 63n) - (negative ? 0n : 1n) : (1n << 64n) - 1n;
  if (units > maximum) throw new Error("Amount exceeds Solana's integer limit.");
  return negative ? -units : units;
}

export function formatBaseUnits(value: bigint, decimals: number) {
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, "0");
  const split = digits.length - decimals;
  const whole = BigInt(digits.slice(0, split)).toLocaleString("en-US");
  const fraction = digits.slice(split).replace(/0+$/, "");
  return `${value < 0n ? "−" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function quoteSettlement(ownerBefore: bigint, chartererBefore: bigint, terms: Economics) {
  const shared = ownerBefore + chartererBefore;
  const uncappedFee = shared > 0n ? shared * BigInt(terms.feeBps) / 10_000n : 0n;
  const fee = uncappedFee > terms.feeCap ? terms.feeCap : uncappedFee;
  const ownerNet = (shared - fee) * BigInt(terms.ownerShareBps) / 10_000n;
  const chartererNet = shared - fee - ownerNet;
  const compensation = ownerNet - ownerBefore;
  const total = compensation + fee;
  const shortfall = total > terms.depositCap ? total - terms.depositCap : 0n;
  let issue: string | undefined;
  if (shared <= 0n) issue = "This scenario has no positive shared gain.";
  else if (ownerNet < terms.ownerMin || chartererNet < terms.chartererMin) issue = "This outcome is below a party's agreed minimum gain.";
  else if (compensation < 0n) issue = "This outcome would require the shipowner to pay the charterer.";
  return { ownerNet, chartererNet, compensation, fee, total, shortfall, issue };
}

export function demoEconomics(deposit: string, decimals: number): Economics {
  const feeCap = parseUnits(DEMO_TERMS.feeCap, decimals);
  const minimum = parseUnits(DEMO_TERMS.minimum, decimals);
  return { depositCap: parseUnits(deposit, decimals), feeCap, ownerMin: minimum, chartererMin: minimum,
    ownerShareBps: DEMO_TERMS.ownerShareBps, feeBps: DEMO_TERMS.feeBps };
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(text: string, message: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error(message); }
  if (!object(value)) throw new Error(message);
  return value;
}

function getScenario(value: unknown): Scenario {
  if (object(value)) {
    const { id, baselineWaitHours, baselineFuelTons, modeledFuelTons, ownerBefore, chartererBefore } = value;
    if (typeof id === "string" && id.trim() && typeof baselineWaitHours === "number" && Number.isFinite(baselineWaitHours) && baselineWaitHours >= 0 &&
        typeof baselineFuelTons === "number" && Number.isFinite(baselineFuelTons) && baselineFuelTons >= 0 &&
        typeof modeledFuelTons === "number" && Number.isFinite(modeledFuelTons) && modeledFuelTons >= 0 &&
        typeof ownerBefore === "number" && Number.isSafeInteger(ownerBefore) && typeof chartererBefore === "number" && Number.isSafeInteger(chartererBefore)) {
      return { id, baselineWaitHours, baselineFuelTons, modeledFuelTons, ownerBefore, chartererBefore };
    }
  }
  throw new Error("The agreed voyage scenario is missing or invalid.");
}

export async function reviewTerms(text: string, terms: ContractTerms): Promise<Scenario> {
  if (!text) throw new Error("Import the original terms file before signing.");
  if (hex(await hashDocument(text)) !== terms.termsHash) throw new Error("The terms file hash differs from the contract.");
  const doc = readJson(text, "Import a TideDeal terms JSON file.");
  if (doc.version !== 1 || doc.simulation !== "Fictional voyage" || doc.refunds !== REFUND_TERMS) {
    throw new Error("This terms file uses unsupported agreement rules.");
  }
  const expected = { contract: terms.address, mint: terms.mint, owner: terms.owner, charterer: terms.charterer,
    verifier: terms.verifier, feeRecipient: terms.feeRecipient, ownerShareBps: terms.ownerShareBps, feeBps: terms.feeBps };
  for (const [field, value] of Object.entries(expected)) {
    if (doc[field] !== value) throw new Error(`Terms field ${field} differs from the on-chain contract.`);
  }
  const deadline = typeof doc.deadline === "string" ? Date.parse(doc.deadline) / 1_000 : NaN;
  if (!Number.isSafeInteger(deadline) || String(deadline) !== terms.deadline) {
    throw new Error("The deadline differs from the on-chain contract.");
  }
  const amounts = { depositCap: terms.depositCap, feeCap: terms.feeCap, ownerMin: terms.ownerMin, chartererMin: terms.chartererMin };
  for (const [field, value] of Object.entries(amounts)) {
    const entry = doc[field] ?? ((field === "ownerMin" || field === "chartererMin") ? doc.minGainEach : undefined);
    if (typeof entry !== "string" || parseUnits(entry, terms.decimals) !== value) {
      throw new Error(`Terms field ${field} differs from the on-chain contract.`);
    }
  }
  if (doc.minGainEach !== undefined && (typeof doc.minGainEach !== "string" ||
      parseUnits(doc.minGainEach, terms.decimals) !== terms.ownerMin || parseUnits(doc.minGainEach, terms.decimals) !== terms.chartererMin)) {
    throw new Error("The shared minimum gain differs from the on-chain minimums.");
  }
  const scenario = getScenario(doc.scenario);
  parseUnits(String(scenario.ownerBefore), terms.decimals, true);
  parseUnits(String(scenario.chartererBefore), terms.decimals, true);
  return scenario;
}

export function buildReport(terms: ContractTerms, scenario: Scenario, amounts: OutcomeAmounts, summary: string) {
  return JSON.stringify({ version: 1, contract: terms.address, mint: terms.mint, termsSha256: terms.termsHash,
    scenario: getScenario(scenario), ownerBeforeBaseUnits: amounts.ownerBefore.toString(), chartererBeforeBaseUnits: amounts.chartererBefore.toString(),
    compensationBaseUnits: amounts.compensation.toString(), feeBaseUnits: amounts.fee.toString(), summary: summary.trim(),
  }, null, 2);
}

export async function reviewReport(text: string, terms: ContractTerms, scenario: Scenario, amounts: OutcomeAmounts, evidenceHash: string) {
  if (!text) throw new Error("Import the verifier's signed report before approving.");
  if (hex(await hashDocument(text)) !== evidenceHash) throw new Error("The report file hash differs from the signed outcome.");
  const report = readJson(text, "This report predates verifiable amounts. A structured report is required for a new approval.");
  if (report.version !== 1 || report.contract !== terms.address || report.mint !== terms.mint || report.termsSha256 !== terms.termsHash) {
    throw new Error("The report identifies a different contract, token mint, or agreement.");
  }
  if (JSON.stringify(getScenario(report.scenario)) !== JSON.stringify(getScenario(scenario))) {
    throw new Error("The report uses a different voyage scenario from the agreed terms.");
  }
  if (report.ownerBeforeBaseUnits !== amounts.ownerBefore.toString() || report.chartererBeforeBaseUnits !== amounts.chartererBefore.toString() ||
      report.compensationBaseUnits !== amounts.compensation.toString() || report.feeBaseUnits !== amounts.fee.toString()) {
    throw new Error("Report amounts differ from the on-chain outcome.");
  }
  if (typeof report.summary !== "string" || !report.summary.trim()) throw new Error("The verification report summary is missing.");
  return report.summary;
}
