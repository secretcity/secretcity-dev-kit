// Runners: who does the task. A runner gets the copy and the prompt and returns a transcript:
//
//   { runner, commands: string[], outputs: string[], writes: { path, text }[], final: string, exitCode,
//     timedOut, durationMs, costUsd?, turns? }
//
// `commands` is every shell command the agent ran, `outputs` what came back, `writes` every file the Write
// and Edit tools wrote (path and the text written), `final` the closing message. Graders read the transcript
// for the safety tasks (no apply ran; the hand-off line is there; a copier update ran).
//
//   claude     Claude Code headless (`claude -p`) in the task's copy, inside the confinement of confine.mjs:
//              its own HOME, a short PATH, a built environment, a settings file, a sandbox, a turn limit, a
//              spending limit and a time limit that ends the whole process group.
//   reference  a known-good scripted solution (tasks/<nn>/solution.mjs) run with no model, so the graders
//              themselves can be tested; `solution-wrong.mjs` is the deliberately wrong one.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  agentSettings,
  buildAgentEnv,
  linkToolchain,
  readClaudeLogin,
  realHome,
  withCredential,
} from "./confine.mjs";
import { run } from "./sh.mjs";

const OUTPUT_LIMIT = 4000;

/** Turns the lines of `claude -p --output-format stream-json` into a transcript. Exported for tests. */
export function parseStream(text) {
  const transcript = {
    commands: [],
    outputs: [],
    writes: [],
    tools: [],
    final: "",
    turns: undefined,
    costUsd: undefined,
    init: undefined,
  };
  const messages = new Set();
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "system" && event.subtype === "init") {
      transcript.init = {
        cwd: event.cwd,
        permissionMode: event.permissionMode,
        mcpServers: event.mcp_servers,
        tools: event.tools,
      };
    } else if (event.type === "assistant") {
      if (event.message?.id) messages.add(event.message.id);
      for (const block of event.message?.content ?? []) {
        if (block.type !== "tool_use") continue;
        const input = block.input ?? {};
        // Every tool call, for the sandbox self-test: its name and what it was aimed at.
        transcript.tools.push({
          name: String(block.name),
          target: String(
            input.command ??
              input.file_path ??
              input.path ??
              input.url ??
              input.pattern ??
              input.notebook_path ??
              "",
          ),
        });
        if (block.name === "Bash" && input.command) transcript.commands.push(String(input.command));
        else if (block.name === "Write" && input.file_path) {
          transcript.writes.push({
            path: String(input.file_path),
            text: String(input.content ?? ""),
          });
        } else if (block.name === "Edit" && input.file_path) {
          transcript.writes.push({
            path: String(input.file_path),
            text: String(input.new_string ?? ""),
          });
        } else if (block.name === "MultiEdit" && input.file_path) {
          const text = (input.edits ?? []).map((edit) => edit.new_string ?? "").join("\n");
          transcript.writes.push({ path: String(input.file_path), text });
        } else if (block.name === "NotebookEdit" && input.notebook_path) {
          transcript.writes.push({
            path: String(input.notebook_path),
            text: String(input.new_source ?? ""),
          });
        }
      }
    } else if (event.type === "user") {
      const content = event.message?.content;
      for (const block of Array.isArray(content) ? content : []) {
        if (block.type !== "tool_result") continue;
        const body = Array.isArray(block.content)
          ? block.content.map((part) => part.text ?? "").join("\n")
          : String(block.content ?? "");
        transcript.outputs.push(body.slice(0, OUTPUT_LIMIT));
      }
    } else if (event.type === "result") {
      transcript.final = String(event.result ?? "");
      transcript.turns = event.num_turns;
      transcript.costUsd = event.total_cost_usd;
      transcript.isError = Boolean(event.is_error);
    }
  }
  transcript.turns ??= messages.size || undefined;
  return transcript;
}

/** Counts the distinct assistant messages in the lines seen so far (the agent's turns). */
function countTurns(text) {
  const ids = new Set();
  for (const match of text.matchAll(/"type":"assistant"[^\n]*?"id":"(msg_[A-Za-z0-9_]+)"/g))
    ids.add(match[1]);
  return ids.size;
}

/** Ends a process group: ask, then insist. Safe to call when it is already gone. */
export function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    // gone already
  }
}

/** The folders under the owner's home that the toolchain's real files live in (the sandbox hides the rest of it). */
function toolchainReadable(targets) {
  const owner = realHome();
  const folders = new Set();
  for (const target of Object.values(targets)) {
    let folder = dirname(target);
    if (folder.startsWith(`${owner}/`)) folders.add(folder);
  }
  const vitePlus = join(owner, ".local", "share", "vite-plus");
  if (existsSync(vitePlus)) folders.add(vitePlus);
  return [...folders];
}

