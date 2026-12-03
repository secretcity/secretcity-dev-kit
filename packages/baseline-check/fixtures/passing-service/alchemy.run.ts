// Fixture stack of a headless service. Its catalog, lake and queue belong to another stack (the
// Pond), so they are refs (`Resource.ref`) and listed in service.yaml `alchemy.external`; the Worker itself
// is declared here. The checker runs this program with recorders in place of Alchemy.
import { readFileSync } from "node:fs";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

const serviceYaml = readFileSync(new URL("./service.yaml", import.meta.url), "utf8");
const stackName = /^id: (.+)$/m.exec(serviceYaml)?.[1] ?? "";

const ingest = Cloudflare.Worker(
  "Ingest",
  Effect.gen(function* () {
    const stack = yield* Alchemy.Stack;
    const preview = /^pr-[1-9][0-9]{0,8}$/.test(stack.stage);
    const pondStage = preview ? stack.stage : "prod";
    return {
      name: preview ? `${stackName}-${stack.stage}` : stackName,
      rootDir: "apps/ingest",
      main: "worker/index.ts",
      compatibility: { date: "2026-10-01" },
      observability: { enabled: true, traces: { enabled: true } },
      env: {
        APP_ENV: preview ? "preview" : "production",
        ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com",
        ACCESS_AUD: "",
        // Refs to resources the Pond stack owns: read from the Pond's state, at the stage that matches.
        CATALOG_DB: yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond", stage: pondStage }),
        LAKE: yield* Cloudflare.R2.Bucket.ref("Lake", { stack: "pond", stage: pondStage }),
        INGEST_QUEUE: yield* Cloudflare.Queues.Queue.ref("Ingest", { stack: "pond", stage: pondStage }),
      },
    };
  }),
);

export default Alchemy.Stack(stackName, { providers: Cloudflare.providers(), state: Alchemy.localState() }, Effect.gen(function* () {
  yield* ingest;
  return { serviceId: stackName };
}));
