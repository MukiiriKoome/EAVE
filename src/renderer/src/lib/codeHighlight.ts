/**
 * Pure-JS linear-time syntax highlighter for fenced code blocks.
 * Produces typed token spans rendered in React without dangerouslySetInnerHTML.
 */

export type CodeTokenType =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "function"
  | "operator"
  | "punctuation"
  | "property"
  | "variable"
  | "diff-add"
  | "diff-del"
  | "diff-meta";

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

type LangFamily =
  | "js"
  | "py"
  | "rust"
  | "go"
  | "c"
  | "sql"
  | "json"
  | "yaml"
  | "bash"
  | "html"
  | "css"
  | "md"
  | "diff"
  | "plain";

const LANG_ALIASES: Record<string, LangFamily> = {
  js: "js",
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  ts: "js",
  typescript: "js",
  tsx: "js",
  mts: "js",
  py: "py",
  python: "py",
  py3: "py",
  rs: "rust",
  rust: "rust",
  go: "go",
  golang: "go",
  c: "c",
  h: "c",
  cpp: "c",
  "c++": "c",
  cc: "c",
  cxx: "c",
  hpp: "c",
  java: "c",
  cs: "c",
  csharp: "c",
  swift: "c",
  kt: "c",
  kotlin: "c",
  sql: "sql",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  sqlite: "sql",
  json: "json",
  jsonc: "json",
  json5: "json",
  yml: "yaml",
  yaml: "yaml",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  shell: "bash",
  console: "bash",
  fish: "bash",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  css: "css",
  scss: "css",
  less: "css",
  md: "md",
  markdown: "md",
  diff: "diff",
  patch: "diff",
};

const KEYWORDS: Record<LangFamily, Set<string>> = {
  js: new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger",
    "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally",
    "for", "from", "function", "if", "implements", "import", "in", "instanceof", "interface",
    "let", "new", "null", "of", "package", "private", "protected", "public", "readonly",
    "return", "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof",
    "undefined", "var", "void", "while", "with", "yield", "as", "satisfies", "is", "keyof",
  ]),
  py: new Set([
    "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
    "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return",
    "try", "while", "with", "yield", "match", "case", "self", "cls",
  ]),
  rust: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum",
    "extern", "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move",
    "mut", "pub", "ref", "return", "self", "Self", "static", "struct", "super", "trait",
    "true", "type", "unsafe", "use", "where", "while", "Some", "None", "Ok", "Err",
  ]),
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough",
    "false", "for", "func", "go", "goto", "if", "import", "interface", "map", "nil",
    "package", "range", "return", "select", "struct", "switch", "true", "type", "var",
  ]),
  c: new Set([
    "abstract", "auto", "bool", "break", "case", "catch", "char", "class", "const", "continue",
    "default", "delete", "do", "double", "else", "enum", "explicit", "export", "extends",
    "false", "final", "finally", "float", "for", "friend", "goto", "if", "implements",
    "import", "inline", "int", "interface", "long", "namespace", "new", "null", "nullptr",
    "operator", "override", "private", "protected", "public", "return", "short", "signed",
    "sizeof", "static", "struct", "switch", "template", "this", "throw", "throws", "true",
    "try", "typedef", "typename", "union", "unsigned", "using", "virtual", "void", "volatile",
    "while", "val", "var", "fun", "let", "guard",
  ]),
  sql: new Set([
    "ADD", "ALL", "ALTER", "AND", "AS", "ASC", "BETWEEN", "BY", "CASE", "CHECK", "COLUMN",
    "CONSTRAINT", "CREATE", "CROSS", "DEFAULT", "DELETE", "DESC", "DISTINCT", "DROP", "ELSE",
    "END", "EXISTS", "FALSE", "FROM", "FULL", "GROUP", "HAVING", "IN", "INDEX", "INNER",
    "INSERT", "INTO", "IS", "JOIN", "KEY", "LEFT", "LIKE", "LIMIT", "NOT", "NULL", "OFFSET",
    "ON", "OR", "ORDER", "OUTER", "PRIMARY", "REFERENCES", "RETURNING", "RIGHT", "SELECT",
    "SET", "TABLE", "THEN", "TRUE", "UNION", "UNIQUE", "UPDATE", "VALUES", "WHEN", "WHERE",
    "WITH",
  ]),
  json: new Set(["true", "false", "null"]),
  yaml: new Set(["true", "false", "null", "yes", "no", "on", "off"]),
  bash: new Set([
    "if", "then", "else", "elif", "fi", "case", "esac", "for", "select", "while", "until",
    "do", "done", "in", "function", "time", "export", "local", "readonly", "unset", "return",
    "exit", "source", "cd", "echo", "printf", "sudo", "npm", "npx", "node", "git", "python",
    "python3", "pip", "uv", "curl", "grep", "rg", "cat", "true", "false",
  ]),
  html: new Set(),
  css: new Set([
    "!important", "from", "to", "and", "not", "only", "screen", "all",
  ]),
  md: new Set(),
  diff: new Set(),
  plain: new Set(),
};

