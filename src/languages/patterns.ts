export const escaped = (text: string): string => text.replace(/[$.*+?^{}()|[\]\\/-]/g, "\\$&");

/** Make a test out of patterns, in which NAME stands for the name. */
export function patterns(...list: RegExp[]): (line: string, name: string) => boolean {
  const known = new Map<string, RegExp[]>();
  return (line, name) => {
    let tests = known.get(name);
    if (!tests) {
      const exact = `(?<!\\w)${escaped(name)}(?![\\w$])`;
      known.set(name, (tests = list.map(({ source, flags }) => new RegExp(source.replaceAll("NAME", () => exact), flags))));
    }
    return tests.some((test) => test.test(line));
  };
}
