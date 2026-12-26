const WORD = /\p{Lu}+s?(?!\p{Ll})\d*|\p{Lu}?\p{Ll}+\d*|\d+|\p{Lo}+/gu;

export interface Word {
  text: string;
  start: number;
}

/** `customerId`, `CUSTOMER_ID` and `customer-id` all have the words "customer" and "id". */
export const wordsIn = (name: string): Word[] => [...name.matchAll(WORD)].map((match) => ({ text: match[0].toLowerCase(), start: match.index }));

export const words = (name: string): string[] => wordsIn(name).map(({ text }) => text);

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const STYLES: ((words: string[]) => string)[] = [
  (list) => list.map((word, i) => (i ? capital(word) : word)).join(""),
  (list) => list.map(capital).join(""),
  (list) => list.join("_"),
  (list) => list.join("_").toUpperCase(),
  (list) => list.join("-"),
];

const equal = (a: string[], b: string[]): boolean => a.length === b.length && a.every((word, i) => word === b[i]);

/** True for a name such as `customerId`, false for a path such as `docs/old.md`. */
export const isName = (text: string): boolean => /^[\p{L}\p{N}_$ -]+$/u.test(text) && words(text).length > 0;

/** Every spelling of the old name, with the new name in the same spelling. */
export function spellings(old: string, now: string | null): Map<string, string | null> {
  const forms = new Map([[old, now]]);
  if (!isName(old) || (now !== null && !isName(now))) return forms;
  const [from, to] = [words(old), now === null ? null : words(now)];
  // `loadUsers` to `LoadUsers`: the other spellings are the new name, or were never the old one.
  if (to && equal(from, to)) return forms;
  const [, before = "", after = ""] = /^([_$]*).*?([_$]*)$/s.exec(old)!;
  for (const style of STYLES) {
    const form = before + style(from) + after;
    if (!forms.has(form) && form !== now) forms.set(form, to && before + style(to) + after);
  }
  return forms;
}

/** The words that a rename replaces, such as "customer" with "client" in `customerId` to `clientId`. */
export interface Concept {
  old: string[];
  new: string[] | null;
}

export function conceptOf(old: string, now: string | null): Concept | undefined {
  if (!isName(old) || (now !== null && !isName(now))) return undefined;
  const from = words(old);
  if (now === null) return { old: from, new: null };
  const to = words(now);
  while (from.length && to.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  while (from.length && to.length && from.at(-1) === to.at(-1)) {
    from.pop();
    to.pop();
  }
  return from.length ? { old: from, new: to.length ? to : null } : undefined;
}

export const plural = (word: string): string =>
  /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : /(?:s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`;

/** Write words in the style of the part of a name that they replace. */
function inStyleOf(name: string, start: number, end: number, list: string[], prose: boolean): string {
  const part = name.slice(start, end);
  // In `Test_EmptyCustomer_Works`, the part is joined to "Empty" without a separator.
  const joined = /[^_$-]/.test((name[start - 1] ?? "") + (name[end] ?? ""));
  const separator = joined ? undefined : /[_-]/.exec(name)?.[0];
  if (part.length > 1 && part === part.toUpperCase()) return list.join(separator ?? "_").toUpperCase();
  const upper = part.charAt(0) !== part.charAt(0).toLowerCase();
  if (separator) return list.map((word) => (upper ? capital(word) : word)).join(separator);
  if (prose && words(name).length === 1) return upper ? capital(list.join(" ")) : list.join(" ");
  return STYLES[upper ? 1 : 0]!(list);
}

/**
 * Replace the concept in a longer name: `createCustomerAddress` to `createClientAddress`.
 * Gives `undefined` when the name does not have it, and `null` when there is nothing to replace it with.
 */
export function replaceConcept(name: string, concept: Concept, prose: boolean): string | null | undefined {
  const parts = wordsIn(name);
  const { old, new: now } = concept;
  const last = old.length - 1;
  const has = (list: string[], at: number): boolean => at >= 0 && list.every((word, i) => parts[at + i]?.text === word);
  // "page" in `landingPage` is not left over when "page" became "landing page".
  const isNew = (at: number): boolean => now !== null && now.some((_, i) => has(now, at - i) && at - i + now.length >= at + old.length);
  let result = "";
  let done = 0;
  let found = false;
  for (let at = 0; at + last < parts.length; at++) {
    const many = parts[at + last]!.text === plural(old[last]!);
    if (!has(old.slice(0, last), at) || !(many || parts[at + last]!.text === old[last]) || isNew(at)) continue;
    found = true;
    const { start } = parts[at]!;
    const end = parts[at + last]!.start + parts[at + last]!.text.length;
    if (now) {
      const list = many ? [...now.slice(0, -1), plural(now.at(-1)!)] : now;
      result += name.slice(done, start) + inStyleOf(name, start, end, list, prose);
      done = end;
    }
    at += last;
  }
  return found ? (now ? result + name.slice(done) : null) : undefined;
}
