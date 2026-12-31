// A dependency-free source check. Never import, build or run a consumer's code.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";

const source =
  /(?:^|\/)package\.json$|\.(?:[cm]?[jt]sx?|blood|html?|astro|vue|svelte|mdx|s?css|less)$/i;
const test =
  /(?:^|\/)(?:__tests__|tests?|fixtures|__fixtures__|node_modules)(?:\/|$)|\.(?:spec|test|stories)\.[^.]+$|\.d\.ts$/;
const controls = "button|input|select|textarea|meter|progress|dialog";
const widgets =
  "button|switch|checkbox|radio|tab|tablist|slider|combobox|listbox|menuitem|spinbutton|progressbar|meter|dialog";
const names =
  "Button|Badge|Pill|Meter|Checkbox|Switch|Toggle|Dialog|Dropdown|Select|Slider|TextInput|TextField|Tooltip|ProgressBar|RadioGroup|Combobox|Tabs";
const skins = "button|btn|badge|pill|meter|slider|toggle|checkbox|combobox|switch|dropdown|tooltip";
const libraries =
  /["'](?:@(?:radix-ui|base-ui|mui|chakra-ui|headlessui|mantine|nextui-org|heroui)\/|(?:antd|react-bootstrap|react-select|shadcn|daisyui|flowbite-react|primereact|@fluentui\/react-components)(?:\/|["']))/g;
const styles = /\.(?:s?css|less)$/i;
const opening = new RegExp(
  `<(?:${controls})\\b(?=[\\s/>])(?:[^>"'{}]|"[^"]*"|'[^']*'|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*`,
  "g",
);
const role = new RegExp(
  `<[a-z][\\w:-]*(?=\\s)[^<>]*?\\srole\\s*=\\s*\\{?\\s*["']?(?:${widgets})(?=["'\\s}/>])`,
  "g",
);
const factory = new RegExp(
  `\\b(?:createElement|jsx|jsxs|h|styled)\\s*\\(\\s*["'\x60](?:${controls})["'\x60]|\\bstyled\\.(?:${controls})\\b`,
  "g",
);
const local = new RegExp(
  `\\b(?:function|class|const|let|var|fn)\\s+(?:[A-Z][\\w$]*?)?(?:${names})\\b|\\bfn\\s+(?:[a-z0-9]+_)*(?:${skins})\\b`,
  "g",
);
const skin = new RegExp(
  `(?:\\.(?:[\\w-]+-)?(?:${skins})(?!-(?:group|list|row|layout|container|trigger)\\b)(?:[-_][\\w-]+)?\\b|\\.kumo-[\\w-]+|\\[data-(?:part|kumo|a2-percent)\\b[^\\]]*\\]|(?:^|[\\s,(>+~])(?:${controls})(?=$|[\\s.:#,{>+~)\\[]))`,
  "im",
);
const tagClass = new RegExp(
  `\\bclass(?:Name)?\\s*=\\s*["'][^"'<>]*?(?<![\\w-])(?:[\\w-]+-)?(?:${skins})(?:-(?:primary|secondary|success|error|warning|info|danger|neutral|outline|ghost))?(?![\\w-])[^"'<>]*["']`,
  "gi",
);
const alternative = /(?:^|\/)(?:components\/ui|vendor\/(?:kumo|shadcn)|kumo-(?:fork|copy))\//i;
// A consumer may add routing or domain data to a shared control. A bare
// import elsewhere in the file is not evidence of composition.
function sharedControls(text) {
  const imports = new Set();
  for (const [, members] of text.matchAll(
    /\bimport\s*\{([^{}]+)\}\s*from\s*["'](?:@cloudflare\/kumo|@secretcity\/ui)(?:\/[^"']+)?["']/g,
  )) {
    for (const entry of members.split(",")) {
      const parts = entry.trim().split(/\s+as\s+/);
      if (/^[A-Z]\w*$/.test(parts[0])) imports.add(parts.at(-1));
    }
  }
  for (const [, ns] of text.matchAll(
    /\bimport\s*\*\s+as\s+(\w+)\s+from\s*["'](?:@cloudflare\/kumo|@secretcity\/ui)(?:\/[^"']+)?["']/g,
  ))
    imports.add(ns);
  for (const [, name] of text.matchAll(
    /\bimport\s+([A-Z][\w$]*)\s+from\s+["'](?:@cloudflare\/kumo|@secretcity\/ui)(?:\/[^"']+)?["']/g,
  ))
    imports.add(name);
  return imports;
}
const blank = (s) => s.replace(/[^\n]/g, " ");
const clean = (s) => s.replace(/\s+/g, " ").trim();
const hash = (s) => createHash("sha256").update(s).digest("hex");

// Bound the evidence for a wrapper to its own declaration. Skip quoted
// delimiters and keep declarations nested in a function or callback.
function declarationBody(tail) {
  let depth = 0;
  const tokens =
    /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|[{}()[\];]|\b(?:function|const|class|let|var|fn)\s+/g;
  for (const { 0: token, index } of tail.matchAll(tokens)) {
    if (/^["'`/]/.test(token)) continue;
    if ("{([".includes(token)) depth++;
    else if ("})]".includes(token)) {
      if (!depth) return tail.slice(0, index);
      depth--;
    } else if (!depth) return tail.slice(0, index);
  }
  return tail;
}

export function findings(path, input) {
  if (!source.test(path) || test.test(path)) return [];
  const css = styles.test(path);
  const results = [];
  const text = input
    .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (s) =>
      /^['"]/.test(s) ? s : blank(s),
    )
    .replace(/^\s*\/\/[^\n]*/gm, blank);
  function add(rule, index, match) {
    results.push({
      path,
      rule,
      line: text.slice(0, index).split("\n").length,
      key: hash(JSON.stringify([path, rule, clean(match)])),
    });
  }
  if (alternative.test(path)) add("local component library", 0, path);
  function scan(re, rule, skip = () => false) {
    for (const m of text.matchAll(re)) if (!skip(m[0], m.index)) add(rule, m.index, m[0]);
  }
  scan(libraries, "parallel UI dependency");
  if (/^(?:.*\/)?package\.json$/.test(path)) return results;
  if (!css) {
    const html = /\.html?$/i.test(path);
    scan(html ? new RegExp(opening, "gi") : opening, "native control", (s, index) => {
      if (
        /\.[cm]?[jt]s$/.test(path) &&
        /^<input$/.test(s) &&
        /\busage:\s*[^\n<>]*$/i.test(text.slice(Math.max(0, index - 120), index))
      )
        return true;
      const tag = html ? s.toLowerCase() : s;
      return (
        /^<input\s/.test(tag) &&
        /\stype\s*=\s*(?:"hidden"|'hidden'|hidden|\{\s*(?:"hidden"|'hidden')\s*\})(?=\s|\/|$)/.test(
          tag,
        ) &&
        !/\{\s*\.\.\./.test(tag) &&
        tag.match(/\stype\s*=/g)?.length === 1
      );
    });
    scan(html ? new RegExp(role, "gi") : role, "custom widget role");
    scan(/<(?:div|span|li)\b[^<>]*?\s(?:onClick|onclick)\s*=/g, "clickable non-control");
    scan(factory, "control factory");
    const shared = sharedControls(text);
    // Check the defining source of a composed control. Types and domain
    // collections with names like UsageMeter or NavTabs are not controls.
    for (const m of text.matchAll(local)) {
      if (/\.[cm]?[jt]s$/.test(path) && !/\b(?:return|=>)\s*[`'"]\s*</.test(text)) continue;
      const body = declarationBody(text.slice(m.index + m[0].length));
      if (
        !/\.blood$/i.test(path) &&
        !/(?<![\w$.])<(?!string\b|boolean\b|number\b|unknown\b|never\b|any\b)[a-z][\w:-]*[\s/>]/.test(
          body,
        )
      )
        continue;
      const usesCore = [...body.matchAll(/<([A-Za-z_$][\w$]*)[.\s/>]/g)].some((part) =>
        shared.has(part[1]),
      );
      if (!usesCore) add("local primitive", m.index, m[0]);
    }
    scan(tagClass, "local control class");
    scan(/\.setAttribute\(\s*["']aria-(?:pressed|checked|selected)["']/g, "late selection state");
  }
  if (css || /<style\b/i.test(text)) {
    const blocks = css
      ? [{ index: 0, 0: text }]
      : text.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi);
    for (const block of blocks) {
      for (const m of block[0].matchAll(/(?:^|(?<=[{}]))([^{}]+)\{/g)) {
        const start = m[1].lastIndexOf(";") + 1;
        const selector = m[1].slice(start);
        if (selector.trimStart().startsWith("@")) continue;
        const hit = skin.exec(selector);
        if (hit) add("component styling", block.index + m.index + start + hit.index, selector);
      }
    }
  }
  return results;
}

// An existing finding can pay for itself once, only at the same path with the
// same evidence. Deletion, renames and copies cannot buy new controls.
export function additions(before, after) {
  const counts = new Map();
  for (const f of before) counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
  return after.filter((f) => {
    const n = counts.get(f.key) ?? 0;
    if (!n) return true;
    counts.set(f.key, n - 1);
    return false;
  });
}

function git(...args) {
  return execFileSync("git", args, {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
const decode = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
function tree(ref) {
  const files = new Map();
  for (const row of decode(git("ls-tree", "-rz", ref)).split("\0")) {
    if (!row) continue;
    const split = row.indexOf("\t");
    const [mode, type, id] = row.slice(0, split).split(" ");
    const path = row.slice(split + 1);
    if (source.test(path) && !test.test(path)) {
      files.set(path, type === "blob" && mode.startsWith("100") ? id : "invalid");
    }
  }
  return files;
}
export function compare(base, head) {
  const before = tree(base);
  const after = tree(head);
  const errors = [];
  const load = (path, id) => (id ? findings(path, decode(git("cat-file", "blob", id))) : []);
  let checked = 0;
  for (const [path, id] of after) {
    const prior = before.get(path);
    if (prior === id) continue;
    if (id === "invalid") throw Error("unexpected source type");
    checked++;
    errors.push(...additions(prior === "invalid" ? [] : load(path, prior), load(path, id)));
  }
  return { errors, checked };
}
function starter() {
  const errors = [];
  let checked = 0;
  for (const path of decode(
    git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "apps/web"),
  ).split("\0")) {
    if (!source.test(path) || test.test(path)) continue;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile()) throw Error("unexpected source type");
    checked++;
    errors.push(...findings(path, decode(readFileSync(path))));
  }
  if (!checked) throw Error("missing starter");
  return { errors, checked };
}
function run(args) {
  if (args.length === 1 && args[0] === "--starter") return starter();
  // A re-run may have a newer base. Bind the comparison to the checked
  // merge and require its second parent to equal the submitted head.
  if (args.length === 2 && args[0] === "--merge" && /^[a-f0-9]{40}$/.test(args[1])) {
    const [base, head, ...extra] = decode(git("show", "-s", "--format=%P", "HEAD"))
      .trim()
      .split(" ");
    if (head !== args[1] || extra.length) throw Error("unexpected merge");
    return compare(base, "HEAD");
  }
  if (args.length === 2 && args[0] === "--base" && /^[a-f0-9]{40}$/.test(args[1])) {
    const base = args[1];
    if (decode(git("rev-parse", "HEAD^1")).trim() !== base) throw Error("unexpected base");
    return compare(base, "HEAD");
  }
  throw Error("arguments");
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const { errors, checked } = run(process.argv.slice(2));
    console.log(`Kumo shared UI: ${checked} source files checked, ${errors.length} violations.`);
    for (const { path, line, rule } of errors.slice(0, 40)) {
      console.error(`KUMO-01 ${JSON.stringify(path)}:${line} – ${rule}`);
    }
    if (errors.length) {
      console.error(
        "Compose shared Kumo controls. For missing behaviour, send a minimal case, API and accessibility tests to the shared library first. Do not copy or restyle a primitive locally.",
      );
      process.exitCode = 1;
    }
  } catch {
    console.error(
      "KUMO-01 could not read the source and base. Check the merge checkout, history depth, source encoding and arguments.",
    );
    process.exitCode = 2;
  }
}
