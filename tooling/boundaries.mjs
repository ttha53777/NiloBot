// Which workspace packages each package or app may depend on. This is the layering in
// docs/architecture.md. Changing it is an architecture decision, so review it as one.
export const allowedDependencies = {
  core: [],
  db: ["core"],
  audit: ["core", "db"],
  policy: ["core", "db", "audit"],
  runtime: ["core", "db"],
  capabilities: ["core", "db", "audit", "policy"],
  inference: ["core", "audit", "policy"],
  memory: ["core", "db", "inference"],
  agent: ["core", "db", "audit", "policy", "runtime", "capabilities", "inference", "memory"],
  api: ["core", "audit", "policy", "runtime", "memory"],
  worker: [
    "core",
    "db",
    "audit",
    "policy",
    "runtime",
    "capabilities",
    "inference",
    "memory",
    "agent",
  ],
  web: ["core"],
  "node-agent": ["core"],
};

// Model vendor SDKs. Only packages/inference may depend on these (ADR-0002).
export const vendorSdks = [
  /^@anthropic-ai\//,
  /^openai$/,
  /^@openai\//,
  /^@google\/(genai|generative-ai)$/,
  /^@google-cloud\/(vertexai|aiplatform)$/,
  /^@aws-sdk\/client-bedrock/,
  /^@azure\/openai$/,
  /^@mistralai\//,
  /^cohere-ai$/,
  /^groq-sdk$/,
  /^ollama$/,
  /^ai$/,
  /^@ai-sdk\//,
  /^@?langchain(\/|$)/,
];

const SCOPE = "@nilobot/";

/**
 * Returns the rules a package.json breaks. pnpm only lets a package import what its
 * package.json declares, so checking the manifest covers every form of import.
 */
export function findViolations(name, manifest) {
  const allowed = allowedDependencies[name];
  if (!allowed) return [`${name} is missing from tooling/boundaries.mjs`];

  const dependencies = Object.entries({
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
    ...manifest.optionalDependencies,
  });

  return dependencies.flatMap(([dependency, version]) => {
    // "npm:" aliases would otherwise hide the real package name.
    const target = /^npm:(@?[^@]+)/.exec(version)?.[1] ?? dependency;
    if (target.startsWith(SCOPE)) {
      const layer = target.slice(SCOPE.length);
      return allowed.includes(layer) ? [] : [`${name} may not depend on ${layer}`];
    }
    return name !== "inference" && vendorSdks.some((sdk) => sdk.test(target))
      ? [`${name} may not depend on ${target}: only inference may use model vendor SDKs`]
      : [];
  });
}
