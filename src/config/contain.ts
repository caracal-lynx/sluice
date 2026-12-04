// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * Workspace containment for the paths a pipeline config names (DAG-436).
 *
 * A host that runs pipelines written by a less-trusted party (an MCP server,
 * say) passes a workspace root. Every path field the engine reads or writes is
 * then resolved and checked by {@link resolveContainedPath} before any I/O
 * happens. With no root this module changes nothing, so the CLI behaves as
 * before.
 *
 * Relative paths keep their existing meaning: they resolve against the
 * process's working directory, not the YAML's folder. Only `dq.rulesFile` is
 * YAML-relative, and the loader contains that one itself.
 */

import { resolveContainedPath } from "../utils/workspace.js";
import type { Lookup, Pipeline } from "./schema.js";

/** The literal `target.template` value that means "no template file". */
const DEFAULT_TEMPLATE = "default";

/** `run.stagingDb` values that never touch the filesystem. */
function isInMemoryStaging(stagingDb: string): boolean {
  return stagingDb === "" || stagingDb === ":memory:";
}

/**
 * Return a copy of `config` with every path field resolved to an absolute
 * path inside `workspaceRoot`. Throws `WorkspaceContainmentError` (no paths in
 * the message) on the first field that resolves outside it.
 *
 * Covered: `source.file`, `sources[].file`, `transform.lookups[].source.file`,
 * `prep.lookups[].source.file`, `target.output`, `target.template`,
 * `run.outputDir`, `run.stagingDb`, `dq.rejectionFile`, `prep.summaryFile`.
 * Paths derived from `run.outputDir` are built from `pipeline.name` and
 * source ids, which the schema restricts to `[a-z0-9-]`, so containing the
 * directory contains them; the runners still check them at the point of use
 * to catch a link inside the directory.
 *
 * With no root (`undefined`, `null` or `""`) the same object is returned.
 */
export function containPipelinePaths(
  config: Pipeline,
  workspaceRoot: string | null | undefined,
): Pipeline {
  if (workspaceRoot === undefined || workspaceRoot === null || workspaceRoot === "") {
    return config;
  }
  const contain = (p: string): string => resolveContainedPath(workspaceRoot, p);
  const containFile = <T extends { file?: string | undefined }>(s: T): T =>
    s.file === undefined ? s : { ...s, file: contain(s.file) };
  const containLookups = (lookups: Lookup[]): Lookup[] =>
    lookups.map((l) => ({ ...l, source: containFile(l.source) }));

  const run = { ...config.run, outputDir: contain(config.run.outputDir) };
  if (!isInMemoryStaging(run.stagingDb)) run.stagingDb = contain(run.stagingDb);

  const target = { ...config.target };
  if (target.output !== undefined) target.output = contain(target.output);
  if (target.template !== undefined && target.template !== DEFAULT_TEMPLATE) {
    target.template = contain(target.template);
  }

  const dq = { ...config.dq };
  if (dq.rejectionFile !== undefined) dq.rejectionFile = contain(dq.rejectionFile);

  const out: Pipeline = {
    ...config,
    run,
    target,
    dq,
    transform: { ...config.transform, lookups: containLookups(config.transform.lookups) },
  };
  if (config.source !== undefined) out.source = containFile(config.source);
  if (config.sources !== undefined) out.sources = config.sources.map(containFile);
  if (config.prep !== undefined) {
    const prep = { ...config.prep, lookups: containLookups(config.prep.lookups) };
    if (prep.summaryFile !== undefined) prep.summaryFile = contain(prep.summaryFile);
    out.prep = prep;
  }
  return out;
}
