// The two halves of `vp run infra:apply`, as two processes.
//
// The parent checks the repository, installs from the frozen lockfile, checks again, and then starts
// the engine (plan, compare, lock, export, apply) as a fresh child process, so the engine loads the
// Alchemy that was just installed and not whatever the parent had loaded before the install. The
// child reads nothing from the parent except one message: the plan code, the destroy flag and the
// stage. Every typed confirmation stays in the parent, on its terminal: the child sends the question
// over the channel and the parent reads the answer from the person.
//
// The channel is Node's own IPC pipe, so it exists only for a process the parent started.
import { fork } from "node:child_process";
import { EXIT } from "./infra-guard.mjs";

/** The parts of the question text a child may not use to move the cursor or recolour the terminal. */
function plainQuestion(text) {
  const asked = typeof text === "string" ? text.slice(0, 400) : "";
  let plain = "";
  for (const char of asked) {
    const code = char.codePointAt(0);
    const control =
      (code < 32 && code !== 10) || (code >= 127 && code <= 159) || code === 8232 || code === 8233;
    plain += control ? "?" : char;
  }
  return plain;
}

/**
 * Runs the engine in a child process and resolves its exit code.
 * `ask(question, {signal})` is the parent's terminal prompt. `start` is what the child is told.
 * `fork` is replaceable so the tests can start a fixture child.
 */
export function runEngineInChild({
  entry,
  args,
  cwd,
  start,
  ask,
  env = process.env,
  forkProcess = fork,
  signals = { on: (name, fn) => process.on(name, fn), off: (name, fn) => process.off(name, fn) },
  err = (line) => console.error(line),
}) {
  return new Promise((resolve) => {
    const child = forkProcess(entry, args, {
      env,
      cwd,
      stdio: ["inherit", "inherit", "inherit", "ipc"],
    });
    const prompts = new Map();
    let finished = false;
    let applying = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      signals.off("SIGTERM", forward);
      signals.off("SIGHUP", forward);
      signals.off("SIGINT", ignore);
      for (const controller of prompts.values()) controller.abort();
      resolve(code);
    };
    // Ctrl-C reaches both processes; the child handles it (it releases the lock), and the parent
    // keeps waiting so the person sees the child's report. A SIGTERM to the parent is passed on.
    const forward = (name) => {
      try {
        child.kill(name);
      } catch {
        // The child has already gone.
      }
    };
    const ignore = () => {};
    signals.on("SIGTERM", forward);
    signals.on("SIGHUP", forward);
    signals.on("SIGINT", ignore);

    child.on("message", (message) => {
      if (message === null || typeof message !== "object") return;
      if (message.type === "ready") {
        child.send({ type: "start", ...start });
        return;
      }
      if (message.type === "applying") {
        // Recorded first, then acknowledged: the engine applies only after it gets this reply.
        applying = true;
        if (child.connected) child.send({ type: "ack", for: "applying" }, () => {});
        return;
      }
      if (message.type === "cancel" && prompts.has(message.id)) {
        prompts.get(message.id).abort();
        return;
      }
      if (message.type === "ask" && Number.isInteger(message.id)) {
        const controller = new AbortController();
        prompts.set(message.id, controller);
        Promise.resolve()
          .then(() => ask(plainQuestion(message.question), { signal: controller.signal }))
          .then(
            (answer) => ({ answer: typeof answer === "string" ? answer : "" }),
            () => ({ answer: "" }),
          )
          .then(({ answer }) => {
            prompts.delete(message.id);
            if (child.connected) child.send({ type: "answer", id: message.id, answer });
          });
      }
    });
    // Before the engine says it is applying nothing was changed, so an unexpected end is a stop, and
    // only after it is an incomplete apply that needs a drift check.
    const LOCK_LEFT =
      "The apply lock may still be held (its id is on the `lock` line above). After checking that no apply is running: vp run infra:unlock -- <that id>. A lock whose heartbeat stopped is called stale after 120 seconds, and the next vp run infra:apply or infra:plan says so";
    const unexpectedEnd = (what) => {
      if (applying) {
        err(
          `INCOMPLETE: the apply process ${what} after it began applying. Check with vp run infra:drift before anything else. ${LOCK_LEFT}`,
        );
        return EXIT.incomplete;
      }
      err(
        `STOPPED before anything was applied: the apply process ${what}. Nothing was changed. ${LOCK_LEFT}`,
      );
      return EXIT.stopped;
    };
    child.on("error", () => finish(unexpectedEnd("could not be run or stopped unexpectedly")));
    child.on("exit", (code, signal) => {
      if (typeof code !== "number")
        return finish(unexpectedEnd(`was ended by ${signal ?? "a signal"}`));
      // After the apply began there is one outcome. 0 (done), 5 (incomplete, the engine said why) and
      // 3 (the engine's own STOP, from a signal or lost lock in the wait for this parent's reply, with
      // nothing applied) pass through. 130 (Ctrl-C twice) passes through worded INCOMPLETE. Any other
      // exit (a crash with 1) is an unfinished apply: 5, naming the lock and infra:drift.
      if (applying && code === 130) {
        err(
          `INCOMPLETE: the apply process left with exit ${code} after it began applying. Check with vp run infra:drift before anything else. ${LOCK_LEFT}`,
        );
        return finish(code);
      }
      if (applying && ![EXIT.done, EXIT.stopped, EXIT.incomplete].includes(code)) {
        err(
          `INCOMPLETE: the apply process left with exit ${code} after it began applying. Check with vp run infra:drift before anything else. ${LOCK_LEFT}`,
        );
        return finish(EXIT.incomplete);
      }
      return finish(code);
    });
  });
}

