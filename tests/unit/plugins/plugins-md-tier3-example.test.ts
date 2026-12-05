// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * DAG-399: PLUGINS.md's Tier 3 worked example (`@your-org/sluice-rules-uk`)
 * used to register a rule named `ukPostcode`, the same id as a built-in check.
 *
 * Registering it does not fail: the RuleRegistry only rejects ids already in
 * the registry, and built-ins are not in it. The DQ engine then looks a check
 * type up in BUILT_IN_RULES first, so the plugin rule is never called. A user
 * who copied the example got the built-in's behaviour with no warning.
 *
 * This suite reads the example out of PLUGINS.md as written, registers a rule
 * for every `rules.register(x)` call (id = export name, as the example states),
 * and proves each one registers without a ConfigError, collides with no
 * built-in, and is the rule the engine actually runs. The control shows the
 * old `ukPostcode` name is shadowed, so the suite fails if the example regresses.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CheckType } from "../../../src/config/schema.js";
import type { Pipeline } from "../../../src/config/types.js";
import { DQEngine } from "../../../src/dq/engine.js";
import { BUILT_IN_RULES } from "../../../src/dq/rules/index.js";
import { RuleRegistry } from "../../../src/plugins/index.js";
import type { RulePlugin } from "../../../src/plugins/index.js";
import { StagingStore } from "../../../src/staging/index.js";

const PLUGINS_MD = resolve(import.meta.dirname, "../../../PLUGINS.md");
const EXAMPLE_MARKER = "// @your-org/sluice-rules-uk/src/index.ts";

/** The Tier 3 `register()` example's code block, exactly as PLUGINS.md has it. */
function tier3Example(): string {
  const doc = readFileSync(PLUGINS_MD, "utf-8");
  const start = doc.indexOf(EXAMPLE_MARKER);
  expect(start, "PLUGINS.md no longer contains the Tier 3 example").toBeGreaterThan(-1);
  const end = doc.indexOf("```", start);
  return doc.slice(start, end);
}

/** The ids the example registers, in order: one per `rules.register(x)` call. */
function registeredRuleIds(example: string): string[] {
  return [...example.matchAll(/rules\.register\((\w+)\)/g)].map((m) => m[1] as string);
}

/** A rule that flags every non-empty value, so a run shows whether it was called. */
function flagEverything(id: string): RulePlugin {
  return {
    id,
    validate(value, config, rowIndex, field) {
      if (value === null || value === undefined || value === "") return null;
      return {
        field,
        rowIndex,
        value,
        rule: id,
        severity: config.severity,
        message: `${field} flagged by ${id}`,
      };
    },
  };
}

type DqCheck = Pipeline["dq"]["rules"][number]["checks"][number];

function pipelineChecking(type: string, outputDir: string): Pipeline {
  // The schema admits plugin rule ids as open strings at load time; the static
  // type narrows `type` to the built-ins, which a plugin id never is.
  const check = { type, severity: "critical" } as DqCheck;
  const config: Pipeline = {
    pipeline: { name: "plugins-md-tier3", client: "test", version: "1.0", entity: "Test" },
    source: { adapter: "csv", file: "unused", delimiter: ",", encoding: "utf-8" },
    dq: {
      stopOnCritical: false,
      rules: [{ field: "POST_CODE", checks: [check] }],
    },
    transform: {
      lookups: [],
      fields: [{ to: "x", type: "constant", value: "y", optional: false }],
      unmappedPlaceholder: "*** TBC ***",
    },
    target: {
      adapter: "csv",
      delimiter: ",",
      encoding: "utf-8",
      nullValue: "",
      apiVersion: "v2.0",
      onConflict: "fail",
      batchEndpoint: true,
      schema: "public",
    },
    run: {
      mode: "full",
      batchSize: 500,
      onError: "continue",
      logLevel: "info",
      dryRun: false,
      outputDir,
      stagingDb: "",
      enrichConcurrency: 1,
      enrichTimeoutMs: 1000,
      enrichMaxRetries: 0,
    },
  };
  return config;
}

describe("PLUGINS.md Tier 3 worked example (DAG-399)", () => {
  let store: StagingStore;
  let tmp: string;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), "sluice-plugins-md-"));
    store = new StagingStore(":memory:");
    await store.open();
    await store.createTable("stg_raw", [{ name: "POST_CODE", duckDbType: "VARCHAR" }]);
    // A valid UK postcode: the built-in ukPostcode passes it, flagEverything does not.
    await store.insertBatch("stg_raw", [{ POST_CODE: "SW1A 1AA" }]);
  });

  afterEach(async () => {
    await store.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  /** Registers rules the way the example's register() does, then runs one check. */
  async function criticalCount(ids: string[], checked: string): Promise<number> {
    const registry = new RuleRegistry();
    for (const id of ids) registry.register(flagEverything(id));
    const summary = await new DQEngine(registry).run(pipelineChecking(checked, tmp), store);
    return summary.violations.critical;
  }

  it("registers every rule in the example without a ConfigError", () => {
    const ids = registeredRuleIds(tier3Example());
    expect(ids).toEqual(["ukVatNumber", "ukPostcodeStrict", "sortCodeAccount"]);

    const registry = new RuleRegistry();
    expect(() => {
      for (const id of ids) registry.register(flagEverything(id));
    }).not.toThrow();
    expect(registry.list()).toEqual(ids);
  });

  it("uses no id that is already a built-in check", () => {
    const builtIns = new Set<string>([...CheckType.options, ...Object.keys(BUILT_IN_RULES)]);
    const clashes = registeredRuleIds(tier3Example()).filter((id) => builtIns.has(id));
    expect(clashes).toEqual([]);
  });

  it("each example rule is the one the DQ engine runs", async () => {
    const ids = registeredRuleIds(tier3Example());
    for (const id of ids) {
      expect(await criticalCount(ids, id), `${id} was not called`).toBe(1);
    }
  });

  it("control: a plugin rule named ukPostcode is never called, the built-in runs instead", async () => {
    expect(await criticalCount(["ukPostcode"], "ukPostcode")).toBe(0);
  });
});
