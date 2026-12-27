import { wordDiff, movedFiles } from "./git.js";
import { languageOf } from "./languages/index.js";
import { escaped } from "./languages/patterns.js";
import { words } from "./names.js";
import type { LanguagePlugin, Rename } from "./types.js";
import { placesIn } from "./where.js";

/** A rename that the diff suggests. It only counts when the old name is not declared anywhere any more. */
export interface Candidate extends Rename {
  /** The old name was a setting or a column, so only those can still declare it. */
  data: boolean;
  short: boolean;
}

interface Line {
  file: string;
  text: string;
}

interface Pair {
  old: string;
  new: string;
  times: number;
  /** The first place, before and after. */
  first: [Line, Line];
  /** Replaced in another place than as a key, such as `name: value`. A key alone can be an option of a library. */
  used: boolean;
}

const NAME = /^[A-Za-z_$][\w$]*$/;
const TOKEN = /[\w$]+|[^\s]/g;
/** In a larger change, a name must be replaced at least twice. */
const LARGE = 50_000;

const declaresOutsideComment = (language: LanguagePlugin, { file, text }: Line, name: string): boolean =>
  language.declares(text, name) && !["comment", "docs"].includes(placesIn(file, text, language)(Math.max(0, text.search(new RegExp(`(?<!\\w)${escaped(name)}(?![\\w$])`)))));

/** Read Git's word diff: which names took the place of others, and the changed lines before and after. */
export function readDiff(diff: string, skip: (file: string) => boolean): { pairs: Pair[]; removed: Line[]; added: Line[] } {
  const pairs = new Map<string, Pair>();
  const [removed, added]: [Line[], Line[]] = [[], []];
  let [before, after, inHunk, skipped] = ["", "", false, false];
  let [old, now, taken] = ["", "", ""];
  let found: [string, string][] = [];
  for (const line of diff.split("\n")) {
    // Text from files always starts with a space, "-" or "+", so these cannot be confused with it.
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) {
      [inHunk, old, now, taken, found] = [true, "", "", "", []];
      skipped = skip(after || before);
    } else if (!inHunk) {
      const file = /^(?:---|\+\+\+) (?:"?[ab]\/(.*?)"?|\/dev\/null)\t?$/.exec(line);
      if (file) line.startsWith("-") ? (before = file[1] ?? "") : (after = file[1] ?? "");
    } else if (skipped || line.startsWith("\\")) continue; // "\ No newline at end of file"
    else if (line === "~") {
      const [left, right] = [{ file: before || after, text: old }, { file: after || before, text: now }];
      if (old !== now) {
        if (old.trim()) removed.push(left);
        if (now.trim()) added.push(right);
      }
      for (const [a, b] of found) {
        const key = `${a} ${b}`;
        const pair = pairs.get(key) ?? { old: a, new: b, times: 0, first: [left, right], used: false };
        pair.times++;
        pair.used ||= !isOnlyKey(old, a);
        pairs.set(key, pair);
      }
      [old, now, taken, found] = ["", "", "", []];
    } else {
      const text = line.slice(1);
      if (line[0] !== "+") old += text;
      if (line[0] !== "-") now += text;
      if (line[0] === "+" && taken) found.push(...match(taken, text));
      taken = line[0] === "-" ? text : "";
    }
  }
  return { pairs: [...pairs.values()], removed, added };
}

/** Is the name in this line only a key, as in `{ name: value }`? */
function isOnlyKey(line: string, name: string): boolean {
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + name.length)) {
    const [before, after] = [line.slice(0, at), line.slice(at + name.length)];
    if (/[\w$]$/.test(before) || /^[\w$]/.test(after)) continue;
    if (!/(?:^|[{,(])\s*["']?$/.test(before) || !/^["']?\s*\??\s*:(?!:)/.test(after)) return false;
  }
  return true;
}

/** Names in the same position, when all that is between them is the same. */
function match(removed: string, added: string): [string, string][] {
  const [a, b] = [removed.match(TOKEN) ?? [], added.match(TOKEN) ?? []];
  if (a.length !== b.length || !a.every((word, i) => word === b[i] || (NAME.test(word) && NAME.test(b[i]!)))) return [];
  return a.flatMap((word, i): [string, string][] => (word === b[i] ? [] : [[word, b[i]!]]));
}

/** One replacement can also be a line that was written again. `customerId` and `clientId` still look like the same thing. */
function haveCommonWord({ old, new: now }: Pair): boolean {
  const known = new Set(words(old));
  return words(now).some((word) => known.has(word));
}

const isDeclaration = ({ old, new: now, first: [before, after] }: Pair): boolean =>
  declaresOutsideComment(languageOf(before.file), before, old) && declaresOutsideComment(languageOf(after.file), after, now);

/** The kinds of files with a line that declares each name. */
function declarations(lines: Line[], names: Set<string>): Map<string, { code: boolean; data: boolean }> {
  const found = new Map<string, { code: boolean; data: boolean }>();
  for (const line of lines) {
    const language = languageOf(line.file);
    for (const name of new Set(line.text.match(/[\w$]+/g))) {
      if (!names.has(name)) continue;
      const known = found.get(name) ?? { code: false, data: false };
      const kind = language.data ? "data" : "code";
      if (!known[kind] && declaresOutsideComment(language, line, name)) found.set(name, { ...known, [kind]: true });
    }
  }
  return found;
}

/** How often each name is in these lines. */
function uses(lines: Line[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const { text } of lines) for (const [name] of text.matchAll(/[\w$]+/g)) count.set(name, (count.get(name) ?? 0) + 1);
  return count;
}

export async function detect(root: string, base: string, head: string | undefined, minLength: number, skip: (file: string) => boolean): Promise<{ candidates: Candidate[]; moved: { old: string; new: string }[]; notes: string[] }> {
  const [diff, moved] = await Promise.all([wordDiff(root, base, head), movedFiles(root, base, head)]);
  return { ...renamesIn(diff, minLength, skip), moved };
}

export function renamesIn(diff: string, minLength: number, skip: (file: string) => boolean): { candidates: Candidate[]; notes: string[] } {
  const { pairs, removed, added } = readDiff(diff, skip);
  const large = removed.length + added.length > LARGE;
  const likely = pairs.filter((pair) => pair.times > 1 || (!large && haveCommonWord(pair) && isDeclaration(pair)));
  const [was, is] = [declarations(removed, new Set(likely.map((pair) => pair.old))), declarations(added, new Set(likely.map((pair) => pair.new)))];
  const candidates: Candidate[] = [];
  // Both must be declared in the change. Otherwise, using another library function would look like a rename.
  // A change that writes the old name as often as it removes it still uses that name.
  const [before, after] = [uses(removed), uses(added)];
  const renamed = likely.filter((pair) => was.has(pair.old) && is.has(pair.new) && (after.get(pair.old) ?? 0) < (before.get(pair.old) ?? 0));
  for (const [old, list] of Map.groupBy(renamed, (pair) => pair.old)) {
    if (was.get(old)!.code && !list.some(({ used }) => used)) continue;
    const [best, second] = list.sort((a, b) => b.times - a.times);
    // A rare second name comes from lines that were changed in another way.
    const clear = !second || second.times * 3 < best!.times;
    candidates.push({ old, new: clear ? best!.new : null, kind: "name", times: list.reduce((sum, { times }) => sum + times, 0), data: !was.get(old)!.code, short: old.length < minLength || !words(old).length });
  }
  const notes = large ? ["This change is very large, so only names that were replaced at least twice count as renamed."] : [];
  return { candidates, notes };
}
