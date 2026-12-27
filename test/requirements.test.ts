import { readFileSync } from "node:fs";
import path from "node:path";
import { Ajv } from "ajv";
import { describe, expect, test } from "vitest";
import { all, brief, cli, compareFiles, commit, repo, run, temporaryFolder, write } from "./fixture.js";

const uses = (name: string, times: number): string => Array.from({ length: times }, (_, i) => `log(order.${name}, ${i});\n`).join("");
const code = (name: string, times = 11): string => `export interface Order {\n  ${name}: string;\n}\n${uses(name, times)}`;

test("F1: a name that is replaced in 12 places is found once", async () => {
  const report = await compareFiles({ "a.ts": code("customerId") }, { "a.ts": code("clientId") });
  expect(report.renames).toEqual([{ old: "customerId", new: "clientId", kind: "name", times: 12, leftovers: [] }]);
});

describe("F2: swaps that are not renames give no result", () => {
  const cases: [string, string, string][] = [
    ["true to false", "a.ts", "const a = true;\nconst b = true;\nconst c = true;\n"],
    ["one library function to another", "b.ts", "import { readFileSync } from 'fs';\nreadFileSync(a);\nreadFileSync(b);\n"],
    ["one method to another", "c.py", "import json\njson.loads(a)\njson.loads(b)\n"],
    ["a type", "d.go", "package d\n\nfunc A(x HttpHeader) {}\nfunc B(x HttpHeader) {}\n"],
  ];
  const swaps: [string, string][] = [["true", "false"], ["readFileSync", "realpathSync"], ["loads", "dumps"], ["HttpHeader", "HttpTrailer"]];
  test.for(cases.map(([title, file, text], i) => ({ title, file, text, swap: swaps[i]! })))("$title", async ({ file, text, swap: [old, now] }) => {
    const docs = { "docs/notes.md": `We use ${old} here.\n` };
    const report = await compareFiles({ [file]: text, ...docs }, { [file]: text.replaceAll(old, now) });
    expect(report.renames).toEqual([]);
  });

  test("an option of a library", async () => {
    const options = (name: string): string => `build({ ${name}: 1 });\nbuild({\n  ${name}: 2,\n});\n`;
    const report = await compareFiles({ "a.ts": options("jsxImportSource"), "README.md": "`jsxImportSource`\n" }, { "a.ts": options("importSource") });
    expect(report.renames).toEqual([]);
  });

  test("a name that the change itself writes again as often", async () => {
    const code = (name: string) => `const ${name} = 1;\nload(${name});\nload(${name});\n`;
    const added = "print(order.shopId);\nprint(user.shopId);\nprint(cart.shopId);\n";
    const report = await compareFiles({ "a.js": code("shopId"), "b.js": "", "README.md": "Each row has a `shopId`.\n" }, { "a.js": code("firstDay"), "b.js": added });
    expect(report.renames).toEqual([]);
  });

  test("but a variable that is still read from the old setting does count", async () => {
    const code = (name: string) => `const ${name} = process.env.API_TOKEN;\nsend(${name});\n`;
    const report = await compareFiles({ "a.js": code("API_TOKEN"), ".env.example": "API_TOKEN=1\n" }, { "a.js": code("ACCESS_TOKEN") });
    expect(all(report).map(brief)).toEqual([".env.example:1 API_TOKEN -> ACCESS_TOKEN check", "a.js:1 API_TOKEN -> ACCESS_TOKEN check"]);
  });

  test("a call that is replaced by another function of the repo", async () => {
    const helpers = "export function loadUsers() {}\nexport function fetchUsers() {}\n";
    const report = await compareFiles(
      { "h.ts": helpers, "a.ts": "loadUsers();\nloadUsers();\n", "README.md": "Call `loadUsers`.\n" },
      { "a.ts": "fetchUsers();\nfetchUsers();\n" },
    );
    expect(report.renames).toEqual([]);
  });
});

