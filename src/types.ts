/** "likely" is a leftover unless it was kept on purpose. "check" can also be another thing with the same name. */
export type Group = "likely" | "check";

/** Where in a file a name was found. "path" is the name of the file or folder itself. */
export type Where = "code" | "comment" | "string" | "docs" | "other" | "path";

export interface Leftover {
  /** Path from the repo root, with forward slashes. */
  file: string;
  /** Counted from 1. Both are 0 when the name is in the path. */
  line: number;
  column: number;
  /** The old name as it is written there. */
  found: string;
  /** The new name in the same spelling, if there is one clear new name. */
  suggestion: string | null;
  group: Group;
  where: Where;
  /** The line, shortened around the name when it is very long. */
  text: string;
}

export interface Rename {
  old: string;
  /** Missing when it became several names, or when no new name was given. */
  new: string | null;
  kind: "name" | "file";
  /** How often the change replaces the old name with the new one. 0 for a name given by hand. */
  times: number;
}

export interface Result extends Rename {
  leftovers: Leftover[];
}

export interface Report {
  /** The commit that was compared with. Empty for names given by hand. */
  base: string;
  /** The commit that was searched, or "working folder". */
  head: string;
  /** Whether the changed word was also searched for on its own and inside other names. */
  concept: boolean;
  renames: Result[];
  /** Places that the config file or a comment in the line hides. */
  hidden: number;
  notes: string[];
  /** Files that were not searched. */
  unread: { file: string; problem: string }[];
}

export interface LanguagePlugin {
  /** With the dot, such as ".py". A name without one, such as "Dockerfile", is the start of a file name. */
  extensions: string[];
  /** Does this line declare the name? */
  declares(line: string, name: string): boolean;
  /** What starts a comment that runs to the end of the line. */
  comments?: string[];
  /** Files that should keep old names, such as migrations. Globs, from the repo root. */
  history?: string[];
  /** True for settings and data. Another spelling of the old name is then a leftover, and not a name of its own. */
  data?: boolean;
}

/** A problem the user can fix. Shown without a stack trace. */
export class SetupError extends Error {}
