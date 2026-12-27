# rename-leftovers

Find what still uses the old name after a rename.

An editor renames a name in the code. It does not touch the environment variable, the SQL query, the script and the docs that use the same name in another spelling. `rename-leftovers` finds those places and suggests the new name in the same spelling.

```
$ npx rename-leftovers customerId clientId

customerId → clientId

Likely (5)
  .env.example:1  CUSTOMER_ID → CLIENT_ID
    CUSTOMER_ID=42
  docs/orders.md:3  customerId → clientId
    Send `customerId` with each order, or use `--customer-id`.
  docs/orders.md:3  customer-id → client-id
    Send `customerId` with each order, or use `--customer-id`.
  report.sql:1  customer_id → client_id
    SELECT customer_id FROM orders;
  run.sh:1  CUSTOMER_ID → CLIENT_ID
    curl "$URL?id=$CUSTOMER_ID"

5 likely leftovers in 4 files.
```

It works for every programming language, and it never changes a file.

## Use it

You need Node 22.12 or newer, and a Git repo.

**After a rename**, give the old and the new name in any spelling. The new name can be left out.

```sh
npx rename-leftovers customerId clientId
```

**For a business word**, add `--concept`. It also finds the word in longer names and in the plural, such as `createCustomerAddress`, `CUSTOMER_URL` and `customers`, and it ends with a list of all names.

```sh
npx rename-leftovers customer client --concept
```

**For a whole branch**, let it find the renames by itself:

```sh
npx rename-leftovers --base main
```

| Option | Meaning |
|---|---|
| `-c, --concept` | Also search for the changed word alone and in other names |
| `-b, --base` | Branch, tag or commit to compare with, from the point where the branches split |
| `--head` | Search this branch, tag or commit instead of the working folder |
| `-d, --dir` | A folder in the repo. Default: the current one |
| `-f, --format` | `text`, `json`, or `github` (job summary and pull request comment) |

A renamed file works too: `npx rename-leftovers old-name.md new-name.md`.

JSON output follows [`schema/report.schema.json`](schema/report.schema.json). The exit code is 0 when the search finished, whether or not something was found, and 2 when it could not finish.

### In GitHub Actions

```yaml
name: Rename leftovers
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  rename-leftovers:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx rename-leftovers --format github
        env:
          GITHUB_TOKEN: ${{ github.token }}
```

This keeps one comment up to date, and makes none when nothing is left over. Pull requests from forks may not write comments, so for those the result is in the job summary only. Use the `pull_request` trigger; `pull_request_target` is refused.

## How sure is it?

| Group | Meaning |
|---|---|
| **Likely** | The old name, or another spelling of it with two or more words |
| **Check** | Can be another thing: a single ordinary word such as `customer`, a part of a longer name, or words in a sentence |

With `--base`, the rules are stricter, because nobody said what was renamed:

- A name counts as renamed when the change removes its declaration, declares the new name, and puts the new one in its place. This must happen at least twice, or once when both names share a word.
- When the old name is still declared somewhere, or the change itself writes it as often as it removes it, the tool stays silent.
- A spelling that code still uses is probably another name, so it goes to "Check". So does a spelling with dashes, because classes and web addresses often have the same words by chance.
- Places to check are only counted. `--concept` lists them.

So `--base` misses some renames and is quiet most of the time. For a rename that you know of, give the names.

## Keep a name on purpose

Put `rename-leftovers-ignore` in a comment on the same line, or add `rename-leftovers.config.json` at the top of the repo:

```json
{
  "skip": ["docs/archive/**"],
  "allow": [{ "name": "customer_id", "reason": "Name used by the payment provider" }],
  "minLength": 4
}
```

- `skip`: files that are not searched.
- `allow`: spellings that stay, each with a reason.
- `minLength`: with `--base`, shorter names are not searched. The default is 4.

Files that should keep old names are always skipped: lockfiles, changelogs, migration guides, decision records, database migrations, generated files and code of others, such as `vendor`.

## Limits

- It compares text and does not understand types or scopes. Two things with the same name look the same.
- Names that are put together from parts, such as `"customer" + "Id"`, are not found.
- With `--base`, names with dashes, such as CSS classes, are not detected. Give them by hand.
- Files over 1 MB are not searched. The report lists them.
- Only a missing base commit in GitHub Actions is fetched. Apart from that, no network is used.

## Contributing

Ideas, bug reports and rules for more languages are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
