import { describe, expect, test } from "vitest";
import { check, markdown, text } from "../dist/index.js";
import { conceptOf, plural, replaceConcept, spellings, words } from "../dist/names.js";
import type { Leftover, Report } from "../dist/types.js";
import { all, brief, cli, commit, compareFiles, git, repo, run, temporaryFolder, write } from "./fixture.js";

test.for([
  ["customerId", "customer id"],
  ["CustomerID", "customer id"],
  ["customerIDs", "customer ids"],
  ["CUSTOMER_ID", "customer id"],
  ["customer-id", "customer id"],
  ["HTTPServer", "http server"],
  ["parseHTTPResponse", "parse http response"],
  ["sha256Hash", "sha256 hash"],
  ["tutorial001_py310", "tutorial001 py310"],
  ["_privateName$", "private name"],
  ["größeInMeter", "größe in meter"],
])("the words of %s are: %s", ([name, expected]) => {
  expect(words(name!).join(" ")).toBe(expected);
});

test("spellings keep the exact names, and what is around them", () => {
  expect([...spellings("userID", "accountID")]).toEqual([["userID", "accountID"], ["userId", "accountId"], ["UserId", "AccountId"], ["user_id", "account_id"], ["USER_ID", "ACCOUNT_ID"], ["user-id", "account-id"]]);
  expect(spellings("_userId", "_accountId").get("_user_id")).toBe("_account_id");
  // Only the case changes, so the other spellings were never the old name.
  expect([...spellings("loadUsers", "LoadUsers")]).toEqual([["loadUsers", "LoadUsers"]]);
  expect([...spellings("customerId", "customer_id")]).toEqual([["customerId", "customer_id"]]);
  expect([...spellings("docs/old.md", "docs/new.md")]).toEqual([["docs/old.md", "docs/new.md"]]);
  expect(spellings("customerId", null).get("CUSTOMER_ID")).toBeNull();
});

describe("the changed word", () => {
  test.for([
    ["customerId", "clientId", "customer -> client"],
    ["getCustomerId", "getClientId", "customer -> client"],
    ["customer", "clientAccount", "customer -> client account"],
    ["gasSources", "sources", "gas -> "],
  ])("from %s to %s is %s", ([old, now, expected]) => {
    const concept = conceptOf(old!, now!)!;
    expect(`${concept.old.join(" ")} -> ${concept.new?.join(" ") ?? ""}`).toBe(expected);
  });

  test("is missing when nothing was replaced", () => {
    expect(conceptOf("loadPdf", "loadPdfAsync")).toBeUndefined();
    expect(conceptOf("loadPdf", "LoadPDF")).toBeUndefined();
  });

  const concept = { old: ["customer"], new: ["client", "account"] };
  test.for([
    ["createCustomerAddress", "createClientAccountAddress"],
    ["CustomerService", "ClientAccountService"],
    ["customers", "clientAccounts"],
    ["CUSTOMER_URL", "CLIENT_ACCOUNT_URL"],
    ["a-customer-b", "a-client-account-b"],
    ["X-Customer-Id", "X-Client-Account-Id"],
    ["customer_id", "client_account_id"],
    ["Test_EmptyCustomers_Works", "Test_EmptyClientAccounts_Works"],
    ["customerToCustomer", "clientAccountToClientAccount"],
    ["customary", undefined],
  ])("is replaced in %s: %s", ([name, expected]) => {
    expect(replaceConcept(name!, concept, false)).toBe(expected);
  });

  test("is written with spaces in a sentence", () => {
    expect(replaceConcept("Customers", concept, true)).toBe("Client accounts");
    expect(replaceConcept("customerId", concept, true)).toBe("clientAccountId");
  });

  test("is not found in the new name", () => {
    expect(replaceConcept("landingPage", { old: ["page"], new: ["landing", "page"] }, false)).toBeUndefined();
    expect(replaceConcept("homePage", { old: ["page"], new: ["landing", "page"] }, false)).toBe("homeLandingPage");
  });

  test("has a plural", () => {
    expect(["customer", "category", "day", "box", "match"].map(plural)).toEqual(["customers", "categories", "days", "boxes", "matches"]);
  });
});

