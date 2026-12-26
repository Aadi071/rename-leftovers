import type { Group, Leftover, Report, Result } from "./types.js";

export const FORMATS = ["text", "json", "github"] as const;
export type Format = (typeof FORMATS)[number];

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const files = (list: Leftover[]): string => count(new Set(list.map(({ file }) => file)).size, "file");
const of = (list: Leftover[], wanted: Group): Leftover[] => list.filter(({ group }) => group === wanted);

/** Make characters visible that cannot be seen, or that change how the text around them is shown. */
const visible = (text: string): string => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (char) => (char === "\t" ? " " : `\\u{${char.codePointAt(0)!.toString(16)}}`));

export const likely = ({ renames }: Report): Leftover[] => renames.flatMap(({ leftovers }) => of(leftovers, "likely"));

const byHand = ({ base }: Report): boolean => !base;

/** Without `--concept`, uncertain places in a change are only counted. They would hide the likely ones. */
const listsChecks = (report: Report): boolean => byHand(report) || report.concept;

const title = ({ old, new: now }: Result): string => (now === null ? old : `${old} → ${now}`);
const place = ({ file, line }: Leftover): string => (line ? `${file}:${line}` : `${file} (name)`);

/** A business word can be in thousands of places. Then the names say more than the places. */
const MOST_CHECKS = 200;
const MOST_NAMES = 60;

/** How often each spelling was found, most often first. */
function names(leftovers: Leftover[]): string {
  const groups = [...Map.groupBy(leftovers, ({ found }) => found)].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1));
  const shown = groups.slice(0, MOST_NAMES).map(([name, list]) => `${visible(name)} (${list.length.toLocaleString("en-US")})`).join(", ");
  return `${shown}${groups.length > MOST_NAMES ? `, and ${(groups.length - MOST_NAMES).toLocaleString("en-US")} more` : ""}`;
}

/** One line that says what was found. */
export function headline(report: Report): string {
  const { renames, hidden, unread, concept } = report;
  const sure = likely(report);
  const checks = renames.flatMap(({ leftovers }) => of(leftovers, "check"));
  const more = `${hidden ? ` ${count(hidden, "place")} hidden on purpose.` : ""}${unread.length ? ` ${count(unread.length, "file")} not searched.` : ""}`;
  if (byHand(report)) {
    const parts = [sure.length && `${count(sure.length, "likely leftover")} in ${files(sure)}`, checks.length && `${count(checks.length, "place")} to check in ${files(checks)}`].filter(Boolean);
    return `${parts.length ? `${parts.join(", and ")}.` : "The old name is not used any more."}${more}`;
  }
  if (!renames.length) return `No rename found.${more}`;
  const left = sure.length ? `${count(sure.length, "likely leftover")} in ${files(sure)}` : "no likely leftovers";
  const rest = checks.length ? ` ${count(checks.length, "other place")} to check${concept ? "" : ", listed with --concept"}.` : "";
  return `${count(renames.length, "rename")} found, ${left}.${rest}${more}`;
}

export function text(report: Report): string {
  const lines: string[] = [];
  for (const rename of report.renames) {
    const groups = [["Likely", of(rename.leftovers, "likely")] as const, ...(listsChecks(report) ? [["Check", of(rename.leftovers, "check")] as const] : [])].filter(([, list]) => list.length);
    if (!groups.length) continue;
    lines.push(visible(title(rename)) + (rename.kind === "file" && rename.times ? " (file)" : ""), "");
    for (const [name, list] of groups) {
      lines.push(`${name} (${list.length.toLocaleString("en-US")})`);
      const shown = name === "Check" ? list.slice(0, MOST_CHECKS) : list;
      for (const leftover of shown) {
        lines.push(`  ${visible(place(leftover))}  ${visible(leftover.found)}${leftover.suggestion === null ? "" : ` → ${visible(leftover.suggestion)}`}`);
        if (leftover.line) lines.push(`    ${visible(leftover.text.trim())}`);
      }
      if (shown.length < list.length) lines.push(`  ... and ${(list.length - shown.length).toLocaleString("en-US")} more. "--format json" gives all of them.`);
      lines.push("");
    }
    // A business word is in many names, so an overview helps to decide.
    if (report.concept) lines.push(`Names: ${names(rename.leftovers)}`, "");
  }
  for (const note of report.notes) lines.push(`Note: ${visible(note)}`);
  for (const { file, problem } of report.unread) lines.push(`Not searched: ${visible(file)}, ${problem}`);
  if (report.notes.length || report.unread.length) lines.push("");
  return [...lines, headline(report)].join("\n");
}

/** Text from the repo goes into code marks, so it cannot add links, mentions or markup to a comment. */
function code(value: string): string {
  const flat = visible(value) || " ";
  const longest = Math.max(0, ...[...flat.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  // Markdown takes one space away at each end, but only when both ends have one.
  const space = longest || /^ .* $/.test(flat) ? " " : "";
  return `${fence}${space}${flat}${space}${fence}`;
}

const fold = (summary: string, lines: string[]): string[] => ["<details>", `<summary>${summary}</summary>`, "", ...lines, "", "</details>", ""];

const item = (leftover: Leftover): string =>
  `- ${code(leftover.line ? `${leftover.file}:${leftover.line}` : leftover.file)}${leftover.line ? "" : " (name)"} ${code(leftover.found)}${leftover.suggestion === null ? "" : ` → ${code(leftover.suggestion)}`}${leftover.line ? `<br>${code(leftover.text.trim())}` : ""}`;

const SHOWN = 10;

/** A comment for the pull request. `limit` keeps it below the size that GitHub accepts. */
export function markdown(report: Report, limit = 60_000): string {
  const lines = ["### rename-leftovers", "", headline(report), ""];
  const list = (leftovers: Leftover[]): string[] => [
    ...leftovers.slice(0, SHOWN).map(item),
    "",
    ...(leftovers.length > SHOWN ? fold(`${count(leftovers.length - SHOWN, "more place")}`, leftovers.slice(SHOWN).map(item)) : []),
  ];
  for (const rename of report.renames) {
    const [sure, checks] = [of(rename.leftovers, "likely"), listsChecks(report) ? of(rename.leftovers, "check") : []];
    if (!sure.length && !checks.length) continue;
    lines.push(`#### ${code(rename.old)}${rename.new === null ? "" : ` → ${code(rename.new)}`}`, "", ...(sure.length ? list(sure) : []));
    if (checks.length) lines.push(...fold(count(checks.length, "place to check", "places to check"), checks.map(item)));
  }
  if (report.notes.length) lines.push(...report.notes.map((note) => `- Note: ${code(note)}`), "");
  if (report.unread.length) lines.push(...fold(`${count(report.unread.length, "file")} not searched`, report.unread.map(({ file, problem }) => `- ${code(file)}: ${problem}`)));
  if (report.base) lines.push(`<sub>Compared with ${report.base.slice(0, 9)}. To keep a name on purpose, add \`rename-leftovers-ignore\` to its line, or use the config file.</sub>`);

  const full = lines.join("\n");
  if (full.length <= limit) return full;
  // Cutting inside a fold would break the page, so give the short version.
  return [...lines.slice(0, 3), "", "The full list is too long for a comment. It is in the log of this job."].join("\n");
}
