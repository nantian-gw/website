import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const docsRoot = fileURLToPath(new URL('src/content/docs/', root));
const snapshot = JSON.parse(
  readFileSync(fileURLToPath(new URL('test/metric-names.snapshot.json', root)), 'utf8'),
);

const allowed = new Set([
  ...snapshot.emitted,
  ...snapshot.recordingRules,
  ...(snapshot.externalAllowlist ?? []),
]);

// `nantian_core` is a Rust tracing target and `nantian_gateway`/`nantian_gw` are bare prefixes.
const NON_METRIC_TOKENS = new Set(['nantian_core', 'nantian_gateway', 'nantian_gw']);
const HISTOGRAM_SUFFIXES = ['_bucket', '_sum', '_count'];

function isKnownMetric(name) {
  if (allowed.has(name)) return true;
  return HISTOGRAM_SUFFIXES.some((suffix) => name.endsWith(suffix) && allowed.has(name.slice(0, -suffix.length)));
}

export function findUnknownMetricNames(content) {
  const unknown = [];
  for (const match of content.matchAll(/\bnantian_[a-z0-9_]+\b/g)) {
    const name = match[0];
    if (NON_METRIC_TOKENS.has(name) || name.endsWith('_')) continue;
    if (content.startsWith('::', match.index + name.length)) continue;
    if (!isKnownMetric(name)) unknown.push(name);
  }
  return unknown;
}

function listMdxFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      // `1.5/` directories are frozen versioned snapshots of older releases.
      if (entry === '1.5') continue;
      files.push(...listMdxFiles(full));
    } else if (entry.endsWith('.mdx')) {
      files.push(full);
    }
  }
  return files;
}

test('metric names snapshot is non-empty and unique', () => {
  assert.ok(snapshot.emitted.length > 0, 'metric snapshot has no emitted metrics');
  assert.equal(new Set(snapshot.emitted).size, snapshot.emitted.length, 'duplicate emitted metric names');
  assert.equal(new Set(allowed).size, allowed.size, 'duplicate allowlisted metric names');
});

test('documented nantian_* metric names exist in gateway/dataplane sources or allowlists', () => {
  const violations = [];
  for (const file of listMdxFiles(docsRoot)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((text, index) => {
      for (const name of findUnknownMetricNames(text)) {
        violations.push(`${relative(docsRoot, file)}:${index + 1}: ${name}`);
      }
    });
  }
  assert.deepEqual(violations, [], `unknown metric names documented:\n${violations.join('\n')}`);
});

test('findUnknownMetricNames flags nonexistent names and accepts aliases, histograms, and recording rules', () => {
  const sample = `
    nantian_gw_dataplane_traffic_request_events_total
    nantian_gateway_dataplane_traffic_request_latency_ms_bucket
    nantian_gateway_dataplane_container_cpu_throttle_ratio
    nantian_gateway_dataplane_runtime_supervisor_http_states
    nantian_gw_dataplane_traffic_status_9xx_total
    nantian_controlplane_translator_errors_total
    nantian_gw_controlplane_translator_duration_seconds
  `;
  assert.deepEqual(findUnknownMetricNames(sample), [
    'nantian_gateway_dataplane_runtime_supervisor_http_states',
    'nantian_gw_dataplane_traffic_status_9xx_total',
  ]);
});

test('English and Chinese operations metrics pages document canonical prefixes', () => {
  for (const relPath of ['operations/metrics.mdx', 'zh/operations/metrics.mdx']) {
    const content = readFileSync(join(docsRoot, relPath), 'utf8');
    for (const prefix of ['nantian_gw_dataplane_', 'nantian_gw_controlplane_']) {
      assert.ok(content.includes(prefix), `${relPath} does not document canonical prefix ${prefix}`);
    }
    assert.equal(content.includes('runtime_supervisor_http_states'), false, `${relPath} still documents stale metric`);
  }
});
