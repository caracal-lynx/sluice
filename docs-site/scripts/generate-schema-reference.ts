/* eslint-disable no-console */
/**
 * Auto-generate the Pipeline YAML Schema reference page from the canonical
 * Zod schemas in src/config/schema.ts.
 *
 * Output: docs-site/src/content/docs/reference/pipeline-yaml.mdx
 *
 * The page uses MDX (not plain Markdown) because it imports Starlight's
 * `<Aside>` component. Astro only processes `import` statements + JSX
 * inside `.mdx` files; a plain `.md` extension would render the import
 * line as literal text on the published page.
 *
 * Run via:
 *   npx tsx scripts/generate-schema-reference.ts
 *
 * The prebuild/predev hook in package.json runs this automatically. The Zod
 * walk lives in schema-walker.ts and throws on any shape it does not
 * recognise, so an unsupported schema fails the docs build (DAG-402).
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ZodTypeAny } from "zod";

import {
  DqSchema,
  EnrichSchema,
  MergeSchema,
  MultiSourceEntrySchema,
  PrepSchema,
  RunSchema,
  SourceSchema,
  TargetSchema,
  TransformSchema,
} from "../../src/config/schema.ts";
import { objectRows, type FieldRow } from "./schema-walker.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = join(
  __dirname,
  "..",
  "src",
  "content",
  "docs",
  "reference",
  "pipeline-yaml.mdx",
);

/**
 * Escape a value for a GFM table cell.
 *
 * Backslashes MUST be escaped before pipes — reversing the order double-escapes
 * the backslashes this function just inserted, and a description containing a
 * literal `\` before a `|` then renders as an escaped backslash plus a live cell
 * delimiter, silently breaking the column.
 *
 * Only `description` goes through here. `renderType` deliberately emits `\|` to
 * join union/enum members (see ZodEnum/ZodUnion), so escaping the type column
 * would double-escape it.
 */
function escapeCell(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, " ").replace(/\|/g, "\\|");
}

function renderTable(rows: FieldRow[]): string {
  if (rows.length === 0) return "_No fields._\n";
  const header = "| Key | Type | Required | Default | Description |\n|---|---|---|---|---|\n";
  const body = rows
    .map(
      (r) =>
        `| \`${r.name}\` | ${r.type} | ${r.required} | ${r.default} | ${escapeCell(r.description)} |`,
    )
    .join("\n");
  return header + body + "\n";
}

function renderSection(heading: string, intro: string, schema: ZodTypeAny): string {
  const rows = objectRows(schema);
  return `## ${heading}\n\n${intro}\n\n${renderTable(rows)}\n`;
}

const sections = [
  renderSection(
    "`source` — single-source pipelines",
    "Where the data comes from. Exactly one of `query`, `file`, or `endpoint` must be set. See [Source Adapters](/sluice/reference/source-adapters/) for adapter-specific config.",
    SourceSchema,
  ),
  renderSection(
    "`sources[]` — multi-source pipelines",
    "In multi-source mode, replace `source:` with a `sources:` array (minimum two entries). Each entry inherits the single-source `source` keys above plus the three multi-source-only keys below: `id`, `priority`, and `rename`. Mutually exclusive with `source`.",
    MultiSourceEntrySchema,
  ),
  renderSection(
    "`merge` — multi-source merge config",
    "Required whenever `sources` is set. See [How It Works](/sluice/architecture/how-it-works/) for the merge flow diagram.",
    MergeSchema,
  ),
  renderSection(
    "`dq` — data quality",
    "See [Data Quality Rules](/sluice/reference/dq-rules/) for the full check-type reference.",
    DqSchema,
  ),
  renderSection(
    "`prep` — Phase 12 (pre-enrich fixup)",
    "Optional. Runs immediately after Extract (and after `rename`/merge in multi-source mode), **before** Enrich and DQ, mutating the staging table in place so both downstream phases see already-fixed data. Each rule sets exactly one of `cleanse`, `expression`, or `lookup`. Rules are applied top-to-bottom and later rules see earlier rules' mutations. Unlike Enrich, prep still runs under `--dry-run` and `validate-only`, because DQ depends on its output. Skip it with `sluice run --no-prep`.",
    PrepSchema,
  ),
  renderSection(
    "`enrich` — Phase 4a (paid add-on)",
    "Optional. Runs between Extract (or Merge) and DQ. The framework that consumes this block lives in the private `@caracal-lynx/sluice-enrich` package; with that not installed, an `enrich:` block is parsed and validated but the phase is skipped with a `WARN` log.",
    EnrichSchema,
  ),
  renderSection(
    "`transform`",
    "Field mappings, lookups, transforms, and cleanse ops. See [Transforms](/sluice/reference/transforms/) for every available type.",
    TransformSchema,
  ),
  renderSection(
    "`target`",
    "Where the data goes. See [Target Adapters](/sluice/reference/target-adapters/) for adapter-specific config.",
    TargetSchema,
  ),
  renderSection(
    "`run` — execution options",
    "Every field is optional with a sensible default; you can omit the entire `run:` block.",
    RunSchema,
  ),
];

