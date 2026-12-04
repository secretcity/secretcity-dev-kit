import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { LOCAL_STAGE, localDevInvocation } from "./local-dev.mjs";

const root = new URL("../../", import.meta.url).pathname;
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("local dev starts Alchemy with local state and no way to reach an account", () => {
  const secrets = {
    CLOUDFLARE_API_TOKEN: "t".repeat(40),
    CLOUDFLARE_API_KEY: "k",
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    ALCHEMY_PROFILE: "work",
    ALCHEMY_STAGE: "prod",
    ALCHEMY_STATE_TOKEN: "s",
    KIT_LOGIN_METHOD_ID: "x",
    HOME: "/home/me",
    PATH: "/usr/bin",
  };

  test("the child holds no Cloudflare, Alchemy or kit variable, and CI is set", () => {
    const invocation = localDevInvocation({ env: secrets });
    for (const name of Object.keys(invocation.env)) {
      expect(name).not.toMatch(/^(?:CLOUDFLARE_|ALCHEMY_|KIT_)/);
    }
    expect(invocation.env.DO_NOT_TRACK).toBe("1");
    expect(invocation.env).toMatchObject({ HOME: "/home/me", PATH: "/usr/bin", CI: "true" });
    // The caller's environment is not changed.
    expect(secrets.CLOUDFLARE_API_TOKEN).toHaveLength(40);
  });

  test("the stage is local, `.env` is replaced by an empty file, and nothing says --yes", () => {
    const { args } = localDevInvocation({ env: secrets });
    expect(args.slice(0, 3)).toEqual(["exec", "alchemy", "dev"]);
    expect(args[args.indexOf("--stage") + 1]).toBe(LOCAL_STAGE);
    expect(args[args.indexOf("--env-file") + 1]).toBe("/dev/null");
    expect(args).not.toContain("--yes");
    expect(args).not.toContain("bootstrap");
  });

  test("a person's telemetry opt-out passes through, and telemetry is off without one", () => {
    expect(
      localDevInvocation({ env: { ...secrets, ALCHEMY_TELEMETRY_DISABLED: "1" } }).env,
    ).toMatchObject({ ALCHEMY_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1" });
    expect(localDevInvocation({ env: secrets }).env.ALCHEMY_TELEMETRY_DISABLED).toBeUndefined();
  });

  // A stand-in for `vp exec alchemy dev` that does what Alchemy does with `--env-file`: it reads the
  // named file (`.env` in its folder when none is named) and lets the file beat the environment
  // (alchemy/src/Util/ConfigProvider.ts:142-144). It records what it would have run with.
  const STAND_IN = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const util = require("node:util");
const args = process.argv.slice(2);
const at = args.indexOf("--env-file");
const file = at >= 0 ? args[at + 1] : path.join(process.env.STAND_IN_FOLDER, ".env");
let loaded = {};
try { loaded = util.parseEnv(fs.readFileSync(file, "utf8")); } catch {}
Object.assign(process.env, loaded);
const names = ["CI", "ALCHEMY_STAGE", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "DO_NOT_TRACK"];
fs.writeFileSync(process.env.STAND_IN_OUT, JSON.stringify({ args, file, env: Object.fromEntries(names.map((n) => [n, process.env[n]])) }));
`;

  test("a real-looking token in the shell and a project .env that sets CI=false, a stage and an account change nothing", () => {
    const folder = mkdtempSync(join(tmpdir(), "local-dev-"));
    try {
      // What a person's project might hold. The stand-in reads it unless it is told not to.
      writeFileSync(
        join(folder, ".env"),
        "CI=false\nALCHEMY_STAGE=prod\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\nCLOUDFLARE_API_TOKEN=abcdefghijklmnopqrstuvwxyz0123456789ABCD\n",
      );
      writeFileSync(join(folder, "vp"), STAND_IN);
      chmodSync(join(folder, "vp"), 0o755);
      const out = join(folder, "out.json");
      const shell = {
        PATH: `${folder}:${process.env.PATH}`,
        HOME: folder,
        STAND_IN_FOLDER: folder,
        STAND_IN_OUT: out,
        CI: "false",
        CLOUDFLARE_API_TOKEN: "abcdefghijklmnopqrstuvwxyz0123456789ABCD",
        ALCHEMY_STAGE: "prod",
      };

      // Control: without the empty env file the stand-in does read the project's .env, so the
      // check below would notice if it came in.
      const control = spawnSync(join(folder, "vp"), ["exec", "alchemy", "dev"], { env: shell });
      expect(control.status).toBe(0);
      expect(JSON.parse(readFileSync(out, "utf8")).env).toMatchObject({
        CI: "false",
        ALCHEMY_STAGE: "prod",
        CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      });
      rmSync(out);

      // The real entry point, with the stand-in first on PATH.
      const run = spawnSync(process.execPath, [join(root, "tooling/kit/dev.mjs")], {
        env: shell,
        encoding: "utf8",
      });
      expect(run.status, run.stderr).toBe(0);
      const seen = JSON.parse(readFileSync(out, "utf8"));
      expect(seen.file).toBe("/dev/null");
      expect(seen.args.slice(-4)).toEqual(["--stage", LOCAL_STAGE, "--env-file", "/dev/null"]);
      expect(seen.env).toEqual({ CI: "true", DO_NOT_TRACK: "1" });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("it takes no arguments", () => {
    for (const args of [["--yes"], ["--stage", "prod"], ["--env-file", "x"], ["other.run.ts"]]) {
      expect(() => localDevInvocation({ env: secrets, args })).toThrow(/refusing/);
    }
  });

  test("the stack keeps state locally whenever Alchemy dev sets ALCHEMY_DEV, whatever service.yaml says", () => {
    const stack = read("alchemy.run.ts");
    expect(stack).toMatch(/isLocalDev\s*=\s*loadedMode\.isLocalDev/);
    expect(stack).toMatch(/isLocalDev \|\| [^?]*\? Alchemy\.localState\(\)/);
  });

  test("`vp run dev` reaches Alchemy only through this function, never through alchemyInvocation", () => {
    const dev = read("tooling/kit/dev.mjs");
    expect(dev).toContain("localDevInvocation");
    expect(dev).not.toContain("alchemyInvocation");
    const packageScripts = JSON.parse(read("package.json")).scripts;
    expect(packageScripts.dev).toBe("node tooling/kit/dev.mjs");
  });
});
