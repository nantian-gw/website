import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const snapshotPath = fileURLToPath(new URL('test/admin-api-surface.snapshot.json', root));

const DOCS = {
  'architecture EN': 'src/content/docs/architecture/admin-api.mdx',
  'architecture ZH': 'src/content/docs/zh/architecture/admin-api.mdx',
  'api-reference EN': 'src/content/docs/api-reference/admin-api.mdx',
  'api-reference ZH': 'src/content/docs/zh/api-reference/admin-api.mdx',
};

const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
const contractRoutes = new Map(
  snapshot.endpoints.map((ep) => [`${ep.method} ${ep.path}`, ep]),
);

function readDoc(relPath) {
  return readFileSync(fileURLToPath(new URL(relPath, root)), 'utf8');
}

// Extracts endpoint table rows: | `METHOD` | `/path` | `auth` | [permission |] description |
function extractEndpoints(content) {
  const rows = new Map();
  const rowPattern = /\|\s*`(GET|POST|PUT|DELETE)`\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|([^\n]*)/g;

  for (const match of content.matchAll(rowPattern)) {
    const [, method, path, auth, rest] = match;
    const key = `${method} ${path}`;
    const permissionMatch = rest.match(/^\s*(?:`([^`]+)`|—)\s*\|/);
    rows.set(key, {
      method,
      path,
      auth,
      permission: permissionMatch ? (permissionMatch[1] ?? '—') : null,
    });
  }

  return rows;
}

test('admin API contract snapshot is non-empty and unique', () => {
  assert.ok(snapshot.endpoints.length > 0, 'contract snapshot has no endpoints');
  assert.equal(contractRoutes.size, snapshot.endpoints.length, 'contract snapshot contains duplicate routes');
});

test('admin API docs match the gateway route contract', () => {
  for (const [label, relPath] of Object.entries(DOCS)) {
    const documented = extractEndpoints(readDoc(relPath));
    const documentedRoutes = [...documented.keys()].sort();
    const expectedRoutes = [...contractRoutes.keys()].sort();

    assert.deepEqual(
      documentedRoutes,
      expectedRoutes,
      `${label} endpoint list differs from admin-api-surface snapshot`,
    );

    for (const [key, entry] of documented) {
      const contract = contractRoutes.get(key);
      assert.equal(
        entry.auth,
        contract.auth,
        `${label} documents auth level ${entry.auth} for ${key}, contract says ${contract.auth}`,
      );
    }
  }
});

test('architecture docs document permissions consistent with the contract', () => {
  for (const label of ['architecture EN', 'architecture ZH']) {
    const documented = extractEndpoints(readDoc(DOCS[label]));

    for (const [key, entry] of documented) {
      const expected = contractRoutes.get(key).permission ?? '—';
      assert.equal(entry.permission, expected, `${label} permission mismatch for ${key}`);
    }
  }
});

test('removed admin API endpoints are not documented in architecture pages', () => {
  const staleHeadingPattern = /^#### `(GET|POST|PUT|DELETE) \/v1\/(queries|dataplane|metrics|chat)`/m;
  const removedRoutes = [
    'GET /v1/queries',
    'GET /v1/dataplane',
    'GET /v1/metrics',
    'POST /v1/chat',
  ];

  for (const label of ['architecture EN', 'architecture ZH']) {
    const content = readDoc(DOCS[label]);
    const documented = extractEndpoints(content);

    assert.equal(staleHeadingPattern.test(content), false, `${label} still contains a stale endpoint heading`);

    for (const route of removedRoutes) {
      assert.equal(documented.has(route), false, `${label} still documents removed route ${route}`);
    }
  }
});

test('architecture docs describe the full auth model and chatbot SSE contract', () => {
  for (const label of ['architecture EN', 'architecture ZH']) {
    const content = readDoc(DOCS[label]);

    for (const token of [
      '`none`',
      '`bearer-when-configured`',
      '`bearer-always`',
      'adminAuth.authMode',
      'adminAuth.readOnlyBearerToken',
      'adminAuth.rbac',
      'text/event-stream',
      '[DONE]',
      'dry_run_status',
      'manifests',
      'correction_progress',
    ]) {
      assert.ok(content.includes(token), `${label} is missing auth/chatbot contract detail: ${token}`);
    }

    assert.match(content, /401/, `${label} must document 401 for unauthenticated writes`);
  }
});
