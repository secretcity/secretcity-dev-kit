// Round 13 probes (review of secretcity/secretcity-dev-kit#12 at 50d04fee0f1e24dcfa419f062dbf469d57d3b649).
// BL-504 now parses the workflow with `yaml`, searches every string (keys included) with the shell
// comment lines of each removed, and reports the first non-comment source line holding the command.
// H-* are honest workflows that must be flagged on the right line; F-* are honest comments and docs
// that must not be flagged; O-* need deliberate obfuscation (notes only).
import { afterEach, describe, expect, test } from "vite-plus/test";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";
import { evaluateStack } from "./worker-config.ts";
import { runBaselineCheck } from "./run-baseline-check.ts";

let fixture: FixtureProject | undefined;
afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function bl504(text: string, path = ".github/workflows/ci.yml") {
  fixture = createFixtureProject();
  fixture.writeFile(path, text);
  return runBaselineCheck({
    appDirectory: fixture.appDirectory,
    repoRoot: fixture.root,
    now: new Date("2026-11-08T00:00:00Z"),
    evaluateStack,
  })
    .findings.filter((f) => f.ruleId === "BL-504")
    .map((f) => [f.message, f.line]);
}

const head = "jobs:\n  ready:\n    steps:\n";
const apply = 'A workflow runs "infra:apply".';

describe("probe r13: honest apply steps are flagged on their line", () => {
  test("H-1 single-line run", () => {
    expect(
      bl504(`${head}      - run: vp run ready\n      - run: vp run infra:apply ABCD-1234\n`),
    ).toEqual([[apply, 5]]);
  });
  test("H-2 multi-line run block", () => {
    expect(
      bl504(
        `${head}      - run: |\n          vp run ready\n          vp run infra:apply ABCD-1234\n`,
      ),
    ).toEqual([[apply, 6]]);
  });
  test("H-3 GitLab script list", () => {
    expect(
      bl504(
        "deploy:\n  script:\n    - vp run ready\n    - vp run infra:apply ABCD-1234\n",
        ".gitlab-ci.yml",
      ),
    ).toEqual([[apply, 4]]);
  });
  test("H-4 anchor and alias", () => {
    expect(
      bl504(`x-step: &apply vp run infra:apply ABCD-1234\n${head}      - run: *apply\n`),
    ).toEqual([[apply, 1]]);
  });
  test("H-5 earlier line has an apostrophe in a shell comment", () => {
    expect(
      bl504(
        `${head}      - run: |\n          # don't apply here\n          echo ok # don't\n          vp run infra:apply ABCD-1234\n`,
      ),
    ).toEqual([[apply, 7]]);
  });
  test("H-6 heredoc", () => {
    expect(
      bl504(
        `${head}      - run: |\n          bash <<'EOF'\n          vp run infra:apply ABCD-1234\n          EOF\n`,
      ),
    ).toEqual([[apply, 6]]);
  });
  test("H-7 line continued with a backslash", () => {
    expect(
      bl504(`${head}      - run: |\n          vp run \\\n            infra:apply ABCD-1234\n`),
    ).toEqual([[apply, 6]]);
  });
  test("H-8 CRLF block", () => {
    expect(
      bl504(
        `${head}      - run: |\n          # the apply\n          vp run infra:apply ABCD-1234\n`.replace(
          /\n/g,
          "\r\n",
        ),
      ),
    ).toEqual([[apply, 6]]);
  });
  test("H-9 GitLab !reference tag elsewhere in the file", () => {
    expect(
      bl504(
        ".setup:\n  script:\n    - vp install\ndeploy:\n  script:\n    - !reference [.setup, script]\n    - vp run infra:apply ABCD-1234\n",
        ".gitlab-ci.yml",
      ),
    ).toEqual([[apply, 7]]);
  });
  test("H-10 an earlier step's trailing YAML comment names the apply: the line is still the step's", () => {
    expect(
      bl504(
        `${head}      - run: vp run infra:plan # infra:apply is a person's step\n      - run: vp run infra:apply ABCD-1234\n`,
      ),
    ).toEqual([[apply, 5]]);
  });
  test("H-11 wrangler deploy continued over a backslash", () => {
    expect(bl504(`${head}      - run: |\n          npx wrangler \\\n            deploy\n`)).toEqual(
      [['A workflow runs "wrangler deploy".', 5]],
    );
  });
  test("H-12 a file that does not parse is still searched", () => {
    expect(bl504(`${head}      - run: vp run infra:apply ABCD-1234\n     bad: [\n`)).toEqual([
      [apply, 4],
    ]);
  });
});

describe("probe r13: honest comments and docs are not flagged", () => {
  test("F-1 a full-line YAML comment", () => {
    expect(
      bl504(`${head}      # a person runs vp run infra:apply <code>\n      - run: vp run ready\n`),
    ).toEqual([]);
  });
  test("F-2 a trailing YAML comment", () => {
    expect(bl504(`${head}      - run: vp run ready # never infra:apply here\n`)).toEqual([]);
  });
  test("F-3 a shell comment after a line whose trailing comment has an apostrophe", () => {
    expect(
      bl504(
        `${head}      - run: |\n          echo ok # don't\n          # a person runs vp run infra:apply <code>\n          vp run ready\n`,
      ),
    ).toEqual([]);
  });
  test("F-4 a shell comment after a double-quoted apostrophe", () => {
    expect(
      bl504(
        `${head}      - run: |\n          echo "it's fine"\n          # a person runs vp run infra:apply <code>\n`,
      ),
    ).toEqual([]);
  });
});

describe("probe r13: duplicate keys (informational)", () => {
  // toJS keeps the last value of a duplicated key. GitLab (last wins) never runs the earlier value and
  // GitHub refuses a duplicated key, so the dropped value is not a step either runner executes.
  test("O-1 duplicate run key: the earlier value is dropped, as the runners drop it", () => {
    expect(
      bl504(`${head}      - run: vp run infra:apply ABCD-1234\n        run: echo ok\n`),
    ).toEqual([]);
  });
});
