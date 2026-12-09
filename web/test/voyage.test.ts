import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeVoyage, VOYAGE } from "../src/lib/voyage-model.ts";

test("default fictional voyage matches the documented settlement example", () => {
  const result = analyzeVoyage(12);
  assert.equal(result.avoidedWait, 12);
  assert.equal(result.fuelSaved, 20);
  assert.equal(result.grossSavings, 12_000);
  assert.deepEqual([result.baselineFuelCost, result.jitFuelCost], [39_600, 27_600]);
  assert.deepEqual([result.baselineDemurrage, result.remainingDemurrage, result.demurrageTransfer], [9_000, 0, 9_000]);
  assert.equal(result.sharedGain, 10_000);
  assert.deepEqual([result.ownerBefore, result.chartererBefore, result.ownerNet, result.chartererNet], [1_000, 9_000, 4_500, 4_500]);
  assert.deepEqual([result.compensation, result.fee], [3_500, 1_000]);
});

test("an available berth does not create fuel savings or costs", () => {
  const result = analyzeVoyage(0);
  assert.equal(result.fuelSaved, 0);
  assert.equal(result.baselineFuelCost, result.jitFuelCost);
  assert.equal(result.demurrageTransfer, 0);
  assert.equal(result.sharedGain, 0);
});

test("a late berth preserves the modeled minimum speed and leaves residual wait", () => {
  const result = analyzeVoyage(24);
  assert.equal(result.speed, VOYAGE.safetyFloor);
  assert.ok(result.remainingWait > 0);
  assert.ok(result.avoidedWait < 24);
  assert.ok(result.remainingDemurrage > 0);
  assert.equal(result.baselineDemurrage, result.remainingDemurrage + result.demurrageTransfer);
});
