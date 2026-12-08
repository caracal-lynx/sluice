/**
 * Walks sluice's Zod v4 config schemas to build the rows of the Pipeline YAML
 * reference page. Used by generate-schema-reference.ts.
 *
 * It reads Zod's internal `_zod.def` objects, not a public API, so a Zod upgrade
 * can change the shapes it relies on. Any shape it does not recognise THROWS a
 * SchemaWalkError. The docs build runs the generator (prebuild), so an
 * unrecognised shape fails the build rather than publishing a reference page
 * that says "unknown" or prints a raw Zod type name (DAG-402).
 *
 * Ported from Zod v3's `_def.typeName` to Zod v4's `_zod.def.type` under DAG-221.
 * `z.toJSONSchema()` was considered and rejected: the page renders Zod-level
 * concepts (the default a key takes when omitted, "required" meaning "neither
 * optional nor defaulted"), and recovering those from JSON Schema would mean a
 * second walker over a format that has its own ambiguities. Reading the def
 * directly keeps one walker and one place to fail.
 *
 * The one thing NOT read from the def is a field's description: Zod v4's
 * `.describe()` stores it in the global registry, and the schema's public
 * `description` getter is how it is read back.
 *
 * The functions take `unknown` because they check every shape at runtime; a
 * ZodType parameter would promise a structure Zod does not guarantee.
 *
 * To support a new Zod type, add a case to `renderType` (or to `unwrap` if it
 * is a wrapper), and a test in schema-walker.test.ts.
 */

export class SchemaWalkError extends Error {
  constructor(message: string) {
    super(
      `${message}. The schema-reference generator does not recognise this Zod shape; ` +
        "add it to docs-site/scripts/schema-walker.ts rather than publishing a wrong reference page.",
    );
    this.name = "SchemaWalkError";
  }
}

export interface FieldRow {
  name: string;
  type: string;
  required: string;
  default: string;
  description: string;
}

export interface Unwrapped {
  inner: unknown;
  isOptional: boolean;
  defaultValue: unknown;
  description: string | undefined;
}

/** The `_zod.def` fields this walker reads. Every one is checked before use. */
interface ZodDef {
  type?: unknown;
  innerType?: unknown;
  defaultValue?: unknown;
  entries?: unknown;
  values?: unknown;
  element?: unknown;
  keyType?: unknown;
  valueType?: unknown;
  options?: unknown;
  shape?: unknown;
}

function defOf(schema: unknown, where: string): ZodDef & { type: string } {
  const internals: unknown =
    typeof schema === "object" && schema !== null ? (schema as { _zod?: unknown })._zod : undefined;
  const def: unknown =
    typeof internals === "object" && internals !== null
      ? (internals as { def?: unknown }).def
      : undefined;
  if (typeof def !== "object" || def === null) {
    throw new SchemaWalkError(`${where}: value has no \`_zod.def\` object`);
  }
  // The object check above is all a cast can rely on; each field read below is
  // type-checked at the point of use.
  const typed = def as ZodDef;
  if (typeof typed.type !== "string") {
    throw new SchemaWalkError(`${where}: \`_zod.def.type\` is missing or not a string`);
  }
  return { ...typed, type: typed.type };
}

/** Returns `value` once it is known to carry a Zod v4 `_zod.def` with a string type. */
function childSchema(value: unknown, where: string): unknown {
  defOf(value, where);
  return value;
}

/** The public `description` getter Zod v4 puts on every schema instance. */
function descriptionOf(schema: unknown): string | undefined {
  const description: unknown =
    typeof schema === "object" && schema !== null
      ? (schema as { description?: unknown }).description
      : undefined;
  return typeof description === "string" ? description : undefined;
}

/**
 * Unwrap optional / default / prefault wrappers to reveal the inner schema.
 *
 * Zod v4 has no wrapper for `.refine()`: a refinement is a check on the schema
 * itself, so there is nothing to unwrap. `.transform()` produces a `pipe`, which
 * is deliberately unsupported until a config schema uses one.
 */
export function unwrap(schema: unknown): Unwrapped {
  let inner: unknown = schema;
  let isOptional = false;
  let defaultValue: unknown = undefined;
  let description: string | undefined;

  for (;;) {
    const def = defOf(inner, "unwrap");
    description ??= descriptionOf(inner);
    if (def.type === "optional") {
      isOptional = true;
      inner = childSchema(def.innerType, "optional.innerType");
    } else if (def.type === "default" || def.type === "prefault") {
      // Zod v4 exposes the default as a getter that returns the value (a fresh
      // shallow clone each read), not as v3's zero-argument thunk. `prefault`
      // differs only in that its value is parsed: both are what an omitted key
      // becomes, which is what this column documents.
      if (!("defaultValue" in def) || def.defaultValue === undefined) {
        throw new SchemaWalkError(`${def.type}: \`_zod.def.defaultValue\` is missing`);
      }
      defaultValue = def.defaultValue;
      inner = childSchema(def.innerType, `${def.type}.innerType`);
    } else {
      return { inner, isOptional, defaultValue, description };
    }
  }
}

