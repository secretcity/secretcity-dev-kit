// Round 12 probes (review of secretcity/secretcity-dev-kit#12 at ecc6b83241d5ec68c1ddd61ae5aa1f96b2e3fabd).
// BL-504 blanks every line whose first non-blank character is `#`. A line can start with `#` in the
// file and still be part of a command the shell runs: inside a quoted string, or after a line break
// that JavaScript sees and YAML does not (U+2028). R12-1 to R12-3 are expected to FAIL at ecc6b83
// (the step is hidden); R12-4 and R12-5 are the honest directions and pass.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";
import { evaluateStack } from "./worker-config.ts";
import { runBaselineCheck } from "./run-baseline-check.ts";

let fixture: FixtureProject | undefined;
afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function bl504(workflow: string) {
  fixture = createFixtureProject();
  fixture.writeFile(".github/workflows/ci.yml", workflow);
  return runBaselineCheck({
    appDirectory: fixture.appDirectory,
    repoRoot: fixture.root,
    now: new Date("2026-11-08T00:00:00Z"),
    evaluateStack,
  }).findings.filter((f) => f.ruleId === "BL-504");
}

const head = "jobs:\n  ready:\n    steps:\n";

describe("probe r12: BL-504 and lines that start with #", () => {
  test("R12-1: a shell string that spans lines, with the apply after a line that starts with #", () => {
    const found = bl504(
      `${head}      - run: |\n          X="\n          #"; vp run infra:apply ABCD-1234-EFGH\n`,
    );
    expect(found.map((f) => f.message)).toEqual(['A workflow runs "infra:apply".']);
  });

  test("R12-2: a YAML single-quoted scalar folded over a line that starts with #", () => {
    const found = bl504(
      `${head}      - run: 'X="\n          #"; vp run infra:apply ABCD-1234-EFGH'\n`,
    );
    expect(found.map((f) => f.message)).toEqual(['A workflow runs "infra:apply".']);
  });

  test("R12-3: U+2028 before the # (a line break to JavaScript, an ordinary character to YAML and the shell)", () => {
    const found = bl504(`${head}      - run: echo ok  #; vp run infra:apply ABCD-1234-EFGH\n`);
    expect(found.map((f) => f.message)).toEqual(['A workflow runs "infra:apply".']);
  });

  test("R12-4: a shell comment inside a run block that names the apply is not a finding", () => {
    const found = bl504(
      `${head}      - run: |\n          # a person runs vp run infra:apply <code>\n          vp run ready\n`,
    );
    expect(found).toEqual([]);
  });

  test("R12-5: an honest apply step under an indented comment is still found, on its line (CRLF)", () => {
    const found = bl504(
      `${head}      # the apply\r\n      - run: vp run infra:apply ABCD-1234-EFGH\r\n`
        .replace(/\n/g, "\r\n")
        .replace(/\r\r/g, "\r"),
    );
    expect(found.map((f) => [f.message, f.line])).toEqual([['A workflow runs "infra:apply".', 5]]);
  });
});
