import assert from "node:assert/strict";
import test from "node:test";

import {
  CHART_DEFAULTS,
  collectChartDefaultsViolations,
  extractChartDefaults,
  findPlatformSnippet,
  main,
} from "../scripts/check-chart-defaults.mjs";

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

test("extractChartDefaults handles comments, blank lines, and quoted tags", () => {
  const values = `# Chart defaults
featureMode: "standard"

gatewayAPI:
  # comment before installCRDs
  installCRDs: true
  channel: "standard"

controlplane:
  image:
    repository: "nantian-gw/nantian-controlplane"
    # comment before tag
    tag: "v2026.08.0-alpha.1"

dataplane:
  image:

    # blank line above
    tag: 'v2026.08.0-alpha.1'

dashboard:
  image:
    # tag: "commented-out"
    tag: v2026.08.0-alpha.1
`;

  assert.deepEqual(extractChartDefaults(values), {
    featureMode: "standard",
    installCRDs: true,
    channel: "standard",
    imageTag: "v2026.08.0-alpha.1",
    componentTags: {
      controlplane: "v2026.08.0-alpha.1",
      dataplane: "v2026.08.0-alpha.1",
      dashboard: "v2026.08.0-alpha.1",
    },
  });
});

test("collectChartDefaultsViolations reports missing and drifted component tags", () => {
  const defaults = extractChartDefaults(`featureMode: standard
gatewayAPI:
  installCRDs: true
  channel: standard
controlplane:
  image:
    tag: "v2026.08.0-alpha.1"
dataplane:
  image:
    repository: "nantian-gw/dataplane"
dashboard:
  image:
    tag: "latest"
`);

  assert.deepEqual(defaults.componentTags, {
    controlplane: "v2026.08.0-alpha.1",
    dashboard: "latest",
  });

  const issues = collectChartDefaultsViolations(defaults);
  assert.ok(issues.includes("dataplane.image.tag missing from chart values"));
  assert.ok(issues.some((issue) => issue.includes("dashboard.image.tag mismatch: values=latest")));
});

test("collectChartDefaultsViolations reports a drifted chart image tag", () => {
  const drifted = {
    ...CHART_DEFAULTS,
    imageTag: "latest",
    componentTags: {
      controlplane: "latest",
      dataplane: CHART_DEFAULTS.imageTag,
      dashboard: CHART_DEFAULTS.imageTag,
    },
  };

  const issues = collectChartDefaultsViolations(drifted);
  assert.ok(issues.some((issue) => issue.includes("controlplane.image.tag mismatch: values=latest")));
  assert.ok(issues.some((issue) => issue.includes("chart image tag mismatch: values=latest")));
});

test("findPlatformSnippet handles reordered keys, comments, and varied indentation", () => {
  const text = `\`\`\`yaml
rbac:
  create: true

gatewayAPI:
    # channel listed before installCRDs
    channel: "standard"
    installCRDs: 'true'
\`\`\`
`;

  assert.deepEqual(findPlatformSnippet(text), {
    channel: "standard",
    installCRDs: "true",
  });
});

test("--values without a path fails with a usage error", () => {
  const previousExitCode = process.exitCode;
  const previousError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.join(" "));
  try {
    process.exitCode = undefined;
    main(["--values"]);
    assert.equal(process.exitCode, 1);
    assert.match(errors.join("\n"), /--values requires a path/);
  } finally {
    console.error = previousError;
    process.exitCode = previousExitCode;
  }
});
