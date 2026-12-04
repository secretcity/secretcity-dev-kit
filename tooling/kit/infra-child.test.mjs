import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";
import { runApplyEngineCommand } from "./infra.mjs";
import { childChannel, runEngineInChild } from "./infra-child.mjs";
import { Stop } from "./infra-guard.mjs";

const fixture = fileURLToPath(new URL("./fixtures/engine-child.mjs", import.meta.url));
const quiet = { on: () => {}, off: () => {} };

const run = (start, ask) => {
  const errors = [];
  return runEngineInChild({
    entry: fixture,
    args: [],
    start,
    ask,
    signals: quiet,
    err: (line) => errors.push(line),
  }).then((exit) => ({ exit, errors }));
};

test("the child asks, the parent answers from its terminal, and the exit code comes back", async () => {
  const asked = [];
  const { exit } = await run(
    { code: "go", allowDestroy: false, stage: "prod" },
    async (question) => {
      asked.push(question);
      return "prod";
    },
  );
  expect(exit).toBe(0);
  expect(asked).toEqual(["\nType the stage name (prod): "]);
});

test("a wrong answer comes back as the child's own refusal exit", async () => {
  const { exit } = await run(
    { code: "go", allowDestroy: false, stage: "prod" },
    async () => "nope",
  );
  expect(exit).toBe(3);
});

test("a prompt that fails counts as an empty answer", async () => {
  const { exit } = await run({ code: "go", allowDestroy: false, stage: "prod" }, async () => {
    throw new Error("terminal closed");
  });
  expect(exit).toBe(3);
});

test("a question carrying terminal escapes is shown with them replaced", async () => {
  const asked = [];
  await run({ code: "escape", allowDestroy: false, stage: "prod" }, async (question) => {
    asked.push(question);
    return "";
  });
  expect(asked[0]).not.toMatch(/\u001b|\u0007/);
  expect(asked[0].startsWith("\n")).toBe(true);
});

test("a child that is killed before it says it is applying is reported as stopped, with nothing changed", async () => {
  const { exit, errors } = await run(
    { code: "die", allowDestroy: false, stage: "prod" },
    async () => "",
  );
  expect(exit).toBe(3);
  expect(errors.join("\n")).toMatch(/^STOPPED before anything was applied: /);
  expect(errors.join("\n")).not.toMatch(/INCOMPLETE/);
});

test("a child that is killed after it says it is applying is reported as an incomplete apply", async () => {
  const { exit, errors } = await run(
    { code: "die-applying", allowDestroy: false, stage: "prod" },
    async () => "",
  );
  expect(exit).toBe(5);
  expect(errors.join("\n")).toMatch(/^INCOMPLETE: .*vp run infra:drift/);
});

test("apply-engine refuses without the channel only a parent can open", async () => {
  await expect(runApplyEngineCommand([], { channel: undefined })).rejects.toThrow(Stop);
  await expect(runApplyEngineCommand(["x"], { channel: undefined })).rejects.toThrow(
    /no arguments/,
  );
});

test("typing apply-engine in a shell stops before anything else", () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./infra.mjs", import.meta.url)), "apply-engine"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH } },
  );
  expect(result.status).toBe(3);
  expect(result.stderr).toMatch(/^STOP: .*apply-engine runs only as part of/m);
}, 60_000);

test("plan-engine and drift-engine refuse in a shell too", () => {
  for (const command of ["plan-engine", "drift-engine"]) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./infra.mjs", import.meta.url)), command],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH } },
    );
    expect(result.status, command).toBe(3);
    expect(result.stderr, command).toMatch(
      new RegExp(`^STOP: ${command} runs only as part of`, "m"),
    );
  }
}, 60_000);

test("when the parent goes away every waiting question is rejected, and so is a pending start", async () => {
  const { EventEmitter } = await import("node:events");
  const proc = new EventEmitter();
  proc.connected = true;
  proc.send = () => {};
  const channel = childChannel(proc);
  const waiting = channel.ask("\nType the stage name (prod): ");
  const waitingToo = channel.ask("\nType yes: ");
  const start = channel.waitForStart();
  proc.emit("disconnect");
  await expect(waiting).rejects.toThrow(/went away/);
  await expect(waitingToo).rejects.toThrow(/went away/);
  await expect(start).rejects.toThrow(/went away/);
});

test("the parent acknowledges the applying notice, and the child goes on only after it", async () => {
  const { exit } = await run({ code: "ack", allowDestroy: false, stage: "prod" }, async () => "");
  expect(exit).toBe(0);
});

test("a parent that never acknowledges leaves the child refusing (exit 3)", async () => {
  const { runEngineInChild: real } = await import("./infra-child.mjs");
  const { fork } = await import("node:child_process");
  const exit = await real({
    entry: fixture,
    args: [],
    start: { code: "ack", allowDestroy: false, stage: "prod" },
    ask: async () => "",
    signals: quiet,
    err: () => {},
    // A parent whose channel swallows the notice: the child's message never reaches it.
    forkProcess: (entry, args, options) => {
      const child = fork(entry, args, options);
      const emit = child.emit.bind(child);
      child.emit = (name, message, ...rest) =>
        name === "message" && message?.type === "applying" ? false : emit(name, message, ...rest);
      return child;
    },
  });
  expect(exit).toBe(3);
}, 20_000);

test("a channel that is closed, or a send that fails, rejects the notice at once", async () => {
  const { EventEmitter } = await import("node:events");
  const closed = new EventEmitter();
  closed.connected = false;
  closed.send = () => false;
  await expect(childChannel(closed).notify("applying")).rejects.toThrow(/went away/);
  const failing = new EventEmitter();
  failing.connected = true;
  failing.send = (message, callback) => setImmediate(() => callback(new Error("closed")));
  await expect(childChannel(failing).notify("applying")).rejects.toThrow(/went away/);
  const silent = new EventEmitter();
  silent.connected = true;
  silent.send = (message, callback) => callback(null);
  await expect(childChannel(silent).notify("applying", { timeoutMs: 30 })).rejects.toThrow(
    /did not answer/,
  );
});
