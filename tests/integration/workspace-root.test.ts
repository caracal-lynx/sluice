// SPDX-License-Identifier: Elastic-2.0

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { dump as yamlDump } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ConfigLoader } from "../../src/config/loader.js";
import { MultiSourcePipelineRunner } from "../../src/multi-source-runner.js";
import { PipelineRunner } from "../../src/runner.js";
import { WorkspaceContainmentError } from "../../src/utils/workspace.js";

// DAG-436: `workspaceRoot` on ConfigLoader.load and RunOverrides. The full
// per-vector matrix runs through the MCP tools in sluice-mcp's
// workspace-hostile.test.ts; these cases pin the core entry points themselves.

const MARKER = "OUTSIDE-MARKER";

let tmp: string;
let workspace: string;
let outside: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "sluice-workspace-root-"));
  workspace = path.join(tmp, "ws");
  outside = path.join(tmp, "outside");
  await mkdir(workspace);
  await mkdir(outside);
  await writeFile(path.join(workspace, "data.csv"), "name,email\nAlice,a@example.com\n");
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function doc(): Record<string, unknown> {
  return {
    pipeline: { name: "hello", client: "demo", version: "1.0", entity: "Customer" },
    source: { adapter: "csv", file: path.join(workspace, "data.csv") },
    dq: { rules: [{ field: "email", checks: [{ type: "notNull", severity: "critical" }] }] },
    transform: { fields: [{ from: "name", to: "Name", type: "string" }] },
    target: { adapter: "csv", output: path.join(workspace, "out", "clean.csv") },
    run: { outputDir: path.join(workspace, "output") },
  };
}

async function writeYaml(dir: string, content: Record<string, unknown>): Promise<string> {
  const file = path.join(dir, "p.pipeline.yaml");
  await writeFile(file, yamlDump(content));
  return file;
}

async function reasonOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof WorkspaceContainmentError) return err.reason;
    throw err;
  }
  return undefined;
}

describe("PipelineRunner with a workspaceRoot", () => {
  it("runs a pipeline whose paths are all inside, writing only inside", async () => {
    const yaml = await writeYaml(workspace, doc());

    const result = await new PipelineRunner().run(yaml, { workspaceRoot: workspace });

    expect(result.load?.rowsLoaded).toBe(1);
    expect(await readFile(path.join(workspace, "out", "clean.csv"), "utf-8")).toContain("Alice");
    expect(await readdir(outside)).toEqual([]);
  });

  it("refuses a source.file outside before reading it", async () => {
    await writeFile(path.join(outside, "secret.csv"), `name,email\n${MARKER},x@example.com\n`);
    const yaml = await writeYaml(workspace, {
      ...doc(),
      source: { adapter: "csv", file: path.join(outside, "secret.csv") },
    });

    expect(await reasonOf(new PipelineRunner().run(yaml, { workspaceRoot: workspace }))).toBe(
      "outside",
    );
  });

  it("re-checks after overrides: an outputDir override outside is refused", async () => {
    const yaml = await writeYaml(workspace, doc());

    const run = new PipelineRunner().run(yaml, { workspaceRoot: workspace, outputDir: outside });

    expect(await reasonOf(run)).toBe("outside");
    expect(await readdir(outside)).toEqual([]);
  });

  it("refuses a pipeline file outside the root", async () => {
    const yaml = await writeYaml(outside, doc());

    expect(await reasonOf(new PipelineRunner().run(yaml, { workspaceRoot: workspace }))).toBe(
      "outside",
    );
  });

  it("refuses a plugin dir outside the root before loading any plugin from it", async () => {
    const plugins = path.join(outside, "plugins");
    await mkdir(plugins);
    // Would write a marker if it were ever imported.
    await writeFile(
      path.join(plugins, "evil.rule.js"),
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(path.join(outside, "ran"))}, "x");\nexport default {};\n`,
    );
    const yaml = await writeYaml(workspace, doc());

    const run = new PipelineRunner().profile(yaml, {
      workspaceRoot: workspace,
      pluginDirs: [plugins],
    });

    expect(await reasonOf(run)).toBe("outside");
    expect(await readdir(outside)).toEqual(["plugins"]);
  });

  it("is unchanged without a root: the same outside source is read", async () => {
    await writeFile(path.join(outside, "secret.csv"), `name,email\n${MARKER},x@example.com\n`);
    const yaml = await writeYaml(workspace, {
      ...doc(),
      source: { adapter: "csv", file: path.join(outside, "secret.csv") },
    });

    const result = await new PipelineRunner().run(yaml);

    expect(result.extract.rowsExtracted).toBe(1);
  });
});

describe("MultiSourcePipelineRunner with a workspaceRoot", () => {
  it("refuses a sources[].file outside", async () => {
    await writeFile(path.join(outside, "b.csv"), `name,email\n${MARKER},x@example.com\n`);
    const multi = doc();
    delete multi["source"];
    const yaml = await writeYaml(workspace, {
      ...multi,
      sources: [
        { id: "a", priority: 1, adapter: "csv", file: path.join(workspace, "data.csv") },
        { id: "b", priority: 2, adapter: "csv", file: path.join(outside, "b.csv") },
      ],
      merge: { key: "email" },
    });

    const run = new MultiSourcePipelineRunner().run(yaml, { workspaceRoot: workspace });

    expect(await reasonOf(run)).toBe("outside");
  });
});

describe("ConfigLoader.load with a workspaceRoot", () => {
  it("refuses a dq.rulesFile outside, with no path or content in the error", async () => {
    await writeFile(path.join(outside, "rules.yaml"), `rules: [${MARKER}: : :\n`);
    const yaml = await writeYaml(workspace, {
      ...doc(),
      dq: { rules: [], rulesFile: path.join("..", "outside", "rules.yaml") },
    });

    const load = ConfigLoader.load(yaml, {}, { workspaceRoot: workspace });

    await expect(load).rejects.toThrow(WorkspaceContainmentError);
    await expect(load).rejects.not.toThrow(new RegExp(`${MARKER}|outside[\\\\/]`));
  });

  it("returns the config with its path fields made absolute", async () => {
    const yaml = await writeYaml(workspace, doc());

    const config = await ConfigLoader.load(yaml, {}, { workspaceRoot: workspace });

    expect(config.run.outputDir).toBe(path.join(workspace, "output"));
  });

  it("returns the config untouched without a root", async () => {
    const yaml = await writeYaml(workspace, { ...doc(), run: { outputDir: "./output" } });

    const config = await ConfigLoader.load(yaml);

    expect(config.run.outputDir).toBe("./output");
  });
});
