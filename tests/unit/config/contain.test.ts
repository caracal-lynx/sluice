// SPDX-License-Identifier: Elastic-2.0

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { containPipelinePaths } from "../../../src/config/contain.js";
import { PipelineSchema, type Pipeline } from "../../../src/config/schema.js";
import { WorkspaceContainmentError } from "../../../src/utils/workspace.js";

let tmp: string;
let workspace: string;
let outside: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "sluice-contain-config-"));
  workspace = path.join(tmp, "ws");
  outside = path.join(tmp, "outside");
  await mkdir(workspace);
  await mkdir(outside);
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** A pipeline that names every path field containPipelinePaths covers. */
function pipeline(at: (name: string) => string): Pipeline {
  const lookup = (name: string): Record<string, unknown> => ({
    name,
    source: { adapter: "csv", file: at(`${name}.csv`) },
    key: "k",
    value: "v",
  });
  return PipelineSchema.parse({
    pipeline: { name: "p", client: "c", version: "1", entity: "E" },
    source: { adapter: "csv", file: at("source.csv") },
    prep: {
      lookups: [lookup("prep-lookup")],
      rules: [{ field: "a", cleanse: "trim" }],
      summaryFile: at("prep.json"),
    },
    dq: { rules: [], rejectionFile: at("rejected.csv") },
    transform: {
      lookups: [lookup("transform-lookup")],
      fields: [{ from: "a", to: "A", type: "string" }],
    },
    target: {
      adapter: "bluecherry",
      entity: "Thing",
      requiredColumns: ["A"],
      output: at("out.csv"),
      template: at("template.csv"),
    },
    run: { outputDir: at("output"), stagingDb: at("stage.duckdb") },
  });
}

function reasonOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof WorkspaceContainmentError) return err.reason;
    throw err;
  }
  return undefined;
}

describe("containPipelinePaths without a root", () => {
  it.each([undefined, null, ""])("returns the same config object for %j", (root) => {
    const config = pipeline((n) => path.join(outside, n));

    expect(containPipelinePaths(config, root)).toBe(config);
  });
});

describe("containPipelinePaths with a root", () => {
  it("resolves every in-workspace path field to an absolute path and keeps the rest", () => {
    const config = pipeline((n) => path.join(workspace, n));

    const contained = containPipelinePaths(config, workspace);

    expect(contained.source?.file).toBe(path.join(workspace, "source.csv"));
    expect(contained.prep?.lookups[0]?.source.file).toBe(path.join(workspace, "prep-lookup.csv"));
    expect(contained.prep?.summaryFile).toBe(path.join(workspace, "prep.json"));
    expect(contained.dq.rejectionFile).toBe(path.join(workspace, "rejected.csv"));
    expect(contained.transform.lookups[0]?.source.file).toBe(
      path.join(workspace, "transform-lookup.csv"),
    );
    expect(contained.target.output).toBe(path.join(workspace, "out.csv"));
    expect(contained.target.template).toBe(path.join(workspace, "template.csv"));
    expect(contained.run.outputDir).toBe(path.join(workspace, "output"));
    expect(contained.run.stagingDb).toBe(path.join(workspace, "stage.duckdb"));
    // Not mutated in place.
    expect(contained).not.toBe(config);
    expect(contained.pipeline).toEqual(config.pipeline);
  });

  it.each(["", ":memory:"])("leaves an in-memory run.stagingDb (%j) alone", (stagingDb) => {
    const config = pipeline((n) => path.join(workspace, n));
    config.run.stagingDb = stagingDb;

    expect(containPipelinePaths(config, workspace).run.stagingDb).toBe(stagingDb);
  });

  it("leaves the literal bluecherry template value `default` alone", () => {
    const config = pipeline((n) => path.join(workspace, n));
    config.target.template = "default";

    expect(containPipelinePaths(config, workspace).target.template).toBe("default");
  });

  // One field outside at a time, so each case proves that field is checked.
  const FIELDS: [string, (c: Pipeline, p: string) => void][] = [
    ["source.file", (c, p) => void (c.source!.file = p)],
    ["transform.lookups[].source.file", (c, p) => void (c.transform.lookups[0]!.source.file = p)],
    ["prep.lookups[].source.file", (c, p) => void (c.prep!.lookups[0]!.source.file = p)],
    ["prep.summaryFile", (c, p) => void (c.prep!.summaryFile = p)],
    ["dq.rejectionFile", (c, p) => void (c.dq.rejectionFile = p)],
    ["target.output", (c, p) => void (c.target.output = p)],
    ["target.template", (c, p) => void (c.target.template = p)],
    ["run.outputDir", (c, p) => void (c.run.outputDir = p)],
    ["run.stagingDb", (c, p) => void (c.run.stagingDb = p)],
  ];

  it.each(FIELDS)("refuses %s outside the root", (_field, set) => {
    const config = pipeline((n) => path.join(workspace, n));
    set(config, path.join(outside, "x"));

    expect(reasonOf(() => containPipelinePaths(config, workspace))).toBe("outside");
  });

  it("refuses a multi-source sources[].file outside the root", () => {
    const config = PipelineSchema.parse({
      pipeline: { name: "p", client: "c", version: "1", entity: "E" },
      sources: [
        { id: "a", priority: 1, adapter: "csv", file: path.join(workspace, "a.csv") },
        { id: "b", priority: 2, adapter: "csv", file: path.join(outside, "b.csv") },
      ],
      merge: { key: "k" },
      dq: { rules: [] },
      transform: { fields: [{ from: "a", to: "A", type: "string" }] },
      target: { adapter: "csv" },
    });

    expect(reasonOf(() => containPipelinePaths(config, workspace))).toBe("outside");
  });
});