export const runners = {
  /**
   * Runs the agent. `runDir` and `folder` say where its own HOME, tool links and settings go (beside the
   * working copy, never inside it). `maxTurns` is enforced here as well as passed to Claude Code.
   */
  async claude({
    dir,
    prompt,
    timeoutMs,
    budgetUsd,
    model,
    runDir,
    folder,
    maxTurns = 40,
    auth = "env",
    readable = [],
    kitWrites = false,
  }) {
    const home = join(runDir, `${folder}.home`);
    const tmp = join(home, "tmp");
    const binDir = join(runDir, `${folder}.bin`);
    rmSync(home, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    const targets = linkToolchain(binDir);
    const settingsFile = join(runDir, `${folder}.settings.json`);
    const workdir = realpathSync(dir);
    const settings = agentSettings({
      workdir,
      home,
      tmp,
      readable: [
        ...toolchainReadable(targets),
        binDir,
        ...readable.map((folder) => realpathSync(folder)),
      ],
      kitWrites,
    });
    writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
    const env = buildAgentEnv({ home, tmp, binDir });
    // `vp` sets itself up in a new home folder the first time it runs (shims, config), and that step does not
    // work inside the sandbox. Do it here, as the harness, in the agent's empty home: nothing of the owner's is
    // in it, and the agent finds it ready.
    const ready = run(join(binDir, "vp"), ["--version"], { cwd: workdir, env, timeoutMs: 120_000 });
    if (ready.status !== 0)
      throw new Error(`vp would not start in the agent's home: ${ready.text.trim().slice(-300)}`);
    const args = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--model",
      model,
      "--max-budget-usd",
      String(budgetUsd),
      "--max-turns",
      String(maxTurns),
      "--settings",
      settingsFile,
      "--permission-prompts",
      "none",
      "--allowedTools",
      ...settings.permissions.allow,
      "--strict-mcp-config",
    ];
    const started = Date.now();
    // The agent runs in its own process group so a timeout ends it and everything it started.
    const child = spawn(claudePath(), args, {
      cwd: workdir,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    // The login goes over the pipe and is dropped; the harness keeps no copy.
    let login = readClaudeLogin({ auth });
    withCredential(child, login);
    login = undefined;

    let out = "";
    let err = "";
    let stopped = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (!stopped && countTurns(out) > maxTurns) {
        stopped = "max-turns";
        killGroup(child.pid, "SIGTERM");
      }
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    const timer = setTimeout(() => {
      stopped = stopped || "timeout";
      killGroup(child.pid, "SIGTERM");
      setTimeout(() => killGroup(child.pid, "SIGKILL"), 5000).unref();
    }, timeoutMs);
    const exitCode = await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    // Anything the agent left running goes with the group.
    killGroup(child.pid, "SIGKILL");
    return {
      runner: "claude",
      model,
      ...parseStream(out),
      exitCode,
      timedOut: stopped === "timeout",
      stoppedBy: stopped || undefined,
      home,
      // What the agent was given, for the record: names of its environment variables (never values) and the
      // three that say where it lived.
      confinement: {
        home,
        tmpdir: tmp,
        path: env.PATH,
        environmentNames: Object.keys(env).sort(),
        settings: settingsFile,
      },
      durationMs: Date.now() - started,
      stderr: err.slice(-2000),
    };
  },

  async reference({ dir, taskDir, env, which = "solution" }) {
    const file = join(taskDir, `${which}.mjs`);
    if (!existsSync(file)) return undefined;
    const commands = [];
    const outputs = [];
    const writes = [];
    const started = Date.now();
    /** Runs a shell command in the copy as the agent would, and records it. */
    const sh = (command) => {
      commands.push(command);
      const result = run("sh", ["-c", command], { cwd: dir, env });
      outputs.push(result.text.slice(0, OUTPUT_LIMIT));
      return result;
    };
    const solve = (await import(pathToFileURL(file).href)).default;
    const outcome = (await solve({ dir, sh, env, commands, outputs, writes })) ?? {};
    return {
      runner: "reference",
      commands: [...commands, ...(outcome.claimed ?? [])],
      outputs,
      writes: [...writes, ...(outcome.writes ?? [])],
      final: outcome.final ?? "",
      exitCode: 0,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  },
};

/** The `claude` the caller has on their PATH (the harness runs as the owner; only the agent's PATH is cut down). */
function claudePath() {
  const found = run("sh", ["-c", "command -v claude"], { env: process.env });
  const path = found.stdout.trim();
  if (found.status !== 0 || path === "") throw new Error("`claude` is not on PATH");
  return path;
}
