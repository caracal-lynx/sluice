// SPDX-License-Identifier: Elastic-2.0

/**
 * DAG-439: a failing `sluice run` must not write the machine's hostname or any
 * absolute path to stderr, because captured run logs travel (support tickets,
 * CI artifacts, bug reports) and one reached the public mirror (DAG-416).
 * Debug mode may include both, but only when explicitly turned on.
 *
 * Spawns the built CLI (`dist/cli.js`, built by the root `pnpm test`).
 */

import { execFile } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI = path.resolve(import.meta.dirname, "../../dist/cli.js");

/** See tier3-plugin-resolution.test.ts: a cold CLI start is slow on Windows. */
const CHILD_TIMEOUT_MS = 45_000;
const TEST_TIMEOUT_MS = CHILD_TIMEOUT_MS + 10_000;

// Absolute paths in either platform's form, including file:// URLs.
const ABSOLUTE_PATH =
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/]|file:\/\/|(?<![\w.~:/\\-])\/(?:home|Users|tmp|var|private|runner|mnt|opt)\//;

let cwd: string;
let data: string;

beforeEach(() => {
  // The rules file is missing, so the run fails in config loading with a
  // ConfigError naming the absolute path, logged with its stack. (A missing
  // CSV source is not used: it currently crashes the process outside pino.)
  // The pipeline's data sits OUTSIDE the CLI's working directory, so the paths
  // in the error cannot be made relative and must be cut instead.
  cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sluice-redact-cwd-")));
  data = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sluice-redact-data-")));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});

function writeFailingPipeline(): string {
  const yp = (p: string): string => p.replace(/\\/g, "/");
  writeFileSync(path.join(data, "in.csv"), "id\n1\n", "utf-8");
  const yamlPath = path.join(data, "pipeline.yaml");
  writeFileSync(
    yamlPath,
    `
pipeline: { name: redact-test, client: t, version: "1.0", entity: T }
source:   { adapter: csv, file: ${yp(path.join(data, "in.csv"))} }
dq:       { stopOnCritical: false, rulesFile: ${yp(path.join(data, "missing-rules.yaml"))}, rules: [] }
transform:
  fields:
    - { from: id, to: id, type: string }
target:   { adapter: csv, output: ${yp(path.join(data, "out.csv"))}, includeHeader: true }
run:      { stagingDb: ":memory:", outputDir: ${yp(path.join(data, "output"))} }
`,
    "utf-8",
  );
  return yamlPath;
}

async function runCli(
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number; stderr: string }> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", ...env };
  if (env["LOG_LEVEL"] === undefined) delete childEnv["LOG_LEVEL"];
  try {
    const { stderr } = await execFileAsync(process.execPath, [CLI, ...args], {
      cwd,
      env: childEnv,
      timeout: CHILD_TIMEOUT_MS,
    });
    return { code: 0, stderr };
  } catch (err) {
    // execFile rejects with the child's exit code and captured streams.
    const e = err as { code?: number; stderr?: string };
    return { code: typeof e.code === "number" ? e.code : -1, stderr: e.stderr ?? "" };
  }
}

describe("sluice run log redaction (DAG-439)", { timeout: TEST_TIMEOUT_MS }, () => {
  it("writes no hostname, pid or absolute path to stderr by default", async () => {
    const { code, stderr } = await runCli(["--silent", "run", writeFailingPipeline()]);

    expect(code).not.toBe(0);
    // The failure is reported, with the file it could not read, by name only.
    expect(stderr).toContain("sluice run: failed");
    expect(stderr).toContain("missing-rules.yaml");

    expect(stderr).not.toContain(os.hostname());
    expect(stderr).not.toMatch(/"hostname"\s*:/);
    expect(stderr).not.toMatch(/"pid"\s*:/);
    for (const dir of [data, cwd, os.tmpdir(), os.homedir(), path.resolve(CLI, "..", "..")]) {
      expect(stderr).not.toContain(dir);
      expect(stderr).not.toContain(dir.replace(/\\/g, "/"));
    }
    expect(stderr).not.toMatch(ABSOLUTE_PATH);
  });

  // Not --silent here: it forces the level to "error", overriding --log-level.
  it("keeps absolute paths when debug is explicitly on", async () => {
    const { code, stderr } = await runCli(["--log-level", "debug", "run", writeFailingPipeline()]);

    expect(code).not.toBe(0);
    expect(stderr).toMatch(ABSOLUTE_PATH);
  });
});
