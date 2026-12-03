// Fixture stack of a headless service. Its catalog, lake and queue belong to another stack (the
// Pond), so they are bound by hand and listed in service.yaml `alchemy.external`; the Worker itself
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
        CATALOG_DB: {
          type: "d1",
          name: preview ? "pond-catalog-preview" : "pond-catalog",
          id: preview
            ? "5f1b9c1e-0000-4000-8000-0000000000b1"
            : "5f1b9c1e-0000-4000-8000-0000000000a1",
        },
        LAKE: { type: "r2", name: preview ? "pond-lake-preview" : "pond-lake" },
        INGEST_QUEUE: { type: "queue", name: preview ? "pond-ingest-preview" : "pond-ingest" },
      },
    };
  }),
);

export default Alchemy.Stack(stackName, { providers: Cloudflare.providers(), state: Alchemy.localState() }, Effect.gen(function* () {
  yield* ingest;
  return { serviceId: stackName };
}));
