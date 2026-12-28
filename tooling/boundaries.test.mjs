import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { allowedDependencies, findViolations, vendorSdks } from "./boundaries.mjs";

const root = resolve(import.meta.dirname, "..");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

const workspaces = ["packages", "apps"].flatMap((group) =>
  readdirSync(join(root, group))
    .filter((name) => existsSync(join(root, group, name, "package.json")))
    .map((name) => ({ name, dir: join(root, group, name) })),
);

describe("workspace boundaries", () => {
  it("lists every workspace, and no others", () => {
    expect(workspaces.map(({ name }) => name).sort()).toEqual(
      Object.keys(allowedDependencies).sort(),
    );
  });

  it("builds every workspace from the root tsconfig", () => {
    const built = readJson(join(root, "tsconfig.json")).references.map(({ path }) =>
      resolve(root, path),
    );
    expect(built.sort()).toEqual(workspaces.map(({ dir }) => dir).sort());
  });

  // Every workspace resolves packages from the root, so an SDK here would reach them all.
  it("keeps vendor SDKs out of the root package.json", () => {
    const { dependencies, devDependencies } = readJson(join(root, "package.json"));
    const names = Object.keys({ ...dependencies, ...devDependencies });
    expect(names.filter((name) => vendorSdks.some((sdk) => sdk.test(name)))).toEqual([]);
  });

  it.each(workspaces)("$name depends only on what its layer allows", ({ name, dir }) => {
    expect(findViolations(name, readJson(join(dir, "package.json")))).toEqual([]);
  });

  // Without the reference, tsc would silently use stale build output of the dependency.
  it.each(workspaces)("$name has a tsconfig reference per workspace dependency", ({ dir }) => {
    const { dependencies, devDependencies } = readJson(join(dir, "package.json"));
    const expected = Object.keys({ ...dependencies, ...devDependencies })
      .filter((dependency) => dependency.startsWith("@nilobot/"))
      .map((dependency) => join(root, "packages", dependency.slice("@nilobot/".length)));
    const { references = [] } = readJson(join(dir, "tsconfig.json"));
    expect(references.map(({ path }) => resolve(dir, path)).sort()).toEqual(expected.sort());
  });
});

describe("findViolations", () => {
  it("rejects a vendor SDK outside inference", () => {
    const manifest = { dependencies: { "@anthropic-ai/sdk": "1.0.0" } };
    expect(findViolations("agent", manifest)).toHaveLength(1);
    expect(findViolations("inference", manifest)).toEqual([]);
  });

  it("rejects an aliased vendor SDK", () => {
    expect(findViolations("agent", { dependencies: { llm: "npm:openai@6.0.0" } })).toHaveLength(1);
  });

  it("rejects a dependency on a higher layer", () => {
    expect(findViolations("core", { dependencies: { "@nilobot/agent": "workspace:*" } })).toEqual([
      "core may not depend on agent",
    ]);
  });
});
