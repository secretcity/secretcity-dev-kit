import { execFileSync, spawnSync } from "node:child_process";
import { symlinkSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "vite-plus/test";
import { findings, additions } from "./check.mjs";

const path = "apps/shop/src/screen.tsx";
test.each([
  ["<button\n disabled>Save</button>", "native control"],
  ['<input type="hidden" {...props} />', "native control"],
  ["<select />", "native control"],
  ['<input data-type="hidden">', "native control"],
  ['<div role={"switch"} />', "custom widget role"],
  ['document.createElement("meter")', "control factory"],
  ['React.createElement("button")', "control factory"],
  ["const LocalButton = () => <div />", "local primitive"],
  [
    'import { Button } from "@cloudflare/kumo"; function LocalPill(){return <span/>}',
    "local primitive",
  ],
  ['import Dialog from "@radix-ui/react-dialog"', "parallel UI dependency"],
  ['<span className="status-pill">Ready</span>', "local control class"],
  ['el.setAttribute("aria-pressed",value)', "late selection state"],
])("refuses %s", (input, rule) => {
  expect(findings(path, input).map((f) => f.rule)).toContain(rule);
});

test("checks templates, copied component folders and shared control CSS", () => {
  const files = [
    ["src/helper.ts", 'const html = "<input>"'],
    ["src/page.html", "<BUTTON>save</BUTTON>"],
    ["src/page.tsx", "<span onClick={select}>go</span>"],
    ["package.json", '{"dependencies":{"@mui/material":"1"}}'],
    ["src/extra.css", ".row {display:grid} .toggle {padding:1px}"],
    ["src/page.blood", '@artery.html(r#"<button>Save</button>"#)'],
    ["src/page.blood", "pub fn custom_button() {}"],
    ["src/page.html", '<meter value="4">'],
    ["src/page.vue", '<div role="slider"/>'],
    ["components/ui/custom.tsx", "export const Box = () => null"],
    ["public/base.css", '[data-a2-percent="80"]{width:80%}'],
    ["src/page.css", '.bar [data-part="Indicator"]{color:red}'],
    ["src/page.scss", ".my-badge {padding: 1px}"],
    ["src/page.svelte", "<style>button:hover {color:red}</style>"],
  ];
  for (const [file, input] of files) expect(findings(file, input), file).not.toEqual([]);
});

test("permits structure, hidden form data and composition through the shared API", () => {
  for (const input of [
    '<input type="hidden" value="x" />',
    '<form><article><a href="/">Home</a><Button>Save</Button></article></form>',
    'import {LinkButton as Link} from "@cloudflare/kumo/components/button"; export function AppLinkButton(){return <Link/>}',
    'import {HealthBadge} from "@secretcity/ui"; const ServiceBadge = () => <HealthBadge/>',
    "/* <button> */\n// <meter>\n<Dialog/>",
    "panelkit.button_text(group, part, options, caption, .None)",
  ])
    expect(findings(path, input)).toEqual([]);
  expect(findings("src/layout.css", ".page {display:grid}")).toEqual([]);
  expect(findings("src/page.test.tsx", "<button/>")).toEqual([]);
});

test("debt is path-specific, counted and cannot fund a replacement", () => {
  const one = findings(path, "<button/>");
  expect(additions(one, findings(path, "\n<button/>"))).toEqual([]);
  expect(additions(one, findings(path, "<button/><button/>"))).toHaveLength(1);
  expect(additions(one, findings("src/new.tsx", "<button/>"))).toHaveLength(1);
  expect(additions(one, findings(path, "<button disabled/>"))).toHaveLength(1);
  expect(additions(one, [])).toEqual([]);
});

test("runs on committed sources, fails closed on missing history and checks untracked starter UI", () => {
  const root = mkdtempSync(join(tmpdir(), "shared-ui-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const check = (...args) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "check.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
    });
  try {
    git("init", "-q");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.test");
    git("config", "commit.gpgsign", "false");
    git("config", "core.hooksPath", "/dev/null");
    const dir = join(root, "apps/web/src");
    mkdirSync(dir, { recursive: true });
    const save = (s) => {
      writeFileSync(join(dir, "page.tsx"), s);
      git("add", ".");
      git("commit", "-qm", "fixture");
      return git("rev-parse", "HEAD");
    };
    const base = save("<main/>");
    writeFileSync(join(dir, "alt.tsx"), "<article/>");
    rmSync(join(dir, "page.tsx"));
    expect(check("--starter").status).toBe(0);
    expect(check("--base", base).status).toBe(2);
    writeFileSync(join(dir, "new.blood"), "<button>Save</button>");
    expect(check("--starter").status).toBe(1);
    const bad = save("<main><input/></main>");
    const link = join(root, "action");
    symlinkSync(import.meta.dirname, link, "dir");
    const linked = spawnSync(process.execPath, [join(link, "check.mjs"), "--base", base], {
      cwd: root,
    });
    expect(linked.status).toBe(1);
    const result = check("--base", base);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("new.blood");
    expect(check("--base", "-h").status).toBe(2);
    save("<main><Button/></main>");
    expect(check("--base", base).status).toBe(2);
    expect(check("--base", bad).status).toBe(0);
    const merge = git(
      "commit-tree",
      git("rev-parse", bad + "^{tree}"),
      "-p",
      base,
      "-p",
      bad,
      "-m",
      "fixture merge",
    );
    git("update-ref", "HEAD", merge);
    expect(check("--merge", bad).status).toBe(1);
    expect(check("--merge", base).status).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("accepts domain declarations, shared compound controls, layouts and hidden form data", () => {
  for (const input of [
    'import {Dialog} from "@cloudflare/kumo"; function ConfirmDialog(){return <Dialog.Root/>}',
    'import {Button} from "@cloudflare/kumo"; function SaveButton(){const icon=()=> <Icon/>;return <div className="button-group"><Button>{icon()}</Button></div>}',
    'const NavTabs = []; class UsageMeter {} const role = "button";',
    'const url="/u?role=tab";',
    '<input style={{ display: "none" }} type="hidden" value="Loading..." />',
  ])
    expect(findings(path, input), input).toEqual([]);
  expect(findings("a.css", ".button-group { display: grid }")).toEqual([]);
  expect(findings("a.html", "<INPUT TYPE=hidden>")).toEqual([]);
  expect(findings("syntax.ts", 'throw Error("usage: tool <input> <output>")')).toEqual([]);
});
test("keeps nested selectors and comment-like strings visible", () => {
  for (const css of [
    "@media (min-width:1px) { button{color:red} }",
    "@layer components {.my-badge{padding:1px}}",
    "button{color:red}",
  ])
    expect(findings("a.css", css), css).toHaveLength(1);
  expect(findings(path, 'const accept="image/*"; const x = <button/>; /* later */')).toHaveLength(
    1,
  );
});

test("distinguishes app state and shared controls from substitute implementations", () => {
  for (const input of [
    "const NavTabs: Array<NavItem> = []; class UsageMeter extends Store<MeterState> {}",
    'const NavTabs = ["a"];\nexport default function Page(){return <main/>}',
    'import * as Kumo from "@cloudflare/kumo"; function AddButton(){return <div><Kumo.Button role="tab"/></div>}',
    "function DeleteUserDialog(){return <ConfirmDialog/>}",
    '<Dialog.Popup role="dialog"/><Button role="tab"/><input type={"hidden"}/>',
  ])
    expect(findings(path, input), input).toEqual([]);
  expect(
    findings(
      path,
      'import {Button} from "@cloudflare/kumo"; function LocalButton(){return <div/>}\nexport default function Page(){return <Button/>}',
    ),
  ).toHaveLength(1);
  expect(
    findings(
      "page.css",
      "@keyframes progress { from { opacity: 0 } } .card { animation: progress 1s; &:hover { color: white } } @container dialog (width>50px){.layout{display:grid}}",
    ),
  ).toEqual([]);
  expect(findings(path, '<span className="badge-success"/>')).toHaveLength(1);
});

test("generic types are not rendered UI and namespace imports can be lowercase", () => {
  for (const value of [
    "const NavTabs: Array<string> = [];",
    "const Toggle = createContext<boolean>(false);",
    "const NavTabs: Array<number | null> = [];",
    'import * as kumo from "@cloudflare/kumo"; function SaveButton(){return <div><kumo.Button/></div>}',
    'import * as ui from "@secretcity/ui"; function StatusBadge(){return <section><ui.HealthBadge/></section>}',
  ])
    expect(findings(path, value), value).toEqual([]);
  expect(findings(path, "function UnsharedBadge(){return <span/>}")).toHaveLength(1);
});

test("shared namespaced controls may set a widget role", () => {
  expect(
    findings(path, 'import * as kumo from "@cloudflare/kumo"; <kumo.Button role="tab"/>'),
  ).toEqual([]);
  expect(findings(path, '<div role="tab"/>')).toHaveLength(1);
});
test("local declarations inside a shared composition stay inside the wrapper", () => {
  expect(
    findings(
      path,
      'import {Button} from "@cloudflare/kumo"; function SaveButton(){const i=<svg/>; const t="x"; return <Button>{i}{t}</Button>}',
    ),
  ).toEqual([]);
});
test("inner statements cannot hide a local primitive or borrow another component's import", () => {
  for (const input of [
    "function LocalButton(){const a=1; const b=2; return <span/>}",
    'import {Button} from "@cloudflare/kumo"; const LocalButton = () => {const a="}";\nconst b = 2; return <span/>}; const Other = () => <Button/>',
    'import {Button} from "@cloudflare/kumo"; function LocalButton(){return <span/>} function Other(){return <Button/>}',
  ])
    expect(findings(path, input), input).toHaveLength(1);
});
test("default shared imports and CSS selector boundaries", () => {
  expect(
    findings(
      path,
      'import Button from "@cloudflare/kumo/components/button"; function SaveButton(){return <div><Button/></div>}',
    ),
  ).toEqual([]);
  for (const css of ["button>span{}", ":is(button){}", ".btn-sm{}"])
    expect(findings("ui.css", css), css).toHaveLength(1);
});

test("removing a control from a selector list does not add the remaining control", () => {
  const css = (s) => findings("panel.css", s);
  const before = css(".actions button,\n.row button,\n.panel > a { gap: 6px; }");
  const after = css(".row button,\n.panel > a { gap: 6px; }");
  expect(additions(before, after)).toEqual([]);
  expect(additions(after, before)).toHaveLength(1);
  expect(additions(after, before)[0].line).toBe(1);
  expect(additions(before, css(".row button, .row button { gap: 6px; }"))).toHaveLength(1);
  expect(additions(before, css(".row button { gap: 7px; }"))).toHaveLength(1);
  expect(additions(before, css(".else button { gap: 6px; }"))).toHaveLength(1);
});

test("a comma inside a selector never establishes credit for a standalone control", () => {
  const css = (s) => findings("panel.css", s + " { color:red }");
  for (const s of [":is(.x, button)", '[title="x, button"]', String.raw`.x\, button`]) {
    expect(additions(css(s), css("button"))).toHaveLength(1);
  }
  expect(css(":is(button, input)")).toHaveLength(1);
  expect(css(".link,\n.row button")[0].line).toBe(2);
});

test("indenting existing controls under a narrower scope preserves declaration credit", () => {
  const before = findings("app.css", ".app button {\n  cursor: pointer;\n}");
  const after = findings(
    "app.css",
    "@scope (.app) to (.new) {\n  .app button {\n    cursor: pointer;\n  }\n}",
  );
  expect(additions(before, after)).toEqual([]);
});

test("selector credit cannot widen scope or move to a different media query", () => {
  const old = findings("a.css", "@scope (.panel) { button, input { color:red } }");
  for (const text of ["button { color:red }", "@scope (.site) { button { color:red } }"]) {
    expect(additions(old, findings("a.css", text))).toHaveLength(1);
  }
  expect(
    additions(
      findings("a.css", "@media print { button { color:red } }"),
      findings("a.css", "button { color:red }"),
    ),
  ).toHaveLength(1);
});

test("the whole nested body is part of control evidence including after quoted punctuation", () => {
  const css = (c) => findings("a.css", 'button { content:"};{"; &:hover { color:' + c + " } }");
  expect(additions(css("red"), css("blue"))).toHaveLength(1);
});

test("embedded styles use the selector and retain source line numbers", () => {
  const css = (s) =>
    findings("a.html", '<section/>\n<style media="screen">\n' + s + " { color:red }</style>");
  expect(additions(css("button, input"), css("button"))).toEqual([]);
  expect(css("button")[0].line).toBe(3);
});

test("removing siblings preserves controls in mixed lists with nested commas", () => {
  const css = (s) => findings("a.css", s + " { color:red }");
  const remaining = "button, input:focus-visible";
  for (const sibling of [
    "[data-part=x]",
    ":is(button, :where(a, input))",
    '[title="a,b"] button',
    String.raw`.x\,button`,
  ]) {
    const before = css("button, " + sibling + ", input:focus-visible");
    expect(additions(before, css(remaining))).toEqual([]);
  }
  expect(css("button, input:focus-visible, [data-part=x]")).toHaveLength(3);
});

test("keeps significant spaces inside selectors", () => {
  const css = (s) => findings("a.css", 'button[title="' + s + '"] { color:red }');
  expect(additions(css("a  b"), css("a b"))).toHaveLength(1);
});

test("scope-relative controls cannot move under a new scope", () => {
  for (const lead of [":scope", ":SCOPE", ":is(:scope, .app)", "&", String.raw`:\73 cope`]) {
    const s = lead + " > button { color:red }";
    expect(
      additions(findings("a.css", s), findings("a.css", "@scope (.panel) { " + s + " }")),
    ).toHaveLength(1);
  }
});

test("declaration edits and continued CSS string whitespace require review", () => {
  const css = (body) => findings("a.css", "button { " + body + " }");
  const continued = (spaces) => css('content:"start' + "\\" + "\n" + spaces + 'end";');
  expect(additions(continued("  "), continued(""))).toHaveLength(1);
  expect(additions(css("color:red; gap:1px"), css("color:red"))).toHaveLength(1);
});
