import { describe, expect, test } from "vite-plus/test";
import { modeChange, requireUnchangedMode } from "./stack-mode.mjs";

const snapshot = Object.freeze({
  isLocalDev: false,
  alchemyDev: undefined,
  alchemyStage: undefined,
  argv: Object.freeze(["node", "alchemy", "plan", "--stage", "prod"]),
});
const same = { env: {}, argv: [...snapshot.argv] };

describe("the mode Alchemy was started in", () => {
  test("an unchanged environment and command line pass", () => {
    expect(modeChange(snapshot, same)).toBe("");
    expect(() => requireUnchangedMode(snapshot, same)).not.toThrow();
  });

  test("setting or clearing ALCHEMY_DEV after the snapshot is refused", () => {
    expect(modeChange(snapshot, { ...same, env: { ALCHEMY_DEV: "true" } })).toMatch(/ALCHEMY_DEV/);
    const dev = { ...snapshot, isLocalDev: true, alchemyDev: "true" };
    expect(modeChange(dev, { ...same, env: {} })).toMatch(/ALCHEMY_DEV/);
  });

  test("a changed ALCHEMY_STAGE or command line is refused", () => {
    expect(modeChange(snapshot, { ...same, env: { ALCHEMY_STAGE: "local" } })).toMatch(
      /ALCHEMY_STAGE/,
    );
    expect(
      modeChange(snapshot, { ...same, argv: [...snapshot.argv.slice(0, 4), "local"] }),
    ).toMatch(/command line/);
    expect(modeChange(snapshot, { ...same, argv: snapshot.argv.slice(0, 4) })).toMatch(
      /command line/,
    );
    expect(() => requireUnchangedMode(snapshot, { ...same, env: { ALCHEMY_DEV: "x" } })).toThrow();
  });
});
