import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const DOCS_ROOT = join(__dirname, "..", "src", "content", "docs");
const LLMS_SCRIPT = join(__dirname, "generate-llms-txt.mjs");

export const CHART_DEFAULTS = Object.freeze({
  featureMode: "standard",
  installCRDs: true,
  channel: "standard",
  imageTag: "v2026.08.0-alpha.1",
  componentTags: Object.freeze({
    controlplane: "v2026.08.0-alpha.1",
    dataplane: "v2026.08.0-alpha.1",
    dashboard: "v2026.08.0-alpha.1",
  }),
});

function normalizeScalar(value) {
  return value.trim().replace(/^["']|["']$/g, "");
}

function topLevelBlock(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return [];
  const block = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].trimStart().startsWith("#")) break;
    block.push(lines[i]);
  }
  return block;
}

function childBlock(lines, key) {
  const start = lines.findIndex((line) => new RegExp(`^\\s+${key}:\\s*(?:#.*)?$`).test(line));
  if (start === -1) return [];
  const indent = lines[start].match(/^\s*/)[0].length;
  const block = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      block.push(line);
      continue;
    }
    if (line.match(/^\s*/)[0].length <= indent) break;
    block.push(line);
  }
  return block;
}

export function extractChartDefaults(valuesYaml) {
  const featureMode = valuesYaml.match(/^featureMode:\s*(\S+)/m)?.[1];
  const gatewayAPI = topLevelBlock(valuesYaml, "gatewayAPI").join("\n");
  const installCRDs = gatewayAPI.match(/^\s+installCRDs:\s*(\S+)/m)?.[1];
  const channel = gatewayAPI.match(/^\s+channel:\s*(\S+)/m)?.[1];

  const componentTags = {};
  for (const component of ["controlplane", "dataplane", "dashboard"]) {
    const imageLines = childBlock(topLevelBlock(valuesYaml, component), "image");
    const tag = imageLines.join("\n").match(/^\s+tag:\s*(\S+)/m)?.[1];
    if (tag) componentTags[component] = normalizeScalar(tag);
  }

  return {
    featureMode: normalizeScalar(featureMode ?? ""),
    installCRDs: normalizeScalar(installCRDs ?? "") === "true",
    channel: normalizeScalar(channel ?? ""),
    imageTag: componentTags.controlplane ?? "",
    componentTags,
  };
}

function collectMdxFiles(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const entryPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMdxFiles(entryPath, base));
    } else if (entry.isFile() && entry.name.endsWith(".mdx")) {
      files.push(relative(base, entryPath).split("\\").join("/"));
    }
  }
  return files.sort();
}

function readDoc(path) {
  return readFileSync(join(DOCS_ROOT, path), "utf8");
}

