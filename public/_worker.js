/* global Headers, URL, Request, Response */
/**
 * Cloudflare Pages Worker — content negotiation for markdown.
 *
 * When a request's Accept header includes "text/markdown", this worker
 * serves the raw .md file (generated at build time) instead of HTML.
 *
 * URL mapping:
 *   /concepts/                → /concepts.md
 *   /concepts/split-plane/    → /concepts/split-plane.md
 *   /zh/concepts/             → /zh/concepts.md
 */

const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; media-src 'none'; upgrade-insecure-requests",
};

function acceptsMarkdown(acceptHeader) {
  if (!acceptHeader) return false;

  return acceptHeader.split(",").some((entry) => {
    const [range, ...params] = entry.split(";").map((part) => part.trim());
    if (range.toLowerCase() !== "text/markdown") return false;

    let q = 1;
    for (const param of params) {
      const separator = param.indexOf("=");
      if (separator === -1) continue;
      const key = param.slice(0, separator).trim().toLowerCase();
      if (key !== "q") continue;
      const value = Number.parseFloat(param.slice(separator + 1).trim());
      if (!Number.isNaN(value)) q = value;
    }
    return q > 0;
  });
}

function appendVary(headers, headerName = "Accept") {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", headerName);
    return;
  }

  const values = existing
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!values.some((value) => value.toLowerCase() === headerName.toLowerCase())) {
    values.push(headerName);
  }
  headers.set("Vary", values.join(", "));
}

function withVaryAccept(response) {
  const headers = new Headers(response.headers);
  appendVary(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const accept = request.headers.get("Accept") || "";

    // Only intercept markdown-requesting clients
    if (!acceptsMarkdown(accept)) {
      return withVaryAccept(await env.ASSETS.fetch(request));
    }

    const url = new URL(request.url);
    let path = url.pathname;

    // Strip trailing slash
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }

    // Root maps to index.md
    if (path === "") {
      path = "/index";
    }

    // Try the .md version
    const mdPath = `${path}.md`;
    const mdRequest = new Request(new URL(mdPath, url.origin), request);
    const response = await env.ASSETS.fetch(mdRequest);

    if (response.ok) {
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        headers.set(name, value);
      }
      headers.set("Content-Type", "text/markdown; charset=utf-8");
      headers.set("Cache-Control", "public, max-age=3600");
      headers.set("Access-Control-Allow-Origin", "*");
      appendVary(headers);

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    // Fall back to normal HTML response
    return withVaryAccept(await env.ASSETS.fetch(request));
  },
};
