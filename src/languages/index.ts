import type { LanguagePlugin } from "../types.js";
import { settings, shell, sql } from "./data.js";
import { go } from "./go.js";
import { javascript } from "./javascript.js";
import { patterns } from "./patterns.js";
import { python } from "./python.js";
import { ruby } from "./ruby.js";
import { typed } from "./typed.js";

export const LANGUAGES: LanguagePlugin[] = [javascript, python, go, typed, ruby, shell, sql, settings];

/** For files of an unknown kind, such as GraphQL, Protocol Buffers or Prisma. */
const unknown: LanguagePlugin = {
  extensions: [],
  data: true,
  declares: patterns(
    /\b(?:type|input|enum|interface|union|message|service|rpc|model|class|def|function|func|fn|const|let|var)\s+NAME/,
    /^\s*["']?NAME["']?\s*(?:\(.*\))?\s*[:=](?!=)/,
    // string name = 1; and name String
    /^\s*(?:repeated\s+|optional\s+)?[\w.]+\s+NAME\s*=\s*\d/,
    /^\s+NAME\s+[A-Z]\w*/,
  ),
};

const byExtension = new Map(LANGUAGES.flatMap((language) => language.extensions.map((extension) => [extension, language] as const)));
const byName = [...byExtension].filter(([extension]) => !extension.startsWith("."));

export function languageOf(file: string): LanguagePlugin {
  const name = file.slice(file.lastIndexOf("/") + 1);
  // `.env.example` and `.env.production` are env files too.
  if (/^\.env(?:$|\.)/.test(name)) return settings;
  return byExtension.get(name.slice(name.lastIndexOf(".")).toLowerCase()) ?? byName.find(([start]) => name.startsWith(start))?.[1] ?? unknown;
}

const kept = patterns(
  // Imported, so it still exists somewhere else
  /^\s*(?:import|from|export|use|using|require|include|#\s*include|@import)\b.*NAME/,
  /\brequire\(.*NAME|NAME.*\brequire\(/,
  // Alone on its line: part of a longer import, parameter list or enum
  /^\s*["'*&]?NAME["']?,?\s*$/,
  // { NAME }
  /\{[^(){}]*NAME\s*[,}]/,
);

/** Does this line show that the name still exists? This is wider than a declaration, so that the tool stays silent when it is not sure. */
export const keepsAlive = (language: LanguagePlugin, line: string, name: string): boolean => language.declares(line, name) || kept(line, name);