const code = (name: string): string => `export interface A {\n  ${name}: string;\n}\nuse(a.${name});\n`;

describe("what counts as likely in a change", () => {
  test("a spelling that code still uses is another name, in all its places", async () => {
    const report = await compareFiles(
      { "a.ts": code("orderInfo"), "b.ts": "export class OrderInfo {}\n// OrderInfo holds an order.\n", "c.md": "`OrderInfo` and `orderInfo`\n" },
      { "a.ts": code("orderData") },
    );
    expect(all(report).map(brief)).toEqual(["c.md:1 orderInfo -> orderData likely", "b.ts:1 OrderInfo -> OrderData check", "b.ts:2 OrderInfo -> OrderData check", "c.md:1 OrderInfo -> OrderData check"]);
    // Names given by hand are trusted more.
    expect(all(await run(repo({ "b.ts": "export class OrderInfo {}\n" }), { old: "orderInfo", new: "orderData" })).map(({ group }) => group)).toEqual(["likely"]);
  });

  test("a setting that is renamed: code with the same name is likely, code with another spelling is not", async () => {
    const settings = (name: string): string => `${name}: 1\n---\n${name}: 2\n`;
    const report = await compareFiles(
      { "a.yml": settings("allow_users"), "b.ts": "export class Tag { allowUsers = 1 }\n", "c.ts": "read(row.allow_users);\n", "d.md": "`allowUsers`\n" },
      { "a.yml": settings("permit_users") },
    );
    expect(all(report).map(brief)).toEqual(["c.ts:1 allow_users -> permit_users likely", "b.ts:1 allowUsers -> permitUsers check", "d.md:1 allowUsers -> permitUsers check"]);
  });

  test("text in strings and queries is likely", async () => {
    const report = await compareFiles({ "a.ts": code("orderInfo"), "b.ts": "query(`\n  SELECT order_info\n  FROM x\n`);\nspan('orderInfo');\n" }, { "a.ts": code("orderData") });
    expect(all(report).map(brief)).toEqual(["b.ts:2 order_info -> order_data likely", "b.ts:5 orderInfo -> orderData likely"]);
  });

  test("words in a sentence and single words are only to check", async () => {
    const report = await compareFiles(
      { "a.ts": `${code("catchUps")}${code("credit").replace("A", "B")}`, "b.md": "These catch-ups are to your credit. Use --catch-ups.\n" },
      { "a.ts": `${code("catchUpList")}${code("balance").replace("A", "B")}` },
    );
    expect(all(report).map(brief).sort()).toEqual(["b.md:1 catch-ups -> catch-up-list check", "b.md:1 credit -> balance check"]);
  });

  test("a setting is searched in code, and code does not keep it alive", async () => {
    const report = await compareFiles(
      { ".env.example": "PAYMENT_KEY=1\n", "a.ts": "const { PAYMENT_KEY } = process.env;\nuse(process.env.PAYMENT_KEY);\n" },
      { ".env.example": "BILLING_KEY=1\n" },
    );
    expect(all(report).map(brief)).toEqual(["a.ts:1 PAYMENT_KEY -> BILLING_KEY likely", "a.ts:2 PAYMENT_KEY -> BILLING_KEY likely"]);
  });

  test("a file without a line end at its end", async () => {
    const text = (name: string): string => `const ${name} = 1;\nuse(${name})`;
    const report = await compareFiles({ "a.ts": text("orderInfo"), "b.md": "orderInfo" }, { "a.ts": text("orderData") });
    expect(report.renames).toMatchObject([{ old: "orderInfo", new: "orderData", times: 2, leftovers: [{ file: "b.md" }] }]);
  });

  test("one replacement needs a common word", async () => {
    const report = await compareFiles({ "a.ts": "const inputText = f();\n", "b.md": "inputText\n" }, { "a.ts": "const fileName = f();\n" });
    expect(report.renames).toEqual([]);
  });

  test("uncertain places are counted, and listed with --concept", async () => {
    const dir = repo({ "a.ts": code("orderInfo"), "b.ts": "export class OrderInfo {}\n" }, { "a.ts": code("orderData") });
    const { stdout } = await cli(["--base", "main"], dir);
    expect(stdout).toBe("1 rename found, no likely leftovers. 1 other place to check, listed with --concept.\n");
    expect((await cli(["--base", "main", "--concept"], dir)).stdout).toContain("b.ts:1  OrderInfo → OrderData");
  });

  test("a rename in Python, Go, C# and SQL", async () => {
    const versions = (name: string, column: string) => ({
      "a.py": `class ${name}Py:\n    pass\n\nx = ${name}Py()\n`,
      "b.go": `package b\n\ntype ${name}Go struct{}\n\nvar x = ${name}Go{}\n`,
      "c.cs": `class ${name}Cs {}\nvar x = new ${name}Cs();\n`,
      "d.sql": `CREATE TABLE a (\n  ${column} text\n);\nSELECT ${column} FROM a;\n`,
    });
    const report = await compareFiles({ ...versions("OldThing", "old_thing"), "README.md": "OldThingPy OldThingGo OldThingCs old_thing\n" }, versions("NewThing", "new_thing"));
    expect(all(report).map(({ found }) => found).sort()).toEqual(["OldThingCs", "OldThingGo", "OldThingPy", "old_thing"]);
  });
});

