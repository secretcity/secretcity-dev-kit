/** Removes `//` and block comments and trailing commas from JSONC text, leaving strings intact. */
export function stripJsoncComments(text: string): string {
  let result = "";
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    const next = text[index + 1];
    if (character === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      result += text.slice(index, end + 1);
      index = end + 1;
    } else if (character === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
    } else if (character === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
    } else {
      result += character;
      index += 1;
    }
  }
  return result.replace(/,(\s*[}\]])/g, "$1");
}

/** Parses JSONC text to a value, or `undefined` when it is not valid. */
export function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(stripJsoncComments(text));
  } catch {
    return undefined;
  }
}

/** The 1-based line number of a character offset. */
export function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === "\n") line += 1;
  }
  return line;
}

/** The 1-based line of the first match of a pattern, or `undefined`. */
export function lineOfMatch(text: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(text);
  return match ? lineOfOffset(text, match.index) : undefined;
}
