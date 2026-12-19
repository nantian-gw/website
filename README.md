# Nantian Gateway — Website & Documentation

[![CI](https://github.com/nantian-gw/website/actions/workflows/ci.yml/badge.svg)](https://github.com/nantian-gw/website/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Project website and documentation for [Nantian Gateway](https://github.com/nantian-gw/gateway), built with [Astro](https://astro.build) + [Starlight](https://starlight.astro.build).

## Tech Stack

| Component    | Technology                               |
|-------------|------------------------------------------|
| Framework    | Astro 7                                  |
| Docs UI     | Starlight                                |
| Styling     | Tailwind CSS v4                          |
| Language    | TypeScript                               |
| Deployment  | Cloudflare Pages                         |

## Development

```bash
npm install
npm run dev
```

The dev server runs at `http://localhost:4321`.

## Lint & Build

```bash
npm run check            # Type check
npm run lint             # ESLint + markdownlint + type check
npm test                 # Repository hardening checks
npm run build            # Production build
```

Mermaid diagrams render client-side in the browser (via the `pre-mermaid` rehype
strategy), so no headless browser is needed at build time. CI runs `npm run build:ci`
for the production build.

### Metric name snapshot

`test/metric-names.test.mjs` checks every documented `nantian_*` metric name against
`test/metric-names.snapshot.json`. After metrics change in gateway or dataplane, refresh
the snapshot from sibling checkouts:

```bash
npm run snapshot:metrics
# or point at explicit checkouts
GATEWAY_DIR=/path/to/gateway DATAPLANE_DIR=/path/to/dataplane npm run snapshot:metrics
```

## Translation

Documentation is available in:

- **English** (`src/content/docs/`)
- **中文（简体）** (`src/content/docs/zh/`)

## License

Apache 2.0 — see [LICENSE](LICENSE).
