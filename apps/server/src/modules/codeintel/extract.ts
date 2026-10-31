import type { GrammarName, SyntaxNode } from "./parser";

export type SymbolKind = "function" | "class" | "method" | "interface" | "type" | "enum" | "variable" | "constant";
export type ImportKind = "import" | "reexport" | "require" | "dynamic";

export interface ExtractedSymbol {
  name: string;
  kind: SymbolKind;
  line: number;
  endLine: number;
  exported: boolean;
  container: string | null;
}

export interface ExtractedImport {
  specifier: string;
  kind: ImportKind;
  line: number;
  /** A guess that only counts if it resolves to a project file (Python `from pkg import name`). */
  optional: boolean;
}

export interface Extraction {
  symbols: ExtractedSymbol[];
  imports: ExtractedImport[];
  /** The parser recovered from syntax errors; what was found may be incomplete. */
  hasErrors: boolean;
}

export const MAX_SYMBOLS_PER_FILE = 500;
export const MAX_IMPORTS_PER_FILE = 500;
const MAX_SPECIFIER = 300;

const line = (n: SyntaxNode) => n.startPosition.row + 1;
const endLine = (n: SyntaxNode) => n.endPosition.row + 1;

/** The text of a plain string literal node (no interpolation), or null. */
function stringValue(node: SyntaxNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type !== "string" && node.type !== "string_literal") return null;
  const text = node.text;
  const quote = text[0];
  if ((quote !== '"' && quote !== "'") || text.length < 2 || text[text.length - 1] !== quote) return null;
  const value = text.slice(1, -1);
  return value.length > 0 && value.length <= MAX_SPECIFIER && !value.includes("\n") ? value : null;
}

export function extract(grammar: GrammarName, root: SyntaxNode): Extraction {
  const out = grammar === "python" ? extractPython(root) : extractEcmaScript(root);
  out.symbols = out.symbols.slice(0, MAX_SYMBOLS_PER_FILE);
  out.imports = out.imports.slice(0, MAX_IMPORTS_PER_FILE);
  out.hasErrors = root.hasError;
  return out;
}

// ---- TypeScript / JavaScript ---------------------------------------------------------------------

function extractEcmaScript(root: SyntaxNode): Extraction {
  const symbols: ExtractedSymbol[] = [];
  const imports: ExtractedImport[] = [];
  const exportedNames = new Set<string>();

  // imports, re-exports, require() and import() can appear anywhere in the tree
  for (const node of root.descendantsOfType(["import_statement", "export_statement", "call_expression", "import_require_clause"])) {
    switch (node.type) {
      case "import_statement": {
        const spec = stringValue(node.childForFieldName("source"));
        if (spec) imports.push({ specifier: spec, kind: "import", line: line(node), optional: false });
        break;
      }
      case "export_statement": {
        const spec = stringValue(node.childForFieldName("source"));
        if (spec) imports.push({ specifier: spec, kind: "reexport", line: line(node), optional: false });
        break;
      }
      case "import_require_clause": {
        const spec = node.namedChildren.map((c) => stringValue(c)).find((v) => v !== null) ?? null;
        if (spec) imports.push({ specifier: spec, kind: "require", line: line(node), optional: false });
        break;
      }
      case "call_expression": {
        const fn = node.childForFieldName("function");
        const args = node.childForFieldName("arguments");
        const first = args?.namedChildren[0];
        if (!fn || !first) break;
        const spec = stringValue(first);
        if (!spec) break;
        if (fn.type === "import") imports.push({ specifier: spec, kind: "dynamic", line: line(node), optional: false });
        else if (fn.type === "identifier" && fn.text === "require") imports.push({ specifier: spec, kind: "require", line: line(node), optional: false });
        break;
      }
    }
  }

  // `export { a, b }` and `export default name` mark top-level names as exported
  for (const node of root.namedChildren) {
    if (node.type !== "export_statement" || node.childForFieldName("source")) continue;
    for (const clause of node.namedChildren) {
      if (clause.type === "export_clause") {
        for (const spec of clause.namedChildren) {
          const name = spec.childForFieldName("name")?.text;
          if (name) exportedNames.add(name);
        }
      }
    }
    const value = node.childForFieldName("value");
    if (value?.type === "identifier") exportedNames.add(value.text);
  }

  for (const top of root.namedChildren) {
    const exported = top.type === "export_statement";
    const decl = exported ? (top.childForFieldName("declaration") ?? top.childForFieldName("value")) : top;
    if (!decl) continue;
    collectEcmaDeclaration(decl, exported, exportedNames, symbols, exported && top.text.startsWith("export default"));
  }
  return { symbols, imports, hasErrors: false };
}

