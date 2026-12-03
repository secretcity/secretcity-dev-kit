// Review probes for the reference site stack (pull request 11), kept as tests. Each states what
// must hold; they came from the first review of this change.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { isReferenceStage, readReferenceDomain } from "../../apps/reference/stack-settings.ts";
import { evaluateReferenceStack } from "./reference-plan.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");

describe("probe: the domain switch really switches the domain off", () => {
  // Alchemy 2.0.0-beta.85 (Workers/Worker.ts, `domain`): "Omitting the prop leaves custom domains
  // unmanaged; attachments made outside Alchemy are preserved. Pass null to explicitly detach
  // every custom domain." docs/reference-site.md says an apply without the value removes it.
  test("with KIT_REFERENCE_DOMAIN empty, the Worker declares domain: null, not nothing", () => {
    const off = evaluateReferenceStack({ KIT_REFERENCE_DOMAIN: "" });
    const worker = off.stages.production.workers[0];
    expect(Object.hasOwn(worker, "domain") && worker.domain === null).toBe(true);
  }, 30_000);
});

describe("probe: domain values that must be refused (should pass)", () => {
  test("lookalikes, control and format characters, trailing dots, huge input", () => {
    for (const value of [
      "kit.secretcіty.dev",
      "​kit.secretcity.dev",
      "kit.secretcity.dev\u0000",
      "kit­secretcity.dev",
      "kit.secretcity.dev.",
      "kit..secretcity.dev",
      "-kit.secretcity.dev",
      "kit.secretcity.dev\nevil.dev",
      "a".repeat(64) + ".dev",
      ("a".repeat(60) + ".").repeat(5) + "dev",
      "KIT.SECRETCITY.DEV",
      "kit.secretcity.dev/",
      "//kit.secretcity.dev",
      "kit.secretcity.dev;evil.dev",
    ]) {
      expect(() => readReferenceDomain(value), JSON.stringify(value)).toThrow();
    }
  });

  test("only the exact stage prod is a reference stage", () => {
    for (const stage of ["", "PROD", "prod ", " prod", "prod\n", "pr-1", "production", "dev"]) {
      expect(isReferenceStage(stage), JSON.stringify(stage)).toBe(false);
    }
  });
});

describe("probe: the CSP is as strict as the app's", () => {
  test("style-src has no 'unsafe-inline' (the built site loads every route with none)", () => {
    const policy = /Content-Security-Policy: (.*)/.exec(read("apps/reference/public/_headers"))[1];
    const styleSrc = policy
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("style-src "));
    expect(styleSrc).toBe("style-src 'self'");
  });
});

describe("probe: the owner steps name commands that exist", () => {
  test("every `vp run` command in 'What the owner runs' is a script, in the root or in apps/reference", () => {
    const doc = read("docs/reference-site.md");
    const section = doc.slice(
      doc.indexOf("## What the owner runs"),
      doc.indexOf("## Releasing a new version"),
    );
    const rootScripts = Object.keys(JSON.parse(read("package.json")).scripts);
    const siteScripts = Object.keys(JSON.parse(read("apps/reference/package.json")).scripts);
    const named = [...section.matchAll(/vp run (infra:[a-z]+)/g)].map((match) => match[1]);
    expect(named).toContain("infra:plan");
    expect(named).toContain("infra:apply");
    expect(named.filter((name) => !rootScripts.includes(name))).toEqual([]);
    const own = [...section.matchAll(/vp -C apps\/reference run ([a-z-]+)/g)].map((m) => m[1]);
    expect(own.length).toBeGreaterThan(0);
    expect(own.filter((name) => !siteScripts.includes(name))).toEqual([]);
    // Every guarded command for the site names the stack.
    for (const line of section
      .split("\n")
      .filter((text) => /vp run infra:(plan|apply)/.test(text))) {
      expect(line, line).toContain("--stack reference");
    }
  });
});

/** A scratch Git repository with the release check's files, tagged at its release. */
function releaseRepository() {
  const repo = mkdtempSync(join(tmpdir(), "reference-release-probe-"));
  for (const path of [
    "tooling/kit/reference-release.mjs",
    "apps/reference/stack-settings.ts",
    ".gitignore",
  ]) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    copyFileSync(join(root, path), join(repo, path));
  }
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "probe", version: "9.9.9" }));
  mkdirSync(join(repo, "apps/reference/src/routes"), { recursive: true });
  writeFileSync(join(repo, "apps/reference/src/routes/index.tsx"), "export {};\n");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "release");
  git("-c", "user.name=probe", "-c", "user.email=probe@example.test", "add", "-A");
  git(
    "-c",
    "user.name=probe",
    "-c",
    "user.email=probe@example.test",
    "commit",
    "-q",
    "-m",
    "release",
  );
  git(
    "-c",
    "user.name=probe",
    "-c",
    "user.email=probe@example.test",
    "tag",
    "-a",
    "v9.9.9",
    "-m",
    "release",
  );
  return { repo, git };
}
async function problemsIn(repo) {
  const module = await import(
    pathToFileURL(join(repo, "tooling/kit/reference-release.mjs")).href + "?" + Math.random()
  );
  return module.readRelease().problems;
}

describe("probe: the release check sees what the build and the apply would see", () => {
  test("a clean scratch release passes (control)", async () => {
    const { repo } = releaseRepository();
    expect(await problemsIn(repo)).toEqual([]);
  });

  test("an untracked page hidden by status.showUntrackedFiles=no is not clean", async () => {
    const { repo, git } = releaseRepository();
    git("config", "status.showUntrackedFiles", "no");
    writeFileSync(join(repo, "apps/reference/src/routes/extra.tsx"), "export {};\n");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("an untracked page hidden by .git/info/exclude is not clean", async () => {
    const { repo } = releaseRepository();
    writeFileSync(join(repo, ".git/info/exclude"), "extra.tsx\n");
    writeFileSync(join(repo, "apps/reference/src/routes/extra.tsx"), "export {};\n");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("an ignored apps/reference/.env, which Alchemy reads from its working folder, is not clean", async () => {
    const { repo } = releaseRepository();
    writeFileSync(join(repo, "apps/reference/.env"), "KIT_REFERENCE_DOMAIN=kit.example.test\n");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("a lightweight tag is not a release (the release procedure makes annotated tags)", async () => {
    const { repo, git } = releaseRepository();
    git("tag", "-d", "v9.9.9");
    git("-c", "tag.gpgSign=false", "tag", "--no-sign", "v9.9.9");
    expect(await problemsIn(repo)).not.toEqual([]);
  });

  test("a tracked file hidden with assume-unchanged and then changed is not clean", async () => {
    const { repo, git } = releaseRepository();
    git("update-index", "--assume-unchanged", "apps/reference/src/routes/index.tsx");
    writeFileSync(join(repo, "apps/reference/src/routes/index.tsx"), "export const x = 1;\n");
    expect((await problemsIn(repo)).join("\n")).toContain("hidden from status");
  });

  test("a folder named dist inside the site's sources is still seen", async () => {
    const { repo } = releaseRepository();
    mkdirSync(join(repo, "apps/reference/src/routes/dist"), { recursive: true });
    writeFileSync(join(repo, "apps/reference/src/routes/dist/x.tsx"), "export {};\n");
    expect((await problemsIn(repo)).join("\n")).toContain("apps/reference/src/routes/dist");
  });
});