const BUILTIN_TYPES = new Set([
  "string", "number", "boolean", "object", "symbol", "bigint", "any", "unknown", "never",
  "Array", "Record", "Promise", "Map", "Set", "Partial", "Required", "Readonly", "Pick",
  "Omit", "Error", "Date", "RegExp", "React", "ReactNode", "FC", "HTMLElement",
  "str", "int", "float", "bool", "list", "dict", "tuple", "set", "Optional", "Union",
  "String", "Vec", "Option", "Result", "Box", "Rc", "Arc", "HashMap", "HashSet",
  "i8", "i16", "i32", "i64", "isize", "u8", "u16", "u32", "u64", "usize", "f32", "f64",
  "INT", "INTEGER", "TEXT", "VARCHAR", "BOOLEAN", "TIMESTAMP", "JSONB", "UUID", "BIGINT",
]);

export function normalizeCodeLanguage(language?: string): LangFamily {
  if (!language) return "plain";
  const cleaned = language.trim().toLowerCase().split(/\s+/)[0] ?? "";
  return LANG_ALIASES[cleaned] ?? "plain";
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36
  );
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function pushToken(tokens: CodeToken[], type: CodeTokenType, text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    tokens.push({ type, text });
  }
}

export function highlightCodeLine(
  line: string,
  language?: string,
  inBlockComment = false,
): { tokens: CodeToken[]; inBlockComment: boolean } {
  const family = normalizeCodeLanguage(language);
  const tokens: CodeToken[] = [];

  if (family === "diff") {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@") || line.startsWith("diff ")) {
      tokens.push({ type: "diff-meta", text: line });
    } else if (line.startsWith("+")) {
      tokens.push({ type: "diff-add", text: line });
    } else if (line.startsWith("-")) {
      tokens.push({ type: "diff-del", text: line });
    } else {
      tokens.push({ type: "plain", text: line });
    }
    return { tokens, inBlockComment: false };
  }

  if (family === "plain") {
    tokens.push({ type: "plain", text: line });
    return { tokens, inBlockComment: false };
  }

  const kwSet = KEYWORDS[family];
  let i = 0;
  let blockComment = inBlockComment;
  const len = line.length;

  while (i < len) {
    const ch = line[i];
    const next = line[i + 1] ?? "";

    if (blockComment) {
      const endTag = family === "html" ? "-->" : "*/";
      const endIdx = line.indexOf(endTag, i);
      if (endIdx === -1) {
        pushToken(tokens, "comment", line.slice(i));
        return { tokens, inBlockComment: true };
      }
      pushToken(tokens, "comment", line.slice(i, endIdx + endTag.length));
      i = endIdx + endTag.length;
      blockComment = false;
      continue;
    }

    // HTML / XML comments & tags
    if (family === "html") {
      if (line.startsWith("<!--", i)) {
        const endIdx = line.indexOf("-->", i + 4);
        if (endIdx === -1) {
          pushToken(tokens, "comment", line.slice(i));
          return { tokens, inBlockComment: true };
        }
        pushToken(tokens, "comment", line.slice(i, endIdx + 3));
        i = endIdx + 3;
        continue;
      }
      if (ch === "<") {
        const closeSlash = next === "/" ? "/" : "";
        let j = i + 1 + closeSlash.length;
        while (j < len && /[A-Za-z0-9_:-]/.test(line[j])) j++;
        if (j > i + 1 + closeSlash.length) {
          pushToken(tokens, "punctuation", line.slice(i, i + 1 + closeSlash.length));
          pushToken(tokens, "keyword", line.slice(i + 1 + closeSlash.length, j));
          i = j;
          continue;
        }
      }
    }

    // Single-line comments
    if (
      (family === "js" || family === "rust" || family === "go" || family === "c" || family === "json") &&
      ch === "/" &&
      next === "/"
    ) {
      pushToken(tokens, "comment", line.slice(i));
      break;
    }
    if (
      (family === "js" || family === "rust" || family === "go" || family === "c" || family === "css" || family === "json") &&
      ch === "/" &&
      next === "*"
    ) {
      const endIdx = line.indexOf("*/", i + 2);
      if (endIdx === -1) {
        pushToken(tokens, "comment", line.slice(i));
        return { tokens, inBlockComment: true };
      }
      pushToken(tokens, "comment", line.slice(i, endIdx + 2));
      i = endIdx + 2;
      continue;
    }
    if (family === "sql" && ch === "-" && next === "-") {
      pushToken(tokens, "comment", line.slice(i));
      break;
    }
    if ((family === "py" || family === "yaml" || family === "bash") && ch === "#") {
      pushToken(tokens, "comment", line.slice(i));
      break;
    }
    if (family === "md" && i === 0 && ch === "#") {
      pushToken(tokens, "keyword", line);
      break;
    }

    // Preprocessor / decorators / CSS at-rules
    if ((family === "py" || family === "js" || family === "css") && ch === "@") {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_-]/.test(line[j])) j++;
      pushToken(tokens, "keyword", line.slice(i, j));
      i = j;
      continue;
    }

    // Bash / YAML variables ($VAR or ${VAR})
    if ((family === "bash" || family === "css") && ch === "$" && (isIdentStart(next) || next === "{")) {
      let j = i + 1;
      if (line[j] === "{") {
        const close = line.indexOf("}", j + 1);
        j = close === -1 ? len : close + 1;
      } else {
        while (j < len && (isIdentPart(line[j]) || line[j] === "-")) j++;
      }
      pushToken(tokens, "variable", line.slice(i, j));
      i = j;
      continue;
    }

    // Quoted strings
    if (ch === '"' || ch === "'" || (ch === "`" && family === "js")) {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      const strText = line.slice(i, j);
      // JSON property keys look like `"foo":`
      if (family === "json" && quote === '"') {
        let k = j;
        while (k < len && line[k] === " ") k++;
        if (line[k] === ":") {
          pushToken(tokens, "property", strText);
          i = j;
          continue;
        }
      }
      pushToken(tokens, "string", strText);
      i = j;
      continue;
    }

    // Numbers (including hex/binary/decimal/units)
    if (
      isDigit(ch) &&
      (i === 0 || !isIdentPart(line[i - 1]))
    ) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXoObB._]/.test(line[j])) j++;
      if (family === "css") {
        while (j < len && /[a-z%]/.test(line[j])) j++;
      }
      pushToken(tokens, "number", line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords, types, functions, properties
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && (isIdentPart(line[j]) || (family === "css" && line[j] === "-"))) j++;
      const word = line.slice(i, j);

      // YAML key: `name:`
      if (family === "yaml") {
        let k = j;
        while (k < len && line[k] === " ") k++;
        if (line[k] === ":") {
          pushToken(tokens, "property", word);
          i = j;
          continue;
        }
      }

      const lookup = family === "sql" ? word.toUpperCase() : word;
      if (kwSet.has(lookup)) {
        pushToken(tokens, "keyword", word);
      } else if (BUILTIN_TYPES.has(word) || BUILTIN_TYPES.has(lookup) || /^[A-Z][A-Za-z0-9_]+$/.test(word)) {
        pushToken(tokens, "type", word);
      } else {
        // Check if followed by `(` -> function call/definition
        let k = j;
        while (k < len && line[k] === " ") k++;
        if (line[k] === "(") {
          pushToken(tokens, "function", word);
        } else if (i > 0 && line[i - 1] === ".") {
          pushToken(tokens, "property", word);
        } else {
          pushToken(tokens, "plain", word);
        }
      }
      i = j;
      continue;
    }

    // Operators and punctuation
    if ("=+-*/<>!&|^~?:%".includes(ch)) {
      let j = i + 1;
      while (j < len && "=+-*/<>!&|^~?:%".includes(line[j]) && j - i < 3) j++;
      pushToken(tokens, "operator", line.slice(i, j));
      i = j;
      continue;
    }

    if ("{}[]().,;".includes(ch)) {
      pushToken(tokens, "punctuation", ch);
      i++;
      continue;
    }

    // Whitespace or misc characters
    let j = i + 1;
    while (
      j < len &&
      !isIdentStart(line[j]) &&
      !isDigit(line[j]) &&
      !"'\"`/#-$@{}[]().,;=+*<>!&|^~?:%".includes(line[j])
    ) {
      j++;
    }
    pushToken(tokens, "plain", line.slice(i, j));
    i = j;
  }

  return { tokens, inBlockComment: blockComment };
}

export function highlightCode(code: string, language?: string): CodeToken[][] {
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  // Drop trailing empty line caused by final newline inside fenced block
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const result: CodeToken[][] = [];
  let inBlockComment = false;
  for (const line of lines) {
    const highlighted = highlightCodeLine(line, language, inBlockComment);
    result.push(highlighted.tokens);
    inBlockComment = highlighted.inBlockComment;
  }
  return result;
}
