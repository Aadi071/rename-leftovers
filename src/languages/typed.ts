import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

/** Languages that write `Type name`, `name: Type`, or a keyword and the name. */
export const typed: LanguagePlugin = {
  extensions: [".java", ".kt", ".kts", ".cs", ".dart", ".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".m", ".swift", ".scala", ".rs", ".php", ".groovy", ".zig"],
  comments: ["//"],
  declares: patterns(
    /\b(?:class|interface|enum|struct|record|trait|object|protocol|extension|typealias|typedef|type|namespace|package|module|mod|mixin|union|macro_rules!|fun|fn|func|function|def|val|var|let|mut|const|static|final|late)\s+(?:<[^>]*>\s*)?(?:\w+\.)?&?\$?NAME/,
    /#\s*define\s+NAME/,
    // Type name = ..., Type name; and Type name(
    /(?:^|[^\w.])(?!(?:return|new|throw|else|in|case|await|yield|delete|instanceof|is|as|goto|and|or|not|assert|import|using|use|package|typeof|sizeof|to|by|if|while|match|when)\b)[A-Za-z_][\w.:]*(?:<[^;(]*>)?(?:\[\])*[?*&]*\s+[*&$]*NAME\s*(?:=(?![=>])|[;,){(]|:(?!:)|$)/,
    // name: Type
    /(?:[({,]\s*(?:\w+\s+)?|^\s*(?:(?:pub(?:\([^)]*\))?|public|private|protected|internal|open|override)\s+)*)NAME\s*\??:(?!:)/,
    /\$NAME\s*=(?![=>])/,
    /["']NAME["']\s*=>/,
    /\bfor\s*\(?\s*(?:\w+,\s*)*NAME/,
    // A value of an enum
    /^\s*NAME\s*(?:\(.*\)|\{.*\}|=[^=].*)?\s*,\s*$/,
  ),
};
