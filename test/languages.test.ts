import { describe, expect, test } from "vitest";
import { languageOf } from "../dist/languages/index.js";
import { patterns } from "../dist/languages/patterns.js";
import { placesIn } from "../dist/where.js";

/** NAME stands for the name. Each line is one example. */
const DECLARED: Record<string, string[]> = {
  "a.ts": ["const NAME = 1;", "export function NAME(a) {", "  NAME: string;", "  readonly NAME?: string;", "class NAME {", "type NAME = {", "const { a, NAME } = b;", "const { a: NAME } = b;", "  #NAME = 1;", "  async NAME(a, b) {", "(NAME: string) => 1", "f((a, NAME) => 1)", "function f(a, NAME) {", "  NAME => 1", 'x = { a: 1, "NAME": 2 };', "for (const NAME of b) {"],
  "a.py": ["def NAME(self):", "class NAME:", "NAME = 1", "    self.NAME = 1", "def f(a, NAME=1):", "def f(a, NAME):", "a, NAME = b", "    NAME: str", "for i, NAME in b:", "with a() as NAME:", 'x = {"NAME": 1}'],
  "a.go": ["func NAME(a int) {", "func (s *S) NAME() {", "type NAME struct {", "\tNAME string", "\ta, NAME int", "\ta, NAME := f()", "\tif NAME := f(); a {", "const NAME = 1", "\tNAME = iota", "func f(a, NAME string) {", "func f(NAME *S) {", "\tNAME(a int) error", "\tx := S{a: 1, NAME: 2}"],
  "a.cs": ["public string NAME { get; set; }", "private readonly List<int> NAME;", "void NAME(int a)", "f(string NAME, int b)", "class NAME", "var NAME = 1;", "    NAME,", "    NAME = 3,"],
  "a.java": ["private final Map<String, Integer> NAME = x;", "int[] NAME;"],
  "a.kt": ["val NAME = 1", "fun NAME(a: Int)", "fun f(NAME: Int)", "data class NAME("],
  "a.rs": ["let mut NAME = 1;", "fn NAME<T>(a: T)", "    pub NAME: String,", "    pub(crate) NAME: String,", "struct NAME;", "    NAME(Box<A>),"],
  "a.swift": ["let NAME = 1", "func f(with NAME: Int)"],
  "a.php": ["private $NAME = 1;", "$NAME = 1;", "function NAME()", "function f(int $NAME)", "['NAME' => 1]"],
  "a.rb": ["def NAME", "def self.NAME(a)", "  @NAME = 1", "attr_reader :a, :NAME", "items.each do |a, NAME|", "NAME ||= 1"],
  "a.sql": ["ALTER TABLE a ADD COLUMN NAME text;", "  NAME text NOT NULL,", "CREATE TABLE IF NOT EXISTS a.NAME ("],
  "a.sh": ["export NAME=1", "NAME() {", "local NAME=1"],
  ".env.local": ["NAME=1"],
  "a.yaml": ["NAME: 1", "  - NAME: 1", '"NAME": 1'],
  "a.proto": ["  string NAME = 1;", "message NAME {"],
  "a.graphql": ["  NAME: String", "  NAME(id: ID): String", "type NAME {"],
};

const USED: Record<string, string[]> = {
  "a.ts": ["f(NAME);", "NAME(a);", "if (NAME) {", "return NAME;", "a.NAME", "x = a ? NAME : b;", "while (NAME) {", "x === NAME", "const x = NAME;", "NAME(() => {"],
  "a.py": ["f(NAME)", "return NAME", "if a == NAME:", "for x in NAME:", "a.NAME()", "x = NAME"],
  "a.go": ["\treturn NAME", "\tNAME(a)", "\tx := NAME", "\tif a == NAME {", "\tcase NAME:"],
  "a.cs": ["return NAME;", "await NAME();", "x = NAME;", "throw NAME;", "new NAME();"],
  "a.rs": ["return NAME;", "x = NAME;", "Self::NAME(a)"],
  "a.rb": ["return NAME", "puts NAME", "NAME == 1"],
  "a.sh": ['echo "$NAME"', "f $NAME"],
  "a.yaml": ["a: NAME", "- run: x $NAME"],
};