/** Render a Zod type as a short, human-readable type string. */
export function renderType(schema: unknown): string {
  const def = defOf(schema, "renderType");
  switch (def.type) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "enum": {
      // Zod v4 stores an enum as a key → value map (`entries`), not v3's array.
      const entries: unknown = def.entries;
      if (typeof entries !== "object" || entries === null) {
        throw new SchemaWalkError("enum: `_zod.def.entries` is not an object");
      }
      const vals: unknown[] = Object.values(entries);
      if (vals.length === 0 || !vals.every((v): v is string => typeof v === "string")) {
        throw new SchemaWalkError("enum: `_zod.def.entries` is not a non-empty map of strings");
      }
      return vals.map((v) => `\`${v}\``).join(" \\| ");
    }
    case "literal": {
      // Zod v4 literals can carry several values; sluice's carry one.
      const vals: unknown = def.values;
      if (!Array.isArray(vals) || vals.length === 0) {
        throw new SchemaWalkError("literal: `_zod.def.values` is not a non-empty array");
      }
      return vals.map((v) => `\`${JSON.stringify(v)}\``).join(" \\| ");
    }
    case "array": {
      // Unwrap optional/default around the element type.
      const { inner } = unwrap(childSchema(def.element, "array.element"));
      return `${renderType(inner)}[]`;
    }
    case "record": {
      // Only string-keyed records are rendered: Zod v4 makes an enum-keyed
      // record exhaustive, which `Record<string, …>` would misdescribe.
      const keyType = defOf(def.keyType, "record.keyType");
      if (keyType.type !== "string") {
        throw new SchemaWalkError(`record: unsupported key type \`${keyType.type}\``);
      }
      // Backtick-wrap so MDX doesn't try to parse `<string` as a JSX
      // tag opener. Markdown table cells happily render inline-code.
      return `\`Record<string, ${renderType(childSchema(def.valueType, "record.valueType"))}>\``;
    }
    case "union": {
      const options: unknown = def.options;
      if (!Array.isArray(options) || options.length === 0) {
        throw new SchemaWalkError("union: `_zod.def.options` is not a non-empty array");
      }
      return options.map((o, i) => renderType(childSchema(o, `union.options[${i}]`))).join(" \\| ");
    }
    case "object":
      return "object";
    case "unknown":
      return "unknown";
    case "any":
      return "any";
    case "null":
      return "null";
    default:
      throw new SchemaWalkError(`renderType: unsupported Zod type \`${def.type}\``);
  }
}

/** Render the default value in a way that's safe inside a Markdown table cell. */
export function renderDefault(value: unknown): string {
  if (value === undefined) return "—";
  if (value === "") return '`""`';
  if (typeof value === "string") return `\`"${value}"\``;
  if (typeof value === "object") return `\`${JSON.stringify(value)}\``;
  // `unknown` does not narrow by exclusion, so the remaining primitives are
  // listed explicitly rather than handed to String(): a symbol or function
  // would stringify to noise, and @typescript-eslint/no-base-to-string is
  // right to refuse it.
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return `\`${String(value)}\``;
  }
  // "—" would mean "no default", which would be a quiet lie in published
  // documentation, so an unrepresentable default fails like any other unknown
  // shape.
  throw new SchemaWalkError(`renderDefault: unrepresentable default of type ${typeof value}`);
}

/** Walk an object schema and produce one row per field. */
export function objectRows(schema: unknown): FieldRow[] {
  const { inner } = unwrap(schema);
  const def = defOf(inner, "objectRows");
  if (def.type !== "object") {
    throw new SchemaWalkError(`objectRows: expected an object schema, got \`${def.type}\``);
  }
  // Zod v4 exposes the shape as an object (a getter), not v3's thunk.
  const shape: unknown = def.shape;
  if (typeof shape !== "object" || shape === null) {
    throw new SchemaWalkError("object: `_zod.def.shape` is not an object");
  }
  return Object.entries(shape).map(([name, fieldSchema]) => {
    const field = unwrap(childSchema(fieldSchema, `field \`${name}\``));
    return {
      name,
      type: renderType(field.inner),
      required: field.isOptional || field.defaultValue !== undefined ? "no" : "yes",
      default: renderDefault(field.defaultValue),
      description: field.description ?? "",
    };
  });
}
