# @caracal-lynx/sluice

## 0.16.0

### Minor Changes

- [#321](https://github.com/caracal-lynx/data-gubbins/pull/321) [`bac0b5f`](https://github.com/caracal-lynx/data-gubbins/commit/bac0b5f72ae1fe0951a07ee9b63b2f0c99dda8f2) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Move the pipeline config schema to zod 4 (DAG-221).
  
  **Type change for consumers.** `@caracal-lynx/sluice` re-exports its Zod schema objects
  (`PipelineSchema`, `SourceSchema`, `DqSchema`, `TargetSchema`, `RunSchema` and the rest). They
  are now zod 4 schemas, so their TypeScript types are zod 4's (`ZodObject`, `ZodDefault`, … from
  `zod` v4) rather than zod 3's. Code that only calls `.parse()` / `.safeParse()` or uses the
  exported `z.infer` types (`Pipeline`, `SourceConfig`, `RunConfig`, …) needs no change. Code that
  composes these schemas with its own zod (for example `SourceSchema.extend(...)` or passing them
  to a zod 3 API) must use zod 4 as well; mixing a zod 3 and a zod 4 schema in one expression does
  not typecheck.
  
  **Validation behaviour is unchanged for valid configs.** Every default still applies when its
  key is omitted, including the whole `run` block. `ZodError` messages for invalid configs follow
  zod 4's wording (for example `Invalid input: expected string, received number` instead of
  `Expected string, received number`, and `Unrecognized key: "x"` instead of
  `Unrecognized key(s) in object: 'x'`). Paths are unchanged.
  
  **Security.** This drops zod 3.25.76, which is affected by GHSA-mrhx-c7xc-m3w5. sluice now depends
  on `zod ^4.6.6`, the first fixed release, in which a `.max()` bound stops validation of an
  oversized collection early. sluice validates operator-authored pipeline YAML, which is trusted input.

## 0.15.0

### Minor Changes

