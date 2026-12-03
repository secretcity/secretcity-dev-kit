// Review 12, round 18 probes (reviewer). adopt-upgrade-plan.test.mjs seeds SignIn with the props the stack
// declares, so SignIn plans `noop`, and its fake Access provider has no `stables`. A real 1.x app's SignIn
// row holds 1.2's props (worker and preview_worker destinations), so the first 2.0 plan UPDATES it, and the
// Worker's ACCESS_AUD then resolves only through the provider's stables (the real list:
// applicationId, aud, type, accountId). These probes plan that real case on beta.85's Plan.make.
import { describe, expect, test } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Stack } from "alchemy/Stack";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Unowned, adopt, AdoptPolicy } from "alchemy/AdoptPolicy";
import { inMemoryState } from "alchemy/State";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Application } from "@alchemy.run/cloudflare/Access";
import { Worker } from "@alchemy.run/cloudflare/Workers";
import { adoptionProblem } from "./infra-adopt.mjs";
import { planDocument } from "./plan-code.mjs";
import { providers, state12 } from "./upgrade-plan-harness.mjs";

const ID = "app";
const AUD = "a".repeat(64);
const SIGN_IN_2 = {
  type: "self_hosted",
  name: ID,
  destinations: [{ type: "public", uri: "app.probe.workers.dev" }],
  sessionDuration: "24h",
};
// What kit 1.2.0 wrote to the SignIn row (tooling/kit/fixtures/kit-1.2.0-alchemy.run.ts.txt:162-187).
const SIGN_IN_1 = {
  type: "self_hosted",
  name: ID,
  destinations: [
    { type: "worker", workerId: "w-1" },
    { type: "preview_worker", workerId: "w-1" },
  ],
  sessionDuration: "24h",
};

const workerProvider = Provider.succeed(Worker, {
  read: ({ olds }) => Effect.succeed(olds?.name === ID ? Unowned({ name: ID }) : undefined),
  observe: ({ news }) => Effect.succeed(news?.name === ID ? Unowned({ name: ID }) : undefined),
  diff: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ name: news.name }),
  delete: () => Effect.void,
});
const application = (stables) =>
  Provider.succeed(Application, {
    ...(stables ? { stables: ["applicationId", "aud", "type", "accountId"] } : {}),
    // The real diff: same type and no declared applicationId, so no answer; the engine compares props.
    diff: () => Effect.succeed(undefined),
    read: () => Effect.succeed({ applicationId: "app-1", aud: AUD, accountId: "acc", name: ID }),
    reconcile: ({ news }) =>
      Effect.succeed({ applicationId: "app-1", aud: AUD, accountId: "acc", name: news.name }),
    delete: () => Effect.void,
  });

const seed = () => {
  const state = state12();
  state.app.prod.SignIn = {
    kind: "resource",
    resourceType: "Cloudflare.Access.Application",
    namespace: undefined,
    fqn: "SignIn",
    logicalId: "SignIn",
    instanceId: "i-SignIn",
    providerVersion: 0,
    status: "created",
    downstream: [],
    bindings: [],
    props: SIGN_IN_1,
    attr: { applicationId: "app-1", aud: AUD, accountId: "acc", name: ID },
    providerMode: "live",
  };
  return state;
};

const stack = Cloudflare.Website.Vite(
  "Web",
  Effect.gen(function* () {
    const app = yield* Application("SignIn", SIGN_IN_2).pipe(adopt(false));
    const users = yield* Cloudflare.D1.Database("UsersProduction", {
      name: "app-users-production",
      migrations: "./migrations",
    }).pipe(RemovalPolicy.retain(true), adopt(false));
    yield* Cloudflare.D1.Database("UsersPreview", {
      name: "app-users-preview",
      migrations: "./migrations",
    }).pipe(RemovalPolicy.retain(), adopt(false));
    yield* Effect.void.pipe(adopt(false));
    return {
      name: ID,
      rootDir: ".",
      main: "worker/index.ts",
      env: { DB: users, ACCESS_AUD: app.aud, APP_ENV: "production" },
    };
  }).pipe(adopt(false)),
).pipe(adopt(true), Effect.asVoid);

async function plan(stables) {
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
      yield* stack.pipe(Effect.provideService(Stack, spec));
      return yield* Plan.make(spec);
    }).pipe(
      Effect.provideService(AdoptPolicy, false),
      Effect.provide(
        Layer.mergeAll(providers, workerProvider, application(stables), inMemoryState(seed())),
      ),
      Effect.scoped,
    ),
  );
  const document = planDocument({ native });
  return {
    actions: Object.fromEntries(document.resources.map((row) => [row.fqn, row.action])),
    problem: adoptionProblem({ document, stack: ID, adoptWorker: ID }),
    deletions: Object.keys(native.deletions ?? {}),
  };
}

describe("round 18: the real 1.x upgrade, where SignIn changes", () => {
  test("U1 with the real provider's stables, SignIn updates and the Worker is still `adopted`; the guard passes", async () => {
    const r = await plan(true);
    expect(r.actions.SignIn).toBe("update");
    expect(r.actions.Web).toBe("adopted");
    expect(r.problem).toBe("");
    expect(r.deletions.filter((f) => f !== "StateExports")).toEqual([]);
  });
  test("U2 control: without stables the Worker would wait on SignIn (deferred) and the guard refuses", async () => {
    const r = await plan(false);
    expect(r.actions.SignIn).toBe("update");
    expect(r.actions.Web).toBe("create");
    expect(r.problem).toMatch(/may adopt something it must not/);
  });
});