describe("F3: the tool is silent when the old name is still declared", () => {
  test("in another file", async () => {
    const report = await compareFiles({ "a.ts": code("customerId"), "b.ts": code("customerId"), "README.md": "`customerId`\n" }, { "a.ts": code("clientId") });
    expect(report.renames).toEqual([]);
  });

  test("when two names swap places", async () => {
    const text = (a: string, b: string): string => `const ${a} = 1;\nconst ${b} = 2;\nuse(${a});\nuse(${b});\n`;
    const report = await compareFiles({ "a.ts": text("firstItem", "lastItem"), "README.md": "`firstItem` and `lastItem`\n" }, { "a.ts": text("lastItem", "firstItem") });
    expect(report.renames).toEqual([]);
  });

  test("but names given by hand are always searched", async () => {
    const report = await run(repo({ "b.ts": "const customerId = 1;\n" }), { old: "customerId", new: "clientId" });
    expect(all(report).map(brief)).toEqual(["b.ts:1 customerId -> clientId likely"]);
  });
});

/** One place for each spelling, each in another kind of file. */
const styles = {
  "docs/api.md": "Send `customerId` with each order.\n",
  "docs/types.md": "See `CustomerId`.\n",
  "report.sql": "SELECT customer_id FROM orders;\n",
  ".env.example": "CUSTOMER_ID=42\n",
  "run.sh": "shop --customer-id 42\n",
};
const found = (dashes: string): string[] => [
  ".env.example:1 CUSTOMER_ID -> CLIENT_ID likely",
  "docs/api.md:1 customerId -> clientId likely",
  "docs/types.md:1 CustomerId -> ClientId likely",
  "report.sql:1 customer_id -> client_id likely",
  `run.sh:1 customer-id -> client-id ${dashes}`,
];

test("F4 and F7: all five spellings are found, with the new name in the same spelling", async () => {
  const report = await compareFiles({ "a.ts": code("customerId"), ...styles }, { "a.ts": code("clientId") });
  // In a change, a spelling with dashes is less certain.
  expect(all(report).map(brief)).toEqual(found("check"));
});

test("F4: an old name in another style has the same spellings", async () => {
  for (const [old, now] of [["customer_id", "client_id"], ["CUSTOMER_ID", "CLIENT_ID"], ["CustomerId", "ClientId"], ["customer-id", "client-id"]] as const) {
    expect(all(await run(repo(styles), { old, new: now })).map(brief)).toEqual(found("likely"));
  }
});

test("F5: only whole names match", async () => {
  const others = ["width", "ident", "valid", "user_id", "userId", "id-card", "my-id", "éid", "idé", "id2", "id$"];
  const same = ["id", "id.", "$id", "(id)", "a.id", "--id", "Id", "ID"];
  const report = await run(repo({ "a.txt": `${[...others, ...same].join("\n")}\n` }), { old: "id", new: "key" });
  expect(all(report).map(({ text }) => text)).toEqual(same);
  expect(all(await run(repo({ "a.css": ".width { width: 1px }\n" }), { old: "id", new: "key" }))).toEqual([]);
});

test("F6: files that keep history are skipped", async () => {
  const text = "customer_id customerId\n";
  const kept = ["db/migrations/001.sql", "app/alembic/versions/a.py", "db/migrate/2.rb", "CHANGELOG.md", "package-lock.json", "yarn.lock", "go.sum", "node_modules/x/a.js", "vendor/x/a.go", "dist/a.js", "a.min.js", "docs/adr/0001.md", "docs/migration/v2.md", "src/api.generated.ts", "x_pb2.py", "t/__snapshots__/a.snap"];
  const report = await run(repo({ ...Object.fromEntries(kept.map((file) => [file, text])), "gen.go": `// Code generated by x. DO NOT EDIT.\n${text}`, "ok.sql": text }), { old: "customerId", new: "clientId" });
  expect([...new Set(all(report).map(({ file }) => file))]).toEqual(["ok.sql"]);
});

test("F8: two names given by hand work without a change to compare", async () => {
  const dir = repo(styles);
  const { code, stdout } = await cli(["customerId", "clientId"], dir);
  expect(code).toBe(0);
  expect(stdout).toContain("  .env.example:1  CUSTOMER_ID → CLIENT_ID\n    CUSTOMER_ID=42\n");
  expect(stdout).toContain("5 likely leftovers in 5 files.");
  // Without a new name, there is nothing to suggest.
  expect((await cli(["customerId"], dir)).stdout).toContain("  .env.example:1  CUSTOMER_ID\n");
  expect((await cli(["orderNumber", "orderId"], dir)).stdout).toBe("The old name is not used any more.\n");
});

