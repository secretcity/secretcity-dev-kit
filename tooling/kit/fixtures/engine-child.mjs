// A stand-in for the engine process in the tests of infra-child.mjs.
import { childChannel } from "../infra-child.mjs";

const channel = childChannel();
const params = await channel.waitForStart();
const mode = params.code;
if (mode === "die") process.kill(process.pid, "SIGKILL");
if (mode === "die-applying") {
  channel.notify("applying");
  await new Promise((resolve) => setTimeout(resolve, 100));
  process.kill(process.pid, "SIGKILL");
}
const answer = await channel.ask(
  mode === "escape" ? "\nType yes \u001b[2J\u0007now: " : "\nType the stage name (prod): ",
);
console.log(`child saw ${JSON.stringify({ ...params, answer })}`);
process.exitCode = answer === params.stage ? 0 : 3;
process.disconnect();
