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

// Keep in sync with public/_headers, the source of truth for static asset security headers.
const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; media-src 'none'; upgrade-insecure-requests",
};

function parseQuality(param) {
  const separator = param.indexOf("=");
  if (separator === -1) return null;
  const key = param.slice(0, separator).trim().toLowerCase();
  if (key !== "q") return null;
  const value = param.slice(separator + 1).trim();
  if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value)) return 0;
  return Number(value);
}

function acceptsMarkdown(acceptHeader) {
  if (!acceptHeader) return false;

  let markdownQuality = 0;
  let htmlQuality = 0;
  let hasMarkdownRange = false;
  let markdownExcluded = false;

  for (const entry of acceptHeader.split(",")) {
    const [rawRange, ...params] = entry.split(";").map((part) => part.trim());
    if (!rawRange) continue;
    const range = rawRange.toLowerCase();
    let quality = 1;
    for (const param of params) {
      const parsed = parseQuality(param);
      if (parsed !== null) quality = parsed;
    }

    if (range === "text/markdown") {
      hasMarkdownRange = true;
      if (quality === 0) markdownExcluded = true;
      markdownQuality = Math.max(markdownQuality, quality);
    } else if (range === "text/html" || range === "text/*" || range === "*/*") {
      htmlQuality = Math.max(htmlQuality, quality);
    }
  }

  return hasMarkdownRange && !markdownExcluded && markdownQuality > 0 && markdownQuality >= htmlQuality;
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
  if (values.includes("*")) return;
  if (!values.some((value) => value.toLowerCase() === headerName.toLowerCase())) {
    values.push(headerName);
  }
  headers.set("Vary", values.join(", "));
}

function withVaryAccept(response) {
  if (!/^text\/html\b/i.test(response.headers.get("Content-Type") || "")) {
    return response;
  }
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
    const url = new URL(request.url);
    let path = url.pathname;

    // Only intercept markdown-requesting clients, and never rewrite direct .md paths
    if (!acceptsMarkdown(accept) || path.toLowerCase().endsWith(".md")) {
      return withVaryAccept(await env.ASSETS.fetch(request));
    }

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
