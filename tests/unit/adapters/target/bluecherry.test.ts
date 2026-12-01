import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BlueCherryTargetAdapter } from "../../../../src/adapters/target/bluecherry.js";
import type { RunConfig, TargetConfig } from "../../../../src/config/types.js";
import { StagingStore } from "../../../../src/staging/index.js";
import { ConfigError } from "../../../../src/utils/errors.js";

const BASE_RUN: RunConfig = {
  mode: "full",
  batchSize: 500,
  onError: "continue",
  logLevel: "info",
  dryRun: false,
  outputDir: "./output",
  stagingDb: "",
};

function bcTarget(overrides: Partial<TargetConfig>): TargetConfig {
  return {
    adapter: "bluecherry",
    entity: "Style",
    delimiter: ",",
    encoding: "utf-8",
    nullValue: "",
    apiVersion: "v2.0",
    onConflict: "fail",
    batchEndpoint: true,
    schema: "public",
    ...overrides,
  } as TargetConfig;
}

describe("BlueCherryTargetAdapter", () => {
  let store: StagingStore;
  let tmp: string;

  beforeEach(async () => {
    store = new StagingStore(":memory:");
    await store.open();
    tmp = mkdtempSync(join(tmpdir(), "sluice-bc-"));
  });

  afterEach(async () => {
    await store.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  async function stageStyleColumns(extra: Record<string, string>[] = []): Promise<void> {
    await store.createTable("stg_transformed", [
      { name: "StyleNo", duckDbType: "VARCHAR" },
      { name: "StyleDesc", duckDbType: "VARCHAR" },
      { name: "Division", duckDbType: "VARCHAR" },
      { name: "Season", duckDbType: "VARCHAR" },
      { name: "CostPrice", duckDbType: "VARCHAR" },
      { name: "RetailPrice", duckDbType: "VARCHAR" },
      { name: "ActiveFlag", duckDbType: "VARCHAR" },
      { name: "CreatedDate", duckDbType: "VARCHAR" },
    ]);
    await store.insertBatch("stg_transformed", [
      {
        StyleNo: "S001",
        StyleDesc: "Aran Jumper",
        Division: "WOMENS",
        Season: "AW25",
        CostPrice: "25.00",
        RetailPrice: "89.99",
        ActiveFlag: "Y",
        CreatedDate: "2026-04-15",
      },
      ...extra,
    ]);
  }

  it("throws ConfigError when required columns are missing", async () => {
    await store.createTable("stg_transformed", [{ name: "StyleNo", duckDbType: "VARCHAR" }]);
    const adapter = new BlueCherryTargetAdapter();
    const target = bcTarget({ output: join(tmp, "out.csv") });
    await adapter.connect(target);
    await expect(adapter.load(target, store, BASE_RUN, () => {})).rejects.toBeInstanceOf(
      ConfigError,
    );
  });

  it("throws ConfigError for unknown entity at connect() (backstop)", async () => {
    const adapter = new BlueCherryTargetAdapter();
    await expect(
      adapter.connect(bcTarget({ entity: "NoSuchEntity", output: "/dev/null" })),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it("writes the default-template column order with header", async () => {
    await stageStyleColumns();
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({ output });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    const contents = readFileSync(output, "utf-8");
    const firstLine = contents.split(/\r?\n/)[0]!;
    // REQUIRED_COLUMNS order first, extras appended
    expect(firstLine).toBe(
      "StyleNo,StyleDesc,Division,Season,CostPrice,RetailPrice,ActiveFlag,CreatedDate",
    );
    expect(contents).toContain("S001,Aran Jumper,WOMENS,AW25");
  });

  it("auto-formats Date-suffixed columns via target.dateFormat", async () => {
    await stageStyleColumns();
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({ output, dateFormat: "MM/DD/YYYY" });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    const contents = readFileSync(output, "utf-8");
    expect(contents).toContain("04/15/2026");
  });

  it("honours a template CSV file for column order", async () => {
    await stageStyleColumns();
    const templatePath = join(tmp, "tpl.csv");
    writeFileSync(
      templatePath,
      "ActiveFlag,StyleNo,StyleDesc,Division,Season,CostPrice,RetailPrice\n",
      "utf-8",
    );
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({ output, template: templatePath });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    const firstLine = readFileSync(output, "utf-8").split(/\r?\n/)[0]!;
    expect(firstLine).toBe("ActiveFlag,StyleNo,StyleDesc,Division,Season,CostPrice,RetailPrice");
  });

  it("renders nulls using target.nullValue", async () => {
    await store.createTable("stg_transformed", [
      { name: "StyleNo", duckDbType: "VARCHAR" },
      { name: "StyleDesc", duckDbType: "VARCHAR" },
      { name: "Division", duckDbType: "VARCHAR" },
      { name: "Season", duckDbType: "VARCHAR" },
      { name: "CostPrice", duckDbType: "VARCHAR" },
      { name: "RetailPrice", duckDbType: "VARCHAR" },
      { name: "ActiveFlag", duckDbType: "VARCHAR" },
    ]);
    await store.insertBatch("stg_transformed", [
      {
        StyleNo: "S1",
        StyleDesc: "x",
        Division: null,
        Season: "SS26",
        CostPrice: "1",
        RetailPrice: "2",
        ActiveFlag: "Y",
      },
    ]);
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "null.csv");
    const target = bcTarget({ output, nullValue: "NULL" });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    expect(readFileSync(output, "utf-8")).toContain("NULL");
  });

  // ── DAG-419: requiredColumns override ──────────────────────────────────────
  // ColumnA/ColumnB/ColumnC are deliberately not BlueCherry names: the override
  // is a user-supplied list, and these tests must not imply what the real ones are.

  async function stageOverrideColumns(columns: string[]): Promise<void> {
    await store.createTable(
      "stg_transformed",
      columns.map((name) => ({ name, duckDbType: "VARCHAR" })),
    );
    await store.insertBatch("stg_transformed", [
      Object.fromEntries(columns.map((c) => [c, `${c}-v`])),
    ]);
  }

  it("enforces requiredColumns in load(): a missing override column throws", async () => {
    await stageOverrideColumns(["ColumnA", "ColumnB"]);
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({
      entity: "Customer Comment",
      requiredColumns: ["ColumnA", "ColumnB", "ColumnC"],
      output,
    });
    await adapter.connect(target);
    const err = await adapter.load(target, store, BASE_RUN, () => {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain('"Customer Comment"');
    expect((err as Error).message).toContain("ColumnC");
    expect(existsSync(output)).toBe(false);
  });

  it("does not require the built-in list when requiredColumns is set for a built-in entity", async () => {
    // Style's built-in list would demand StyleNo etc.; the override replaces it.
    await stageOverrideColumns(["ColumnA"]);
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({ entity: "Style", requiredColumns: ["ColumnA"], output });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    expect(readFileSync(output, "utf-8").split(/\r?\n/)[0]).toBe("ColumnA");
  });

  it("writes a multi-word entity with requiredColumns: override order first, extras after", async () => {
    await stageOverrideColumns(["Extra", "ColumnB", "ColumnA"]);
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({
      entity: "Customer Comment",
      requiredColumns: ["ColumnA", "ColumnB"],
      output,
    });
    await adapter.connect(target);
    const result = await adapter.load(target, store, BASE_RUN, () => {});
    expect(result.rowsLoaded).toBe(1);
    const lines = readFileSync(output, "utf-8").split(/\r?\n/);
    expect(lines[0]).toBe("ColumnA,ColumnB,Extra");
    expect(lines[1]).toBe("ColumnA-v,ColumnB-v,Extra-v");
  });

  it("accepts a template that uses the override names", async () => {
    await stageOverrideColumns(["ColumnA", "ColumnB"]);
    const templatePath = join(tmp, "tpl.csv");
    writeFileSync(templatePath, "ColumnB,ColumnA\n", "utf-8");
    const adapter = new BlueCherryTargetAdapter();
    const output = join(tmp, "out.csv");
    const target = bcTarget({
      entity: "Customer Comment",
      requiredColumns: ["ColumnA", "ColumnB"],
      template: templatePath,
      output,
    });
    await adapter.connect(target);
    await adapter.load(target, store, BASE_RUN, () => {});
    expect(readFileSync(output, "utf-8").split(/\r?\n/)[0]).toBe("ColumnB,ColumnA");
  });

  it("rejects a template that lacks an override column", async () => {
    await stageOverrideColumns(["ColumnA", "ColumnB"]);
    const templatePath = join(tmp, "tpl.csv");
    writeFileSync(templatePath, "ColumnA\n", "utf-8");
    const adapter = new BlueCherryTargetAdapter();
    const target = bcTarget({
      entity: "Customer Comment",
      requiredColumns: ["ColumnA", "ColumnB"],
      template: templatePath,
      output: join(tmp, "out.csv"),
    });
    await expect(adapter.load(target, store, BASE_RUN, () => {})).rejects.toThrow(
      /template is missing required columns: ColumnB/,
    );
  });

  describe("validateConfig", () => {
    const adapter = new BlueCherryTargetAdapter();

    it.each(["Style", "Vendor", "PurchaseOrder", "PODetail", "Season", "ColourSize"])(
      "warns for built-in entity %s without an override",
      (entity) => {
        const { warnings } = adapter.validateConfig(bcTarget({ entity }));
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain(`"${entity}"`);
        expect(warnings[0]).toContain("unverified placeholders");
        expect(warnings[0]).toContain("target.requiredColumns");
      },
    );

    it("returns no warnings when requiredColumns is set", () => {
      expect(
        adapter.validateConfig(bcTarget({ entity: "Customer Bill To", requiredColumns: ["X"] })),
      ).toEqual({ warnings: [] });
    });

    it("throws ConfigError for an unknown entity without an override", () => {
      expect(() => adapter.validateConfig(bcTarget({ entity: "Customer Bill To" }))).toThrow(
        ConfigError,
      );
    });

    it("throws ConfigError when entity is missing", () => {
      expect(() => adapter.validateConfig(bcTarget({ entity: undefined }))).toThrow(
        /requires `entity`/,
      );
    });

    it("throws ConfigError when requiredColumns repeats a name", () => {
      expect(() =>
        adapter.validateConfig(
          bcTarget({ requiredColumns: ["ColumnA", "ColumnB", "ColumnA", "ColumnA"] }),
        ),
      ).toThrow(/lists ColumnA more than once/);
    });

    it("throws ConfigError for an empty override that bypassed the schema", () => {
      expect(() => adapter.validateConfig(bcTarget({ requiredColumns: [] }))).toThrow(
        /requiredColumns .* is empty/,
      );
    });
  });

  it("connect() accepts a multi-word entity when requiredColumns is set", async () => {
    const adapter = new BlueCherryTargetAdapter();
    await expect(
      adapter.connect(bcTarget({ entity: "Customer Comment", requiredColumns: ["ColumnA"] })),
    ).resolves.toBeUndefined();
  });
});
