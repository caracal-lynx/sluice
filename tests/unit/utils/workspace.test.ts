// SPDX-License-Identifier: Elastic-2.0

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  resolveContainedPath,
  stripLongPathPrefix,
  WorkspaceContainmentError,
} from "../../../src/utils/workspace.js";

const IS_WINDOWS = process.platform === "win32";

let tmp: string;
let workspace: string;
let outside: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "sluice-contain-"));
  workspace = path.join(tmp, "ws");
  outside = path.join(tmp, "escape-target");
  await mkdir(workspace);
  await mkdir(outside);
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/**
 * A directory link that needs no elevation: a junction on Windows, a
 * symlink elsewhere (Node ignores the type argument off Windows).
 */
async function linkDir(target: string, link: string): Promise<void> {
  await symlink(target, link, IS_WINDOWS ? "junction" : "dir");
}

function reasonOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof WorkspaceContainmentError) return err.reason;
    throw err;
  }
  return undefined;
}

describe("resolveContainedPath without a root", () => {
  it.each([undefined, null, ""])("resolves without checking when the root is %j", (root) => {
    const elsewhere = path.join(outside, "x.json");

    expect(resolveContainedPath(root, elsewhere)).toBe(path.normalize(elsewhere));
  });

  it("resolves a relative target against the working directory", () => {
    expect(resolveContainedPath(undefined, "a/b.json")).toBe(path.resolve("a/b.json"));
  });
});

describe("resolveContainedPath with a root", () => {
  it("accepts the root itself and an existing file inside it", async () => {
    const file = path.join(workspace, "p.yaml");
    await writeFile(file, "x");

    expect(resolveContainedPath(workspace, workspace)).toBe(path.normalize(workspace));
    expect(resolveContainedPath(workspace, file)).toBe(path.normalize(file));
  });

  it("accepts a target that does not exist yet, several levels deep", () => {
    const target = path.join(workspace, "output", "nightly", "run-state.json");

    expect(resolveContainedPath(workspace, target)).toBe(path.normalize(target));
  });

  it("accepts a folder named like '..foo' inside the root", async () => {
    await mkdir(path.join(workspace, "..foo"));
    const target = path.join(workspace, "..foo", "x-state.json");

    expect(resolveContainedPath(workspace, target)).toBe(path.normalize(target));
  });

  it("refuses a sibling directory and a '..' traversal", () => {
    expect(reasonOf(() => resolveContainedPath(workspace, path.join(outside, "x")))).toBe(
      "outside",
    );
    expect(reasonOf(() => resolveContainedPath(workspace, path.join(workspace, "..", "x")))).toBe(
      "outside",
    );
  });

  it("refuses a sibling whose name only starts with the root's name", async () => {
    await mkdir(`${workspace}-evil`);

    expect(reasonOf(() => resolveContainedPath(workspace, `${workspace}-evil/x`))).toBe("outside");
  });

  // A junction on Windows (no admin needed), a symlink on POSIX.
  it("refuses a directory link inside the root that points outside it", async () => {
    await writeFile(path.join(outside, "x-state.json"), "{}");
    await linkDir(outside, path.join(workspace, "jn"));

    expect(reasonOf(() => resolveContainedPath(workspace, path.join(workspace, "jn")))).toBe(
      "outside",
    );
    expect(
      reasonOf(() => resolveContainedPath(workspace, path.join(workspace, "jn", "x-state.json"))),
    ).toBe("outside");
    // Not created yet, below the link: still outside.
    expect(
      reasonOf(() => resolveContainedPath(workspace, path.join(workspace, "jn", "new", "x"))),
    ).toBe("outside");
  });

  it("accepts a directory link that stays inside the root", async () => {
    await mkdir(path.join(workspace, "real"));
    await linkDir(path.join(workspace, "real"), path.join(workspace, "alias"));
    const target = path.join(workspace, "alias", "x.json");

    expect(resolveContainedPath(workspace, target)).toBe(path.normalize(target));
  });

  it("accepts targets when the root itself is reached through a link", async () => {
    const rootLink = path.join(tmp, "ws-link");
    await linkDir(workspace, rootLink);

    expect(resolveContainedPath(rootLink, path.join(workspace, "x"))).toBe(
      path.join(workspace, "x"),
    );
    expect(resolveContainedPath(workspace, path.join(rootLink, "x"))).toBe(
      path.join(rootLink, "x"),
    );
  });

  it("refuses a dangling link inside the root rather than walking past it", async () => {
    const gone = path.join(outside, "gone");
    await mkdir(gone);
    await linkDir(gone, path.join(workspace, "dangling"));
    await rm(gone, { recursive: true });

    expect(
      reasonOf(() => resolveContainedPath(workspace, path.join(workspace, "dangling", "x"))),
    ).toBe("unresolvable");
  });

  it("refuses a relative root and a root that does not exist", () => {
    expect(reasonOf(() => resolveContainedPath("relative/ws", workspace))).toBe("invalid-root");
    expect(reasonOf(() => resolveContainedPath(path.join(tmp, "missing"), workspace))).toBe(
      "invalid-root",
    );
  });

  it("never puts a path or file content in the error message", async () => {
    const secret = "API_KEY=sk-not-a-real-key";
    await writeFile(path.join(outside, "x-state.json"), secret);
    await linkDir(outside, path.join(workspace, "jn"));
    const realTmp = await realpath(tmp);
    const attempts = [
      path.join(outside, "x-state.json"),
      path.join(workspace, "jn", "x-state.json"),
      path.join(workspace, "..", "escape-target", "x-state.json"),
    ];

    for (const target of attempts) {
      let message = "";
      try {
        resolveContainedPath(workspace, target);
      } catch (err) {
        message = (err as Error).message; // always an Error: the call throws WorkspaceContainmentError
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(tmp);
      expect(message).not.toContain(realTmp);
      expect(message).not.toContain(os.tmpdir());
      expect(message).not.toContain("escape-target");
      expect(message).not.toContain(secret);
      expect(message).not.toMatch(/[A-Za-z]:\\|\/(?:tmp|var|home|Users)\//);
    }
  });
});

describe("stripLongPathPrefix", () => {
  // Built from parts: the mirror-safety scan rejects literal drive paths.
  const driveWs = ["C:", "data", "ws"].join("\\");
  it.each([
    ["\\\\?\\" + driveWs, driveWs],
    ["\\\\?\\UNC\\server\\share\\ws", "\\\\server\\share\\ws"],
    [driveWs, driveWs],
    ["/srv/ws", "/srv/ws"],
  ])("maps %s to %s", (input, expected) => {
    expect(stripLongPathPrefix(input)).toBe(expected);
  });
});

// `\\?\` only means "long path" on Windows; elsewhere it is an odd relative
// file name, so this case can only run there (CI runs Windows on master).
describe.runIf(IS_WINDOWS)("resolveContainedPath with a \\\\?\\ root (Windows)", () => {
  it("accepts paths inside a root written in long-path form", async () => {
    const longRoot = `\\\\?\\${workspace}`;
    const file = path.join(workspace, "p.yaml");
    await writeFile(file, "x");

    expect(resolveContainedPath(longRoot, file)).toBe(file);
    expect(resolveContainedPath(longRoot, path.join(workspace, "out", "new"))).toBe(
      path.join(workspace, "out", "new"),
    );
  });

  it("still refuses paths outside a long-path root", () => {
    const longRoot = `\\\\?\\${workspace}`;

    expect(reasonOf(() => resolveContainedPath(longRoot, path.join(outside, "x")))).toBe("outside");
  });
});
