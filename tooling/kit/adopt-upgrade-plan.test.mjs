// The standard 1.x upgrade, planned on alchemy beta.85's real Plan.make with a seeded kit 1.2 production
// state (upgrade-plan-harness.mjs): UsersProduction and UsersPreview are in state, so is SignIn with a
// stable aud, and the 1.x Worker exists in the account with no Alchemy tags (a fake provider reports it
// `Unowned`). The program has the stack's real shape: Cloudflare.Website.Vite("Web", ...) binding DB and
// ACCESS_AUD, adopt(true) on the Worker, adopt(false) on everything inside, an empty infra/app.ts.
// No account, no network.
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
import { adoptionHeadline, adoptionNote, adoptionProblem } from "./infra-adopt.mjs";
import { planDocument } from "./plan-code.mjs";
import { calls, providers, state12 } from "./upgrade-plan-harness.mjs";

const ID = "app";
const AUD = "a".repeat(64);
const SIGN_IN = {
  type: "self_hosted",
  name: ID,
  destinations: [{ type: "public", uri: "app.probe.workers.dev" }],
};

const workerProvider = Provider.succeed(Worker, {
  // The 1.x Worker: uploaded by cf deploy, so no Alchemy tags.
  read: ({ olds }) => Effect.succeed(olds?.name === ID ? Unowned({ name: ID }) : undefined),
  observe: ({ news }) => Effect.succeed(news?.name === ID ? Unowned({ name: ID }) : undefined),
  diff: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ name: news.name }),
  delete: () => Effect.void,
});
const applicationProvider = Provider.succeed(Application, {
  read: () => Effect.succeed({ applicationId: "app-1", aud: AUD, accountId: "acc", name: ID }),
  diff: () => Effect.succeed(undefined),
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
    props: SIGN_IN,
    attr: { applicationId: "app-1", aud: AUD, accountId: "acc", name: ID },
    providerMode: "live",
  };
  return state;
};

/** The stack's program for production, with an empty infra/app.ts. */
const stack = ({ yieldDatabase }) =>
  Cloudflare.Website.Vite(
    "Web",
    Effect.gen(function* () {
      const application = yield* Application("SignIn", SIGN_IN).pipe(adopt(false));
      const declared = Cloudflare.D1.Database("UsersProduction", {
        name: "app-users-production",
        migrations: "./migrations",
      }).pipe(RemovalPolicy.retain(true), adopt(false));
      // The stack today puts the un-yielded effect into env (`DB: users`); the variant yields it first.
      const users = yieldDatabase ? yield* declared : declared;
      yield* Cloudflare.D1.Database("UsersPreview", {
        name: "app-users-preview",
        migrations: "./migrations",
      }).pipe(RemovalPolicy.retain(), adopt(false));
      yield* Effect.void.pipe(adopt(false)); // appInfra: empty
      return {
        name: ID,
        rootDir: ".",
        main: "worker/index.ts",
        env: { DB: users, ACCESS_AUD: application.aud },
      };
    }).pipe(adopt(false)),
  ).pipe(adopt(true), Effect.asVoid);

async function planUpgrade(options) {
  calls.delete.length = 0;
  const spec = {
    name: ID,
    stage: "prod",
    resources: {},
    bindings: {},
    actions: {},
    output: undefined,
  };
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* stack(options).pipe(Effect.provideService(Stack, spec));
      return yield* Plan.make(spec);
    }).pipe(
      Effect.provideService(AdoptPolicy, false), // the kit engine's build default
      Effect.provide(
        Layer.mergeAll(providers, workerProvider, applicationProvider, inMemoryState(seed())),
      ),
      Effect.scoped,
    ),
  );
}

const rowsOf = (native) => {
  const document = planDocument({ native });
  return {
    document,
    actions: Object.fromEntries(document.resources.map((row) => [row.fqn, row.action])),
  };
};

describe("the first 2.0 plan of a 1.x app, with alchemy.adoptWorker set", () => {
  // With `DB: users` an un-yielded effect in env, the Worker's props are not resolved at plan time, so
  // beta.85 plans it `create` with a deferred adoption, not `adopted`, and the guard refuses it. The stack
  // therefore yields the database before env (the next test, and alchemy-stack-shape.test.mjs); an app's
  // own un-yielded binding in infra/app.ts still lands here, which is what the two-step text is for.
  test("an un-yielded binding in env: the Worker is planned create with a deferred adoption, and the guard refuses it", async () => {
    const native = await planUpgrade({ yieldDatabase: false });
    const { document, actions } = rowsOf(native);
    expect(actions).toEqual({
      Web: "create",
      SignIn: "noop",
      UsersProduction: "noop",
      UsersPreview: "noop",
    });
    expect(document.resources.find((row) => row.fqn === "Web").deferredAdoption).toBe(true);
    expect(adoptionProblem({ document, stack: ID, adoptWorker: ID })).toMatch(
      /may adopt something it must not/,
    );
  });

  test("the stack's shape (the database yielded before env): the Worker is `adopted`, the guard passes, nothing is replaced or deleted", async () => {
    const native = await planUpgrade({ yieldDatabase: true });
    const { document, actions } = rowsOf(native);
    expect(actions).toEqual({
      Web: "adopted",
      SignIn: "noop",
      UsersProduction: "noop",
      UsersPreview: "noop",
    });
    expect(document.resources.some((row) => row.deferredAdoption === true)).toBe(false);
    expect(adoptionProblem({ document, stack: ID, adoptWorker: ID })).toBe("");
    expect(adoptionHeadline(document)).toHaveLength(1);
    expect(adoptionHeadline(document)[0]).toMatch(/^ADOPTS Worker app: /);
    expect(adoptionNote({ document, adoptWorker: ID })).toBe("");
    expect(Object.keys(native.deletions ?? {})).toEqual([]);
    expect(calls.delete).toEqual([]);
  });
});