/**
 * The child's end of the channel, or undefined when this process was not started with one.
 * `waitForStart()` sends `ready` and resolves the one start message; `ask` forwards a question.
 */
export function childChannel(proc = process) {
  if (typeof proc.send !== "function") return undefined;
  let nextId = 1;
  const waiting = new Map();
  let startResolve;
  let startReject;
  const started = new Promise((resolve, reject) => {
    startResolve = resolve;
    startReject = reject;
  });
  started.catch(() => {});
  const acks = new Map();
  // When the parent goes away (killed, crashed, terminal closed) nothing can answer any more: every
  // waiting question is rejected, so the engine stops and releases its lock instead of waiting for ever.
  proc.on("disconnect", () => {
    startReject(new Error("the parent process went away"));
    for (const entry of [...waiting.values()])
      entry.reject(new Error("the parent process went away"));
    waiting.clear();
    for (const entry of [...acks.values()]) entry.reject(new Error("the parent process went away"));
    acks.clear();
  });
  proc.on("message", (message) => {
    if (message === null || typeof message !== "object") return;
    if (message.type === "start") {
      const { type, ...rest } = message;
      startResolve({ ...rest, allowDestroy: rest.allowDestroy === true });
    } else if (message.type === "ack" && acks.has(message.for)) {
      const entry = acks.get(message.for);
      acks.delete(message.for);
      entry.resolve();
    } else if (message.type === "answer" && waiting.has(message.id)) {
      const entry = waiting.get(message.id);
      waiting.delete(message.id);
      entry.resolve(typeof message.answer === "string" ? message.answer.trim() : "");
    }
  });
  return {
    waitForStart() {
      if (!proc.connected) return Promise.reject(new Error("the parent process went away"));
      return new Promise((resolve, reject) => {
        proc.send({ type: "ready" }, (error) => {
          if (error) reject(new Error("the parent process went away"));
        });
        started.then(resolve, reject);
      });
    },
    /**
     * Tells the parent something and waits for its acknowledgement. Rejects when the channel is
     * closed, the send fails, the parent goes away, or no reply comes within `timeoutMs`.
     */
    notify(type, { timeoutMs = 5000 } = {}) {
      return new Promise((resolve, reject) => {
        const gone = () => new Error("the parent process went away");
        if (!proc.connected) return reject(gone());
        const timer = setTimeout(() => {
          acks.delete(type);
          reject(new Error("the parent did not answer in time"));
        }, timeoutMs);
        acks.set(type, {
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        try {
          proc.send({ type }, (error) => {
            if (error && acks.has(type)) {
              const entry = acks.get(type);
              acks.delete(type);
              entry.reject(gone());
            }
          });
        } catch {
          acks.delete(type);
          clearTimeout(timer);
          reject(gone());
        }
      });
    },
    ask(question, { signal } = {}) {
      return new Promise((resolve, reject) => {
        // Once the channel is closed nothing can answer: reject at once, not after a wait.
        if (!proc.connected) return reject(new Error("the parent process went away"));
        const id = nextId++;
        const abort = () => {
          waiting.delete(id);
          try {
            proc.send({ type: "cancel", id }, () => {});
          } catch {
            // The parent has gone.
          }
          reject(new Error("the question was cancelled"));
        };
        if (signal?.aborted) return abort();
        signal?.addEventListener("abort", abort, { once: true });
        waiting.set(id, {
          resolve: (answer) => {
            signal?.removeEventListener("abort", abort);
            resolve(answer);
          },
          reject: (error) => {
            signal?.removeEventListener("abort", abort);
            reject(error);
          },
        });
        proc.send({ type: "ask", id, question }, (error) => {
          if (error && waiting.has(id)) {
            const entry = waiting.get(id);
            waiting.delete(id);
            entry.reject(new Error("the parent process went away"));
          }
        });
      });
    },
  };
}
