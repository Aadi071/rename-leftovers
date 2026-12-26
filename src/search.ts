import path from "node:path/posix";
import { keepsAlive, languageOf } from "./languages/index.js";
import { escaped } from "./languages/patterns.js";
import { conceptOf, isName, replaceConcept, spellings, words, type Concept } from "./names.js";
import type { Group, LanguagePlugin, Leftover, Rename, Where } from "./types.js";
import { isDocs, placesIn } from "./where.js";

export interface Target extends Rename {
  /** Found in a change, and not given by hand. */
  detected?: boolean;
  /** Found in a change: the kind of files that declared the old name. It must not be declared there any more. */
  gone?: "code" | "data";
  /** Files only: the part of the old path to look for, and the same part of the new path. */
  tail?: { old: string; new: string | null };
}

export interface Hit extends Leftover {
  target: number;
  exact: boolean;
  /** The config file or a comment in the line says that it stays. */
  hidden: boolean;
}

const NONE: Form[] = [];

interface Form {
  target: number;
  text: string;
  suggestion: string | null;
  exact: boolean;
}

/** With more names than this, one test for all of them is slower than looking at each word. */
const FEW = 50;
const WIDEST = 200;
const LONGEST_NAME = 100;
const IGNORE = "rename-leftovers-ignore";

export interface Search {
  file(file: string, text: string): void;
  hits(): Hit[];
  /** Targets with an old name that is still declared. */
  alive: Set<number>;
}

