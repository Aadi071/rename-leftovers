import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect } from "vitest";
import { check, type Options } from "../dist/index.js";
import type { Leftover, Report } from "../dist/types.js";

const created: string[] = [];

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

export function temporaryFolder(): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "rename-leftovers-test-")));
  created.push(dir);
  return dir;
}

/** File contents by path. `null` deletes a file. */
export type Files = Record<string, string | null>;

export function write(dir: string, files: Files): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    if (content === null) rmSync(file, { recursive: true });
    else {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  }
}

export const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export function commit(dir: string, message: string): string {
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

/** A repo with the first version on `main`. With a second one, that is on `change`, which is checked out. */
export function repo(before: Files, after?: Files): string {
  const dir = temporaryFolder();
  git(dir, "init", "--quiet", "-b", "main");
  write(dir, before);
  commit(dir, "before");
  if (after) {
    git(dir, "checkout", "--quiet", "-b", "change");
    write(dir, after);
    commit(dir, "after");
  }
  return dir;
}

/** Every file with its content and time, also those of Git itself. */
function fingerprint(dir: string): string {
  const hash = createHash("sha256");
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" }).sort()) {
    const file = path.join(dir, name);
    const { mtimeMs, size } = statSync(file);
    hash.update(`${name} ${mtimeMs} ${size}\n`);
    if (statSync(file).isFile()) hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

/** F13: whatever a test does with the tool, the repo stays as it was. */
async function unchanged<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const before = fingerprint(dir);
  const result = await work();
  expect(fingerprint(dir), "the repo was changed").toBe(before);
  return result;
}

export const run = (dir: string, options: Partial<Options> = {}): Promise<Report> => unchanged(dir, () => check({ dir, ...options }));

/** The report for a change from the first to the second version. */
export const compareFiles = (before: Files, after: Files, options: Partial<Options> = {}): Promise<Report> => run(repo(before, after), { base: "main", ...options });

export const all = (report: Report): Leftover[] => report.renames.flatMap(({ leftovers }) => leftovers);

/** The parts of a leftover that say what was found. */
export const brief = ({ file, line, found, suggestion, group }: Leftover): string => `${file}:${line} ${found} -> ${suggestion} ${group}`;

const CLI = path.resolve(import.meta.dirname, "../dist/cli.js");

/** Run the real command. */
export function cli(args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return unchanged(
    cwd,
    () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env } });
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.stderr.on("data", (chunk) => (stderr += chunk));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout, stderr }));
      }),
  );
}

export const readText = (file: string): string => readFileSync(file, "utf8");
