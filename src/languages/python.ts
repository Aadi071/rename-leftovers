import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const python: LanguagePlugin = {
  extensions: [".py", ".pyi", ".pyx"],
  comments: ["#"],
  history: ["**/alembic/versions/**"],
  declares: patterns(
    /^\s*(?:async\s+)?(?:def|class)\s+NAME/,
    // A parameter
    /\bdef\b[^(]*\(.*NAME\s*[:=,)]/,
    // An assignment, a field, a key, or a parameter on its own line
    /^\s*(?:self\.|cls\.)?["']?NAME["']?\s*(?::(?!=)|=(?!=))/,
    /^\s*[\w, *()]*NAME[\w, *()]*\s=(?!=)/,
    /[({,]\s*["']NAME["']\s*:/,
    /\bfor\s+(?:(?!\bin\b)[\w, *()])*NAME/,
    /\bas\s+NAME/,
  ),
};
