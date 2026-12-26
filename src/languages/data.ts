import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const shell: LanguagePlugin = {
  extensions: [".sh", ".bash", ".zsh", ".fish", ".ps1", ".bat", ".cmd", "Makefile", "Dockerfile", "Containerfile"],
  data: true,
  declares: patterns(
    /^\s*(?:export\s+|local\s+|readonly\s+|declare\s+(?:-\w+\s+)*|set\s+|\$)?NAME\s*[:?+]?=(?!=)/i,
    /^\s*(?:function\s+)?NAME\s*(?:\(\)|\{)/,
    /^\s*(?:ENV|ARG)\s+NAME/,
    /^NAME\s*:(?!=)/,
  ),
};

export const sql: LanguagePlugin = {
  extensions: [".sql"],
  data: true,
  history: ["**/db/migration/**"],
  declares: patterns(
    /\b(?:table|view|index|function|procedure|column|type|schema|trigger|rename\s+to)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:\w+\.)?["`[]?NAME/i,
    // A column with its type
    /^\s*["`[]?NAME["`\]]?\s+[a-z]+/i,
  ),
};

export const settings: LanguagePlugin = {
  extensions: [".env", ".yml", ".yaml", ".json", ".jsonc", ".json5", ".toml", ".ini", ".cfg", ".conf", ".properties", ".tf", ".hcl"],
  data: true,
  declares: patterns(/^\s*(?:export\s+|-\s+)?["']?(?:[\w-]+\.)*NAME["']?\s*[:=]/, /[{,]\s*["']?NAME["']?\s*[:=]/, /^\s*(?:variable|resource|output)\b.*"NAME"/),
};
