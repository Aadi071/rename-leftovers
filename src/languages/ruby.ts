import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const ruby: LanguagePlugin = {
  extensions: [".rb", ".rake", ".ex", ".exs"],
  comments: ["#"],
  history: ["**/db/migrate/**", "**/priv/repo/migrations/**"],
  declares: patterns(
    /\b(?:def|defp|class|module|defmodule)\s+(?:self\.)?NAME/,
    /\bdefp?\b.*[(,]\s*[*&]{0,2}NAME/,
    /^\s*@{0,2}NAME\s*(?:\|\||&&)?=(?![=~])/,
    /\b(?:attr_\w+|field|belongs_to|has_many|has_one|scope)\b.*:NAME/,
    /:NAME\s*=>|NAME:\s/,
    /\|[^|]*NAME[^|]*\|/,
  ),
};
