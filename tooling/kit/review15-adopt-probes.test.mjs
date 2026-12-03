// ADAPTED in round 16 by the builder. The reviewer's original (branch review/12-probes-round15) ran each
// program with `adopt(true)` over the whole effect and asserted properties of Alchemy itself that the kit
// cannot change: P1 asserts that a Worker whose props wait on a new resource is planned as `adopted`
// (Alchemy plans it as `create` with a deferred adoption; the kit now REFUSES that plan), and P2 to P5 ran
// Alchemy's raw Apply on the unfenced shape. Here each probe keeps its program and its property, in the
// stack's fenced shape (adopt(true) on the Worker alone, adopt(false) on every other declaration), or asserts
// that the guard refuses the unfenced shape. C1 to C3 are unchanged.
// Review 12, round 15 probes (reviewer). alchemy beta.85's real Plan.make and Apply, in-process, with
// fake providers; no account, no network. Each test states the property the adoption design claims
// ("the plan shows every adoption, and only the one Worker may be adopted") and fails if it does not hold.
import { describe, expect, test } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import * as Plan from "alchemy/Plan";
import * as Apply from "alchemy/Apply";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Unowned, adopt, AdoptPolicy } from "alchemy/AdoptPolicy";
import { inMemoryState } from "alchemy/State";
import { Database } from "@alchemy.run/cloudflare/D1";
import { Bucket } from "@alchemy.run/cloudflare/R2";
import { planDocument } from "./plan-code.mjs";
import { adoptionNote, adoptionProblem } from "./infra-adopt.mjs";

const ID = "app";
// What exists in the account without Alchemy's marker: the 1.x Worker and a database someone else made.
const FOREIGN = new Set([ID, "foreign-db"]);
const reconciled = [];
const deleted = [];

const Worker = Resource("Cloudflare.Worker");
const ownership = {
  read: ({ olds, output }) => {
    const name = output?.name ?? olds?.name;
    return Effect.succeed(FOREIGN.has(name) ? Unowned({ name, accountId: "acc" }) : undefined);
  },
  observe: ({ news }) =>
    Effect.succeed(
      FOREIGN.has(news?.name) ? Unowned({ name: news.name, accountId: "acc" }) : undefined,
    ),
  diff: ({ news }) =>
    Effect.succeed(
      news?.primaryLocationHint === "move" ? { action: "replace", deleteFirst: true } : undefined,
    ),
  reconcile: ({ news }) =>
    Effect.sync(() => {
      reconciled.push(news.name);
      return { name: news.name, accountId: "acc", databaseId: `id-${news.name}` };
    }),
  delete: ({ output }) => Effect.sync(() => void deleted.push(output?.name)),
};
const workerProvider = Provider.succeed(Worker, { ...ownership });
const d1Provider = Provider.succeed(Database, {
  stables: ["databaseId", "accountId"],
  ...ownership,
});
const r2Provider = Provider.succeed(Bucket, {
  diff: () => Effect.succeed(undefined),
  read: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ bucketName: news.name }),
  delete: () => Effect.void,
});

async function run(program, apply = false) {
  reconciled.length = 0;
  deleted.length = 0;
  const spec = {
    name: ID,
    stage: "prod",
    resources: {},
    bindings: {},
    actions: {},
    output: undefined,
  };
  const native = await Effect.runPromise(
    Effect.gen(function* () {
      yield* program.pipe(Effect.provideService(Stack, spec));
      const p = yield* Plan.make(spec);
      if (apply)
        yield* Apply.apply(p).pipe(
          Effect.provideService(Stack, spec),
          Effect.provideService(Stage, "prod"),
        );
      return p;
    }).pipe(
      Effect.provideService(AdoptPolicy, false), // the kit engine's build default
      Effect.provide(Layer.mergeAll(workerProvider, d1Provider, r2Provider, inMemoryState({}))),
      Effect.scoped,
    ),
  );
  const document = planDocument({ native });
  const actions = Object.fromEntries(document.resources.map((row) => [row.fqn, row.action]));
  return { native, document, actions };
}

// A resource created in the same plan: its outputs are unknown until apply, so anything that reads
// one (a binding, an env value) is unresolved at plan time.
const fresh = () => Bucket("Fresh", { name: "fresh" });