/** Looks for all names in one pass over each file. */
export function search(targets: Target[], options: { concept: boolean; allow: Set<string>; minLength: number }): Search {
  const forms = targets.flatMap(({ old, new: now, tail }, target): Form[] =>
    tail
      ? [{ target, text: tail.old, suggestion: tail.new, exact: true }]
      : [...spellings(old, now)].map(([text, suggestion], i) => ({ target, text, suggestion, exact: i === 0 })),
  );
  const start = /[\p{L}\p{N}_$]+/u;
  const byStart = Map.groupBy(forms.filter(({ text }) => start.test(text)), ({ text }) => start.exec(text)![0]);
  const token = forms.every(({ text }) => /^[\x20-\x7e]*$/.test(text)) ? /[\w$]+/g : /[\p{L}\p{N}_$]+/gu;
  const any = forms.length <= FEW ? new RegExp(forms.map(({ text }) => escaped(text)).join("|")) : undefined;
  const concepts = options.concept ? targets.flatMap(conceptOfTarget(options.minLength)) : [];
  const conceptWords = concepts.length ? new RegExp([...new Set(concepts.map(({ concept }) => concept.old[0]!.replace(/y$/, "")))].join("|"), "giu") : undefined;

  const alive = new Set<number>();
  let found: Hit[] = [];
  const folders = new Set<string>();
  const result: Search = {
    alive,
    hits() {
      found = found.filter(({ target }) => !alive.has(target));
      // A spelling that code still uses is another name, so its other places are not left over either.
      // Code that has the exact name of a setting does use that setting, such as `process.env.CUSTOMER_ID`.
      const used = new Set(found.filter(({ target, where, exact }) => where === "code" && (targets[target]!.gone === "code" || (targets[target]!.gone === "data" && !exact))).map(({ target, found: name }) => `${target} ${name}`));
      for (const hit of found) if (used.has(`${hit.target} ${hit.found}`)) hit.group = "check";
      return found;
    },
    file(file, text) {
      const language = languageOf(file);
      look(file, text, language);
      look(file, file, language, true);
    },
  };

  function look(file: string, text: string, language: LanguagePlugin, inPath = false): void {
    const taken = new Set<number>();
    const lines = lineFinder(text);
    const whereIs = placesIn(file, text, language);
    const add = (index: number, name: string, make: (where: Where) => Pick<Hit, "target" | "exact" | "suggestion" | "group">): void => {
      const where = inPath ? "path" : whereIs(index);
      const { line, column, content } = lines(index);
      if (inPath) {
        // A folder is one place, however many files are in it.
        const end = text.indexOf("/", index + name.length);
        const place = end < 0 ? text : text.slice(0, end);
        const hit = make(where);
        const key = `${hit.target} ${place} ${index}`;
        if (folders.has(key)) return;
        folders.add(key);
        found.push({ file: place, line: 0, column: 0, found: name, where, text: place, hidden: options.allow.has(name), ...hit });
      } else {
        const hidden = options.allow.has(name) || content.includes(IGNORE);
        found.push({ file, line, column, found: name, where, text: excerpt(content, column - 1, name.length), hidden, ...make(where) });
      }
    };

    const compare = (index: number, form: Form): void => {
      const target = targets[form.target]!;
      const at = index - start.exec(form.text)!.index;
      if (alive.has(form.target) || !isWhole(text, at, form)) return;
      // With `--concept`, `x-customer-id` is found as a whole further down.
      // Without it, a single word in `id-card` is not the name `id`.
      if (target.kind === "name" && (options.concept || words(form.text).length < 2) && inLongerName(text, at, form.text)) return;
      if (target.gone && form.exact && !inPath && !isDocs(file) && Boolean(language.data) === (target.gone === "data") && stillThere(text, at, form.text, whereIs(at), language, lines(at).content)) {
        alive.add(form.target);
        return;
      }
      taken.add(at);
      add(at, form.text, (where) => ({ target: form.target, exact: form.exact, suggestion: form.suggestion, group: groupOf(target, form, text, at, where, file) }));
    };

    if (!any || any.test(text)) {
      token.lastIndex = 0;
      for (let match = token.exec(text); match; match = token.exec(text)) {
        const word = match[0];
        for (const form of byStart.get(word) ?? NONE) compare(match.index, form);
        // `$CUSTOMER_ID` in a script is the variable CUSTOMER_ID.
        if (word.startsWith("$")) {
          const plain = word.replace(/^\$+/, "");
          for (const form of byStart.get(plain) ?? NONE) compare(match.index + word.length - plain.length, form);
        }
      }
    }

    if (!conceptWords) return;
    for (const match of text.matchAll(conceptWords)) {
      const [from, to] = nameAround(text, match.index);
      if (to - from > LONGEST_NAME || Array.from({ length: to - from }, (_, i) => from + i).some((i) => taken.has(i))) continue;
      const name = text.slice(from, to);
      const prose = !inPath && ["docs", "comment"].includes(whereIs(from));
      for (const { target, concept } of concepts) {
        const suggestion = replaceConcept(name, concept, prose);
        if (suggestion === undefined || suggestion === name) continue;
        taken.add(from);
        add(from, name, () => ({ target, exact: false, suggestion, group: "check" }));
        break;
      }
    }
  }
  return result;
}

const conceptOfTarget = (minLength: number) => ({ old, new: now, kind, detected }: Target, target: number): { target: number; concept: Concept }[] => {
  const concept = kind === "name" ? conceptOf(old, now) : undefined;
  return concept && !(detected && concept.old.join("").length < minLength) ? [{ target, concept }] : [];
};

/** Is the text at this place the whole name, and not part of the new one? */
function isWhole(text: string, at: number, { text: form, suggestion }: Form): boolean {
  if (at < 0 || !text.startsWith(form, at)) return false;
  const [before, after] = [text[at - 1] ?? "", text[at + form.length] ?? ""];
  if (/[\p{L}\p{N}_]/u.test(before) || /[\p{L}\p{N}_$]/u.test(after)) return false;
  // `old-name.md` is not `very-old-name.md`, and not `old-name.md.txt`.
  if (!isName(form) && (/[-.]/.test(before) && /^\w/.test(form) && !/[\\/]/.test(text[at - 2] ?? "/") || /^[-.]\w/.test(text.slice(at + form.length, at + form.length + 2)))) return false;
  for (let i = suggestion?.indexOf(form) ?? -1; i >= 0; i = suggestion!.indexOf(form, i + 1)) if (text.startsWith(suggestion!, at - i)) return false;
  return true;
}

