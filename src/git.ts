import { execFile, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { SetupError } from "./types.js";

const execute = promisify(execFile);

export async function git(root: string, ...args: string[]): Promise<string> {
  const { stdout } = await execute("git", args, { cwd: root, maxBuffer: 1 << 30, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  return stdout;
}

const attempt = async (root: string, ...args: string[]): Promise<string | undefined> => {
  try {
    return (await git(root, ...args)).trim() || undefined;
  } catch {
    return undefined;
  }
};

const list = (output: string): string[] => output.split("\0").filter(Boolean);

export async function findRoot(dir: string): Promise<string> {
  const root = existsSync(dir) ? await attempt(dir, "rev-parse", "--show-toplevel") : undefined;
  if (!root) throw new SetupError(`Not a Git repository: ${dir}`);
  return realpathSync.native(root);
}

export async function commitOf(root: string, ref: string): Promise<string> {
  // A CI checkout often has only the remote branch.
  for (const name of [ref, `origin/${ref}`]) {
    const commit = name.startsWith("-") ? undefined : await attempt(root, "rev-parse", "--verify", "--quiet", `${name}^{commit}`);
    if (commit) return commit;
  }
  throw new SetupError(`Git does not know "${ref}". In GitHub Actions, set "fetch-depth: 0" on actions/checkout.`);
}

/** Where the two branches split. Newer commits on the base branch are not part of the change. */
export async function splitPoint(root: string, base: string, head: string): Promise<string> {
  const commit = await attempt(root, "merge-base", base, head);
  if (commit) return commit;
  throw new SetupError(
    `Git finds no common commit for ${base.slice(0, 9)} and ${head.slice(0, 9)}. ` +
      `In GitHub Actions, set "fetch-depth: 0" on actions/checkout.`,
  );
}

export interface PullRequest {
  number: number;
  baseSha: string;
  headSha: string;
}

/** The base commit of a pull request, also in the shallow clone that actions/checkout makes. */
export async function pullRequestBase(root: string, { baseSha, headSha }: PullRequest): Promise<string> {
  // The raw commit names its parents, even when a shallow clone does not have them.
  const parents = [...(await git(root, "cat-file", "commit", "HEAD")).matchAll(/^parent (\w+)$/gm)].map((match) => match[1]!);
  const merged = parents[1] === headSha ? parents[0] : undefined;
  await fetchMissing(root, merged ?? baseSha);
  return merged ?? splitPoint(root, await commitOf(root, baseSha), "HEAD");
}

async function fetchMissing(root: string, commit: string): Promise<void> {
  if (await attempt(root, "cat-file", "-t", commit)) return;
  try {
    // Only a shallow clone can lack the commit, so a depth of 1 does not cut off any history.
    await git(root, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--depth=1", "origin", commit);
  } catch {
    throw new SetupError(`Could not get the base commit ${commit.slice(0, 9)}. Set "fetch-depth: 0" on actions/checkout.`);
  }
}

/** Otherwise, `git diff` also updates what Git remembers about each file. */
const READ_ONLY = ["-c", "diff.autoRefreshIndex=false"];

/** The changes between a commit and `head`, or the working folder, with whole names as units. */
export const wordDiff = (root: string, base: string, head?: string): Promise<string> =>
  git(
    root, "-c", "core.quotePath=false", ...READ_ONLY, "diff", "--unified=0", "--find-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules",
    "--src-prefix=a/", "--dst-prefix=b/", "--word-diff=porcelain", "--word-diff-regex=[A-Za-z0-9_$]+|[^[:space:]]", base, ...(head ? [head] : []), "--",
  );

/** Files that got another path, as Git sees it. */
export async function movedFiles(root: string, base: string, head?: string): Promise<{ old: string; new: string }[]> {
  const parts = list(await git(root, ...READ_ONLY, "diff", "--name-status", "-z", "--find-renames", "--diff-filter=R", "--no-ext-diff", "--ignore-submodules", base, ...(head ? [head] : []), "--"));
  return Array.from({ length: parts.length / 3 }, (_, i) => ({ old: parts[i * 3 + 1]!, new: parts[i * 3 + 2]! }));
}

export interface Entry {
  file: string;
  /** Git's name for the content. Missing for the working folder. */
  blob?: string;
}

/** Normal files of a commit, or of the working folder with new files that Git does not ignore. No links or submodules. */
export async function listFiles(root: string, commit?: string): Promise<Entry[]> {
  if (commit) {
    return list(await git(root, "ls-tree", "-r", "-z", commit)).flatMap((line) => {
      const [, blob, file] = /^100\d+ blob (\w+)\t(.*)$/s.exec(line) ?? [];
      return blob ? [{ file: file!, blob }] : [];
    });
  }
  const [tracked, added] = await Promise.all([git(root, "ls-files", "-z", "--stage"), git(root, "ls-files", "-z", "--others", "--exclude-standard")]);
  const files = list(tracked).flatMap((line) => /^100\d+ \w+ \d\t(.*)$/s.exec(line)?.[1] ?? []);
  // A file in a merge conflict is listed more than once.
  return [...new Set([...files, ...list(added)])].map((file) => ({ file }));
}

const LARGEST = 1_000_000;
const AT_ONCE = 64;
const PER_BATCH = 1000;

/** Hand over the text of each file, a few at a time. Binary files are left out, and `tooLarge` gets the names of large ones. */
export async function readFiles(root: string, entries: Entry[], use: (file: string, text: string) => void, tooLarge: (file: string) => void = () => {}): Promise<void> {
  const accept = (file: string, content: Buffer): void => {
    // Git's own rule for a binary file.
    if (content.subarray(0, 8000).includes(0)) return;
    if (content.length > LARGEST) tooLarge(file);
    else use(file, content.toString("utf8"));
  };
  const [stored, loose] = [entries.filter(({ blob }) => blob), entries.filter(({ blob }) => !blob)];
  const parts = [
    ...inParts(stored, PER_BATCH).map((part) => ({ part, load: () => blobs(root, part) })),
    ...inParts(loose, AT_ONCE).map((part) => ({ part, load: () => Promise.all(part.map(({ file }) => content(path.join(root, file)))) })),
  ];
  // The next files are read while these are used.
  const start = (i: number): Promise<(Buffer | undefined)[]> | undefined => {
    const contents = parts[i]?.load();
    // A failure is reported when its turn comes.
    contents?.catch(() => {});
    return contents;
  };
  let next = start(0);
  for (const [i, { part }] of parts.entries()) {
    const contents = (await next)!;
    next = start(i + 1);
    part.forEach(({ file }, j) => contents[j] && accept(file, contents[j]));
  }
}

const inParts = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

async function content(file: string): Promise<Buffer | undefined> {
  try {
    // A link could lead out of the repo.
    return (await lstat(file)).isFile() ? await readFile(file) : undefined;
  } catch (error) {
    // Deleted, but not yet committed.
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

/** Read the files of a commit with one Git program. */
async function blobs(root: string, entries: Entry[]): Promise<Buffer[]> {
  const output = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn("git", ["cat-file", "--batch", "--buffer"], { cwd: root, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", () => resolve(Buffer.concat(chunks)));
    child.stdin.on("error", () => {});
    child.stdin.end(entries.map(({ blob }) => `${blob}\n`).join(""));
  });
  let at = 0;
  return entries.map(({ file }) => {
    const end = output.indexOf(10, at);
    const size = /^\w+ blob (\d+)$/.exec(output.toString("latin1", at, Math.max(at, end)))?.[1];
    if (size === undefined) throw new SetupError(`Git could not read ${file}`);
    at = end + Number(size) + 2;
    return output.subarray(end + 1, end + 1 + Number(size));
  });
}
