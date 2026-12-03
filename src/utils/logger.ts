// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

import pino from "pino";

import { redactAbsolutePaths, redactPathsDeep } from "./redact-paths.js";

/**
 * True while debug output is on: `LOG_LEVEL=debug` (or `trace`) at start-up,
 * or `--log-level debug`, which sets `logger.level` after this module loads.
 * Read on every record, so a later level change takes effect at once.
 */
function isDebugEnabled(): boolean {
  return logger.isLevelEnabled("debug");
}

function redactUnlessDebug<T>(value: T): T {
  // Same shape in, same shape out: only string leaves are rewritten.
  return isDebugEnabled() ? value : (redactPathsDeep(value) as T);
}

/**
 * Route all pino output to stderr so stdout stays dedicated to the progress
 * bar rendered by `ProgressReporter`. This matches how tools like git, cargo,
 * and npm separate streams:
 *
 *   stdout  → progress feedback and final summary (from ProgressReporter)
 *   stderr  → all structured log records (info, warn, error, fatal)
 *
 * Operators who want just the logs in a file can use `2>run.log`; the bar
 * stays visible on the terminal.
 *
 * Captured logs travel (support tickets, CI artifacts, bug reports), so they
 * are kept free of machine detail (DAG-439):
 *
 * - `base: null` drops pino's default `pid` and `hostname` fields. Nothing in
 *   the monorepo reads either.
 * - Unless debug is on, absolute paths in the message, in logged fields and in
 *   serialised errors (message, stack, `path`, causes) are rewritten relative
 *   to the working directory, or cut to their last segment. With debug on,
 *   records are written as they are.
 */
export const logger: pino.Logger = pino(
  {
    level: process.env["LOG_LEVEL"] ?? "info",
    base: null,
    serializers: {
      err: (err: Error) => {
        const serialised = pino.stdSerializers.err(err);
        // pino's serialised error is not a plain object, so copy its
        // enumerable fields (type, message, stack, cause, path, ...) first.
        return isDebugEnabled() ? serialised : redactPathsDeep({ ...serialised });
      },
    },
    formatters: {
      log: (obj: Record<string, unknown>) => redactUnlessDebug(obj),
    },
    hooks: {
      logMethod(this: pino.Logger, args: Parameters<pino.LogFn>, method: pino.LogFn): void {
        const redacted = isDebugEnabled()
          ? args
          : args.map((a) => (typeof a === "string" ? redactAbsolutePaths(a) : a));
        // `args` is pino's own argument list, passed back unchanged in shape.
        method.apply(this, redacted as Parameters<pino.LogFn>);
      },
    },
  },
  pino.destination({ fd: 2, sync: false }),
);
