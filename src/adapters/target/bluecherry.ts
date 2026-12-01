// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * BlueCherry (CGS) ERP target adapter.
 *
 * Validates that every required column for the target exists in
 * stg_transformed, then writes a CSV honouring:
 *   - default includeHeader: true
 *   - default dateFormat: MM/DD/YYYY
 *   - any column whose name ends with `Date` (case-insensitive) auto-formatted
 *   - nullValue for null/undefined cells
 *   - template: 'default' → required columns + any extra stg_transformed columns
 *   - template: '<path>'  → first line of the CSV file is the column order; it
 *     must contain every required column
 *
 * The required columns are `target.requiredColumns` when set — `entity` is then
 * a free label — and otherwise the built-in list for `entity`.
 *
 * Three checks, at three times:
 *   - `validateConfig()` runs inside `ConfigLoader.load`, before any extract. It
 *     rejects a target with no usable column list and warns when a built-in
 *     list is used.
 *   - `connect()` repeats the config check as a backstop for callers that
 *     bypass the loader.
 *   - `load()` checks the columns against stg_transformed and the template —
 *     that needs the store, which only `load()` receives.
 */

import * as fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import { stringify } from "csv-stringify/sync";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";

import type { RunConfig, TargetConfig } from "../../config/types.js";
import type { StagingStore } from "../../staging/index.js";
import { ConfigError, LoadError } from "../../utils/errors.js";
import { logger } from "../../utils/logger.js";
import { stringifyValue } from "../../utils/stringify.js";
import type { LoadResult, TargetAdapter, TargetConfigValidation } from "./types.js";

dayjs.extend(customParseFormat);

const STAGING_TABLE = "stg_transformed";

// UNVERIFIED PLACEHOLDERS. These column names are internal conventions that
// have never been checked against a real BlueCherry import layout. They are
// kept only so existing pipelines keep running: using one without
// `target.requiredColumns` logs a warning at config load (see validateConfig),
// and `target.requiredColumns` replaces the list outright. Do not add entities
// or columns here; configure them per target instead.
const REQUIRED_COLUMNS: Readonly<Record<string, string[]>> = Object.freeze({
  Style: ["StyleNo", "StyleDesc", "Division", "Season", "CostPrice", "RetailPrice", "ActiveFlag"],
  Vendor: ["VendorNo", "VendorName", "Country", "CurrencyCode"],
  PurchaseOrder: ["PONumber", "VendorNo", "Season", "OrderDate", "DeliveryDate"],
  PODetail: ["PONumber", "StyleNo", "ColourCode", "SizeCode", "Quantity", "CostPrice"],
  Season: ["SeasonCode", "SeasonDesc", "StartDate", "EndDate"],
  ColourSize: ["StyleNo", "ColourCode", "ColourDesc", "SizeCode", "SizeDesc"],
});

function unverifiedBuiltInWarning(entity: string): string {
  return (
    `bluecherry: entity "${entity}" is using the built-in required-column list, ` +
    `whose column names are unverified placeholders that have not been checked against ` +
    `a real BlueCherry import layout. Set target.requiredColumns to the columns your ` +
    `BlueCherry import actually requires.`
  );
}

/**
 * Resolve the required-column list for a target, or throw ConfigError when
 * there is none. Shared by validateConfig(), connect() and load() so the three
 * can never disagree about what is required.
 */
function resolveRequiredColumns(config: TargetConfig): {
  columns: readonly string[];
  builtIn: boolean;
} {
  if (!config.entity) {
    throw new ConfigError("bluecherry target requires `entity`");
  }
  if (config.requiredColumns !== undefined) {
    if (config.requiredColumns.length === 0) {
      throw new ConfigError(
        `bluecherry: target.requiredColumns for entity "${config.entity}" is empty. ` +
          `List the columns the BlueCherry import requires.`,
      );
    }
    const duplicates = config.requiredColumns.filter(
      (c, i, all) => all.indexOf(c) !== i && all.lastIndexOf(c) === i,
    );
    if (duplicates.length > 0) {
      // A repeated name would be written as a repeated CSV column.
      throw new ConfigError(
        `bluecherry: target.requiredColumns for entity "${config.entity}" lists ` +
          `${duplicates.join(", ")} more than once.`,
      );
    }
    return { columns: config.requiredColumns, builtIn: false };
  }
  const builtIn = REQUIRED_COLUMNS[config.entity];
  if (builtIn === undefined) {
    throw new ConfigError(
      `bluecherry: entity "${config.entity}" has no built-in required-column list. ` +
        `Set target.requiredColumns to the columns your BlueCherry import requires. ` +
        `Built-in entities: ${Object.keys(REQUIRED_COLUMNS).join(", ")}.`,
    );
  }
  return { columns: builtIn, builtIn: true };
}

