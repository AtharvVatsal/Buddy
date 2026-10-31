import { createRequire } from "node:module";
import { Language, Parser } from "web-tree-sitter";

/**
 * tree-sitter through its WebAssembly build: no native module, so there is nothing to compile on Windows.
 * The grammars are the `.wasm` files that ship inside the grammar packages.
 */
export type GrammarName = "typescript" | "tsx" | "javascript" | "python";

const require = createRequire(import.meta.url);
const GRAMMAR_FILES: Record<GrammarName, string> = {
  typescript: "tree-sitter-typescript/tree-sitter-typescript.wasm",
  tsx: "tree-sitter-typescript/tree-sitter-tsx.wasm",
  javascript: "tree-sitter-javascript/tree-sitter-javascript.wasm",
  python: "tree-sitter-python/tree-sitter-python.wasm",
};

/** Which grammar reads a file, by extension. Anything else is not analysed. */
export function grammarFor(path: string): GrammarName | null {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf(".");
  switch (dot < 0 ? "" : lower.slice(dot)) {
    case ".ts":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".tsx":
      return "tsx";
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".py":
    case ".pyi":
      return "python";
    default:
      return null;
  }
}

export type SyntaxTree = NonNullable<ReturnType<Parser["parse"]>>;
export type SyntaxNode = SyntaxTree["rootNode"];

let ready: Promise<void> | null = null;
const languages = new Map<GrammarName, Promise<Language>>();
const parsers = new Map<GrammarName, Parser>();

/** Loads the WASM runtime once. A failure is not cached, so a later attempt can succeed. */
function init(): Promise<void> {
  ready ??= Parser.init().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

async function parserFor(name: GrammarName): Promise<Parser> {
  await init();
  let parser = parsers.get(name);
  if (parser) return parser;
  let language = languages.get(name);
  if (!language) {
    language = Language.load(require.resolve(GRAMMAR_FILES[name]));
    languages.set(name, language);
    language.catch(() => languages.delete(name));
  }
  parser = new Parser();
  parser.setLanguage(await language);
  parsers.set(name, parser);
  return parser;
}

/**
 * Parses source text. The tree must be released with `tree.delete()` (WASM memory is not garbage collected).
 * Returns null if the parser gives up (it can on pathological input).
 */
export async function parseSource(name: GrammarName, source: string): Promise<SyntaxTree | null> {
  const parser = await parserFor(name);
  return parser.parse(source);
}
