import picomatch from "picomatch";
import { LANGUAGES } from "./languages/index.js";
import { SetupError } from "./types.js";

export const CONFIG_FILE = "rename-leftovers.config.json";

export interface Config {
  /** Globs of files that are not searched. */
  skip: string[];
  /** Spellings that stay on purpose. */
  allow: { name: string; reason: string }[];
  /** Shorter names are not detected in a change. */
  minLength: number;
}

export function parseConfig(text: string | undefined): Config {
  const config: Config = { skip: [], allow: [], minLength: 4 };
  if (text === undefined) return config;
  let given: Record<string, unknown>;
  try {
    given = JSON.parse(text.replace(/^\uFEFF/, "")) as typeof given;
  } catch (error) {
    throw new SetupError(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
  }
  const bad = (problem: string): never => {
    throw new SetupError(`${CONFIG_FILE}: ${problem}`);
  };
  const filled = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  if (typeof given !== "object" || given === null || Array.isArray(given)) return bad("it must be an object");
  for (const [key, value] of Object.entries(given)) {
    if (key === "$schema") continue;
    if (key === "skip") {
      if (!Array.isArray(value) || !value.every(filled)) return bad('"skip" must be a list of globs');
      config.skip = value;
    } else if (key === "allow") {
      if (!Array.isArray(value) || !value.every((item: Partial<Config["allow"][number]> | null) => filled(item?.name) && filled(item?.reason))) {
        return bad('every item in "allow" needs a "name" and a "reason"');
      }
      config.allow = value as Config["allow"];
    } else if (key === "minLength") {
      if (!Number.isInteger(value) || (value as number) < 1) return bad('"minLength" must be a whole number of at least 1');
      config.minLength = value as number;
    } else return bad(`unknown setting "${key}"`);
  }
  return config;
}

/** Files that keep old names: they tell what was, or a program writes them. */
const HISTORY = [
  // Lockfiles
  "**/{package-lock,npm-shrinkwrap,composer,packages.lock}.json", "**/{pnpm-lock,pubspec.lock}.yaml", "**/*.{lock,lockb}", "**/go.sum", "**/*.lock.{json,hcl}", "**/.terraform.lock.hcl",
  // Changelogs, guides for moving to a new version, and records of decisions
  "**/{changelog,changes,history,news,releases,release-notes,release_notes,migration,migrating,upgrading,upgrade}{,.*}", "**/{changelog,changelogs,.changeset,.changes,adr,adrs,*release-notes,*release_notes}/**",
  "**/{migration,upgrade}-{guide,notes}*", "**/{migrating,upgrading}-*", "**/{migration,migrating,upgrade,upgrading}/**/*.{md,mdx,rst,adoc}",
  // Database migrations
  "**/{migrations,migrate}/**",
  // Generated files
  "**/{dist,generated,__generated__,__snapshots__}/**", "**/*.{min.js,min.css,map,snap}", "**/*.{generated,gen,g,freezed,pb}.*", "**/*{_pb2,_pb2_grpc,_generated}.*", "**/*.pbxproj",
  // Code of others
  "**/{node_modules,vendor,vendored,third_party,third-party,.yarn}/**",
  // Pictures that are text
  "**/*.svg",
];

const GENERATED = /@generated\b|\bcode generated\b.*\bdo not edit\b|\bauto-?generated\b.*\bdo not (?:edit|modify)\b/i;

/** A file that says at its start that a program wrote it. */
export const isGenerated = (text: string): boolean => GENERATED.test(text.slice(0, 600));

export function skipper(config: Config): (file: string) => boolean {
  const test = picomatch([...HISTORY, ...LANGUAGES.flatMap(({ history = [] }) => history), ...config.skip, CONFIG_FILE], { dot: true, nocase: true });
  return (file) => test(file);
}
