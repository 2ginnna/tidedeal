export const VOYAGE = {
  id: "TD-2026-001",
  vessel: "MV Pacific Meridian",
  origin: "Kaohsiung",
  destination: "Busan",
  departure: Date.UTC(2026, 11, 8, 6),
  distanceNm: 870,
  baselineSpeed: 14.5,
  safetyFloor: 11,
  baselineFuel: 66,
  fuelPrice: 600,
  addedCost: 2_000,
  demurragePerDay: 18_000,
  defaultWait: 12,
} as const;

export function analyzeVoyage(waitHours: number) {
  const baselineHours = VOYAGE.distanceNm / VOYAGE.baselineSpeed;
  const targetHours = baselineHours + waitHours;
  const speed = Math.max(VOYAGE.safetyFloor, VOYAGE.distanceNm / targetHours);
  const jitHours = VOYAGE.distanceNm / speed;
  const remainingWait = Math.max(0, targetHours - jitHours);
  // Daily fuel consumption scales with speed cubed in this fictional model.
  // Over the fixed route, longer travel time reduces the exponent to two.
  const jitFuel = Math.round(VOYAGE.baselineFuel * (speed / VOYAGE.baselineSpeed) ** 2);
  const fuelSaved = VOYAGE.baselineFuel - jitFuel;
  const baselineFuelCost = VOYAGE.baselineFuel * VOYAGE.fuelPrice;
  const jitFuelCost = jitFuel * VOYAGE.fuelPrice;
  const grossSavings = baselineFuelCost - jitFuelCost;
  const avoidedWait = waitHours - remainingWait;
  const demurrageTransfer = Math.round(avoidedWait * VOYAGE.demurragePerDay / 24);
  const baselineDemurrage = Math.round(waitHours * VOYAGE.demurragePerDay / 24);
  const remainingDemurrage = baselineDemurrage - demurrageTransfer;
  const addedCost = avoidedWait > 0 ? VOYAGE.addedCost : 0;
  const ownerBefore = grossSavings - demurrageTransfer - addedCost;
  const chartererBefore = demurrageTransfer;
  const sharedGain = ownerBefore + chartererBefore;
  const fee = Math.min(Math.max(0, Math.floor(sharedGain * 0.10)), 1_000);
  const ownerNet = Math.floor((sharedGain - fee) / 2);
  return { baselineHours, jitHours, targetHours, waitHours, remainingWait, avoidedWait, speed, jitFuel, fuelSaved,
    baselineFuelCost, jitFuelCost, grossSavings, baselineDemurrage, remainingDemurrage, demurrageTransfer,
    addedCost, ownerBefore, chartererBefore, sharedGain, fee, ownerNet,
    chartererNet: sharedGain - fee - ownerNet, compensation: ownerNet - ownerBefore };
}

export const usd = (amount: number) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
}).format(amount);