function isDateColumn(name: string): boolean {
  return name.toLowerCase().endsWith("date");
}

function reformatIfDate(colName: string, value: unknown, outputFormat: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isDateColumn(colName)) return stringifyValue(value);
  const parsed = dayjs(stringifyValue(value));
  if (!parsed.isValid()) return stringifyValue(value);
  return parsed.format(outputFormat);
}

export class BlueCherryTargetAdapter implements TargetAdapter {
  readonly id = "bluecherry";

  validateConfig(config: TargetConfig): TargetConfigValidation {
    const { builtIn } = resolveRequiredColumns(config);
    // resolveRequiredColumns has already thrown if entity is missing.
    return { warnings: builtIn ? [unverifiedBuiltInWarning(config.entity ?? "")] : [] };
  }

  async connect(config: TargetConfig): Promise<void> {
    // Validation only — but the TargetAdapter contract is async and callers
    // (and tests) consume failures via `.rejects`, so keep this genuinely
    // async rather than throwing synchronously.
    await Promise.resolve();
    // Backstop for callers that bypass ConfigLoader. The column check itself
    // needs the store, so it runs inside load().
    resolveRequiredColumns(config);
  }

  async disconnect(): Promise<void> {
    await Promise.resolve();
    // nothing to release
  }

  async load(
    config: TargetConfig,
    store: StagingStore,
    _runConfig: RunConfig,
    onProgress: (rows: number) => void,
  ): Promise<LoadResult> {
    if (!config.output) {
      throw new LoadError("bluecherry target requires `output`");
    }
    const required = resolveRequiredColumns(config).columns;

    const staged = await store.columnNames(STAGING_TABLE);
    const missing = required.filter((c) => !staged.includes(c));
    if (missing.length > 0) {
      throw new ConfigError(
        `bluecherry: stg_transformed is missing required columns for entity "${config.entity}": ${missing.join(", ")}`,
      );
    }

    // Resolve column order from `template`
    let columnOrder: string[];
    if (config.template === "default" || config.template === undefined) {
      const extras = staged.filter((c) => !required.includes(c));
      columnOrder = [...required, ...extras];
    } else {
      try {
        const firstLine = readFileSync(config.template, "utf-8").split(/\r?\n/)[0] ?? "";
        columnOrder = firstLine
          .split(config.delimiter ?? ",")
          .map((c) => c.trim())
          .filter(Boolean);
      } catch (err) {
        throw new ConfigError(
          `bluecherry: failed to read template "${config.template}": ${err instanceof Error ? err.message : String(err)}`,
          err,
        );
      }
      const templateMissing = required.filter((c) => !columnOrder.includes(c));
      if (templateMissing.length > 0) {
        throw new ConfigError(
          `bluecherry: template is missing required columns: ${templateMissing.join(", ")}`,
        );
      }
    }

    const outputPath = path.resolve(config.output);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });

    const dateFormat = config.dateFormat ?? "MM/DD/YYYY";
    const nullValue = config.nullValue;
    const includeHeader = config.includeHeader ?? true;

    const rows = await store.query<Record<string, unknown>>(`SELECT * FROM "${STAGING_TABLE}"`);
    const csvRows: string[][] = [];
    if (includeHeader) csvRows.push(columnOrder);
    for (const row of rows) {
      csvRows.push(
        columnOrder.map((col) => {
          const formatted = reformatIfDate(col, row[col], dateFormat);
          return formatted === null ? nullValue : formatted;
        }),
      );
    }

    const csv = stringify(csvRows, { delimiter: config.delimiter ?? "," });
    await fs.writeFile(outputPath, csv, "utf-8");

    onProgress(rows.length);
    logger.debug(
      { outputPath, rowsLoaded: rows.length, entity: config.entity, columns: columnOrder.length },
      "bluecherry target: load complete",
    );

    return { rowsLoaded: rows.length, rowsFailed: 0, outputPath };
  }
}