function section(text, headingPattern) {
  const match = text.match(headingPattern);
  if (!match) return "";
  const start = match.index ?? 0;
  const rest = text.slice(start);
  const nextHeading = rest.slice(match[0].length).search(/\n## /);
  return nextHeading === -1 ? rest : rest.slice(0, match[0].length + nextHeading);
}

function keyDefaultsSection(text) {
  return section(text, /^## (?:Key Default Values|关键默认值)\s*$/m);
}

function parseChildScalars(lines) {
  const values = {};
  for (const line of lines) {
    const match = line.match(/^\s+([A-Za-z0-9_-]+):\s*(.*?)\s*$/);
    if (!match) continue;
    const raw = match[2].replace(/\s+#.*$/, "");
    if (!raw || raw.startsWith("#")) continue;
    values[match[1]] = normalizeScalar(raw);
  }
  return values;
}

export function findPlatformSnippet(text) {
  const blocks = [...text.matchAll(/```yaml\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
  for (const block of blocks) {
    const gatewayBlock = topLevelBlock(block, "gatewayAPI");
    if (gatewayBlock.length === 0) continue;
    const values = parseChildScalars(gatewayBlock);
    if (values.installCRDs !== undefined || values.channel !== undefined) return values;
  }
  return null;
}

export function collectChartDefaultsViolations(defaults = CHART_DEFAULTS) {
  const issues = [];
  const expect = () => {
    if (defaults.featureMode !== CHART_DEFAULTS.featureMode) {
      issues.push(`featureMode mismatch: values=${defaults.featureMode}, expected=${CHART_DEFAULTS.featureMode}`);
    }
    if (defaults.channel !== CHART_DEFAULTS.channel) {
      issues.push(`gatewayAPI.channel mismatch: values=${defaults.channel}, expected=${CHART_DEFAULTS.channel}`);
    }
    if (defaults.installCRDs !== CHART_DEFAULTS.installCRDs) {
      issues.push(`gatewayAPI.installCRDs mismatch: values=${defaults.installCRDs}, expected=${CHART_DEFAULTS.installCRDs}`);
    }
    for (const component of ["controlplane", "dataplane", "dashboard"]) {
      const tag = (defaults.componentTags ?? {})[component];
      if (!tag) {
        issues.push(`${component}.image.tag missing from chart values`);
      } else if (tag !== CHART_DEFAULTS.imageTag) {
        issues.push(`${component}.image.tag mismatch: values=${tag}, expected=${CHART_DEFAULTS.imageTag}`);
      }
    }
    if (defaults.imageTag && defaults.imageTag !== CHART_DEFAULTS.imageTag) {
      issues.push(`chart image tag mismatch: values=${defaults.imageTag}, expected=${CHART_DEFAULTS.imageTag}`);
    }
  };
  expect();

  for (const path of ["installation/helm.mdx", "zh/installation/helm.mdx"]) {
    const keyDefaults = keyDefaultsSection(readDoc(path));
    if (!keyDefaults) {
      issues.push(`${path}: missing Key Default Values section`);
      continue;
    }
    if (!new RegExp(`featureMode:\\s*${defaults.featureMode}\\b`).test(keyDefaults)) {
      issues.push(`${path}: key defaults featureMode does not match ${defaults.featureMode}`);
    }
    const gatewayBlock = keyDefaults.match(/gatewayAPI:\n((?: {2}.*\n?)+)/)?.[1] ?? "";
    if (!new RegExp(`installCRDs:\\s*${defaults.installCRDs}\\b`).test(gatewayBlock)) {
      issues.push(`${path}: key defaults gatewayAPI.installCRDs does not match ${defaults.installCRDs}`);
    }
    if (!new RegExp(`channel:\\s*${defaults.channel}\\b`).test(gatewayBlock)) {
      issues.push(`${path}: key defaults gatewayAPI.channel does not match ${defaults.channel}`);
    }
    const tags = [...keyDefaults.matchAll(/^\s+tag:\s*["']?([^"'\s]+)["']?/gm)].map((m) => m[1]);
    if (tags.length < 3 || tags.some((tag) => tag !== defaults.imageTag)) {
      issues.push(`${path}: key default image tags ${JSON.stringify(tags)} do not match ${defaults.imageTag}`);
    }
  }

  for (const path of ["installation/index.mdx", "zh/installation/index.mdx"]) {
    const text = readDoc(path);
    if (!text.includes(`gatewayAPI.installCRDs: ${defaults.installCRDs}`)) {
      issues.push(`${path}: default-behavior list does not state gatewayAPI.installCRDs: ${defaults.installCRDs}`);
    }
    if (!text.includes(defaults.imageTag)) {
      issues.push(`${path}: default-behavior list does not state image tag ${defaults.imageTag}`);
    }
  }

  for (const path of ["configuration/experimental-features.mdx", "zh/configuration/experimental-features.mdx"]) {
    const row = readDoc(path)
      .split(/\r?\n/)
      .find((line) => line.includes("`gatewayAPI.installCRDs`") && line.startsWith("|"));
    if (!row || !row.includes(`\`${defaults.installCRDs}\``)) {
      issues.push(`${path}: feature flag table default for gatewayAPI.installCRDs does not match ${defaults.installCRDs}`);
    }
  }

  for (const path of ["configuration/helm-values.mdx", "zh/configuration/helm-values.mdx"]) {
    const platformSnippet = findPlatformSnippet(readDoc(path));
    if (!platformSnippet || platformSnippet.installCRDs !== String(defaults.installCRDs) || platformSnippet.channel !== defaults.channel) {
      const found = platformSnippet
        ? `found installCRDs=${platformSnippet.installCRDs ?? "missing"}, channel=${platformSnippet.channel ?? "missing"}`
        : "gatewayAPI snippet not found";
      issues.push(
        `${path}: platform-level gatewayAPI defaults do not match installCRDs=${defaults.installCRDs}, channel=${defaults.channel} (${found})`,
      );
    }
  }

  const llms = readFileSync(LLMS_SCRIPT, "utf8");
  if (!llms.includes(`gatewayAPI.installCRDs=${defaults.installCRDs}`)) {
    issues.push("scripts/generate-llms-txt.mjs: chart facts do not state gatewayAPI.installCRDs default");
  }
  if (!llms.includes(defaults.imageTag)) {
    issues.push(`scripts/generate-llms-txt.mjs: chart facts do not state default image tag ${defaults.imageTag}`);
  }

  const stalePatterns = [
    /does not render Gateway API CRDs by default/i,
    /默认不渲染 Gateway API CRD/,
    /defaults to `latest` image tags/i,
    /v2026\.06\.0/,
  ];
  for (const path of collectMdxFiles(DOCS_ROOT)) {
    if (path.startsWith("1.5/") || path.startsWith("zh/1.5/")) continue;
    if (!/installation|configuration/.test(path)) continue;
    const text = readDoc(path);
    for (const pattern of stalePatterns) {
      if (pattern.test(text)) issues.push(`${path}: stale chart default statement matches ${pattern}`);
    }
  }

  return issues;
}

export function main(argv = process.argv.slice(2)) {
  const valuesFlagIndex = argv.indexOf("--values");
  let valuesPath = process.env.HELM_CHART_VALUES_PATH ?? null;
  if (valuesFlagIndex !== -1) {
    const candidate = argv[valuesFlagIndex + 1];
    if (!candidate || candidate.startsWith("--")) {
      console.error("❌ FAIL: --values requires a path to a chart values.yaml file");
      process.exitCode = 1;
      return;
    }
    valuesPath = candidate;
  }

  let defaults = CHART_DEFAULTS;
  if (valuesPath) {
    if (!existsSync(valuesPath)) {
      console.error(`❌ FAIL: values file not found: ${valuesPath}`);
      process.exitCode = 1;
      return;
    }
    defaults = extractChartDefaults(readFileSync(valuesPath, "utf8"));
    console.log(`Comparing docs against chart values: ${valuesPath}`);
  } else {
    console.log("No chart values file provided; comparing docs against pinned chart defaults snapshot.");
  }

  const issues = collectChartDefaultsViolations(defaults);
  if (issues.length > 0) {
    console.error("❌ FAIL: chart default documentation drift found:");
    for (const issue of issues) console.error(`   - ${issue}`);
    process.exitCode = 1;
  } else {
    console.log(`✅ PASS: docs match chart defaults (featureMode=${defaults.featureMode}, installCRDs=${defaults.installCRDs}, channel=${defaults.channel}, imageTag=${defaults.imageTag})`);
  }
}

if (import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main();
}
