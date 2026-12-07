/**
 * Tests for the schema-reference walker (DAG-402). Run with `pnpm test`
 * (node:test through tsx, so docs-site needs no extra test runner).
 *
 * The point of the walker's errors is that an unrecognised Zod shape fails the
 * docs build instead of publishing a wrong reference page. These tests prove
 * both halves: every shape the real schemas use renders, and anything else
 * throws.
 */

import assert from "node:assert/strict";
// node:test's describe/it return promises the runner tracks itself, so each
// call is marked oid for no-floating-promises.
import { describe, it } from "node:test";
import { z, type ZodTypeAny } from "zod";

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
import { objectRows, renderDefault, renderType, SchemaWalkError, unwrap } from "./schema-walker.ts";

/**
 * Builds a value with a hand-made `_def`, standing in for a shape a future Zod
 * release might produce. The walker reads only `_def`, so this is all it sees.
 */
function fakeSchema(def: Record<string, unknown>): { _def: Record<string, unknown> } {
  return { _def: def };
}

void describe("objectRows on sluice's real config schemas", () => {
  const sections: Record<string, ZodTypeAny> = {
    SourceSchema,
    MultiSourceEntrySchema,
    MergeSchema,
    DqSchema,
    PrepSchema,
    EnrichSchema,
    TransformSchema,
    TargetSchema,
    RunSchema,
  };
  for (const [name, schema] of Object.entries(sections)) {
    void it(`renders every field of ${name} without throwing`, () => {
      const rows = objectRows(schema);
      assert.ok(rows.length > 0, `${name} produced no rows`);
      for (const row of rows) {
        assert.doesNotMatch(row.type, /^Zod/, `${name}.${row.name} rendered a raw Zod class name`);
      }
    });
  }
});

void describe("supported shapes render", () => {
  void it("renders scalars, enums, literals, arrays, records and unions", () => {
    assert.equal(renderType(z.string()), "string");
    assert.equal(renderType(z.enum(["a", "b"])), "`a` \\| `b`");
    assert.equal(renderType(z.literal("x")), '`"x"`');
    assert.equal(renderType(z.array(z.string().refine((s) => s.length > 0))), "string[]");
    assert.equal(renderType(z.record(z.number())), "`Record<string, number>`");
    assert.equal(renderType(z.union([z.string(), z.number()])), "string \\| number");
  });

  void it("unwraps optional, default and refine, keeping the outer description", () => {
    const result = unwrap(z.string().optional().default("x").describe("outer"));
    assert.equal(renderType(result.inner), "string");
    assert.equal(result.isOptional, true);
    assert.equal(result.defaultValue, "x");
    assert.equal(result.description, "outer");
  });
});

void describe("unrecognised shapes throw", () => {
  void it("throws on a real Zod type the walker does not handle", () => {
    // ZodNullable is a real Zod v3 type that none of sluice's schemas use yet.
    // Adding one to a schema must fail the build, not print "ZodNullable".
    assert.throws(() => objectRows(z.object({ field: z.string().nullable() })), SchemaWalkError);
  });

  void it("throws on an unknown typeName", () => {
    assert.throws(() => renderType(fakeSchema({ typeName: "ZodFutureThing" })), {
      name: "SchemaWalkError",
      message: /unsupported Zod type `ZodFutureThing`/,
    });
  });

  void it("throws on a Zod v4-style _def with no typeName", () => {
    // Zod v4 replaced `_def.typeName` with `_def.type`.
    assert.throws(() => unwrap(fakeSchema({ type: "string" })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ type: "string" })), SchemaWalkError);
  });

  void it("throws on a value with no _def at all", () => {
    assert.throws(() => renderType({}), SchemaWalkError);
  });

  void it("throws when a wrapper's inner schema is missing", () => {
    assert.throws(() => unwrap(fakeSchema({ typeName: "ZodOptional" })), SchemaWalkError);
    assert.throws(
      () => unwrap(fakeSchema({ typeName: "ZodDefault", innerType: z.string() })),
      SchemaWalkError,
    );
  });

  void it("throws when a container's fields have the wrong shape", () => {
    assert.throws(
      () => renderType(fakeSchema({ typeName: "ZodEnum", values: "a" })),
      SchemaWalkError,
    );
    assert.throws(
      () => renderType(fakeSchema({ typeName: "ZodUnion", options: [] })),
      SchemaWalkError,
    );
    assert.throws(() => renderType(fakeSchema({ typeName: "ZodArray" })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ typeName: "ZodRecord" })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ typeName: "ZodLiteral" })), SchemaWalkError);
  });

  void it("throws when a section is not an object schema", () => {
    assert.throws(() => objectRows(z.string()), {
      name: "SchemaWalkError",
      message: /expected a ZodObject, got `ZodString`/,
    });
    assert.throws(() => objectRows(fakeSchema({ typeName: "ZodObject" })), SchemaWalkError);
  });

  void it("throws on a default it cannot represent", () => {
    assert.throws(() => renderDefault(Symbol("x")), SchemaWalkError);
  });
});
