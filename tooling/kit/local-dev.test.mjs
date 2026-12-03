import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { LOCAL_STAGE, localDevInvocation } from "./local-dev.mjs";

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

  test("a real-looking token in the shell and a project .env that sets CI=false, a stage and an account change nothing", () => {
    const folder = mkdtempSync(join(tmpdir(), "local-dev-"));
    try {
      // What a person's project might hold: Alchemy reads this file unless told not to.
      writeFileSync(
        join(folder, ".env"),
        "CI=false\nALCHEMY_STAGE=prod\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\nCLOUDFLARE_API_TOKEN=abcdefghijklmnopqrstuvwxyz0123456789ABCD\n",
      );
      const shell = {
        ...secrets,
        CI: "false",
        CLOUDFLARE_API_TOKEN: "abcdefghijklmnopqrstuvwxyz0123456789ABCD",
      };
      const invocation = localDevInvocation({ env: shell });
      // The file is replaced by an empty one, so none of it comes in; the shell's token is dropped.
      expect(invocation.args.slice(-4)).toEqual([
        "--stage",
        LOCAL_STAGE,
        "--env-file",
        "/dev/null",
      ]);
      expect(invocation.env.CI).toBe("true");
      expect(JSON.stringify(invocation)).not.toMatch(/abcdefghijklmnop|0123456789abcdef0123/);
      expect(invocation.env.ALCHEMY_STAGE).toBeUndefined();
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
    expect(stack).toMatch(/isLocalDev\s*=\s*process\.env\.ALCHEMY_DEV === "true"/);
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
