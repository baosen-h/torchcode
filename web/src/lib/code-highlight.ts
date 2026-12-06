export type HighlightToken = {
  type: "plain" | "comment" | "string" | "keyword" | "control" | "type" | "func" | "number" | "decorator";
  text: string;
};

const CONTROL_WORDS = new Set([
  "if", "elif", "else", "for", "while", "break", "continue", "return", "yield",
  "try", "except", "finally", "raise", "with", "as", "import", "from", "pass",
  "assert", "await", "switch", "case", "default", "throw", "catch",
]);

const KEYWORD_WORDS = new Set([
  "def", "class", "lambda", "async", "and", "or", "not", "in", "is", "del",
  "global", "nonlocal", "None", "True", "False", "self", "cls",
  "const", "let", "var", "function", "export", "type", "interface", "new",
  "null", "undefined", "true", "false", "void", "public", "private", "static",
  "struct", "auto", "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "CREATE", "TABLE",
]);

const TYPE_WORDS = new Set([
  "int", "float", "str", "bool", "list", "dict", "set", "tuple", "bytes", "object",
  "Any", "Optional", "Union", "Literal", "Callable", "Iterable", "Sequence",
  "len", "range", "enumerate", "zip", "sum", "min", "max", "abs", "round", "sorted",
  "map", "filter", "all", "any", "isinstance", "print", "repr", "open", "super",
  "torch", "nn", "F", "np", "Tensor", "Path", "string", "vector", "unordered_set",
]);

const TOKEN_RE = new RegExp(
  [
    `(?<comment>#[^\\n]*|//[^\\n]*|/\\*[\\s\\S]*?\\*/)`,
    `(?<string>(?:[rRuUbBfF]{0,2})(?:"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'))`,
    `(?<decorator>@[A-Za-z_][A-Za-z0-9_.]*)`,
    `(?<number>\\b(?:0x[0-9a-fA-F_]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b)`,
    `(?<ident>\\b[A-Za-z_][A-Za-z0-9_]*\\b)`,
  ].join("|"),
  "g",
);

export function tokenizeCode(code: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  let lastIndex = 0;
  let prevKeyword = "";

  for (const match of code.matchAll(TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      tokens.push({ type: "plain", text: code.slice(lastIndex, start) });
    }
    const text = match[0];
    const groups = match.groups || {};
    let type: HighlightToken["type"] = "plain";

    if (groups.comment) {
      type = "comment";
    } else if (groups.string) {
      type = "string";
    } else if (groups.decorator) {
      type = "decorator";
    } else if (groups.number) {
      type = "number";
    } else if (groups.ident) {
      const nextChar = code[start + text.length] || "";
      if (prevKeyword === "def" || prevKeyword === "function") {
        type = "func";
      } else if (prevKeyword === "class") {
        type = "type";
      } else if (CONTROL_WORDS.has(text)) {
        type = "control";
      } else if (KEYWORD_WORDS.has(text)) {
        type = "keyword";
      } else if (TYPE_WORDS.has(text)) {
        type = "type";
      } else if (nextChar === "(") {
        type = "func";
      }
      prevKeyword = text === "def" || text === "class" || text === "function" ? text : "";
    }

    if (type !== "plain") {
      tokens.push({ type, text });
    } else {
      tokens.push({ type: "plain", text });
    }
    lastIndex = start + text.length;
  }

  if (lastIndex < code.length) {
    tokens.push({ type: "plain", text: code.slice(lastIndex) });
  }
  return tokens;
}

export function formatCodeLanguage(className: string): string {
  const match = className.match(/language-([A-Za-z0-9_+-]+)/);
  if (!match) return "";
  const raw = match[1].toLowerCase();
  const labels: Record<string, string> = {
    py: "Python",
    python: "Python",
    js: "JavaScript",
    ts: "TypeScript",
    tsx: "TSX",
    jsx: "JSX",
    cpp: "C++",
    c: "C",
    sh: "Shell",
    bash: "Bash",
    ps1: "PowerShell",
    powershell: "PowerShell",
    json: "JSON",
    sql: "SQL",
    text: "Text",
  };
  return labels[raw] || match[1];
}
