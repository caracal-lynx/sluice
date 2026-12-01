// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * DAG-419: a bluecherry target's required-column list is checked at config
 * load, not at connect().
 *
 * connect() runs only after extract, DQ and transform, so an unknown entity
 * used to pass `sluice validate` and fail at the end of a full run. And the
 * built-in column lists are unverified placeholders, so using one must be
 * visible: ConfigLoader.load logs a warning unless `requiredColumns` is set.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { dump as yamlDump } from "js-yaml";

import { TargetAdapterRegistry } from "../../../src/adapters/target/index.js";
import type { TargetAdapter } from "../../../src/adapters/target/index.js";
import { ConfigLoader } from "../../../src/config/loader.js";
import { ConfigError } from "../../../src/utils/errors.js";
import { logger } from "../../../src/utils/logger.js";

const dir = mkdtempSync(path.join(tmpdir(), "sluice-bluecherry-load-"));
let seq = 0;

function writePipeline(target: Record<string, unknown>): string {
  const pipeline = {
    pipeline: { name: "bluecherry-load-test", client: "test", version: "1.0", entity: "Thing" },
    source: { adapter: "csv", file: "./in.csv" },
    dq: { stopOnCritical: true, rules: [] },
    transform: { fields: [{ from: "id", to: "Id", type: "string" }] },
    target: { adapter: "bluecherry", output: "./out.csv", ...target },
  };
  const file = path.join(dir, `p${String(seq++)}.pipeline.yaml`);
  writeFileSync(file, yamlDump(pipeline), "utf-8");
  return file;
}

function spyOnWarn() {
  return vi.spyOn(logger, "warn").mockImplementation(() => undefined);
}

function warnMessages(spy: ReturnType<typeof spyOnWarn>): string[] {
  return spy.mock.calls.map((args: unknown[]) => String(args[1]));
}

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ConfigLoader — bluecherry required columns", () => {
  it("warns at load when a built-in entity is used without requiredColumns", async () => {
    const warn = spyOnWarn();
    const pipeline = await ConfigLoader.load(writePipeline({ entity: "Style" }));
    expect(pipeline.target.entity).toBe("Style");

    const messages = warnMessages(warn);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('"Style"');
    expect(messages[0]).toContain("unverified placeholders");
    expect(messages[0]).toContain("BlueCherry import layout");
    expect(messages[0]).toContain("target.requiredColumns");
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ adapter: "bluecherry", entity: "Style" });
  });

  it("does not warn when requiredColumns is set, even for a built-in entity name", async () => {
    const warn = spyOnWarn();
    await ConfigLoader.load(writePipeline({ entity: "Style", requiredColumns: ["ColumnA"] }));
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts a multi-word entity with requiredColumns and does not warn", async () => {
    const warn = spyOnWarn();
    const pipeline = await ConfigLoader.load(
      writePipeline({ entity: "Customer Comment", requiredColumns: ["ColumnA", "ColumnB"] }),
    );
    expect(pipeline.target.requiredColumns).toEqual(["ColumnA", "ColumnB"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("throws ConfigError at load for an unknown entity without requiredColumns", async () => {
    const file = writePipeline({ entity: "Customer Comment" });
    const err = await ConfigLoader.load(file).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain('"Customer Comment"');
    expect((err as Error).message).toContain("target.requiredColumns");
  });

  it("throws ConfigError at load when entity is missing and requiredColumns is not set", async () => {
    const err = await ConfigLoader.load(writePipeline({})).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain("bluecherry target requires `entity`");
  });

  it("rejects an empty requiredColumns list at schema parse", async () => {
    await expect(
      ConfigLoader.load(writePipeline({ entity: "Style", requiredColumns: [] })),
    ).rejects.toThrow(/requiredColumns/);
  });
});

describe("ConfigLoader — target adapters and the optional validateConfig hook", () => {
  it("loads a plugin adapter that does not define the hook", async () => {
    const plugin: TargetAdapter = {
      id: "dag419-no-hook",
      connect: () => Promise.resolve(),
      load: () => Promise.resolve({ rowsLoaded: 0, rowsFailed: 0 }),
      disconnect: () => Promise.resolve(),
    };
    TargetAdapterRegistry.register(plugin);
    try {
      const pipeline = await ConfigLoader.load(
        writePipeline({ adapter: "dag419-no-hook", entity: "Anything" }),
      );
      expect(pipeline.target.adapter).toBe("dag419-no-hook");
    } finally {
      TargetAdapterRegistry.unregister("dag419-no-hook");
    }
  });

  it("logs every warning a hook returns and propagates its ConfigError", async () => {
    const warn = spyOnWarn();
    const plugin: TargetAdapter = {
      id: "dag419-hook",
      validateConfig: (config) => {
        if (config.entity === "bad") throw new ConfigError("dag419-hook: bad entity");
        return { warnings: ["first", "second"] };
      },
      connect: () => Promise.resolve(),
      load: () => Promise.resolve({ rowsLoaded: 0, rowsFailed: 0 }),
      disconnect: () => Promise.resolve(),
    };
    TargetAdapterRegistry.register(plugin);
    try {
      await ConfigLoader.load(writePipeline({ adapter: "dag419-hook", entity: "ok" }));
      expect(warnMessages(warn)).toEqual(["first", "second"]);
      await expect(
        ConfigLoader.load(writePipeline({ adapter: "dag419-hook", entity: "bad" })),
      ).rejects.toThrow("dag419-hook: bad entity");
    } finally {
      TargetAdapterRegistry.unregister("dag419-hook");
    }
  });
});
