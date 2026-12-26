#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { currentPullRequest, publish } from "./github.js";
import { FORMATS, likely, markdown, text, type Format } from "./report.js";
import { check } from "./run.js";
import { SetupError } from "./types.js";

const HELP = `Usage:
  rename-leftovers <old> [new] [options]     find what still uses the old name
  rename-leftovers <old> [new] --concept     also find the changed word in other names
  rename-leftovers --base <ref> [options]    find the renames in a change by itself

Searches docs, env files, SQL, scripts, comments and code for the old name, written
as customerId, CustomerId, customer_id, CUSTOMER_ID or customer-id.

Options:
  -c, --concept        also search for the changed word alone: "customer" is found in
                       createCustomer, customers and CUSTOMER_URL
  -b, --base <ref>     branch, tag or commit to compare with, from where the branches
                       split. Not needed for a pull request in GitHub Actions
      --head <ref>     search this instead of the working folder
  -d, --dir <folder>   a folder in the repo. Default: the current one
  -f, --format <name>  text (default), json, or github (job summary and comment)
  -h, --help           show this help
  -v, --version        show the version

Exit codes:
  0  finished, whether or not something was found
  2  the check could not finish

Files are only read, never changed or run.`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      concept: { type: "boolean", short: "c", default: false },
      base: { type: "string", short: "b" },
      head: { type: "string" },
      dir: { type: "string", short: "d", default: process.cwd() },
      format: { type: "string", short: "f", default: "text" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    const manifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    console.log((JSON.parse(manifest) as { version: string }).version);
    return 0;
  }
  const format = values.format as Format;
  if (!FORMATS.includes(format)) throw new SetupError(`Unknown format: ${format}`);
  const [old, now, ...rest] = positionals;
  if (rest.length) throw new SetupError("Give the old and the new name only. A name with spaces needs quotes");

  // Names given by hand have nothing to do with the pull request, so they never change its comment.
  const inPullRequest = format === "github" && old === undefined;
  const pullRequest = inPullRequest ? currentPullRequest() : undefined;
  try {
    const report = await check({
      dir: values.dir,
      concept: values.concept,
      ...(old !== undefined && { old }),
      ...(now !== undefined && { new: now }),
      ...(values.base !== undefined && { base: values.base }),
      ...(values.head !== undefined && { head: values.head }),
      ...(pullRequest && { pullRequest }),
    });
    console.log(format === "json" ? JSON.stringify(report, null, 2) : format === "github" && !inPullRequest ? markdown(report) : text(report));
    if (inPullRequest) await publish(markdown(report), likely(report).length > 0, pullRequest);
    return 0;
  } catch (error) {
    // An older comment would now be wrong, so it must say that this check failed.
    if (inPullRequest && error instanceof SetupError) {
      await publish("### rename-leftovers\n\nThe check could not finish, so nothing is known about the renames. The log of this job has the reason.", false, pullRequest);
    }
    throw error;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const expected = error instanceof SetupError || String((error as { code?: string }).code).startsWith("ERR_PARSE_ARGS");
    console.error(`rename-leftovers: ${expected ? (error as Error).message : ((error as Error).stack ?? String(error))}`);
    process.exitCode = 2;
  },
);
