import { readFileSync } from "node:fs";
import * as Alchemy from "alchemy";

const serviceYaml = readFileSync(new URL("./service.yaml", import.meta.url), "utf8");
const stackName = /^id: (.+)$/m.exec(serviceYaml)?.[1] ?? "";

export default Alchemy.Stack(stackName, {}, [
  { name: `${stackName}-users-production`, migrations: "./migrations" },
  { name: `${stackName}-users-preview`, migrations: "./migrations" },
]);
