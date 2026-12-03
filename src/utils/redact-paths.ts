// SPDX-License-Identifier: Elastic-2.0
// Copyright (c) 2026 Caracal Lynx Limited

/**
 * Rewrite absolute filesystem paths in log text so a captured log does not
 * carry the machine's directory layout (DAG-439). Run logs end up in support
 * tickets, CI artifacts and pasted bug reports, where no scan runs; one was
 * once committed to the public mirror (DAG-416).
 *
 * - A path under the working directory becomes relative to it (`out/x.csv`).
 * - A path under sluice's own install becomes `<sluice>/…`, so stack frames
 *   stay readable.
 * - Any other absolute path keeps only its last segment: `<path>/x.csv`.
 *
 * `file://` URLs (which Node uses in ESM stack frames) are handled the same
 * way. A path containing spaces is cut at the first space, because nothing
 * in free text marks where such a path ends; only the part before the space
 * is rewritten.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";

// Characters that end a path in free text: whitespace, quotes, brackets, and
// `:` so a stack frame's `:line:col` suffix is left alone.
const SEG = String.raw`[^\s'"\x60()<>\[\]{},;|*?:\\/]`;
const SEP = String.raw`[\\/]`;

const ABSOLUTE_PATH = new RegExp(
  [
    // A file URL, with or without a drive letter after the third slash.
    String.raw`file:\/\/\/?(?:[A-Za-z]:\/)?(?:${SEG}+\/)*${SEG}*`,
    // A drive letter, a colon and either slash. Not preceded by a letter or
    // digit, so a word ending in a colon is not read as a drive.
    String.raw`(?<![A-Za-z0-9])[A-Za-z]:${SEP}(?:${SEG}+${SEP}?)*`,
    // \\server\share\a
    String.raw`(?<![\w\\])\\\\${SEG}+(?:\\${SEG}+)*`,
    // /a/b, but not a URL (https://h/a), a relative path (./a, ../a, a/b) or ~/a
    String.raw`(?<![\w.~:/\\-])\/${SEG}+(?:\/${SEG}*)*`,
  ].join("|"),
  "g",
);

const SLUICE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function toPath(match: string): string {
  if (!match.startsWith("file:")) return match;
  try {
    return fileURLToPath(match);
  } catch {
    // intentional: a malformed file URL is still redacted, by its text.
    return match.replace(/^file:\/\/\/?/, "/");
  }
}

function isUnder(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}

function rewrite(match: string, cwd: string): string {
  const raw = toPath(match);
  // Only a path this platform treats as absolute can be placed relative to the
  // cwd or the install. A Windows-form path seen on POSIX is not absolute
  // there, and resolving it would graft the whole of it onto the cwd, so it
  // falls through to being cut. (On Windows, "/a/b" is absolute on the
  // current drive and is handled normally.)
  if (path.isAbsolute(raw)) {
    const abs = path.resolve(raw);
    if (abs === cwd) return ".";
    if (isUnder(cwd, abs)) return path.relative(cwd, abs);
    if (abs === SLUICE_ROOT || isUnder(SLUICE_ROOT, abs)) {
      const rel = path.relative(SLUICE_ROOT, abs);
      return rel === "" ? "<sluice>" : `<sluice>/${rel.split(path.sep).join("/")}`;
    }
  }
  const base = raw
    .split(/[\\/]/)
    .filter((s) => s.length > 0)
    .pop();
  return base === undefined ? "<path>" : `<path>/${base}`;
}

/** Rewrite every absolute path in `text`; see the module comment. */
export function redactAbsolutePaths(text: string, cwd: string = process.cwd()): string {
  return text.replace(ABSOLUTE_PATH, (m) => rewrite(m, cwd));
}

/**
 * Apply {@link redactAbsolutePaths} to every string inside a log value.
 * Plain objects and arrays are walked; other objects (Buffers, class
 * instances) are left as they are. Depth is capped as a guard against
 * deeply nested or cyclic values.
 */
export function redactPathsDeep(value: unknown, cwd: string = process.cwd(), depth = 0): unknown {
  if (typeof value === "string") return redactAbsolutePaths(value, cwd);
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redactPathsDeep(v, cwd, depth + 1));
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = redactPathsDeep(v, cwd, depth + 1);
  return out;
}
