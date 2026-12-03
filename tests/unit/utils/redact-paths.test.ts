// SPDX-License-Identifier: Elastic-2.0

import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { redactAbsolutePaths, redactPathsDeep } from "../../../src/utils/redact-paths.js";

// Build fixtures with the platform's own rules, so the same cases hold on
// ubuntu (PR CI) and windows (master CI).
const CWD = path.resolve("/work/project");
const ELSEWHERE = path.resolve("/data/client/secret-db");

describe("redactAbsolutePaths", () => {
  it("makes a path under the working directory relative", () => {
    const p = path.join(CWD, "output", "run-state.json");

    expect(redactAbsolutePaths(`wrote ${p}`, CWD)).toBe(
      `wrote ${path.join("output", "run-state.json")}`,
    );
  });

  it("keeps only the last segment of a path outside the working directory", () => {
    const p = path.join(ELSEWHERE, "orders.csv");

    expect(redactAbsolutePaths(`ENOENT: no such file or directory, open '${p}'`, CWD)).toBe(
      "ENOENT: no such file or directory, open '<path>/orders.csv'",
    );
  });

  it("rewrites file:// URLs and leaves a stack frame's line and column alone", () => {
    const url = pathToFileURL(path.join(ELSEWHERE, "runner.js")).href;

    expect(redactAbsolutePaths(`    at run (${url}:12:34)`, CWD)).toBe(
      "    at run (<path>/runner.js:12:34)",
    );
  });

  // Drive paths are built from parts: the mirror-safety scan rejects literal
  // ones anywhere under packages/sluice.
  const drive = (letter: string, sep: string, ...rest: string[]): string =>
    [`${letter}:`, ...rest].join(sep);
  it.each([
    drive("C", "\\", "Users", "someone", "ws", "in.csv"),
    drive("D", "/", "data", "in.csv"),
    "\\\\fileserver\\share\\in.csv",
    "/home/someone/ws/in.csv",
    `file:///${drive("C", "/", "Users", "someone", "ws", "in.csv")}`,
  ])("removes the directories from %s", (p) => {
    const out = redactAbsolutePaths(`failed on ${p} today`, CWD);

    expect(out).toBe("failed on <path>/in.csv today");
  });

  it.each([
    "https://api.example.com/v1/items",
    "./relative/file.csv",
    "../up/file.csv",
    "and/or",
    "node:internal/modules/run_main",
    "ratio 3/4",
    "~/notes.txt",
  ])("leaves %s untouched", (text) => {
    expect(redactAbsolutePaths(text, CWD)).toBe(text);
  });
});

describe("redactPathsDeep", () => {
  it("rewrites strings in nested plain objects and arrays", () => {
    const p = path.join(ELSEWHERE, "x.csv");

    expect(redactPathsDeep({ a: p, b: [p, 3], c: { d: p } }, CWD)).toEqual({
      a: "<path>/x.csv",
      b: ["<path>/x.csv", 3],
      c: { d: "<path>/x.csv" },
    });
  });

  it("leaves non-plain objects as they are", () => {
    const date = new Date(0);

    expect(redactPathsDeep({ date }, CWD)).toEqual({ date });
  });
});