describe("F9: file renames", () => {
  const text = "# Guide\n\nThe same text in both versions, so that Git sees one file.\n";
  test("links to the old name are found", async () => {
    const links = "See [the guide](docs/old-name.md) or [this](./docs/old-name.md#top).\nNot very-old-name.md, old-name.md.txt or https://example.com/old-name.md.\n";
    const report = await compareFiles({ "docs/old-name.md": text, "README.md": links, "docs/b.md": "[x](old-name.md)\n" }, { "docs/old-name.md": null, "docs/new-name.md": text });
    expect(report.renames).toMatchObject([{ old: "docs/old-name.md", new: "docs/new-name.md", kind: "file" }]);
    expect(all(report).map(brief)).toEqual(["README.md:1 old-name.md -> new-name.md likely", "docs/b.md:1 old-name.md -> new-name.md likely", "README.md:2 old-name.md -> new-name.md check"]);
  });

  test("the end of a path in code is less certain than in docs", async () => {
    const files = { "b.py": 'copy("img/old-name.md")\nopen("docs/img/old-name.md")\n', "c.md": "`img/old-name.md`\n" };
    const report = await compareFiles({ "docs/img/old-name.md": text, ...files }, { "docs/img/old-name.md": null, "docs/img/new-name.md": text });
    expect(all(report).map(({ file, line, group }) => `${file}:${line} ${group}`)).toEqual(["b.py:2 likely", "c.md:1 likely", "b.py:1 check"]);
  });

  test("a name that other files have too is searched with its folder", async () => {
    const report = await compareFiles(
      { "a/index.md": text, "b/index.md": "# B\n", "README.md": "[a](a/index.md), [b](b/index.md), index.md\n" },
      { "a/index.md": null, "c/index.md": text },
    );
    expect(all(report).map(brief)).toEqual(["README.md:1 a/index.md -> c/index.md likely"]);
  });
});

test("F10: --concept finds the changed word alone and in other names, under Check", async () => {
  const dir = repo({ "a.ts": "createCustomerAddress();\nconst CUSTOMER_URL = customers;\n", "b.md": "The customer pays. Customers wait. A customer-facing page, customerId.\n" });
  const report = await run(dir, { old: "customerId", new: "clientId", concept: true });
  expect(all(report).map(({ found, suggestion, group }) => `${found} -> ${suggestion} ${group}`)).toEqual([
    "customerId -> clientId likely",
    "createCustomerAddress -> createClientAddress check",
    "CUSTOMER_URL -> CLIENT_URL check",
    "customers -> clients check",
    "customer -> client check",
    "Customers -> Clients check",
    "customer-facing -> client-facing check",
  ]);
  expect(all(await run(dir, { old: "customerId", new: "clientId" }))).toHaveLength(1);
  const { stdout } = await cli(["customer", "client", "--concept"], dir);
  expect(stdout).toContain("Check (7)");
  expect(stdout).toContain("Names: ");
});

describe("F11: things that stay on purpose", () => {
  const files = { "a.sh": "x $CUSTOMER_ID # rename-leftovers-ignore\ny $CUSTOMER_ID\n", "b.sql": "SELECT customer_id;\n" };
  test("a comment hides one line, and the config file hides one spelling", async () => {
    const dir = repo({ ...files, "rename-leftovers.config.json": JSON.stringify({ allow: [{ name: "customer_id", reason: "Name used by the payment provider" }] }) });
    const report = await run(dir, { old: "customerId", new: "clientId" });
    expect(all(report).map(brief)).toEqual(["a.sh:2 CUSTOMER_ID -> CLIENT_ID likely"]);
    expect(report.hidden).toBe(2);
    expect((await cli(["customerId", "clientId"], dir)).stdout).toContain("2 places hidden on purpose.");
  });

  test("files can be skipped", async () => {
    const dir = repo({ ...files, "docs/archive/old.md": "customerId\n", "rename-leftovers.config.json": '{ "skip": ["docs/archive/**", "*.sh"] }' });
    expect(all(await run(dir, { old: "customerId", new: "clientId" })).map(({ file }) => file)).toEqual(["b.sql"]);
  });

  test.for([
    ['{ "allow": [{ "name": "a" }] }', 'needs a "name" and a "reason"'],
    ['{ "skip": "docs" }', '"skip" must be a list'],
    ['{ "minLength": 0 }', '"minLength" must be'],
    ['{ "skips": [] }', 'unknown setting "skips"'],
    ["{", "is not valid JSON"],
    ["[]", "must be an object"],
  ])("a mistake in the config file is explained: %s", async ([text, message]) => {
    const { code, stderr } = await cli(["a", "b"], repo({ "rename-leftovers.config.json": text! }));
    expect(code).toBe(2);
    expect(stderr).toContain(message);
  });
});