function stillThere(text: string, at: number, name: string, where: Where, language: LanguagePlugin, line: string): boolean {
  // A key can be in quotes, but a name inside a longer text says nothing.
  if (where === "comment" || (where === "string" && !(/["'`]/.test(text[at - 1] ?? "") && /["'`]/.test(text[at + name.length] ?? "")))) return false;
  return keepsAlive(language, line, name);
}

function groupOf(target: Target, form: Form, text: string, at: number, where: Where, file: string): Group {
  if (target.kind === "file") return groupOfPath(target, form, text, at, where, file);
  if (words(form.text).length < 2) return "check";
  if (/-/.test(form.text)) {
    // Classes, web addresses and packages often have the same words by chance.
    if (inLongerName(text, at, form.text) || (target.detected && !form.exact)) return "check";
    const [before, after] = [text.slice(Math.max(0, at - 2), at), text.slice(at + form.text.length, at + form.text.length + 2)];
    // Words in a sentence, such as "the catch-ups that ..."
    if (["docs", "comment", "string"].includes(where) && /(?:^|[\s(])$/.test(before) && !after.startsWith("=")) return "check";
  }
  // A file with a similar name can have its own reason for it.
  return target.detected && !form.exact && where === "path" ? "check" : "likely";
}

/** Is it a part of a name with dashes, such as `my-customer-id-list`? The dashes of `--customer-id` do not count. */
const inLongerName = (text: string, at: number, name: string): boolean => /\w-$/.test(text.slice(Math.max(0, at - 2), at)) || /^-\w/.test(text.slice(at + name.length, at + name.length + 2));

/** A path counts when it can be the old file, seen from this file or from the top of the repo. */
function groupOfPath({ old }: Target, form: Form, text: string, at: number, where: Where, file: string): Group {
  const before = /[^\s"'`()<>[\]{}|,;=]*$/.exec(text.slice(Math.max(0, at - WIDEST), at))![0];
  if (/^[\w+]+:\/\//.test(before)) return "check";
  const given = before + form.text;
  if (path.join(path.dirname(file), given) === old || path.normalize(given).replace(/^(?:\.\.\/|\/)+/, "") === old) return "likely";
  // In code, the same end can be a path in another folder.
  if (where === "code" || where === "string") return "check";
  const plain = given.replace(/^(?:\.{0,2}\/)+/, "");
  return `/${old}`.endsWith(`/${plain}`) && (plain.includes("/") || words(plain.replace(/\.\w+$/, "")).length > 1) ? "likely" : "check";
}

/** The start and end of the name at this place, with dashes. */
function nameAround(text: string, index: number): [number, number] {
  let [from, to] = [index, index];
  const part = (i: number): boolean => /[\p{L}\p{N}_$]/u.test(text[i] ?? "") || (text[i] === "-" && /\w/.test(text[i - 1] ?? "") && /\w/.test(text[i + 1] ?? ""));
  while (part(from - 1) && to - from <= LONGEST_NAME) from--;
  while (part(to) && to - from <= LONGEST_NAME) to++;
  while (text[from] === "$") from++;
  return [from, to];
}

/** Finds the line of a place. Places must be asked for from the start to the end, or the search starts again. */
function lineFinder(text: string): (index: number) => { line: number; column: number; content: string } {
  let [line, start] = [1, 0];
  return (index) => {
    if (index < start) [line, start] = [1, 0];
    for (let next = text.indexOf("\n", start); next >= 0 && next < index; next = text.indexOf("\n", start)) {
      line++;
      start = next + 1;
    }
    const end = text.indexOf("\n", index);
    return { line, column: index - start + 1, content: text.slice(start, end < 0 ? undefined : end).replace(/\r$/, "") };
  };
}

/** The line, shortened around the name when it is very long. */
function excerpt(line: string, at: number, length: number): string {
  if (line.length <= WIDEST) return line;
  const from = Math.max(0, Math.min(at - 60, line.length - WIDEST));
  const to = Math.max(from + WIDEST, at + length);
  return `${from ? "…" : ""}${line.slice(from, to)}${to < line.length ? "…" : ""}`;
}
