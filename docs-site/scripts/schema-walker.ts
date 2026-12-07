/**
 * Walks sluice's Zod v3 config schemas to build the rows of the Pipeline YAML
 * reference page. Used by generate-schema-reference.ts.
 *
 * It reads Zod's internal `_def` objects, not a public API, so a Zod upgrade
 * can change the shapes it relies on. Any shape it does not recognise THROWS a
 * SchemaWalkError. The docs build runs the generator (prebuild), so an
 * unrecognised shape fails the build rather than publishing a reference page
 * that says "unknown" or prints a raw Zod class name (DAG-402).
 *
 * The functions take `unknown` because they check every shape at runtime; a
 * ZodTypeAny parameter would promise a structure Zod does not guarantee.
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

/** The `_def` fields this walker reads. Every one is checked before use. */
interface ZodDef {
  typeName?: unknown;
  description?: unknown;
  innerType?: unknown;
  schema?: unknown;
  defaultValue?: unknown;
  values?: unknown;
  value?: unknown;
  type?: unknown;
  valueType?: unknown;
  options?: unknown;
  shape?: unknown;
}

function defOf(schema: unknown, where: string): ZodDef & { typeName: string } {
  const def: unknown =
    typeof schema === "object" && schema !== null ? (schema as { _def?: unknown })._def : undefined;
  if (typeof def !== "object" || def === null) {
    throw new SchemaWalkError(`${where}: value has no \`_def\` object`);
  }
  // The object check above is all a cast can rely on; each field read below is
  // type-checked at the point of use.
  const typed = def as ZodDef;
  if (typeof typed.typeName !== "string") {
    throw new SchemaWalkError(`${where}: \`_def.typeName\` is missing or not a string`);
  }
  return { ...typed, typeName: typed.typeName };
}

/** Returns `value` once it is known to carry a Zod v3 `_def` with a string typeName. */
function childSchema(value: unknown, where: string): unknown {
  defOf(value, where);
  return value;
}

/** Unwrap ZodOptional / ZodDefault / ZodEffects wrappers to reveal the inner schema. */
export function unwrap(schema: unknown): Unwrapped {
  let inner: unknown = schema;
  let isOptional = false;
  let defaultValue: unknown = undefined;
  let description: string | undefined;

  for (;;) {
    const def = defOf(inner, "unwrap");
    if (description === undefined && typeof def.description === "string") {
      description = def.description;
    }
    if (def.typeName === "ZodOptional") {
      isOptional = true;
      inner = childSchema(def.innerType, "ZodOptional.innerType");
    } else if (def.typeName === "ZodDefault") {
      if (typeof def.defaultValue !== "function") {
        throw new SchemaWalkError("ZodDefault: `_def.defaultValue` is not a function");
      }
      // Zod v3 stores the default as a zero-argument thunk.
      defaultValue = (def.defaultValue as () => unknown)();
      inner = childSchema(def.innerType, "ZodDefault.innerType");
    } else if (def.typeName === "ZodEffects") {
      // .refine() / .transform() wrap the underlying schema in `_def.schema`.
      inner = childSchema(def.schema, "ZodEffects.schema");
    } else {
      return { inner, isOptional, defaultValue, description };
    }
  }
}

/** Render a Zod type as a short, human-readable type string. */
export function renderType(schema: unknown): string {
  const def = defOf(schema, "renderType");
  switch (def.typeName) {
    case "ZodString":
      return "string";
    case "ZodNumber":
      return "number";
    case "ZodBoolean":
      return "boolean";
    case "ZodEnum": {
      const vals = def.values;
      if (!Array.isArray(vals) || !vals.every((v): v is string => typeof v === "string")) {
        throw new SchemaWalkError("ZodEnum: `_def.values` is not an array of strings");
      }
      return vals.map((v) => `\`${v}\``).join(" \\| ");
    }
    case "ZodLiteral":
      if (!("value" in def)) {
        throw new SchemaWalkError("ZodLiteral: `_def.value` is missing");
      }
      return `\`${JSON.stringify(def.value)}\``;
    case "ZodArray": {
      // Unwrap ZodEffects/ZodOptional/ZodDefault around the element type so
      // refined arrays don't render as "ZodEffects[]".
      const { inner } = unwrap(childSchema(def.type, "ZodArray.type"));
      return `${renderType(inner)}[]`;
    }
    case "ZodRecord":
      // Backtick-wrap so MDX doesn't try to parse `<string` as a JSX
      // tag opener. Markdown table cells happily render inline-code.
      return `\`Record<string, ${renderType(childSchema(def.valueType, "ZodRecord.valueType"))}>\``;
    case "ZodUnion": {
      const options: unknown = def.options;
      if (!Array.isArray(options) || options.length === 0) {
        throw new SchemaWalkError("ZodUnion: `_def.options` is not a non-empty array");
      }
      return options
        .map((o, i) => renderType(childSchema(o, `ZodUnion.options[${i}]`)))
        .join(" \\| ");
    }
    case "ZodObject":
      return "object";
    case "ZodUnknown":
      return "unknown";
    case "ZodAny":
      return "any";
    case "ZodNull":
      return "null";
    default:
      throw new SchemaWalkError(`renderType: unsupported Zod type \`${def.typeName}\``);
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

/** Walk a ZodObject and produce one row per field. */
export function objectRows(schema: unknown): FieldRow[] {
  const { inner } = unwrap(schema);
  const def = defOf(inner, "objectRows");
  if (def.typeName !== "ZodObject") {
    throw new SchemaWalkError(`objectRows: expected a ZodObject, got \`${def.typeName}\``);
  }
  if (typeof def.shape !== "function") {
    throw new SchemaWalkError("ZodObject: `_def.shape` is not a function");
  }
  // Zod v3 stores the shape as a thunk returning the field map.
  const shape: unknown = (def.shape as () => unknown)();
  if (typeof shape !== "object" || shape === null) {
    throw new SchemaWalkError("ZodObject: `_def.shape()` did not return an object");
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