test("F12: JSON output follows the schema", async () => {
  const dir = repo({ "a.ts": code("customerId"), ...styles, "old-name.md": "# The same text in both versions of this file\n" }, { "a.ts": code("clientId"), "old-name.md": null, "new-name.md": "# The same text in both versions of this file\n" });
  const schema = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../schema/report.schema.json"), "utf8")) as object;
  const validate = new Ajv({ strict: false }).compile(schema);
  for (const args of [["--base", "main"], ["--base", "main", "--concept"], ["customerId", "clientId"], ["customerId"], ["docs/api.md", "docs/b.md"]]) {
    const { stdout } = await cli([...args, "--format", "json"], dir);
    expect(validate(JSON.parse(stdout)), JSON.stringify(validate.errors)).toBe(true);
  }
});

// F12 for pull requests is in github.test.ts. F13 is checked in fixture.ts, for every test.

test("it works without network access", async () => {
  const dir = repo({ "a.ts": code("customerId"), ...styles }, { "a.ts": code("clientId") });
  const block = path.join(temporaryFolder(), "block.cjs");
  write(path.dirname(block), { "block.cjs": 'const fail = () => { throw new Error("network used"); };\nrequire("node:net").Socket.prototype.connect = fail;\nrequire("node:dns").lookup = fail;\nglobalThis.fetch = fail;\n' });
  const { code: exit, stdout, stderr } = await cli(["--base", "main"], dir, { NODE_OPTIONS: `--require "${block.replaceAll("\\", "/")}"` });
  expect([exit, stderr]).toEqual([0, ""]);
  expect(stdout).toContain("1 rename found, 4 likely leftovers in 4 files. 1 other place to check, listed with --concept.");
});

describe("edge cases from the requirements", () => {
  test("a short old name is skipped, with a note", async () => {
    const report = await compareFiles({ "a.ts": "const uid = 1;\nuse(uid);\n", "README.md": "uid\n" }, { "a.ts": "const userKey = 1;\nuse(userKey);\n" });
    expect(report.renames).toEqual([]);
    expect(report.notes).toEqual(["Skipped, because they are shorter than 4 characters: uid."]);
  });

  test("an old name that became two names has no suggestion", async () => {
    const text = (a: string, b: string): string => `const ${a} = 1;\nuse(${a});\nfunction x() {\n  const ${b} = 1;\n  use(${b});\n}\n`;
    const report = await compareFiles({ "a.ts": text("orderDate", "orderDate"), "README.md": "`orderDate`\n" }, { "a.ts": text("startDate", "endDate") });
    expect(report.renames).toMatchObject([{ old: "orderDate", new: null, times: 4 }]);
    expect(all(report).map(brief)).toEqual(["README.md:1 orderDate -> null likely"]);
  });

  test("uncommitted changes and new files are part of the change", async () => {
    const dir = repo({ "a.ts": code("customerId") }, {});
    write(dir, { "a.ts": code("clientId"), "new.md": "`customerId`\n" });
    expect(all(await run(dir, { base: "main" })).map(brief)).toEqual(["new.md:1 customerId -> clientId likely"]);
    // With --head, only what is committed counts.
    expect((await run(dir, { base: "main", head: "HEAD" })).renames).toEqual([]);
  });

  test("newer commits on the base branch do not count", async () => {
    const dir = repo({ "a.ts": code("customerId"), "b.ts": "const orderDate = 1;\nuse(orderDate);\n" }, { "a.ts": code("clientId") });
    const { git } = await import("./fixture.js");
    git(dir, "checkout", "--quiet", "main");
    write(dir, { "b.ts": "const shipDate = 1;\nuse(shipDate);\n" });
    commit(dir, "newer");
    git(dir, "checkout", "--quiet", "change");
    expect((await run(dir, { base: "main" })).renames.map(({ old }) => old)).toEqual(["customerId"]);
  });
});