test("folders and files with the old name are found once", async () => {
  const dir = repo({ "src/customer-id/a.ts": "a\n", "src/customer-id/b.ts": "b\n", "src/customerId.ts": "c\n" });
  const report = await run(dir, { old: "customerId", new: "clientId" });
  expect(all(report).map(brief)).toEqual(["src/customer-id:0 customer-id -> client-id likely", "src/customerId.ts:0 customerId -> clientId likely"]);
  expect(text(report)).toContain("  src/customer-id (name)  customer-id → client-id\n");
});

test("a longer name with dashes is found as a whole with --concept", async () => {
  const dir = repo({ "a.yaml": "x-customer-id: 1\nflag: --customer-id\n" });
  const names = async (concept: boolean) => all(await run(dir, { old: "customerId", new: "clientId", concept })).map(({ found, suggestion, group }) => `${found} -> ${suggestion} ${group}`);
  expect(await names(false)).toEqual(["customer-id -> client-id likely", "customer-id -> client-id check"]);
  expect(await names(true)).toEqual(["customer-id -> client-id likely", "x-customer-id -> x-client-id check"]);
});

test("the new name is not reported when it holds the old one", async () => {
  const report = await run(repo({ "a.css": ".site-header {}\n.header {}\n" }), { old: "header", new: "site-header" });
  expect(all(report).map(({ line }) => line)).toEqual([2]);
});

test("Windows line ends, a byte order mark, binary files and links", async () => {
  const dir = repo({ "a.md": "\uFEFFone\r\ntwo customerId\r\n", "b.bin": "customerId\0", "c.txt": `${"x ".repeat(300)}customerId ${"y ".repeat(300)}\n`, "d.txt": `customerId ${"z".repeat(1_000_001)}\n` });
  const report = await run(dir, { old: "customerId", new: "clientId" });
  expect(all(report).map(({ file, line, column }) => [file, line, column])).toEqual([["a.md", 2, 5], ["c.txt", 1, 601]]);
  expect(all(report)[0]!.text).toBe("two customerId");
  expect(all(report)[1]!.text).toMatch(/^….*customerId.*…$/);
  expect(report.unread).toEqual([{ file: "d.txt", problem: "larger than 1 MB" }]);
  // The same from a commit.
  expect(all(await run(dir, { old: "customerId", new: "clientId", head: "main" }))).toEqual(all(report));
});

test("a deleted file, a folder below the root, and names with spaces or other letters", async () => {
  const dir = repo({ "sub/a.md": "größeInMeter\ncustomer_id\n", "gone.md": "customerId\n", "with space/ü.md": "customerId\n" });
  write(dir, { "gone.md": null });
  const report = await check({ dir: `${dir}/sub`, old: "customer id", new: "client id" });
  expect(all(report).map(brief)).toEqual(["sub/a.md:2 customer_id -> client_id likely", "with space/ü.md:1 customerId -> clientId likely"]);
  expect(all(await run(dir, { old: "größeInMeter", new: "längeInMeter" })).map(brief)).toEqual(["sub/a.md:1 größeInMeter -> längeInMeter likely"]);
});

