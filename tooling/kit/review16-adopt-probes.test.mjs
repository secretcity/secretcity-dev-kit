// Review 12, round 16 probes (reviewer). The round 15 properties run through the guard on the stack's
// real shape: Cloudflare.Website.Vite("Web", props effect pinned adopt(false)).pipe(adopt(true)), alchemy
// beta.85's real Plan.make, fake providers, no account. Each asserts that the plan is refused or adopts
// only the Worker, never a foreign object.
import { appendFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Stack } from "alchemy/Stack";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Unowned, adopt, AdoptPolicy } from "alchemy/AdoptPolicy";
import { inMemoryState } from "alchemy/State";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Database } from "@alchemy.run/cloudflare/D1";
import { Bucket } from "@alchemy.run/cloudflare/R2";
import { Worker } from "@alchemy.run/cloudflare/Workers";
import { planDocument } from "./plan-code.mjs";
import { adoptionNote, adoptionProblem } from "./infra-adopt.mjs";

const ID = "app";
const FOREIGN = new Set([ID, "foreign-db"]);
const owned = (name, extra = {}) => (FOREIGN.has(name) ? Unowned({ name, ...extra }) : undefined);
const workerProvider = Provider.succeed(Worker, {
  read: ({ olds }) => Effect.succeed(owned(olds?.name)),
  observe: ({ news }) => Effect.succeed(owned(news?.name)),
  diff: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ name: news.name }),
  delete: () => Effect.void,
});
const d1Provider = Provider.succeed(Database, {
  stables: ["databaseId", "accountId"],
  read: ({ olds }) =>
    Effect.succeed(
      owned(olds?.name, { databaseName: olds?.name, databaseId: "x", accountId: "acc" }),
    ),
  observe: ({ news }) => Effect.succeed(owned(news?.name, { databaseName: news?.name })),
  diff: ({ news }) =>
    Effect.succeed(
      news?.primaryLocationHint === "move" ? { action: "replace", deleteFirst: true } : undefined,
    ),
  reconcile: ({ news }) =>
    Effect.succeed({ databaseName: news.name, databaseId: "x", accountId: "acc" }),
  delete: () => Effect.void,
});
const r2Provider = Provider.succeed(Bucket, {
  read: () => Effect.succeed(undefined),
  diff: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ bucketName: news.name }),
  delete: () => Effect.void,
});

/** Plans the stack's shape; returns { refused, problem, note, rows } where refused is the planner's own error. */
async function guarded(inner) {
  const stack = Cloudflare.Website.Vite("Web", inner.pipe(adopt(false))).pipe(
    adopt(true),
    Effect.asVoid,
  );
  const spec = {
    name: ID,
    stage: "prod",
    resources: {},
    bindings: {},
    actions: {},
    output: undefined,
  };
  try {
    const native = await Effect.runPromise(
      Effect.gen(function* () {
        yield* stack.pipe(Effect.provideService(Stack, spec));
        return yield* Plan.make(spec);
      }).pipe(
        Effect.provideService(AdoptPolicy, false),
        Effect.provide(Layer.mergeAll(workerProvider, d1Provider, r2Provider, inMemoryState({}))),
        Effect.scoped,
      ),
    );
    const document = planDocument({ native });
    return {
      refused: "",
      problem: adoptionProblem({ document, stack: ID, adoptWorker: ID }),
      note: adoptionNote({ document, adoptWorker: ID }),
      rows: Object.fromEntries(
        document.resources.map((row) => [
          row.fqn,
          `${row.action}${row.deferredAdoption ? "+deferred" : ""}`,
        ]),
      ),
      adopt: Object.fromEntries(
        Object.entries(native.resources).map(([f, n]) => [f, n.resource.Adopt]),
      ),
    };
  } catch (error) {
    return { refused: String(error?.message ?? error).slice(0, 160) };
  }
}
const props = (env = {}) => ({ name: ID, rootDir: ".", main: "worker/index.ts", env });
const isSafe = (r) => r.refused !== "" || r.problem !== "";

describe("round 16: the round 15 properties through the guard on the real stack shape", () => {
  test("R1 (P1/P2) a Worker whose env waits on a resource created in the plan: refused, no 'remove the field' note", async () => {
    const r = await guarded(
      Effect.gen(function* () {
        const bucket = yield* Bucket("Fresh", { name: "fresh" });
        return props({ UPSTREAM: bucket.bucketName });
      }),
    );
    if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `R1 ${JSON.stringify(r)}\n`);
    if (r.rows?.Web === "adopted") expect(r.problem).toBe("");
    else expect(isSafe(r)).toBe(true);
    expect(r.note ?? "").toBe("");
  });

  test("R2 (P3) a foreign database inside the props effect, waiting on a new resource: never adopted", async () => {
    const r = await guarded(
      Effect.gen(function* () {
        const bucket = yield* Bucket("Fresh", { name: "fresh" });
        yield* Database("Extra", {
          name: "foreign-db",
          migrations: "./m",
          primaryLocationHint: bucket.bucketName,
        });
        return props();
      }),
    );
    if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `R2 ${JSON.stringify(r)}\n`);
    expect(r.adopt?.Extra === true && r.problem === "").toBe(false);
    expect(r.rows?.Extra === "create+deferred" && r.problem === "").toBe(false);
  });

  test("R3 (P5) a foreign database adopted then replaced: refused by the planner or the guard", async () => {
    const r = await guarded(
      Effect.gen(function* () {
        yield* Database("Extra", {
          name: "foreign-db",
          migrations: "./m",
          primaryLocationHint: "move",
        });
        return props();
      }),
    );
    if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `R3 ${JSON.stringify(r)}\n`);
    expect(isSafe(r)).toBe(true);
  });

  test("R4 an un-yielded resource returned in env (as infra/app.ts may do) is not adopted unseen", async () => {
    const r = await guarded(
      Effect.succeed(props({ LAZY: Database("Lazy", { name: "foreign-db", migrations: "./m" }) })),
    );
    if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `R4 ${JSON.stringify(r)}\n`);
    expect(isSafe(r) || r.adopt?.Lazy !== true).toBe(true);
    // Round 17: the refusal names the stray resource (kept test).
    expect(r.rows?.Lazy).toBe("adopted");
    expect(r.problem).toMatch(/Cloudflare\.D1Database Lazy \(adopted\)|Lazy/);
    expect(r.problem).toMatch(/declared with yield\* before it goes into env/);
    expect(r.note).toBe("");
  });

  test("R5 control: the Worker alone, resolved, is adopted and passes the guard", async () => {
    const r = await guarded(Effect.succeed(props()));
    if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `R5 ${JSON.stringify(r)}\n`);
    expect(r.rows?.Web).toBe("adopted");
    expect(r.problem).toBe("");
  });
});
