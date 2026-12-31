import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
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
    expect(check("--starter").status).toBe(0);
    expect(check("--base", base).status).toBe(2);
    writeFileSync(join(dir, "new.blood"), "<button>Save</button>");
    expect(check("--starter").status).toBe(1);
    const bad = save("<main><input/></main>");
    const result = check("--base", base);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("new.blood");
    expect(check("--base", "-h").status).toBe(2);
    save("<main><Button/></main>");
    expect(check("--base", base).status).toBe(2);
    expect(check("--base", bad).status).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
