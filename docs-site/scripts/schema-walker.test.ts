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
import { z, type ZodType } from "zod";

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
 * Builds a value with a hand-made `_zod.def`, standing in for a shape a future
 * Zod release might produce. The walker reads only `_zod.def` (plus the public
 * `description` getter, which a fake lacks), so this is all it sees.
 */
function fakeSchema(def: Record<string, unknown>): { _zod: { def: Record<string, unknown> } } {
  return { _zod: { def } };
}

void describe("objectRows on sluice's real config schemas", () => {
  const sections: Record<string, ZodType> = {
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
    assert.equal(renderType(z.record(z.string(), z.number())), "`Record<string, number>`");
    assert.equal(renderType(z.union([z.string(), z.number()])), "string \\| number");
  });

  void it("unwraps optional, default and refine, keeping the outer description", () => {
    const result = unwrap(
      z
        .string()
        .refine((s) => s.length > 0)
        .optional()
        .default("x")
        .describe("outer"),
    );
    assert.equal(renderType(result.inner), "string");
    assert.equal(result.isOptional, true);
    assert.equal(result.defaultValue, "x");
    assert.equal(result.description, "outer");
  });

  void it("takes the inner description when the wrapper has none", () => {
    assert.equal(unwrap(z.string().describe("inner").optional()).description, "inner");
  });

  void it("reports a prefault's value as the default an omitted key takes", () => {
    // PipelineSchema's `run` key is RunSchema.prefault({}) (DAG-221).
    const result = unwrap(z.object({ a: z.number().default(1) }).prefault({}));
    assert.deepEqual(result.defaultValue, {});
    assert.equal(renderType(result.inner), "object");
  });

  void it("renders a defaulted object-valued field as not required", () => {
    const [row] = objectRows(z.object({ run: RunSchema.prefault({}) }));
    assert.deepEqual(row, {
      name: "run",
      type: "object",
      required: "no",
      default: "`{}`",
      description: "",
    });
  });
});

void describe("unrecognised shapes throw", () => {
  void it("throws on a real Zod type the walker does not handle", () => {
    // `nullable` is a real Zod type that none of sluice's schemas use yet.
    // Adding one to a schema must fail the build, not print "nullable".
    assert.throws(() => objectRows(z.object({ field: z.string().nullable() })), SchemaWalkError);
  });

  void it("throws on a transform, which Zod v4 builds as a pipe", () => {
    assert.throws(() => renderType(z.string().transform((s) => s.length)), {
      name: "SchemaWalkError",
      message: /unsupported Zod type `pipe`/,
    });
  });

  void it("throws on an enum-keyed record, which Zod v4 makes exhaustive", () => {
    assert.throws(() => renderType(z.record(z.enum(["a"]), z.string())), {
      name: "SchemaWalkError",
      message: /unsupported key type `enum`/,
    });
  });

  void it("throws on an unknown type", () => {
    assert.throws(() => renderType(fakeSchema({ type: "futureThing" })), {
      name: "SchemaWalkError",
      message: /unsupported Zod type `futureThing`/,
    });
  });

  void it("throws on a Zod v3-style schema", () => {
    // Zod v3 kept `_def.typeName` on the schema itself; v4 moved to `_zod.def.type`.
    const v3Shaped = { _def: { typeName: "ZodString" } };
    assert.throws(() => unwrap(v3Shaped), SchemaWalkError);
    assert.throws(() => renderType(v3Shaped), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ typeName: "ZodString" })), {
      name: "SchemaWalkError",
      message: /`_zod.def.type` is missing/,
    });
  });

  void it("throws on a value with no _zod.def at all", () => {
    assert.throws(() => renderType({}), SchemaWalkError);
    assert.throws(() => renderType({ _zod: {} }), SchemaWalkError);
  });

  void it("throws when a wrapper's inner schema or default is missing", () => {
    assert.throws(() => unwrap(fakeSchema({ type: "optional" })), SchemaWalkError);
    assert.throws(
      () => unwrap(fakeSchema({ type: "default", innerType: z.string() })),
      SchemaWalkError,
    );
    assert.throws(
      () => unwrap(fakeSchema({ type: "prefault", innerType: z.string() })),
      SchemaWalkError,
    );
    assert.throws(
      () => unwrap(fakeSchema({ type: "default", defaultValue: "x" })),
      SchemaWalkError,
    );
  });

  void it("throws when a container's fields have the wrong shape", () => {
    assert.throws(() => renderType(fakeSchema({ type: "enum", entries: "a" })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ type: "enum", entries: {} })), SchemaWalkError);
    assert.throws(
      () => renderType(fakeSchema({ type: "enum", entries: { a: 1 } })),
      SchemaWalkError,
    );
    assert.throws(() => renderType(fakeSchema({ type: "union", options: [] })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ type: "array" })), SchemaWalkError);
    assert.throws(() => renderType(fakeSchema({ type: "record" })), SchemaWalkError);
    assert.throws(
      () => renderType(fakeSchema({ type: "record", keyType: z.string() })),
      SchemaWalkError,
    );
    assert.throws(() => renderType(fakeSchema({ type: "literal" })), SchemaWalkError);
  });

  void it("throws when a section is not an object schema", () => {
    assert.throws(() => objectRows(z.string()), {
      name: "SchemaWalkError",
      message: /expected an object schema, got `string`/,
    });
    assert.throws(() => objectRows(fakeSchema({ type: "object" })), SchemaWalkError);
  });

  void it("throws on a default it cannot represent", () => {
    assert.throws(() => renderDefault(Symbol("x")), SchemaWalkError);
  });
});