test("wrong use is explained", async () => {
  const dir = repo({ "a.md": "a\n" });
  const fails = async (...args: string[]): Promise<string> => {
    const { code, stderr } = await cli(args, dir);
    expect([args, code]).toEqual([args, 2]);
    return stderr;
  };
  expect(await fails()).toContain("Give the old and the new name, or say what to compare with");
  expect(await fails(".")).toContain("use --dir");
  expect(await fails("a", "a")).toContain("are the same");
  expect(await fails("a", "b", "c")).toContain("needs quotes");
  expect(await fails("a", "b", "--base", "main")).toContain("not both");
  expect(await fails("--base", "nope")).toContain('Git does not know "nope"');
  expect(await fails("a", "b", "--format", "xml")).toContain("Unknown format: xml");
  expect(await fails("--nope")).toContain("--nope");
  expect((await cli(["a", "b"], temporaryFolder())).stderr).toContain("Not a Git repository");
  expect((await cli(["--help"], dir)).stdout).toContain("Usage:");
  expect((await cli(["--version"], dir)).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
});

const leftover = (more: Partial<Leftover> = {}): Leftover => ({ file: "a.md", line: 1, column: 1, found: "customerId", suggestion: "clientId", group: "likely", where: "docs", text: "customerId", ...more });
const report = (leftovers: Leftover[], more: Partial<Report> = {}): Report => ({ base: "a".repeat(40), head: "", concept: false, renames: [{ old: "customerId", new: "clientId", kind: "name", times: 3, leftovers }], hidden: 0, notes: [], unread: [], ...more });

test("text from the repo cannot add markup to a comment, or hide characters", () => {
  const evil = "``` @someone <img src=x> [a](b) \u202e customerId";
  const shown = markdown(report([leftover({ text: evil, file: "`a`.md" })]));
  expect(shown).toContain("```` ``` @someone <img src=x> [a](b) \\u{202e} customerId ````");
  expect(shown).toContain("`` `a`.md:1 ``");
  expect(text(report([leftover({ text: evil })]))).not.toContain("\u202e");
});

test("long lists are folded, cut in the terminal, and kept below GitHub's limit", () => {
  const many = Array.from({ length: 300 }, (_, i) => leftover({ line: i + 1, text: `customerId ${"x".repeat(180)}` }));
  expect(markdown(report(many.slice(0, 30)))).toContain("<summary>20 more places</summary>");
  expect(markdown(report(many)).length).toBeLessThan(60_000);
  expect(markdown(report(many))).toContain("300 likely leftovers in 1 file.");
  // Likely ones are never cut in the log.
  expect(text(report(many))).toContain("a.md:300");
  const checks = text(report(many.map((item) => ({ ...item, group: "check" })), { base: "", concept: true }));
  expect(checks).toContain('... and 100 more. "--format json" gives all of them.');
  expect(checks).toContain("Names: customerId (300)");
});

test("a pull request is compared with its base, also in a shallow clone", async () => {
  const origin = repo({ "a.ts": code("customerId"), "b.md": "customerId\n" }, { "a.ts": code("clientId") });
  const [baseSha, headSha] = [git(origin, "rev-parse", "main"), git(origin, "rev-parse", "change")];
  git(origin, "checkout", "--quiet", "-b", "merged", "main");
  git(origin, "merge", "--quiet", "--no-ff", "-m", "merge", "change");
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  const clone = temporaryFolder();
  git(clone, "clone", "--quiet", "--depth=1", "--branch", "merged", `file://${origin.replaceAll("\\", "/")}`, ".");
  const report = await check({ dir: clone, pullRequest: { number: 1, baseSha, headSha } });
  expect(report.base).toBe(baseSha);
  expect(all(report).map(brief)).toEqual(["b.md:1 customerId -> clientId likely"]);
  commit(clone, "nothing");
});
