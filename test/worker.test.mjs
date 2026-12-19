import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import worker from "../public/_worker.js";

const root = new URL("../", import.meta.url);

function expectedSecurityHeaders() {
  const headersSource = readFileSync(new URL("public/_headers", root), "utf8");
  const wildcardBlock = headersSource.match(/^\/\*\n((?: {2}.+\n?)+)/m)?.[1] ?? "";
  const headers = {};
  for (const line of wildcardBlock.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(":");
    headers[trimmed.slice(0, separator)] = trimmed.slice(separator + 1).trim();
  }
  assert.ok(Object.keys(headers).length > 0, "public/_headers wildcard block parsed no headers");
  return headers;
}

function makeEnv({ mdBody = "# Page\n", htmlBody = "<!doctype html><h1>Page</h1>", mdStatus = 200 } = {}) {
  const requests = [];
  return {
    requests,
    env: {
      ASSETS: {
        async fetch(request) {
          const path = new URL(request.url).pathname;
          requests.push(path);
          if (path.endsWith(".md")) {
            if (mdStatus !== 200) {
              return new Response("not found", { status: mdStatus });
            }
            return new Response(mdBody, {
              status: 200,
              headers: {
                "Content-Type": "text/plain",
                ETag: '"md-etag"',
              },
            });
          }
          return new Response(htmlBody, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Vary": "Accept-Encoding",
              "X-Frame-Options": "DENY",
            },
          });
        },
      },
    },
  };
}

async function requestWorker(path, accept, options) {
  const { env, requests } = makeEnv(options);
  const request = new Request(`https://nantian.example${path}`, {
    headers: accept === undefined ? {} : { Accept: accept },
  });
  const response = await worker.fetch(request, env);
  return { response, requests };
}

test("markdown request returns markdown with Vary: Accept and security headers", async () => {
  const { response, requests } = await requestWorker("/concepts/", "text/markdown");

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=3600");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(response.headers.get("Vary"), "Accept");
  assert.equal(response.headers.get("ETag"), '"md-etag"');
  assert.equal(await response.text(), "# Page\n");
  assert.deepEqual(requests, ["/concepts.md"]);

  for (const [name, value] of Object.entries(expectedSecurityHeaders())) {
    assert.equal(response.headers.get(name), value, `missing security header ${name}`);
  }
});

test("HTML request keeps asset headers and adds Vary: Accept", async () => {
  const { response, requests } = await requestWorker("/concepts/", "text/html");

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept-Encoding, Accept");
  assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  assert.equal(await response.text(), "<!doctype html><h1>Page</h1>");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("q=0 markdown request is served HTML", async () => {
  const { response, requests } = await requestWorker("/concepts/", "text/markdown;q=0, text/html;q=1");

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept-Encoding, Accept");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("mixed-case Accept media type matches markdown", async () => {
  const { response, requests } = await requestWorker("/concepts/", "Text/Markdown; Q=0.8");

  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept");
  assert.deepEqual(requests, ["/concepts.md"]);
});

test("missing markdown asset falls back to HTML with Vary: Accept", async () => {
  const { response, requests } = await requestWorker("/missing/", "text/markdown", { mdStatus: 404 });

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept-Encoding, Accept");
  assert.equal(await response.text(), "<!doctype html><h1>Page</h1>");
  assert.deepEqual(requests, ["/missing.md", "/missing/"]);
});

test("text/markdown substring in parameters does not trigger markdown", async () => {
  const { response, requests } = await requestWorker("/concepts/", "text/html; profile=text/markdown");

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("existing Accept in Vary is not duplicated", async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response("html", {
          status: 200,
          headers: { "Content-Type": "text/html", "Vary": "accept" },
        });
      },
    },
  };
  const request = new Request("https://nantian.example/concepts/", {
    headers: { Accept: "text/html" },
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.headers.get("Vary"), "accept");
});

test("Vary: * is preserved as-is", async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response("html", {
          status: 200,
          headers: { "Content-Type": "text/html", "Vary": "*" },
        });
      },
    },
  };
  const request = new Request("https://nantian.example/concepts/", {
    headers: { Accept: "text/html" },
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.headers.get("Vary"), "*");
});

test("lower markdown q than HTML q serves HTML", async () => {
  const { response, requests } = await requestWorker(
    "/concepts/",
    "text/markdown;q=0.1, text/html;q=1",
  );

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("markdown q at least as high as HTML q serves markdown", async () => {
  const { response, requests } = await requestWorker(
    "/concepts/",
    "text/markdown;q=0.8, text/html;q=0.8",
  );

  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.deepEqual(requests, ["/concepts.md"]);
});

test("malformed markdown q value serves HTML", async () => {
  const { response, requests } = await requestWorker("/concepts/", "text/markdown;q=abc");

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("direct .md path is not rewritten to .md.md", async () => {
  const { response, requests } = await requestWorker("/concepts.md", "text/markdown");

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/plain");
  assert.deepEqual(requests, ["/concepts.md"]);
});

test("duplicate markdown range with explicit q=0 exclusion serves HTML", async () => {
  const { response, requests } = await requestWorker(
    "/concepts/",
    "text/markdown;q=0, text/markdown;q=0.5",
  );

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.deepEqual(requests, ["/concepts/"]);
});

test("non-HTML assets do not receive Vary: Accept", async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response("console.log(1);", {
          status: 200,
          headers: {
            "Content-Type": "application/javascript",
            "Vary": "Accept-Encoding",
          },
        });
      },
    },
  };
  const request = new Request("https://nantian.example/_astro/app.js", {
    headers: { Accept: "*/*" },
  });
  const response = await worker.fetch(request, env);

  assert.equal(response.headers.get("Vary"), "Accept-Encoding");
});
