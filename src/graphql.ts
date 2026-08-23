export type OperationKind = "query" | "mutation" | "subscription";

export interface OperationArg {
  name: string;
  type: string;
  defaultValue: string | null;
  description: string | null;
}

export interface Operation {
  name: string;
  description: string | null;
  args: OperationArg[];
  returnType: string;
  kind: OperationKind;
  isDeprecated: boolean;
}

export interface Schema {
  queries: Operation[];
  mutations: Operation[];
  subscriptions: Operation[];
  /** Every named type in the schema, keyed by name. */
  types: Record<string, IntrospectionType>;
}

interface TypeRef {
  kind: string;
  name: string | null;
  ofType?: TypeRef | null;
}

interface IntrospectionField {
  name: string;
  description: string | null;
  isDeprecated: boolean;
  args?: {
    name: string;
    description: string | null;
    defaultValue: string | null;
    type: TypeRef;
  }[];
  type: TypeRef;
}

export interface IntrospectionType {
  kind: string;
  name: string;
  description: string | null;
  fields: IntrospectionField[] | null;
}

interface IntrospectionResult {
  __schema: {
    queryType: { name: string } | null;
    mutationType: { name: string } | null;
    subscriptionType: { name: string } | null;
    types: IntrospectionType[];
  };
}

export const INTROSPECTION_QUERY = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      kind name description
      fields(includeDeprecated: true) {
        name description isDeprecated deprecationReason
        args { name description defaultValue type { ...TypeRef } }
        type { ...TypeRef }
      }
      inputFields { name description defaultValue type { ...TypeRef } }
      enumValues(includeDeprecated: true) { name description isDeprecated }
    }
  }
}
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } }
}`;

export function renderTypeRef(type: TypeRef | null | undefined): string {
  if (!type) return "Unknown";
  if (type.kind === "NON_NULL") return `${renderTypeRef(type.ofType)}!`;
  if (type.kind === "LIST") return `[${renderTypeRef(type.ofType)}]`;
  return type.name ?? "Unknown";
}

export function buildSchema(data: IntrospectionResult): Schema {
  const schema = data.__schema;
  const byName: Record<string, IntrospectionType> = {};
  schema.types.forEach((t) => {
    byName[t.name] = t;
  });

  const operations = (
    rootName: string | undefined,
    kind: OperationKind,
  ): Operation[] => {
    if (!rootName || !byName[rootName]) return [];
    return (byName[rootName].fields ?? []).map((field) => ({
      name: field.name,
      description: field.description ?? null,
      args: (field.args ?? []).map((arg) => ({
        name: arg.name,
        type: renderTypeRef(arg.type),
        defaultValue: arg.defaultValue ?? null,
        description: arg.description ?? null,
      })),
      returnType: renderTypeRef(field.type),
      kind,
      isDeprecated: field.isDeprecated,
    }));
  };

  return {
    queries: operations(schema.queryType?.name, "query"),
    mutations: operations(schema.mutationType?.name, "mutation"),
    subscriptions: operations(schema.subscriptionType?.name, "subscription"),
    types: byName,
  };
}

/** Strips list and non-null wrappers to get the underlying named type. */
function namedType(type: string): string {
  return type.replace(/[![\]]/g, "");
}

/**
 * Builds a selection set of the leaf (scalar and enum) fields of the
 * operation's return type so a generated document is executable as-is.
 */
function selectionSet(returnType: string, schema: Schema | null): string[] {
  const target = schema?.types[namedType(returnType)];
  if (!target || !target.fields) return [];
  return target.fields
    .filter((field) => {
      const inner = schema?.types[namedType(renderTypeRef(field.type))];
      return (
        !(field.args ?? []).length &&
        (inner?.kind === "SCALAR" || inner?.kind === "ENUM")
      );
    })
    .map((field) => field.name);
}

export function buildOperationDocument(op: Operation, schema: Schema | null = null): string {
  const varDefs = op.args.length
    ? `(\n  ${op.args.map((a) => `$${a.name}: ${a.type}`).join("\n  ")}\n)`
    : "";
  const argList = op.args.length
    ? `(${op.args.map((a) => `${a.name}: $${a.name}`).join(", ")})`
    : "";
  const fields = selectionSet(op.returnType, schema);
  if (!fields.length) {
    const leaf = schema?.types[namedType(op.returnType)];
    // Scalar/enum results take no selection set at all.
    if (leaf?.kind === "SCALAR" || leaf?.kind === "ENUM") {
      return `${op.kind} ${op.name}${varDefs} {\n  ${op.name}${argList}\n}`;
    }
    return `${op.kind} ${op.name}${varDefs} {\n  ${op.name}${argList} {\n    # fields\n  }\n}`;
  }
  const selection = fields.map((name) => `    ${name}`).join("\n");
  return `${op.kind} ${op.name}${varDefs} {\n  ${op.name}${argList} {\n${selection}\n  }\n}`;
}

export function buildVariables(op: Operation): string {
  if (!op.args.length) return "{}";
  const entries = op.args.map((arg) => {
    const bare = arg.type.replace(/[!\[\]]/g, "");
    let value: string;
    if (bare === "String" || bare === "ID") value = `"${arg.defaultValue ?? ""}"`;
    else if (bare === "Int" || bare === "Float") value = arg.defaultValue ?? "0";
    else if (bare === "Boolean") value = arg.defaultValue ?? "false";
    else value = "null";
    return `  "${arg.name}": ${value}`;
  });
  return `{\n${entries.join(",\n")}\n}`;
}

export function highlightJson(json: string): string {
  return json
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"([^"]+)"(\s*:)/g, '<span class="response-key">"$1"</span>$2')
    .replace(/:\s*"([^"]*)"/g, ': <span class="response-string">"$1"</span>')
    .replace(/:\s*(-?\d+\.?\d*)/g, ': <span class="response-number">$1</span>')
    .replace(/:\s*(true|false)/g, ': <span class="response-bool">$1</span>')
    .replace(/:\s*(null)/g, ': <span class="response-null">null</span>');
}
