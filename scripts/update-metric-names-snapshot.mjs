import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const SNAPSHOT_PATH = join(REPO_ROOT, "test", "metric-names.snapshot.json");

const GATEWAY_DIR = process.env.GATEWAY_DIR ?? join(REPO_ROOT, "..", "gateway");
const DATAPLANE_DIR = process.env.DATAPLANE_DIR ?? join(REPO_ROOT, "..", "dataplane");

const METRIC_TOKEN = /nantian_(?:gateway|gw|controlplane)_[a-z0-9_]+/g;
const HISTOGRAM_SUFFIXES = ["_bucket", "_sum", "_count"];
const BARE_PREFIXES = new Set([
  "nantian_gateway",
  "nantian_gw",
  "nantian_controlplane",
  "nantian_gateway_controlplane",
  "nantian_gateway_dataplane",
  "nantian_gateway_snapshot",
  "nantian_gw_controlplane",
  "nantian_gw_controlplane_snapshot",
  "nantian_gw_dataplane",
]);

function listSourceFiles(dir, extension) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "tests" || entry === "testdata") continue;
      files.push(...listSourceFiles(full, extension));
    } else if (
      entry.endsWith(extension) &&
      !entry.endsWith("_test.go") &&
      !entry.endsWith("_test.rs")
    ) {
      files.push(full);
    }
  }
  return files;
}

function collectNames(dir, extension, names) {
  for (const file of listSourceFiles(dir, extension)) {
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(METRIC_TOKEN)) {
      const name = match[0].replace(/_+$/, "");
      if (!BARE_PREFIXES.has(name)) names.add(name);
    }
  }
}

// Mirrors canonicalMetricAliasName in gateway/internal/observability/metrics.go and the
// dataplane canonical aliases.
function addAliases(names) {
  const aliases = new Set();
  for (const name of names) {
    if (name.startsWith("nantian_gateway_controlplane_")) {
      aliases.add(`nantian_gw_controlplane_${name.slice("nantian_gateway_controlplane_".length)}`);
    } else if (name.startsWith("nantian_gateway_snapshot_")) {
      aliases.add(`nantian_gw_controlplane_snapshot_${name.slice("nantian_gateway_snapshot_".length)}`);
    } else if (name === "nantian_gateway_build_info") {
      aliases.add("nantian_gw_controlplane_build_info");
    } else if (name.startsWith("nantian_controlplane_")) {
      aliases.add(`nantian_gw_controlplane_${name.slice("nantian_controlplane_".length)}`);
    } else if (name.startsWith("nantian_gateway_dataplane_")) {
      aliases.add(`nantian_gw_dataplane_${name.slice("nantian_gateway_dataplane_".length)}`);
    }
  }
  for (const alias of aliases) names.add(alias);
}

function dropHistogramSuffixes(names) {
  for (const suffix of HISTOGRAM_SUFFIXES) {
    for (const name of [...names]) {
      if (name.endsWith(suffix) && names.has(name.slice(0, -suffix.length))) {
        names.delete(name);
      }
    }
  }
}

if (!existsSync(join(GATEWAY_DIR, "internal")) || !existsSync(join(DATAPLANE_DIR, "crates"))) {
  console.error(
    `Expected gateway and dataplane checkouts.\n` +
      `Set GATEWAY_DIR (got ${GATEWAY_DIR}) and DATAPLANE_DIR (got ${DATAPLANE_DIR}).`,
  );
  process.exit(1);
}

const existing = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
const emitted = new Set();
collectNames(join(GATEWAY_DIR, "internal"), ".go", emitted);
collectNames(join(DATAPLANE_DIR, "crates"), ".rs", emitted);
addAliases(emitted);
dropHistogramSuffixes(emitted);
for (const prefix of BARE_PREFIXES) emitted.delete(prefix);

const snapshot = {
  source: existing.source ?? ["gateway/internal", "dataplane/crates"],
  emitted: [...emitted].sort(),
  recordingRules: existing.recordingRules ?? [],
  externalAllowlist: existing.externalAllowlist ?? [],
};

writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`Updated ${SNAPSHOT_PATH} with ${snapshot.emitted.length} emitted metric names.`);
