import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const go: LanguagePlugin = {
  extensions: [".go"],
  comments: ["//"],
  declares: patterns(
    /\bfunc\s+(?:\([^)]*\)\s*)?NAME\s*[([]/,
    // A parameter, a result or a receiver
    /\bfunc\b.*[(,]\s*NAME(?:,|\s+[\w*[\]{}.(])/,
    /\b(?:type|var|const|package)\s+NAME/,
    /(?:^|[\s;{(])(?:\w+\s*,\s*)*NAME(?:\s*,\s*\w+)*\s*:=/,
    // A struct field, or a constant with a type
    /^\s+(?:\w+,\s*)*NAME(?:,\s*\w+)*\s+[*[\]\w]/,
    /^\s+NAME\s*=(?!=)/,
    // A method of an interface
    /^\s+NAME\(.*\)\s+[\w*([]/,
    /(?:^|[{,])\s*NAME\s*:(?!=)/,
  ),
};
