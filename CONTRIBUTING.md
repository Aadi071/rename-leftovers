# Contributing

Thank you for helping. Small pull requests are the easiest to review.

## Set up

```sh
npm ci
npm test
npm run typecheck
npm run build && node dist/cli.js oldName newName --dir path/to/a/repo
```

Tests and type checks build first, because the tests run the built code.

## The one rule

**When in doubt, stay silent.** A list with false alarms is not read. With `--base`, a place that could be something else goes to "Check", or is left out.

## Where things are

| File | Job |
|---|---|
| `src/run.ts` | The steps of a check, in order |
| `src/names.ts` | Splits names into words, and writes them in each spelling |
| `src/detect.ts` | Finds renames in a change |
| `src/search.ts` | Looks for all names in one pass over each file, and decides between "Likely" and "Check" |
| `src/where.ts` | Tells code, comments and strings apart |
| `src/languages/` | How each language declares a name. See [Adding a language](docs/languages.md) |
| `src/config.ts` | The config file, and the files that are always skipped |
| `src/git.ts` | All use of Git |
| `src/report.ts`, `src/github.ts` | Text, comment and job summary |

## Tests

`test/requirements.test.ts` has the promises of the tool, one by one. `test/languages.test.ts` has example lines for each language. After every run of the tool, the tests check that the repo did not change. A bug fix needs a test that fails without it.

## Good first contributions

- A result that is wrong, or a leftover that was missed
- A [language](docs/languages.md), or a kind of declaration that is missing
- Another kind of file that should keep old names
