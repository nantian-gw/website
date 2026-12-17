import assert from "node:assert/strict";
import test from "node:test";

import { CHART_DEFAULTS, collectChartDefaultsViolations } from "../scripts/check-chart-defaults.mjs";

test("documented chart defaults match the pinned chart defaults", () => {
  const issues = collectChartDefaultsViolations();
  assert.deepEqual(issues, []);
});

test("pinned chart defaults carry explicit values", () => {
  assert.equal(CHART_DEFAULTS.featureMode, "standard");
  assert.equal(CHART_DEFAULTS.installCRDs, true);
  assert.equal(CHART_DEFAULTS.channel, "standard");
  assert.match(CHART_DEFAULTS.imageTag, /^v\d+\.\d+\.\d+/);
});