function collectEcmaDeclaration(decl: SyntaxNode, exported: boolean, exportedNames: Set<string>, symbols: ExtractedSymbol[], isDefault: boolean): void {
  const named = (kind: SymbolKind, node: SyntaxNode, fallback?: string) => {
    const name = node.childForFieldName("name")?.text ?? (isDefault ? "default" : fallback);
    if (!name) return null;
    symbols.push({ name, kind, line: line(node), endLine: endLine(node), exported: exported || exportedNames.has(name), container: null });
    return name;
  };

  switch (decl.type) {
    case "function_declaration":
    case "generator_function_declaration":
    case "function_signature":
    case "function_expression":
    case "function":
      named("function", decl);
      break;
    case "class_declaration":
    case "abstract_class_declaration":
    case "class": {
      const name = named("class", decl);
      const body = decl.childForFieldName("body");
      if (name && body) {
        for (const member of body.namedChildren) {
          if (member.type !== "method_definition" && member.type !== "abstract_method_signature") continue;
          const methodName = member.childForFieldName("name")?.text;
          if (methodName) symbols.push({ name: methodName, kind: "method", line: line(member), endLine: endLine(member), exported: false, container: name });
        }
      }
      break;
    }
    case "interface_declaration":
      named("interface", decl);
      break;
    case "type_alias_declaration":
      named("type", decl);
      break;
    case "enum_declaration":
      named("enum", decl);
      break;
    case "lexical_declaration":
    case "variable_declaration": {
      const isConst = decl.text.startsWith("const");
      for (const d of decl.namedChildren) {
        if (d.type !== "variable_declarator") continue;
        const nameNode = d.childForFieldName("name");
        if (nameNode?.type !== "identifier") continue; // destructuring is not a named symbol
        const value = d.childForFieldName("value");
        const isFn = value?.type === "arrow_function" || value?.type === "function_expression" || value?.type === "function";
        const isExported = exported || exportedNames.has(nameNode.text);
        // plain constants are noise unless exported; functions are always worth listing
        if (!isFn && !isExported) continue;
        symbols.push({ name: nameNode.text, kind: isFn ? "function" : isConst ? "constant" : "variable", line: line(d), endLine: endLine(d), exported: isExported, container: null });
      }
      break;
    }
  }
}

// ---- Python ---------------------------------------------------------------------------------------

function extractPython(root: SyntaxNode): Extraction {
  const symbols: ExtractedSymbol[] = [];
  const imports: ExtractedImport[] = [];

  for (const node of root.descendantsOfType(["import_statement", "import_from_statement", "future_import_statement"])) {
    if (node.type === "future_import_statement") {
      // `from __future__ import annotations` has its own node type and no module_name field
      imports.push({ specifier: "__future__", kind: "import", line: line(node), optional: false });
      continue;
    }
    if (node.type === "import_statement") {
      for (const n of node.namedChildren) {
        const dotted = n.type === "aliased_import" ? n.childForFieldName("name") : n;
        if (dotted?.type === "dotted_name") imports.push({ specifier: dotted.text, kind: "import", line: line(node), optional: false });
      }
      continue;
    }
    const module = node.childForFieldName("module_name");
    if (!module) continue;
    const spec = module.text.replace(/\s+/g, "");
    if (spec.length > MAX_SPECIFIER) continue;
    // `from . import x` names the package folder itself, which need not have an __init__.py: only a guess
    imports.push({ specifier: spec, kind: "import", line: line(node), optional: /^\.+$/.test(spec) });
    // `from pkg import name` may be importing the submodule pkg/name.py
    for (const n of node.namedChildren) {
      if (n === module || n.id === module.id) continue;
      const nameNode = n.type === "aliased_import" ? n.childForFieldName("name") : n;
      if (nameNode?.type === "dotted_name" && !nameNode.text.includes(".")) {
        const joined = spec.endsWith(".") ? `${spec}${nameNode.text}` : `${spec}.${nameNode.text}`;
        imports.push({ specifier: joined, kind: "import", line: line(node), optional: true });
      }
    }
  }

  collectPythonBlock(root.namedChildren, symbols);
  return { symbols, imports, hasErrors: false };
}

/** Statements that hold more statements of their own at module level: platform checks, try/except fallbacks… */
const PYTHON_COMPOUND = new Set(["if_statement", "try_statement", "with_statement", "for_statement", "while_statement"]);
const PYTHON_CLAUSES = new Set(["elif_clause", "else_clause", "except_clause", "except_group_clause", "finally_clause"]);

/** Module-level definitions, including those inside `if sys.platform…:` / `try: … except:` blocks (but not inside functions or classes). */
function collectPythonBlock(statements: SyntaxNode[], symbols: ExtractedSymbol[]): void {
  for (const top of statements) {
    if (PYTHON_COMPOUND.has(top.type)) {
      for (const part of top.namedChildren) {
        if (part.type === "block") collectPythonBlock(part.namedChildren, symbols);
        else if (PYTHON_CLAUSES.has(part.type)) for (const inner of part.namedChildren) if (inner.type === "block") collectPythonBlock(inner.namedChildren, symbols);
      }
      continue;
    }
    const def = top.type === "decorated_definition" ? top.childForFieldName("definition") : top;
    if (!def) continue;
    if (def.type === "function_definition") {
      const name = def.childForFieldName("name")?.text;
      if (name) symbols.push({ name, kind: "function", line: line(top), endLine: endLine(top), exported: !name.startsWith("_"), container: null });
    } else if (def.type === "class_definition") {
      const name = def.childForFieldName("name")?.text;
      if (!name) continue;
      symbols.push({ name, kind: "class", line: line(top), endLine: endLine(top), exported: !name.startsWith("_"), container: null });
      for (const member of def.childForFieldName("body")?.namedChildren ?? []) {
        const m = member.type === "decorated_definition" ? member.childForFieldName("definition") : member;
        if (m?.type !== "function_definition") continue;
        const methodName = m.childForFieldName("name")?.text;
        if (methodName) symbols.push({ name: methodName, kind: "method", line: line(member), endLine: endLine(member), exported: !methodName.startsWith("_"), container: name });
      }
    } else if (def.type === "expression_statement") {
      const assign = def.namedChildren[0];
      const left = assign?.type === "assignment" ? assign.childForFieldName("left") : null;
      if (left?.type === "identifier" && /^[A-Z][A-Z0-9_]*$/.test(left.text)) {
        symbols.push({ name: left.text, kind: "constant", line: line(top), endLine: endLine(top), exported: !left.text.startsWith("_"), container: null });
      }
    }
  }
}
