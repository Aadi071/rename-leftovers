import { CONFIG_FILE, isGenerated, parseConfig, skipper } from "./config.js";
import { detect } from "./detect.js";
import { commitOf, findRoot, listFiles, pullRequestBase, readFiles, splitPoint, type Entry, type PullRequest } from "./git.js";
import { isName } from "./names.js";
import { search, type Hit, type Target } from "./search.js";
import { SetupError, type Report, type Result } from "./types.js";

export interface Options {
  /** Any folder in the repo. */
  dir: string;
  /** The old name, given by hand. Then there is no comparison with `base`. */
  old?: string;
  new?: string;
  /** Branch, tag or commit to compare with. Not needed with `pullRequest`. */
  base?: string;
  /** Branch, tag or commit to search. Default: the working folder, with uncommitted changes. */
  head?: string;
  pullRequest?: PullRequest;
  /** Also search for the changed word on its own and inside other names. */
  concept?: boolean;
}

export async function check({ dir, old, new: now, base, head, pullRequest, concept = false }: Options): Promise<Report> {
  if (old !== undefined && base !== undefined) throw new SetupError("Give two names or --base, not both");
  if (old !== undefined && !/[\p{L}\p{N}]/u.test(old)) throw new SetupError(`"${old}" is not a name. To check another folder, use --dir`);
  if (old !== undefined && old === now) throw new SetupError("The old and the new name are the same");
  const root = await findRoot(dir);
  const headCommit = head === undefined ? undefined : await commitOf(root, head);
  const entries = await listFiles(root, headCommit);
  let settings: string | undefined;
  await readFiles(root, entries.filter(({ file }) => file === CONFIG_FILE), (_, text) => (settings = text));
  const config = parseConfig(settings);
  const skip = skipper(config);

  const report: Report = { base: "", head: headCommit ?? "working folder", concept, renames: [], hidden: 0, notes: [], unread: [] };
  let targets: Target[];
  const short = new Set<number>();
  if (old !== undefined) targets = [{ old, new: now ?? null, kind: isName(old) ? "name" : "file", times: 0, ...(!isName(old) && { tail: { old, new: now ?? null } }) }];
  else {
    if (base !== undefined) report.base = await splitPoint(root, await commitOf(root, base), headCommit ?? "HEAD");
    else if (pullRequest) report.base = await pullRequestBase(root, pullRequest);
    else throw new SetupError("Give the old and the new name, or say what to compare with, for example: --base main");
    const { candidates, moved, notes } = await detect(root, report.base, headCommit, config.minLength, skip);
    report.notes.push(...notes);
    targets = [
      ...candidates.map(({ data, short: tooShort, ...rename }, i): Target => {
        if (tooShort) short.add(i);
        return { ...rename, detected: true, gone: data ? "data" : "code" };
      }),
      ...moved.filter((file) => !skip(file.old)).map((file): Target => ({ ...file, kind: "file", times: 1, detected: true, tail: tails(file, entries) })),
    ];
  }
  if (!targets.length) return report;

  const finder = search(targets, { concept, allow: new Set(config.allow.map(({ name }) => name)), minLength: config.minLength });
  await readFiles(
    root,
    entries.filter(({ file }) => !skip(file)),
    (file, text) => !isGenerated(text) && finder.file(file, text),
    (file) => report.unread.push({ file, problem: "larger than 1 MB" }),
  );
  const tooShort = [...short].filter((i) => !finder.alive.has(i)).map((i) => targets[i]!.old);
  if (tooShort.length) report.notes.push(`Skipped, because they are shorter than ${config.minLength} characters: ${tooShort.join(", ")}.`);

  const all = unique(finder.hits(), targets).filter(({ target }) => !short.has(target));
  report.hidden = all.filter(({ hidden }) => hidden).length;
  const hits = Map.groupBy(all.filter(({ hidden }) => !hidden), ({ target }) => target);
  report.renames = targets.flatMap(({ old, new: now, kind, times }, i): Result[] =>
    finder.alive.has(i) || short.has(i)
      ? []
      : [{ old, new: now, kind, times, leftovers: (hits.get(i) ?? []).map(({ target: _, exact: __, hidden: ___, ...hit }) => hit).sort((a, b) => (a.group === b.group ? order(a.file, b.file) || a.line - b.line || a.column - b.column : a.group === "likely" ? -1 : 1)) }],
  );
  const likely = ({ leftovers }: Result): number => leftovers.filter(({ group }) => group === "likely").length;
  report.renames.sort((a, b) => likely(b) - likely(a) || b.times - a.times);
  return report;
}

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One place can fit two renames, such as `power-config` for both `PowerConfig` and `power_config`. The closest one counts. */
function unique(hits: Hit[], targets: Target[]): Hit[] {
  const best = new Map<string, Hit>();
  const rank = ({ exact, target }: Hit): number => (exact ? 1e9 : 0) + targets[target]!.times;
  for (const hit of hits) {
    const key = `${hit.file}\0${hit.line}\0${hit.column}`;
    const known = best.get(key);
    if (!known || rank(hit) > rank(known)) best.set(key, hit);
  }
  // A line that has the same name twice is one place.
  return [...new Map([...best.values()].reverse().map((hit) => [`${hit.file}\0${hit.line}\0${hit.found}`, hit])).values()];
}

/** The shortest end of the old path that no other file has: `old.md`, or `guide/index.md`. */
function tails({ old, new: now }: { old: string; new: string }, entries: Entry[]): { old: string; new: string } {
  const [from, to] = [old.split("/"), now.split("/")];
  const name = from.at(-1)!;
  const same = entries.filter(({ file }) => file.endsWith(name)).map(({ file }) => `/${file}`);
  let count = from.at(-1) === to.at(-1) ? 2 : 1;
  while (count < from.length && same.some((file) => file.endsWith(`/${from.slice(-count).join("/")}`))) count++;
  return { old: from.slice(-count).join("/"), new: to.slice(-count).join("/") };
}