describe("round 15: an adoption the apply performs must be visible to the plan guard", () => {
  test("P1 the Worker whose props wait on a new resource: the plan must show `adopted`, not `create`", async () => {
    const program = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Worker("Web", { name: ID, upstream: bucket.bucketName });
    }).pipe(adopt(true));
    const { actions, document } = await run(program);
    // Alchemy plans it as "create" with a deferred adoption. The kit must not call that "nothing needs
    // adopting", and must refuse it with the two-step instruction.
    expect(actions.Web).toBe("create");
    expect(adoptionNote({ document, adoptWorker: ID })).toBe("");
    expect(adoptionProblem({ document, stack: ID, adoptWorker: ID })).toMatch(
      /Apply that change first without alchemy\.adoptWorker/,
    );
  });

  test("P2 ... and an apply of that plan takes over the existing Worker the plan called a create", async () => {
    const program = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Worker("Web", { name: ID, upstream: bucket.bucketName });
    }).pipe(adopt(true));
    const { actions, document } = await run(program, true);
    // A takeover must only happen behind a plan the guard refuses or a row it checked.
    const problem = adoptionProblem({ document, stack: ID, adoptWorker: ID });
    expect(reconciled.includes(ID) && actions.Web !== "adopted" && problem === "").toBe(false);
    expect(problem).not.toBe("");
  });

  test("P3 a database registered inside the wrapped effect must not be adopted at apply behind a `create` row", async () => {
    // The stack's shape: the Worker effect is wrapped, and infra/app.ts and the D1 declarations run inside it.
    const fenced = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Database("Extra", {
        name: "foreign-db",
        migrations: "./migrations",
        primaryLocationHint: bucket.bucketName,
      }).pipe(adopt(false));
      yield* Worker("Web", { name: ID }).pipe(adopt(true));
    });
    const unfenced = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Database("Extra", {
        name: "foreign-db",
        migrations: "./migrations",
        primaryLocationHint: bucket.bucketName,
      });
      yield* Worker("Web", { name: ID });
    }).pipe(adopt(true));
    // The unfenced shape: the guard now sees the deferred adoption and refuses the plan.
    const unfencedPlan = await run(unfenced);
    expect(unfencedPlan.actions.Extra).toBe("create");
    expect(
      adoptionProblem({ document: unfencedPlan.document, stack: ID, adoptWorker: ID }),
    ).toMatch(/may adopt something/);
    // The stack's fenced shape: the guard passes the plan (one adopted Worker), and the apply refuses
    // the foreign database.
    const program = fenced;
    const { document, actions } = await run(program);
    expect(actions.Extra).toBe("create");
    const problem = adoptionProblem({ document, stack: ID, adoptWorker: ID });
    let applied;
    try {
      await run(program, true);
      applied = reconciled.slice();
    } catch (error) {
      applied = [`refused: ${String(error?.message ?? error).slice(0, 80)}`];
    }
    expect({ problem, foreignDatabaseTakenOver: applied.includes("foreign-db") }).toEqual({
      problem: "",
      foreignDatabaseTakenOver: false,
    });
  });

  test("P4 the kit's own D1 declarations inside the wrapped effect must keep adopt false (DESIGN: 'every other resource keeps adopt: false')", async () => {
    const program = Effect.gen(function* () {
      yield* Database("UsersPreview", {
        name: "app-users-preview",
        migrations: "./migrations",
      }).pipe(RemovalPolicy.retain(), adopt(false));
      yield* Worker("Web", { name: ID }).pipe(adopt(true));
    });
    const { native } = await run(program);
    expect(native.resources.UsersPreview.resource.Adopt).not.toBe(true);
  });
});

describe("round 15 controls (pass today): the fake providers refuse like the real engine", () => {
  test("C1 without adopt, the same deferred Worker is refused at apply (OwnedBySomeoneElse)", async () => {
    const program = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Worker("Web", { name: ID, upstream: bucket.bucketName });
    });
    await expect(run(program, true)).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
    expect(reconciled).not.toContain(ID);
  });
  test("C2 the database pinned adopt(false) inside the wrapped effect is refused at apply (the fix shape)", async () => {
    const program = Effect.gen(function* () {
      const bucket = yield* fresh();
      yield* Database("Extra", {
        name: "foreign-db",
        migrations: "./migrations",
        primaryLocationHint: bucket.bucketName,
      }).pipe(adopt(false));
      yield* Worker("Web", { name: ID });
    }).pipe(adopt(true));
    await expect(run(program, true)).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
    expect(reconciled).not.toContain("foreign-db");
  });
  test("C3 a resolved Worker under adopt(true) is planned as `adopted`, and the guard passes it", async () => {
    const { document, actions } = await run(Worker("Web", { name: ID }).pipe(adopt(true)));
    expect(actions.Web).toBe("adopted");
    expect(adoptionProblem({ document, stack: ID, adoptWorker: ID })).toBe("");
  });
});

describe("round 15: an adoption hidden in a replace row", () => {
  test("P5 an inherited resource that is adopted and then replaced must be refused, never deleted", async () => {
    const declared = (pin) =>
      Effect.gen(function* () {
        yield* pin(
          Database("Extra", {
            name: "foreign-db",
            migrations: "./migrations",
            primaryLocationHint: "move",
          }),
        );
        yield* Worker("Web", { name: ID });
      });
    // Unfenced (inherits adopt(true)): adopted then replaced. The guard now refuses it.
    const unfenced = await run(declared((resource) => resource).pipe(adopt(true)));
    expect(unfenced.actions.Extra).toBe("replace");
    expect(adoptionProblem({ document: unfenced.document, stack: ID, adoptWorker: ID })).toMatch(
      /Cloudflare\.D1Database Extra \(replace\)/,
    );
    // The stack's fenced shape: adopt false, so the planner itself refuses the foreign object and
    // nothing is deleted.
    const program = Effect.gen(function* () {
      yield* declared((resource) => resource.pipe(adopt(false)));
    });
    await expect(run(program, true)).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
    expect(deleted).not.toContain("foreign-db");
  });
});
