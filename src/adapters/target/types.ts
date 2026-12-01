// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

import type { RunConfig, TargetConfig } from "../../config/types.js";
import type { StagingStore } from "../../staging/index.js";

export interface TargetAdapter {
  readonly id: string;

  connect(config: TargetConfig): Promise<void>;

  /**
   * Optional config-load check. When present, `ConfigLoader.load` calls it once
   * the pipeline has parsed and the adapter id is known to be registered — so a
   * target misconfiguration surfaces at `sluice validate` and at the start of a
   * run, not after extract, DQ and transform have already been paid for.
   *
   * Throw a `ConfigError` to reject the config. Return `warnings` for problems
   * that should not stop the run; the loader logs each one at `warn`.
   *
   * It must be synchronous and side-effect free: it sees only the config, not a
   * connection or the staging store. `connect()` and `load()` keep their own
   * checks as the backstop. Adapters that omit it are unaffected.
   */
  validateConfig?(config: TargetConfig): TargetConfigValidation;

  load(
    config: TargetConfig,
    store: StagingStore,
    runConfig: RunConfig,
    onProgress: (rows: number) => void,
  ): Promise<LoadResult>;

  disconnect(): Promise<void>;
}

export interface TargetConfigValidation {
  /** Non-fatal problems with the target config, each logged at `warn` by the loader. */
  warnings: string[];
}

export interface LoadResult {
  rowsLoaded: number;
  rowsFailed: number;
  /** Set for file-based targets (csv, ifs, bluecherry). */
  outputPath?: string;
}