- [#300](https://github.com/caracal-lynx/data-gubbins/pull/300) [`c644773`](https://github.com/caracal-lynx/data-gubbins/commit/c644773075116defe6bce0d86d85a802a48ab98c) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - New optional `workspaceRoot` for hosts that run pipeline YAML they do not fully trust (DAG-436). Pass it to `ConfigLoader.load(yaml, known, { workspaceRoot })` or in `RunOverrides` for `PipelineRunner` / `MultiSourcePipelineRunner` `run()` and `profile()`. With a root, every path the pipeline names must resolve inside it, or the call fails with `WorkspaceContainmentError` before that path is read or written: the pipeline file, plugin dirs, `source.file`, `sources[].file`, `transform.lookups[].source.file`, `prep.lookups[].source.file`, `dq.rulesFile`, `dq.rejectionFile`, `prep.summaryFile`, `run.outputDir` (and the state, profile, DQ summary, rejection, prep summary and DuckDB files written under it), `run.stagingDb`, `target.output` and `target.template`. The check runs again after run overrides are applied. Links are followed, and error messages contain no paths. `containPipelinePaths(config, workspaceRoot)` is exported for hosts that load configs themselves. Without a root nothing changes: no path is checked or rewritten.

- [#298](https://github.com/caracal-lynx/data-gubbins/pull/298) [`095659e`](https://github.com/caracal-lynx/data-gubbins/commit/095659e0cff682093970b15338a83ffb7113ae7c) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - sluice's logs no longer carry the machine's hostname, process id or absolute paths (DAG-439). Run logs get pasted into support tickets and bug reports, and kept as CI artifacts, where nothing scans them.
  
  - **`hostname` and `pid` are gone from every log record.** If you parse sluice's JSON logs and read either field, it is no longer there.
  - **Unless debug is on, absolute paths are rewritten.** This covers log messages, logged fields and serialised errors (message, stack trace, `path`, causes). A path under the working directory becomes relative to it. A path inside sluice's own install becomes `<sluice>/…`. Any other path keeps only its last segment, as `<path>/file.csv`. A path containing a space is rewritten only up to the space.
  - **With `--log-level debug` or `LOG_LEVEL=debug`, records are written unchanged,** full paths included. `--silent` forces the level to `error`, so it turns debug off.

### Patch Changes

- [#302](https://github.com/caracal-lynx/data-gubbins/pull/302) [`8ba67b1`](https://github.com/caracal-lynx/data-gubbins/commit/8ba67b1c5d5eefc06b54fb72ff93bdbd2266f444) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - PLUGINS.md's Tier 3 worked example no longer registers a rule named `ukPostcode` (DAG-399). That id belongs to a built-in check, and the DQ engine looks up built-ins before plugin rules, so a copied plugin rule with that name was never called. The example's stricter postcode rule is now `ukPostcodeStrict`, and a test loads the example as written and checks that each rule it registers is the one that runs.

## 0.14.0

### Minor Changes

- [#289](https://github.com/caracal-lynx/data-gubbins/pull/289) [`6ae24c3`](https://github.com/caracal-lynx/data-gubbins/commit/6ae24c36c52a0bb9fa7a311331c87928113cb520) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - `bluecherry` targets take a new `requiredColumns` option, and the built-in column lists now warn (DAG-419).
  
  - **`target.requiredColumns`** sets the columns `load()` requires in `stg_transformed` and in any `template`. It overrides the built-in list for `entity`, which becomes a free label, so multi-word entity names such as `Customer Comment` now work.
  - **The six built-in lists warn at config load.** Their column names are unverified placeholders, never checked against a real BlueCherry import layout. A target that uses one without `requiredColumns` still runs, but `sluice validate` and every run now log a warning that names the entity. The lists themselves are unchanged.
  - **Unknown entities fail at config load**, not after the run. An entity with no built-in list and no `requiredColumns` used to pass validation and throw at `connect()`, after extract, DQ and transform had run. It now fails in `ConfigLoader.load`, before any extract.
  - **Target adapters may define an optional `validateConfig(config)` hook**, which `ConfigLoader.load` calls. Existing adapters are unaffected.

- [#290](https://github.com/caracal-lynx/data-gubbins/pull/290) [`8c1050d`](https://github.com/caracal-lynx/data-gubbins/commit/8c1050d9a6d4c6c6c811e6d09966708a646c1def) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - The `rest` source adapter has a new `pagination.sizeParam` option naming the query parameter that carries `pageSize` (DAG-412). Before this, no setting controlled that name: `offset` always sent `limit`, `page` always sent `pageSize`, and `cursor` sent no page size at all, so a cursor API silently used its own default page size whatever `pageSize` said. The defaults are unchanged: `offset` still sends `limit`, `page` still sends `pageSize`, and `cursor` still sends no size unless `sizeParam` is set. When it is set, `cursor` sends it on every request, the first one included.
  
  The `rest` pagination docs now match what goes over the wire. The cursor example used `pageParam: limit` as if it set the size parameter, which nothing reads; it now uses `sizeParam: limit`. The offset example claimed `?skip=0&top=100` when the requests carried `?skip=0&limit=100`; it now sets `sizeParam: top` and says what is sent without it. The page example pointed `totalField` at a page count, but `totalField` is compared with the number of records fetched, so it now uses a total record count and says so. A new table documents every pagination key.
  
  If you copied the old cursor example, `pageParam: limit` still validates but does nothing: change it to `sizeParam: limit` to send the page size. A `sizeParam` that shares its name with `pageParam` (or with `cursorParam` in cursor mode) is rejected with a `SourceError` before the first request, because the size would overwrite the offset, page or cursor value.

- [#297](https://github.com/caracal-lynx/data-gubbins/pull/297) [`2749e1c`](https://github.com/caracal-lynx/data-gubbins/commit/2749e1cdf71bc516af1e6a78e0333bbcaa80fd7e) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - New export `resolveContainedPath(workspaceRoot, target)`, with `WorkspaceContainmentError`, the single check for whether a path sits inside a workspace root (DAG-440). It is a no-op resolver when no root is given, so nothing changes for the CLI. With a root, it compares real paths: the root and the deepest existing ancestor of the target are both resolved through `fs.realpath`, so a symbolic link or junction inside the root that points outside it is refused, and a target that does not exist yet is still checked. A folder whose name starts with `..` (such as `..foo`) counts as inside. Windows `\?\` long-path prefixes are normalised. Error messages contain no paths.

### Patch Changes

- [#292](https://github.com/caracal-lynx/data-gubbins/pull/292) [`0d200d7`](https://github.com/caracal-lynx/data-gubbins/commit/0d200d715e30e2597fe18543597d3012d2d7128f) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - README: the Tier 1 composite-rules example now includes the required top-level `version: "1.0"` in `shared/rules.yaml`. Without it, copying the example as written failed `sluice check` with a schema error on `version`.

## 0.13.1

### Patch Changes

- [#272](https://github.com/caracal-lynx/data-gubbins/pull/272) [`7b03c08`](https://github.com/caracal-lynx/data-gubbins/commit/7b03c0800a0c41d820eee81781478d80b27c9449) Thanks [@renovate](https://github.com/apps/renovate)! - Bump the `@duckdb/node-api` dependency to `~2.0.1-*`.

## 0.13.0

### Minor Changes

- [#232](https://github.com/caracal-lynx/data-gubbins/pull/232) [`a7e4c33`](https://github.com/caracal-lynx/data-gubbins/commit/a7e4c330d3ecdd222136b4906f0bbcec53513271) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Fix incremental mode silently dropping new rows. The next run's start used to be `lastRunAt`, the wall-clock time of the previous run. Legacy source timestamps usually lag far behind that, so any new row dated before "now" was skipped, with a clean exit.
  
  Incremental runs now write a `watermark` to the state file: the newest `incrementalField` value they extracted. The next run filters on that. `lastRunAt` is still written, but now only records when the run happened. A run that extracts nothing keeps the previous watermark. Multi-source pipelines track the watermark on `merge.incrementalSource`.
  
  **Upgrading:** an incremental pipeline whose state file was written by an earlier version has no `watermark` yet. Its first run on this version extracts **all** rows once, logs a warning, and then records a real watermark. This recovers any rows the old filter skipped. Make sure the target tolerates rows it has already loaded (for example `onConflict: upsert`), or set `run.incrementalSince` explicitly for that one run.

### Patch Changes

- [#237](https://github.com/caracal-lynx/data-gubbins/pull/237) [`0851c3f`](https://github.com/caracal-lynx/data-gubbins/commit/0851c3fa5f08fbeeeeafd07d67bd0da0a94ac3de) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - `loadEnv` (and so every `sluice` command, which loads `--env`, default `./.env`, on start-up) no longer lets dotenv print its own `injected env (N) from <path>` line. Under dotenv 17 that line, with a random advert, went to stdout and appeared even with `--silent`; under dotenv 18, which sluice 0.12.0 ships with, it goes to stderr as the one non-JSON line in the NDJSON log stream, which breaks piping stderr to `jq` or `pino-pretty`. Variables are loaded exactly as before.

- [#233](https://github.com/caracal-lynx/data-gubbins/pull/233) [`f34a256`](https://github.com/caracal-lynx/data-gubbins/commit/f34a2566db4498e7558862ce6c53b0518fb8e51c) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Harden `js:` expressions. They now run in a fresh `node:vm` context that holds no Sluice or Node.js objects: `row` is copied in, results are copied out, and `eval()`, `new Function()` and other code generation from strings are refused. Previously, built-ins passed into the context could be used to reach Node.js APIs and to compile code. One expression could also change shared built-ins such as `Math` for the rest of the process.
  
  Ordinary expressions are unaffected. Expressions that relied on `eval` or `Function` will now fail with an `ExpressionError`. `node:vm` is still not a security boundary, so only run pipelines with `js:` expressions whose author you trust (see the transforms reference and SECURITY.md).

- [#230](https://github.com/caracal-lynx/data-gubbins/pull/230) [`795bc84`](https://github.com/caracal-lynx/data-gubbins/commit/795bc84b6123bb252f9cee2749c1a080201b47df) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Fix `priority-override` merges silently blanking rows. When a key existed only in a lower-priority source, every output column for that row, the key included, came out empty, with no warning and a clean exit. Each field now comes from the highest-priority source that actually has a row for the key. As before, that source's nulls still win over values in lower-priority sources.

- [#239](https://github.com/caracal-lynx/data-gubbins/pull/239) [`8857231`](https://github.com/caracal-lynx/data-gubbins/commit/8857231c6fb7b0a601ad8475e6434a9a74c5f7b9) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Tier 3 plugin packages declared in `sluice.config.yaml` now resolve from the directory holding that file, so a package `npm install`ed in your project is found by a globally installed `sluice`. Before, `sluice check` and `sluice run` failed with `ERR_MODULE_NOT_FOUND` (exit 3) in exactly the setup PLUGINS.md documents. Resolution follows Node's ESM rules, so packages with an `import`-only `exports` map work; relative and absolute paths resolve against the config directory; and a package Sluice can see from its own install location still loads as before.

## 0.12.0

### Minor Changes

- [#210](https://github.com/caracal-lynx/data-gubbins/pull/210) [`102138d`](https://github.com/caracal-lynx/data-gubbins/commit/102138d55455a036842aa640e1d5e1d6ab5dd900) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade `@duckdb/node-api` from 1.5.6 to 2.0.0, which bundles the DuckDB 2.0 engine. sluice's staging store uses only APIs whose signatures are unchanged in v2, and the full suite passes on Linux (CI) and Windows.
  
  Released as a minor so that consumers pinned to `^0.11.0` stay on DuckDB 1.x until they opt in. The one behaviour change to know about is the storage format: DuckDB 1.x cannot open a database file written by 2.0. sluice rebuilds its staging database on every run, so this matters only if you keep a `.duckdb` file between runs and later open it with an older sluice or an older DuckDB CLI.

## 0.11.0

### Minor Changes

- [#115](https://github.com/caracal-lynx/data-gubbins/pull/115) [`abe6061`](https://github.com/caracal-lynx/data-gubbins/commit/abe6061dcbfc8481b7c7061c693472bc5dd7d0bc) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Allow plugin-contributed rule and adapter ids to be named in a pipeline config.
  
  `CheckSchema.type`, `source.adapter` and `target.adapter` were closed `z.enum`s, so an id registered by a Tier-2 file plugin or a Tier-3 npm package could never pass config validation — `ConfigLoader.load()` failed before the DQ engine, which has always consulted the plugin registry, could reach it. Three rule packs shipped with 201 passing tests and not one of their rules could be referenced from a pipeline YAML.
  
  The three fields are now open strings, and membership is checked in `ConfigLoader` against built-ins plus whatever is registered. An unknown id — including a typo in a built-in name — still fails at config-load time, now with a message naming the built-ins, the composite rules and the registered plugin ids.
  
  - Plugins are loaded **before** the config is validated in every runner and CLI path.
  - `ConfigLoader.load` takes an optional second argument carrying the registered rule ids; it stays static and every existing call site keeps working.
  - A composite rule may now wrap a plugin rule.
  - `CheckConfig["type"]`, `SourceConfig["adapter"]` and `TargetConfig["adapter"]` admit plugin ids while keeping editor autocomplete for the built-ins, so plugin packages no longer need a cast helper to construct one.
  - `sluice-mcp`'s `write_pipeline_yaml` loads plugins from the target directory and validates ids the same way, so it does not silently accept `notNul`.

### Patch Changes

- [#117](https://github.com/caracal-lynx/data-gubbins/pull/117) [`c2d07be`](https://github.com/caracal-lynx/data-gubbins/commit/c2d07beadc23c2aa029d43b92cf10c814a77e88f) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Correct the public docs about the domain rule packs. The commercial-support page named `@caracal-lynx/etl-rules-uk`, `-fashion` and `-date` by npm scope alongside `@caracal-lynx/sluice-enrich`, which is published — implying all four were installable packages. The three rule packs are `private: true` and are not on npm. They are now described as delivered with a paid engagement, which stays true after any future publish (they would be restricted, not public).
  
  Plugin syntax examples in the README and the plugin-system guide now use an `@example/` scope instead of naming packages a reader cannot install, and the DQ-rules page no longer tells readers to publish under Caracal Lynx's own npm scope.

## 0.10.1

### Patch Changes

- [#113](https://github.com/caracal-lynx/data-gubbins/pull/113) [`4c84f0e`](https://github.com/caracal-lynx/data-gubbins/commit/4c84f0e571a5610daba41f04074de6816b7044f8) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Drop `rest` from the `target.adapter` enum. No REST target adapter exists, so a pipeline naming it passed `sluice check` and then failed at load — after a full extract and transform. `sluice check` now rejects it up front. `rest` remains a valid **source** adapter. Added a test asserting the source and target enums match the adapter registries so they cannot drift apart again.

## 0.10.0

### Minor Changes

- [#111](https://github.com/caracal-lynx/data-gubbins/pull/111) [`2dafbd1`](https://github.com/caracal-lynx/data-gubbins/commit/2dafbd1bb72b9426e96c99483dbf22873cf02459) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Export `stringifyValue` from the package root.
  
  Tier-3 plugin rules receive `value: unknown` by contract, so every rule pack needs
  to render that as a string. The obvious `String(value)` yields `"[object Object]"`
  for a non-scalar cell and trips `@typescript-eslint/no-base-to-string`, and Sluice's
  own built-in rules already used this helper internally — it was simply not reachable
  from outside the package. Additive: no existing behaviour changes.

## 0.9.6

### Patch Changes

- [#96](https://github.com/caracal-lynx/data-gubbins/pull/96) [`14ac1b7`](https://github.com/caracal-lynx/data-gubbins/commit/14ac1b7fd552e476006740567cd92710f64017bb) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Move `@duckdb/node-api` from `^1.5.0-r.1` to `~1.5.5-r.4`, twelve releases forward.
  
  The caret was not holding a version deliberately — it could not resolve past
  `1.5.0-r.1` at all. Every version this package publishes is a semver prerelease
  (`-r.N`), and a prerelease satisfies a range only when some comparator shares its
  exact `[major,minor,patch]` tuple, so `^1.5.0-r.1` matched exactly one version and
  Renovate correctly offered nothing for six weeks. Silence read as "current"; it
  meant "frozen".
  
  `~` is the fix rather than a newer `^`, which would have been decorative:
  `^1.5.5-r.4` also matches exactly one version, and bare `*` and `>=1.5.0` match
  none. A tilde admits higher prereleases sharing the tuple, so `-r.N` rebuilds of
  the pinned DuckDB version arrive automatically while a DuckDB patch bump stays a
  deliberate decision — which is what `-r.N` means upstream.
  
  Staging is the only consumer: `src/staging/store.ts` is the sole importer of
  `@duckdb/node-api` and that is a documented invariant. Verified on Windows, where
  PR CI does not run — the native `win32-x64` binding loads, and the full suite is
  green (84 integration tests over real DuckDB staging, 473 unit tests, typecheck,
  build and lint). `1.5.5-r.4` also adds musl binding variants and `libc`
  constraints the old resolution did not carry.
  
  DAG-189.

## 0.9.5

### Patch Changes

- [#76](https://github.com/caracal-lynx/data-gubbins/pull/76) [`6cea65f`](https://github.com/caracal-lynx/data-gubbins/commit/6cea65f5e9b507cf9b440e9d7eaa411c047adbcc) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Correct repository metadata and documentation that still described the ten-repo era.

  `repository`, `homepage` and `bugs` on sluice-enrich, sluice-mcp, spigot, dredge and
  eslint-config pointed at repos archived on 2026-08-02, so every published package shipped
  links to a dead repository. They now point at `caracal-lynx/data-gubbins` with a
  `repository.directory` pointer to the package's path in the monorepo (DAG-255).

  `packages/sluice` is deliberately unchanged and still points at the public mirror — npm
  requires `repository` to be public and to match the publishing repo for provenance, and
  repointing it would leak a private repo's name and commit SHAs into the public Sigstore log.

  The public mirror also stopped advertising a contributor workflow it cannot honour: it
  accepts no pull requests and a clone of it cannot install, so `CONTRIBUTING.md` now says
  so plainly, the PR template is gone, and the Code of Conduct scopes itself to the issue
  tracker and Discussions (DAG-253). Issues, Discussions and the security disclosure route
  are unchanged and still wanted.

  Docs only — no runtime code changed. The sluice patch is what carries the corrected
  mirror-facing documents into the public repo on release.

## 0.9.4

### Patch Changes

- [#59](https://github.com/caracal-lynx/data-gubbins/pull/59) [`d17fb07`](https://github.com/caracal-lynx/data-gubbins/commit/d17fb07f117fad34d6e17a1aeb858354042c5edb) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Converge `js-yaml` on v5 across the workspace, removing the deliberate v4/v5 split (DAG-222).

  `sluice` moves from `js-yaml@^4.2.0` to `^5.2.3`, matching `sluice-mcp`, which has run v5 all along.
  Both floors are set to `5.2.3` rather than `5.2.1` on purpose: 5.2.2 carries GHSA "Quadratic CPU
  consumption in `!!omap`" (high), so the declared range must exclude it.
  No source change was needed — every call site in both packages already uses named imports
  (`{ load }`, `{ dump }`), and v5 only drops the default export. The public API is unchanged.

  `@types/js-yaml` is dropped from both packages: js-yaml v5 ships its own type declarations, so the
  `@types/js-yaml@^4.0.9` devDependency was redundant in `sluice` and wrong-major in `sluice-mcp`.

  The v4 requirement has not disappeared, it has moved to where it is actually consumed. `docs-site`
  now declares `js-yaml@^4.3.1` of its own, because astro's prerender bundle needs a default export.
  4.3.1 is the patched release on the v4 line for the same advisory.

- [#67](https://github.com/caracal-lynx/data-gubbins/pull/67) [`944bd65`](https://github.com/caracal-lynx/data-gubbins/commit/944bd654bd7f7f7e92e504a77827947da9a91aa5) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Narrow the `read-excel-file` dependency range from `^9.3.4` to `>=9.3.4 <9.3.5` (DAG-261).

  From 9.3.5 the reader stops surfacing Excel error cells: a cell containing `#DIV/0!` used to arrive
  as `#ERROR_#DIV/0!` and now returns an empty string, so a failed formula stages as blank and becomes
  indistinguishable from a genuinely empty cell.

  The range is consumer-visible, and `^9.3.4` asserted that any 9.x at or above 9.3.4 is acceptable —
  which is not true. Consumers resolving the caret would silently pick up the data-loss behaviour.

  The Renovate hold added alongside this stops Renovate _proposing_ a newer version; it does not
  constrain resolution. Lock file maintenance regenerates from the declared range, so the manifest is
  what actually binds.

## 0.9.3

### Patch Changes

- [#9](https://github.com/caracal-lynx/data-gubbins/pull/9) [`e41e82b`](https://github.com/caracal-lynx/data-gubbins/commit/e41e82b09ecc3846f238fa544b9d3303cefb05cb) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Canary release validating a mixed public/restricted publish. No functional change.

## 0.9.2

### Patch Changes

- [#4](https://github.com/caracal-lynx/data-gubbins/pull/4) [`e953593`](https://github.com/caracal-lynx/data-gubbins/commit/e9535931cf36eb0cdf63573f559d5460cad3fa11) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Stop emitting npm provenance attestations.

  sluice now publishes from the private `caracal-lynx/data-gubbins` monorepo rather than the public
  `caracal-lynx/sluice` repo. npm requires the `repository` field to be public **and** to match the
  repo publishing with provenance, and no value satisfies both: the public mirror does not match the
  publisher, and the publisher is private. Pointing `repository` at the monorepo would also write a
  private repo's name and commit SHAs into the public Sigstore transparency log.

  `repository` continues to point at the public mirror, which is where the source is actually readable.

## 0.9.1

### Patch Changes

- [#279](https://github.com/caracal-lynx/sluice/pull/279) [`3379d93`](https://github.com/caracal-lynx/sluice/commit/3379d937912ea1410cdb9bf1b50221b0eb5e82c1) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Fix xlsx error cells staging as `#ERROR_#DIV/0!` instead of `#DIV/0!`.

  `read-excel-file` prefixes Excel error codes with its own `#ERROR_` marker,
  which leaked into staged data in 0.9.0. The xlsx source adapter now strips it,
  restoring the value emitted before the reader swap (DAG-207).

  Found by adding the fixture coverage that 0.9.0 shipped without. Rich text,
  hyperlinks and formulas were verified to render identically to the previous
  reader — rich text concatenates its runs, hyperlinks yield their visible text
  rather than the target URL, formulas yield their cached result — and all four
  are now pinned by a test so a future reader upgrade cannot change extracted
  values silently.

## 0.9.0

### Minor Changes

- [#277](https://github.com/caracal-lynx/sluice/pull/277) [`7a260ef`](https://github.com/caracal-lynx/sluice/commit/7a260efc221efb63da07d6e467fa36bc7f6131bc) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Replace `exceljs` with `read-excel-file` in the xlsx source adapter (DAG-207).

  `exceljs` had been stale since 2023 and its `archiver`/`unzipper`/`glob` chain
  produced three transitive security advisories, each previously absorbed as a
  hand-managed pnpm override. Sluice reads Excel only, so a read-only reader
  covers the whole surface.

  `pnpm audit` now reports zero advisories — the full audit, not just `--prod` —
  and the `tmp`, `uuid`, and `brace-expansion` overrides are all deleted along
  with the deprecated dependency chain.

  Behaviour for plain values, numbers, dates, and formulas is unchanged and
  verified. Rich text, hyperlinks, and error cells are now flattened by the reader
  rather than handled by explicit branches in the adapter, so exotic cells may
  render slightly differently; they still resolve to their visible text. Writing
  Excel is no longer possible, which is deliberate — see
  `docs/adr/0001-replace-exceljs-with-read-excel-file.md`.

## 0.8.2

### Patch Changes

- [#252](https://github.com/caracal-lynx/sluice/pull/252) [`559ce80`](https://github.com/caracal-lynx/sluice/commit/559ce801c4db8212618e842a258085ac80d4328b) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Revert js-yaml to v4. v5 is ESM-only and drops the default export, which breaks a transitive default-import in the docs-site astro/starlight prerender path. Pinned to `<5` in Renovate until the docs toolchain supports v5.

## 0.8.1

### Patch Changes

- [#244](https://github.com/caracal-lynx/sluice/pull/244) [`d0e4330`](https://github.com/caracal-lynx/sluice/commit/d0e4330c62e7c3582868549c6612eedf408ee1fa) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Update runtime dependencies: mssql 12.7.0, js-yaml 4.3.0, sharp 0.35.3, csv-parse 7.0.1, csv-stringify 6.8.1, and Node.js 24.18.0.

## 0.8.0

### Minor Changes

- [#231](https://github.com/caracal-lynx/sluice/pull/231) [`750d6f1`](https://github.com/caracal-lynx/sluice/commit/750d6f1c6814fd65d42e34a5498a9be858a380f3) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Add a `json` file source adapter. Reads a local JSON file into staging, with an optional `recordPath` dot-path to the records array (root array when omitted); nested objects are flattened with `__` (logic shared with the `rest` adapter). Includes a `examples/legitify-findings/` worked example that ingests a Legitify posture scan into a normalised findings table (DAG-95).

## 0.7.3

### Patch Changes

- [#227](https://github.com/caracal-lynx/sluice/pull/227) [`e41efd2`](https://github.com/caracal-lynx/sluice/commit/e41efd21e379dd263d0930c0e0dd26f899c3da92) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Enable the full `[C-01]` TypeScript strict baseline in `tsconfig.json`
  (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules`,
  `useUnknownInCatchVariables`, `noImplicitOverride`, and the rest) and fix the
  resulting null-safety findings in the merge engine, the xlsx/bc adapters, and
  the dq/prep/transform/staging modules. All fixes are behaviour-preserving
  (real narrowing via destructuring/iterators — no `as`/`!`/`@ts-expect-error`).
  (DAG-10)

## 0.7.2

### Patch Changes

- [#216](https://github.com/caracal-lynx/sluice/pull/216) [`0f3ad5d`](https://github.com/caracal-lynx/sluice/commit/0f3ad5db70d797b601adea38e8ebc820478aeb00) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Consume the shared `@caracal-lynx/eslint-config` package via `extends` (DAG-159), replacing Sluice's inlined DAG-158 pilot config. Keeps only the Sluice-specific deltas (the `docs-site` ignore and the split-tsconfig project wiring) and points the Prettier config at the package subpath. Lint/format configuration only — no public API or runtime changes.

## 0.7.1

### Patch Changes

- [#207](https://github.com/caracal-lynx/sluice/pull/207) [`c5e3e09`](https://github.com/caracal-lynx/sluice/commit/c5e3e0995119f22b4ff5200f388ebc4b0f267509) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Adopt the standards-compliant ESLint + Prettier config (DAG-158 pilot). Resolves all `[LINT-01]` findings: the two fire-and-forget promises in the mssql source adapter are now explicitly `void`-ed, value stringification at data boundaries is hardened (objects render as JSON rather than `[object Object]`), and `tsconfig.test.json` is fixed so tests are actually type-checked. No public API changes.

## 0.7.0

### Minor Changes

- [#199](https://github.com/caracal-lynx/sluice/pull/199) [`e003640`](https://github.com/caracal-lynx/sluice/commit/e0036400c5ddad77966b352350df076f98a9aafd) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Reject unknown top-level keys in `PipelineSchema`

  The root pipeline object is now `.strict()`: any unrecognised top-level key (e.g. a
  misspelled or unsupported section) is rejected with a clear Zod path instead of being
  silently stripped. Previously a key such as `customChecks:` parsed with `valid: true`
  and then vanished at runtime, masking authoring mistakes.

  **Breaking:** pipelines that relied on extra top-level keys being ignored will now fail
  validation. Move any such keys under a supported section or remove them. Nested objects
  (`dq`, `transform`, `source`, `target`, …) are unaffected — only the top-level object is
  strict.

## 0.6.3

### Patch Changes

- [#171](https://github.com/caracal-lynx/sluice/pull/171) [`e248b95`](https://github.com/caracal-lynx/sluice/commit/e248b953a244f9b95ed8d57f394e4e1a1a006076) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Fix a race in the mssql source adapter where a streamed `INSERT` could run before its `CREATE TABLE` resolved, producing a spurious DuckDB "Table does not exist" error on small/fast result sets. The adapter now awaits table creation before every batch insert.

## 0.6.2

### Patch Changes

- [#156](https://github.com/caracal-lynx/sluice/pull/156) [`61d5970`](https://github.com/caracal-lynx/sluice/commit/61d5970195305454f35c79854d098d19b9cbd9b0) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - 🐛 DQ: clearer `pattern` rule error when `value:` is missing.

  The `pattern` rule's missing-value error now names the `value:` key explicitly
  and shows a regex example, so pipeline authors who hit it know which YAML key
  to set and roughly what shape it should take.

  Before: `pattern rule on field "X" requires a string value (the regex)`
  After: `pattern rule on field "X" requires a string \`value:\` key holding the regex (e.g. value: "^[A-Z0-9]+$")`

## 0.6.1

### Patch Changes

- [#151](https://github.com/caracal-lynx/sluice/pull/151) [`592cbab`](https://github.com/caracal-lynx/sluice/commit/592cbabad15497927872f168bd4818c6f94ab07f) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - **Security**: add npm `overrides` to force `tmp@>=0.2.6` transitively via `exceljs`, remediating [GHSA-ph9p-34f9-6g65](https://github.com/advisories/GHSA-ph9p-34f9-6g65) (Path Traversal via unsanitized prefix/postfix that enables directory escape). No runtime behaviour change; resolves the high-severity `npm audit` finding so the org-wide reusable CI's `--audit-level=high` gate passes.

  Drop the override once `exceljs` ships a release that depends on `tmp@>=0.2.6` directly.

## 0.6.0

### Minor Changes

- [#118](https://github.com/caracal-lynx/sluice/pull/118) [`ccf1c3d`](https://github.com/caracal-lynx/sluice/commit/ccf1c3d30f393a3af4773af2b7b6ce0bcf304f90) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Export `BUILTIN_CLEANSE_OPS` from the package root — an immutable, ordered array of `{ id, description, argSpec? }` records describing every built-in cleanse op accepted by `applyCleanse` (`trim`, `uppercase`, `lowercase`, `titleCase`, `stripNonAlpha`, `stripNonNumeric`, `stripWhitespace`, `nullIfEmpty`, `normaliseQuotes`, `normaliseUnicode`, `padStart`, `padEnd`, `truncate`). Lets external tooling — `@caracal-lynx/sluice-mcp`'s `list_transform_ops` tool, doc generators, IDE autocomplete helpers — enumerate the supported ops without duplicating the list. The corresponding `BuiltinCleanseOpInfo` type is also exported.

## 0.5.0

### Minor Changes

- [#114](https://github.com/caracal-lynx/sluice/pull/114) [`1e4d3ce`](https://github.com/caracal-lynx/sluice/commit/1e4d3cef1cad029abee4a6a41bcc40ddc384b24f) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Add `stagingDb?: string` to `RunOverrides`. Library callers (notably `@caracal-lynx/sluice-mcp`'s `dry_run_pipeline` tool) can now force a specific DuckDB staging path — typically `':memory:'` — for a single invocation without rewriting the YAML on disk. CLI behaviour is unchanged: when the override is omitted, `run.stagingDb` continues to come from the loaded config.

### Patch Changes

- [#111](https://github.com/caracal-lynx/sluice/pull/111) [`cb6273f`](https://github.com/caracal-lynx/sluice/commit/cb6273fd258cf3403cbbe9a9e505c9e4717620d6) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - **Security**: replace `expr-eval@2.0.2` with `expr-eval-fork@^3.0.3` to remediate two HIGH severity vulnerabilities ([GHSA-rpw9-cf2g-5q7g](https://github.com/advisories/GHSA-rpw9-cf2g-5q7g) prototype pollution and the unrestricted function-evaluation advisory). The fork is a community-maintained drop-in replacement — same Parser API, same expression syntax — that ships the patches the original maintainer never released to npm.

  No user-visible behaviour change: pipeline YAML files using `type: expression` continue to work without modification.

- [#113](https://github.com/caracal-lynx/sluice/pull/113) [`c1bc6e4`](https://github.com/caracal-lynx/sluice/commit/c1bc6e4bdf78d97cd48c69f0eaabe34b50841027) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - **Security**: replace `xlsx@0.18.5` (SheetJS) with `exceljs@^4.4.0` to remediate two HIGH severity vulnerabilities — [GHSA-4r6h-8v6p-xvw6](https://github.com/advisories/GHSA-4r6h-8v6p-xvw6) (prototype pollution) and [GHSA-5pgg-2g8v-p4x9](https://github.com/advisories/GHSA-5pgg-2g8v-p4x9) (ReDoS). Both advisories have `fix: null` on npm because SheetJS publishes patches only via their CDN tarball, not to the public registry.

  The `xlsx` source adapter is rewritten on top of ExcelJS. The pipeline YAML `adapter: xlsx` identifier and all its options (`file`, `sheet`) remain unchanged — pipelines using the adapter continue to work without modification.

  Together with the earlier `expr-eval-fork` swap this run, `npm audit` now reports **zero vulnerabilities** on the public sluice repo.

## 0.4.0

### Minor Changes

- [#67](https://github.com/caracal-lynx/sluice/pull/67) [`b224131`](https://github.com/caracal-lynx/sluice/commit/b2241319ed43dbd25d23c20a7629561d3486be42) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - ✨ Add the `odoo-csv` source adapter for Odoo's product/customer/etc. CSV exports.

  Odoo's CSV exports have one structural quirk the plain `csv` adapter
  can't handle: products with multi-axis variants emit a "continuation
  row" for every variant axis beyond the first, leaving every column blank
  except the one carrying the `Key: value` cell (typically
  `Variant Values`).

  The new adapter merges continuation rows into their preceding parent and,
  when `pivot:` is declared, splits each `Key: value` cell on the first
  colon and routes the value into a new column named after the key.

  ```yaml
  source:
    adapter: odoo-csv
    file: ./sources/odoo-products.csv
    pivot:
      column: "Variant Values"
      keys: [Size, "Colours Pioneer", COLOUR_YARN]
      onUnknownKey: warn # warn (default) | error
      dropOriginal: true # default true — drop the pivot column from output
  ```

  Behaviour:
  - **Continuation merge** is unambiguous: a row where every column except
    `pivot.column` is blank is treated as an additional `Key: value`
    contribution to the preceding parent row.
  - **Output schema is stable**: declared `pivot.keys` are the only new
    columns. In `onUnknownKey: warn` mode, unknown keys are logged and
    dropped — they do not become output columns.
  - **Same-key collision** inside one logical row (e.g. parent and
    continuation both contribute `Size:`) warns and last-wins.
  - **Orphan continuation rows** (no preceding parent) abort the run with
    a clear `SourceError`.
  - Without `pivot:`, the adapter behaves like the plain `csv` adapter —
    the brand reserves namespace for future Odoo-specific quirks
    (M2M-comma-joined cells, locale-aware dates/currencies) without
    bloating other adapters.

  Backwards compatible. Existing pipelines are unaffected.

- [#66](https://github.com/caracal-lynx/sluice/pull/66) [`fc84d9b`](https://github.com/caracal-lynx/sluice/commit/fc84d9bddfccacae4c262014ba34259237e6470c) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - ✨ Add the `unmapped: true` field-mapping directive for iterative pipeline drafts.

  When a field mapping declares `unmapped: true`, the transform engine emits
  `transform.unmappedPlaceholder` (default `*** TBC ***`) for every row,
  regardless of `from`, `type`, `cleanse`, or `max`. The directive lets a
  draft pipeline run end-to-end before its source fields have been
  identified, so client-facing output can be reviewed iteratively as
  mappings are wired in.

  ```yaml
  transform:
    unmappedPlaceholder: "*** TBC ***" # optional override
    fields:
      - to: Division
        type: string
        unmapped: true # emits placeholder for every row
  ```

  The Zod refinement on `FieldMappingSchema` that requires `from` for
  source-reading types (`string`, `number`, `decimal`, `boolean`, `date`,
  `lookup`, `concat`) is relaxed when `unmapped: true`. Existing pipelines
  are unaffected — `unmapped` defaults to undefined.

## 0.3.0

### Minor Changes

- [#65](https://github.com/caracal-lynx/sluice/pull/65) [`90d50a7`](https://github.com/caracal-lynx/sluice/commit/90d50a75e08608a3d48b03b233fd02210a4ea88d) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - ✨ Add Phase 12 — Prep Phase (pre-enrich data fixup).

  A new optional `prep:` block on the pipeline YAML lets you mutate the staging
  table in place between Extract and Enrich, so external API lookups and DQ both
  see already-fixed data. Each rule applies a `cleanse:` pipe chain (with the
  new `padEnd:<len>:<char>` op), an `expression:`, or a `lookup:` to one column,
  with an optional `when:` row predicate. Multi-source pipelines support both
  pre-merge per-source firings (`sourceId:` scoped) and a post-merge firing
  against `stg_merged`.

  Companion CLI: `sluice run --no-prep` and `sluice validate --no-prep` skip the
  phase. New exit code 5 surfaces `PrepError`. Aggregated per-firing results are
  written to `{outputDir}/{name}-prep-summary.json` (override via
  `prep.summaryFile`).

  Backwards compatible: pipelines without a `prep:` block are unaffected; no
  existing schema, plugin interface, or test changes in a breaking way. See
  `docs/PHASE-12-prep-phase-spec.md` for the full specification.

### Patch Changes

- [#62](https://github.com/caracal-lynx/sluice/pull/62) [`5f4f04c`](https://github.com/caracal-lynx/sluice/commit/5f4f04c5e58f9dfb39321ce4b0be473ecbc27083) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - 📝 Correct company legal name in copyright headers and docs.

  The legal entity registered with Companies House (SC826823) is **Caracal Lynx Limited**, not "Caracal Lynx Ltd.". An earlier sweep had standardised the codebase on the abbreviated form. This change corrects every copyright header, sign-off, `author` field in `package.json`, and prose reference across the repo (112 occurrences in 90 files) back to the legal name. No runtime behaviour changes — comments and metadata only.

- [#64](https://github.com/caracal-lynx/sluice/pull/64) [`dc57822`](https://github.com/caracal-lynx/sluice/commit/dc57822beee048924f4726b9ea1450fc2872ec0c) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - 📧 Standardise commercial-enquiry contact on `sluice@caracallynx.com`.

  Replaces 12 references to `michael.scott@caracallynx.com` across docs, GitHub issue templates, `CONTRIBUTING.md`, and the `package.json` author field with the dedicated `sluice@caracallynx.com` mailbox. The README and doc-site had already moved to `sluice@…` (PR [#34](https://github.com/caracal-lynx/sluice/issues/34)); this cleans up the remaining files so every public-facing contact point routes through the same inbox. No code changes.

## 0.2.1

### Patch Changes

- [#52](https://github.com/caracal-lynx/sluice/pull/52) [`06f70dc`](https://github.com/caracal-lynx/sluice/commit/06f70dc2466330579ccd933c10ea22ffcf368848) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - 🐛 Fix `sluice --version` reporting a stale hardcoded `0.1.0` regardless of installed version.

  `src/cli.ts` previously called `program.version('0.1.0')` with a literal string that was set at first release and never updated. Every published version since (`0.1.1`, `0.1.2`, `0.1.3`, `0.2.0`) reported `0.1.0` when users ran `sluice --version`.

  Now reads the version dynamically from the installed package's `package.json` at runtime, mirroring the pattern already used by `@caracal-lynx/sluice-enrich`'s CLI. Future releases will self-report correctly without anyone needing to remember to update a literal.

## 0.2.0

### Minor Changes

- [#48](https://github.com/caracal-lynx/sluice/pull/48) [`d6d06a1`](https://github.com/caracal-lynx/sluice/commit/d6d06a134bd1466a2bb4df090b8bf6c4c3a54495) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Phase 4 prep — table-name plumbing for the enrich phase.

  The Phase 4a OSC scaffolding hardcoded `stg_raw` as the table the enrich runner
  operates on, but the multi-source pipeline runner invokes the enrich phase
  between `merge` (which produces `stg_merged`) and post-merge DQ. To make that
  work end-to-end without mutating `stg_merged` in place, the public surface now
  plumbs a `sourceTable` argument:
  - `EnrichPhaseFactory` gains a 6th parameter `sourceTable: string`. The
    open-source `PipelineRunner.runEnrich()` passes `'stg_raw'` for single-source
    pipelines; `MultiSourcePipelineRunner.runEnrich()` passes `'stg_merged'`.
  - The three Phase 4a `StagingStore` stubs (`selectDistinct`,
    `addColumnIfNotExists`, `batchUpdateColumns`) now take `table: string` as
    their first parameter. They still throw with the
    `install @caracal-lynx/sluice-enrich` message until the private package is
    installed and patches the prototype.
  - `Logger` (from pino) is now re-exported from the public barrel so downstream
    consumers can import the type via `@caracal-lynx/sluice` without taking a
    direct dependency on pino.
  - `EnrichError` is now re-exported alongside the other public error classes.
    It's already used internally by the CLI to map onto exit code 4, but
    downstream packages (notably `@caracal-lynx/sluice-enrich`) need to be able
    to throw an `instanceof EnrichError` for that mapping to fire — so it has to
    be reachable via the public path.

  The upcoming `@caracal-lynx/sluice-enrich@0.1.0` will require this version as
  its peer dependency lower bound.

## 0.1.3

### Patch Changes

- [#34](https://github.com/caracal-lynx/sluice/pull/34) [`3825f80`](https://github.com/caracal-lynx/sluice/commit/3825f80cf049496c54150285080d75bdefb28057) Thanks [@michaelscott-1963](https://github.com/michaelscott-1963)! - Update the paid-services contact email in README.md from a personal address to the dedicated `sluice@caracallynx.com` mailbox so commercial enquiries land in a routable inbox.
