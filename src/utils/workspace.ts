// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * Workspace containment: the single check that decides whether a path a
 * pipeline touches sits inside a workspace root.
 *
 * Callers that sandbox sluice (sluice-mcp's `SLUICE_WORKSPACE`, for example)
 * pass the root; the CLI passes none, and the check is then a plain resolver.
 *
 * The comparison is made on real paths, not on the text of the path:
 *
 * - The root is passed through `fs.realpathSync.native`.
 * - The target may not exist yet (an output directory a run will create), so
 *   its deepest EXISTING ancestor is resolved, and the missing tail is
 *   appended to that. A symlink or junction anywhere in the existing part is
 *   therefore followed before the comparison, and one that points outside the
 *   root is refused.
 * - An existing entry that cannot be resolved (a dangling link, a link loop)
 *   is refused rather than skipped, since a later write could follow it.
 *
 * Containment is tested on whole path segments: `..` or `../…` is outside,
 * while a folder named `..foo` inside the root is inside.
 *
 * Windows `\\?\` (and `\\?\UNC\`) prefixes are stripped from both sides first,
 * so a root written in long-path form compares equal to the same folder
 * written normally.
 *
 * Errors carry no paths: neither the root nor the target is echoed, because
 * the caller may hand the message to an untrusted client.
 *
 * Accepted limit: the check runs before the caller's read or write, so a link
 * created inside the root between the two (TOCTOU) is not caught. Nothing in
 * sluice creates links.
 */

import * as fs from "node:fs";
import * as path from "node:path";

import { PipelineError } from "./errors.js";

/** Why {@link resolveContainedPath} refused a path. */
export type WorkspaceContainmentReason = "outside" | "invalid-root" | "unresolvable";

export class WorkspaceContainmentError extends PipelineError {
  constructor(
    public readonly reason: WorkspaceContainmentReason,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Strip a Windows `\\?\` or `\\?\UNC\` long-path prefix. Exported for tests;
 * applied by {@link resolveContainedPath} only on Windows, where the prefix
 * has that meaning.
 */
export function stripLongPathPrefix(p: string): string {
  if (p.startsWith("\\\\?\\UNC\\")) return `\\\\${p.slice("\\\\?\\UNC\\".length)}`;
  if (p.startsWith("\\\\?\\")) return p.slice("\\\\?\\".length);
  return p;
}

function normaliseInput(p: string): string {
  return process.platform === "win32" ? stripLongPathPrefix(p) : p;
}

function realpath(p: string): string {
  return normaliseInput(fs.realpathSync.native(p));
}

function errnoCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err ? String(err.code) : undefined;
}

/**
 * Resolve `p` through the real path of its deepest existing ancestor.
 * Returns the resolved path with any not-yet-existing tail appended.
 */
function realpathOfDeepestExisting(p: string): string {
  const tail: string[] = [];
  let current = p;
  for (;;) {
    try {
      const real = realpath(current);
      return tail.length === 0 ? real : path.join(real, ...tail);
    } catch (err) {
      const code = errnoCode(err);
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw new WorkspaceContainmentError("unresolvable", "Path cannot be resolved");
      }
      // ENOENT also covers a dangling link: the entry exists, its target does
      // not. lstat tells the two apart.
      let entryExists = false;
      try {
        fs.lstatSync(current);
        entryExists = true;
        // intentional: lstat failing means the entry is missing; keep walking up.
      } catch {
        entryExists = false;
      }
      if (entryExists) {
        throw new WorkspaceContainmentError(
          "unresolvable",
          "Path contains a link that cannot be resolved",
        );
      }
      const parent = path.dirname(current);
      if (parent === current) {
        throw new WorkspaceContainmentError("unresolvable", "Path cannot be resolved");
      }
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

/** True when `child` is `parent` or sits below it, compared segment by segment. */
function isContained(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  if (path.isAbsolute(rel)) return false; // different drive or UNC share
  return rel !== ".." && !rel.startsWith(`..${path.sep}`);
}

/**
 * Resolve `target` and, when `workspaceRoot` is given, assert that it sits
 * inside that root.
 *
 * - `target` may be absolute or relative; a relative target resolves against
 *   the process's working directory. Callers that need another base resolve
 *   against it first (`path.resolve(base, p)`).
 * - With no root (`undefined`, `null` or `""`) this is a no-op resolver, so
 *   the CLI behaves as before.
 * - Returns the resolved, normalised path as written (links are followed for
 *   the check, not in the result).
 * - Throws {@link WorkspaceContainmentError} when the root is not an absolute,
 *   existing directory, when the target resolves outside it, or when the
 *   target runs through a link that cannot be resolved. The message never
 *   contains a path.
 */
export function resolveContainedPath(
  workspaceRoot: string | null | undefined,
  target: string,
): string {
  const resolved = path.resolve(normaliseInput(target));
  if (workspaceRoot === undefined || workspaceRoot === null || workspaceRoot === "") {
    return resolved;
  }

  const root = normaliseInput(workspaceRoot);
  if (!path.isAbsolute(root)) {
    throw new WorkspaceContainmentError("invalid-root", "Workspace root must be an absolute path");
  }
  let realRoot: string;
  try {
    realRoot = realpath(root);
    if (!fs.statSync(realRoot).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new WorkspaceContainmentError(
      "invalid-root",
      "Workspace root does not exist or is not a directory",
    );
  }

  const realTarget = realpathOfDeepestExisting(resolved);
  if (!isContained(realRoot, realTarget)) {
    throw new WorkspaceContainmentError("outside", "Path is outside the workspace");
  }
  return resolved;
}