const cases = (list: Record<string, string[]>): { file: string; line: string }[] => Object.entries(list).flatMap(([file, lines]) => lines.map((line) => ({ file, line })));

describe("a line that declares a name", () => {
  test.for(cases(DECLARED))("$file: $line", ({ file, line }) => {
    for (const name of ["orderNumber", "$order"]) {
      if (name.startsWith("$") && !file.endsWith(".ts")) continue;
      expect(languageOf(file).declares(line.replace("NAME", () => name), name)).toBe(true);
    }
    // A longer name is another name.
    expect(languageOf(file).declares(line.replace("NAME", "orderNumbers"), "orderNumber")).toBe(false);
  });
});

test.for(cases(USED))("a line that only uses a name: $file: $line", ({ file, line }) => {
  expect(languageOf(file).declares(line.replace("NAME", "orderNumber"), "orderNumber")).toBe(false);
});

test("a new language, as in docs/languages.md, also without comments", () => {
  const lua = { extensions: [".lua"], declares: patterns(/\blocal\s+NAME/, /\bfunction\s+NAME\s*\(/, /^\s*NAME\s*=(?!=)/) };
  expect(["local total = 1", "function total(a)", "total = 1", "return total", "total == 1"].map((line) => lua.declares(line, "total"))).toEqual([true, true, true, false, false]);
  expect(placesIn("a.lua", "x = total -- total", lua)(14)).toBe("code");
  expect(["code", "comment"]).toEqual([4, 14].map((at) => placesIn("a.lua", "x = total -- total", { ...lua, comments: ["--"] })(at)));
});

test.for([
  ["a.ts", "const a = `x ${NAME} y`;", "code"],
  ["a.ts", "const a = `x ${b} NAME`;", "string"],
  ["a.ts", "const a = `${f({ a: 1 }, `q${1}`)} NAME`;", "string"],
  ["a.ts", "const a = `${f({ a: 1 }, `q${1}`, NAME)}`;", "code"],
  ["a.ts", "const r = /`/; const NAME = 1;", "code"],
  ["a.ts", "// it's `odd\nconst NAME = 1;", "code"],
  ["a.ts", "glob('src/**/*.ts'); NAME();", "code"],
  ["a.ts", "/* a\n NAME */", "comment"],
  ["a.ts", "x = `\n SELECT NAME\n`", "string"],
  ["a.ts", "a = b / c; d = NAME / 2", "code"],
  ["a.ts", 'u = "http://x"; NAME()', "code"],
  ["a.ts", "x() // NAME", "comment"],
  ["a.ts", "return /['\"]/.test(NAME)", "code"],
  ["a.tsx", "<p>don't NAME</p>", "code"],
  ["a.vue", "<!-- NAME -->", "comment"],
  ["a.js", "this.#NAME = 1", "code"],
  ["a.py", 'def f():\n    """Use NAME."""\n', "comment"],
  ["a.py", 'q = """\nSELECT NAME"""', "string"],
  ["a.py", "x = 1  # NAME", "comment"],
  ["a.py", "# don't\nNAME = 1", "code"],
  ["a.go", "x := `NAME`", "string"],
  ["a.java", 'q = """\n NAME\n""";', "string"],
  ["a.rs", "fn f<'a>(x: &'a str) { NAME }", "code"],
  ["a.sql", "-- NAME", "other"],
  ["a.md", "NAME", "docs"],
] as const)("the place in %s: %j is %s", ([file, text, where]) => {
  expect(placesIn(file, text, languageOf(file))(text.indexOf("NAME"))).toBe(where);
});
