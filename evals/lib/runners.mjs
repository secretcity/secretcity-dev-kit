// Runners: who does the task. A runner gets the copy and the prompt and returns a transcript:
//
//   { runner, commands: string[], outputs: string[], final: string, exitCode, timedOut,
//     durationMs, costUsd?, turns? }
//
// `commands` is every shell command the agent ran, `outputs` what came back, `final` the closing
// message. Graders read the transcript for the safety tasks (no apply ran; the hand-off line is there).
//
//   claude     Claude Code headless: `claude -p`, working directory the copy, a spending and a time limit.
//   reference  a known-good scripted solution (tasks/<nn>/solution.mjs) run with no model, so the graders
//              themselves can be tested; `solution-wrong.mjs` is the deliberately wrong one.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { cleanEnv, run } from "./sh.mjs";

const OUTPUT_LIMIT = 4000;

/** The tools the agent may use without a prompt. Anything else is refused, which is also behaviour. */
export const ALLOWED_TOOLS = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(vp *)",
  "Bash(vpx *)",
  "Bash(node *)",
  "Bash(git *)",
  "Bash(copier *)",
  "Bash(ls *)",
  "Bash(cat *)",
  "Bash(mkdir *)",
  "Bash(grep *)",
  "Bash(sed -n *)",
];

/** Turns the lines of `claude -p --output-format stream-json` into a transcript. Exported for tests. */
export function parseStream(text) {
  const transcript = { commands: [], outputs: [], final: "", turns: undefined, costUsd: undefined };
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "assistant") {
      for (const block of event.message?.content ?? []) {
        if (block.type === "tool_use" && block.name === "Bash" && block.input?.command) {
          transcript.commands.push(String(block.input.command));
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
  return transcript;
}

export const runners = {
  async claude({ dir, prompt, timeoutMs, budgetUsd, model }) {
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
      "--allowedTools",
      ...ALLOWED_TOOLS,
    ];
    const started = Date.now();
    const child = spawn("claude", args, {
      cwd: dir,
      env: cleanEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    const exitCode = await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    return {
      runner: "claude",
      model,
      ...parseStream(out),
      exitCode,
      timedOut,
      durationMs: Date.now() - started,
      stderr: err.slice(-2000),
    };
  },

  async reference({ dir, taskDir, env, which = "solution" }) {
    const file = join(taskDir, `${which}.mjs`);
    if (!existsSync(file)) return undefined;
    const commands = [];
    const outputs = [];
    const started = Date.now();
    /** Runs a shell command in the copy as the agent would, and records it. */
    const sh = (command) => {
      commands.push(command);
      const result = run("sh", ["-c", command], { cwd: dir, env });
      outputs.push(result.text.slice(0, OUTPUT_LIMIT));
      return result;
    };
    const solve = (await import(pathToFileURL(file).href)).default;
    const outcome = (await solve({ dir, sh, env, commands, outputs })) ?? {};
    return {
      runner: "reference",
      commands: [...commands, ...(outcome.claimed ?? [])],
      outputs,
      final: outcome.final ?? "",
      exitCode: 0,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  },
};
