# Adding a language

The search itself works for every language. With `--base`, the tool also has to know whether a line declares a name. That is what a language file does.

```ts
export interface LanguagePlugin {
  extensions: string[];
  declares(line: string, name: string): boolean;
  comments?: string[];
  history?: string[];
  data?: boolean;
}
```

**`extensions`** are the file extensions, with the dot. A name without a dot, such as `Dockerfile`, is the start of a file name.

**`declares`** says whether a line declares the name. Use `patterns`, and write `NAME` where the name goes:

```ts
import type { LanguagePlugin } from "../types.js";
import { patterns } from "./patterns.js";

export const lua: LanguagePlugin = {
  extensions: [".lua"],
  comments: ["--"],
  declares: patterns(/\blocal\s+NAME/, /\bfunction\s+NAME\s*\(/, /^\s*NAME\s*=(?!=)/),
};
```

- Only one line is seen at a time, and that is enough. A declaration that is missed is worse than one too many: the tool would report a name that still exists.
- A line that only uses the name must not count, such as `return NAME` or `if NAME == 1`.

**`comments`** is what starts a comment that runs to the end of the line. The default is none. `/* */` and `"""` are known already.

**`history`** has globs for files that should keep old names, such as migrations.

**`data`** is true for settings, scripts and data. There, another spelling of the old name is a leftover, and not a name of its own.

Then add the language to the list in `src/languages/index.ts`, and add a few lines to `DECLARED` and `USED` in `test/languages.test.ts`.
