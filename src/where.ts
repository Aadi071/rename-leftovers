import { escaped } from "./languages/patterns.js";
import type { LanguagePlugin, Where } from "./types.js";

const DOCS = /\.(?:mdx?|markdown|rst|adoc|txt|html?|tex|org)$/i;
export const isDocs = (file: string): boolean => DOCS.test(file) || /(^|\/)README$/i.test(file);

interface Span {
  start: number;
  end: number;
  where: "comment" | "string";
}

const TEXT = [
  // A text over several lines, as in Python and Java
  /"""[^]*?(?:"""|$(?![^]))|'''[^]*?(?:'''|$(?![^]))/,
  // A quote without a partner on its line is an apostrophe.
  /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/,
];
const BLOCK = /\/\*[^]*?(?:\*\/|$(?![^]))|<!--[^]*?(?:-->|$(?![^]))/;
/** A regex can hold quotes. After a name or a number, a slash is a division. */
const REGEX = /(?<=(?:^|[(,=:[!&|?{};]|\breturn)[ \t]*)\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//;
const TEMPLATE = /[`{}]/;

const scanners = new Map<LanguagePlugin, RegExp>();

function scannerOf(language: LanguagePlugin): RegExp {
  let scanner = scanners.get(language);
  if (!scanner) {
    const marks = language.comments ?? [];
    const line = marks.length ? [new RegExp(`(?<![^\\s;{}),])(?:${marks.map(escaped).join("|")})[^\\n]*`)] : [];
    const parts = marks.includes("#") ? [...TEXT, ...line] : [...TEXT, BLOCK, ...line, REGEX, TEMPLATE];
    scanners.set(language, (scanner = new RegExp(parts.map(({ source }) => source).join("|"), "gm")));
  }
  return scanner;
}

/** The comments and strings of a file, in order. This is not a parser: it only knows how they start and end. */
function spansOf(text: string, language: LanguagePlugin): Span[] {
  const spans: Span[] = [];
  const scanner = scannerOf(language);
  scanner.lastIndex = 0;
  // Inside `${...}` of a template there is code again, which can hold braces and other templates.
  const outer: number[] = [];
  let depth = 0;
  const template = (from: number): number => {
    const edge = /\\[^]|`|\$\{/g;
    edge.lastIndex = from;
    for (let match = edge.exec(text); match; match = edge.exec(text)) {
      if (match[0].startsWith("\\")) continue;
      spans.push({ start: from, end: match.index, where: "string" });
      if (match[0] === "${") outer.push(depth);
      return edge.lastIndex;
    }
    spans.push({ start: from, end: text.length, where: "string" });
    return text.length;
  };
  for (let match = scanner.exec(text); match; match = scanner.exec(text)) {
    const [found] = match;
    if (found === "`") scanner.lastIndex = template(scanner.lastIndex);
    else if (found === "{") depth++;
    else if (found === "}") {
      if (outer.length && depth === outer.at(-1)) {
        outer.pop();
        scanner.lastIndex = template(scanner.lastIndex);
      } else depth--;
    } else {
      // A long text that starts its own line describes the code. Elsewhere it can be a query, for example.
      const describes = /^(?:"""|''')/.test(found) && /(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, match.index - 80), match.index));
      spans.push({ start: match.index, end: scanner.lastIndex, where: !describes && /^["']|^\/(?![*/])/.test(found) ? "string" : "comment" });
    }
  }
  return spans;
}

/** Tells for places in a file whether they are in code, in a comment or in a string. */
export function placesIn(file: string, text: string, language: LanguagePlugin): (index: number) => Where {
  if (isDocs(file)) return () => "docs";
  if (language.data) return () => "other";
  // Only worked out for a file in which a name was found, and only once.
  let spans: Span[] | undefined;
  return (index) => {
    spans ??= spansOf(text, language);
    let [from, to] = [0, spans.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (spans[middle]!.end <= index) from = middle + 1;
      else to = middle;
    }
    const span = spans[from];
    return span && span.start <= index ? span.where : "code";
  };
}