const HEADER = `---
title: Pipeline YAML Schema
description: Definitive reference for every key in a Sluice pipeline YAML — auto-generated from the Zod schema in the source code.
---

import { Aside } from '@astrojs/starlight/components';

{/*
  AUTO-GENERATED FILE.
  Generated by docs-site/scripts/generate-schema-reference.ts from
  src/config/schema.ts. Do not hand-edit; edit the .describe() calls in
  schema.ts to change descriptions, then re-run \`pnpm --filter docs-site build\`
  (or \`pnpm --filter docs-site predev\`) to regenerate.
*/}

This page is the definitive, searchable reference for every key in a Sluice pipeline YAML. It is **auto-generated from the Zod schema** in [\`src/config/schema.ts\`](https://github.com/caracal-lynx/sluice/blob/master/src/config/schema.ts) so it cannot drift from the code.

<Aside type="note" title="Generated content">
Field descriptions come from \`.describe()\` calls in the Zod schema. If a row's description is blank, contribute a description by adding a \`.describe('…')\` to the corresponding field in [\`src/config/schema.ts\`](https://github.com/caracal-lynx/sluice/blob/master/src/config/schema.ts).
</Aside>

## Top-level structure

\`\`\`yaml
pipeline:   { ... }   # identity and metadata (always required)
source:     { ... }   # single-source mode (mutually exclusive with sources+merge)
sources:    [ ... ]   # multi-source mode — minimum two entries
merge:      { ... }   # required when sources is present
prep:       { ... }   # OPTIONAL — Phase 12; pre-enrich fixup, mutates staging in place
enrich:     { ... }   # OPTIONAL — Phase 4a; private add-on
dq:         { ... }   # data quality rules
transform:  { ... }   # field mappings, lookups, transforms
target:     { ... }   # load destination
run:        { ... }   # execution options (defaults provided)
\`\`\`

## \`pipeline\` — identity and metadata

| Key | Type | Required | Default | Description |
|---|---|---|---|---|
| \`name\` | string (lowercase, hyphenated) | yes | — | Pipeline slug used in output filenames and log records. Must match \`^[a-z0-9-]+$\`. |
| \`client\` | string | yes | — | Client identifier; appears in load reports and run state. |
| \`version\` | string | yes | — | Pipeline version (quote in YAML to keep it a string). |
| \`entity\` | string | yes | — | Logical entity name (used in load reports and target adapter metadata). |
| \`description\` | string | no | — | Human-readable description. |
`;

const FOOTER = `## Worked example

A complete single-source pipeline migrating customers from MSSQL to IFS via the paid \`ifs\` adapter:

\`\`\`yaml
pipeline:
  name: acme-corp-customers
  client: acme-corp
  version: "1.0"
  entity: CustomerInfo
  description: Customer master — legacy SQL to IFS ERP

source:
  adapter: mssql
  connection: \${SOURCE_MSSQL}
  query: |
    SELECT c.CUST_CODE, c.CUST_NAME, c.POST_CODE, c.EMAIL, c.CREDIT_LIMIT
    FROM dbo.Customers c
    WHERE c.Active = 1 AND c.DELETED = 0

dq:
  stopOnCritical: true
  rejectionFile: ./output/acme-corp-customers-rejected.csv
  rules:
    - field: CUST_CODE
      checks:
        - { type: notNull, severity: critical }
        - { type: unique,  severity: critical }
    - field: EMAIL
      checks:
        - { type: email, severity: warning }

transform:
  fields:
    - { from: CUST_CODE, to: CustomerNo, type: string, max: 20 }
    - { from: CUST_NAME, to: Name,       type: string, cleanse: trim|titleCase }
    - { from: EMAIL,     to: Email,      type: string, cleanse: trim|lowercase }
    - { to: CustomerGroup, type: constant, value: DOMESTIC }

target:
  adapter: ifs
  entity: CustomerInfo
  output: ./output/acme-corp-customers-ifs.csv
  includeHeader: false
  columnOrder: [CustomerNo, Name, Email, CustomerGroup]

run:
  mode: full
  batchSize: 500
  logLevel: info
\`\`\`

## See also

- [Source Adapters](/sluice/reference/source-adapters/)
- [Target Adapters](/sluice/reference/target-adapters/)
- [Data Quality Rules](/sluice/reference/dq-rules/)
- [Transforms](/sluice/reference/transforms/)
- [Writing a Pipeline YAML](/sluice/guides/writing-pipelines/)
`;

const body = HEADER + "\n" + sections.join("\n---\n\n") + "\n" + FOOTER;

mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
writeFileSync(OUTPUT_PATH, body, "utf-8");
console.log(`✓ Wrote ${OUTPUT_PATH}`);
