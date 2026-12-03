// Review 9 round 13: run alchemy beta.85's real Plan.make in-process against an in-memory state
// seeded with a kit 1.2.0 production state, and a fake D1 provider that models the real one's
// diff (same name: no diff; name change: replace) and read (finds a database by name: silent adopt).
// No account, no network.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Stack } from "alchemy/Stack";
import * as Plan from "alchemy/Plan";
import * as Apply from "alchemy/Apply";
import { Stage } from "alchemy/Stage";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Provider from "alchemy/Provider";
import { inMemoryState } from "alchemy/State";
import { Database } from "@alchemy.run/cloudflare/D1";
import { Bucket } from "@alchemy.run/cloudflare/R2";

const STACK = "app";
const STAGE = "prod";
const ACCOUNT = "acc";
export const calls = { delete: [], read: [] };

const physical = new Map([
  ["app-users-production", "uuid-prod"],
  ["app-users-preview", "uuid-preview"],
]);

const d1Provider = Provider.succeed(Database, {
  stables: ["databaseId", "accountId"],
  diff: ({ olds = {}, news = {}, output }) =>
    Effect.sync(() => {
      const oldName = output?.databaseName ?? olds.name;
      if (news.name !== undefined && news.name !== oldName) return { action: "replace" };
      return undefined;
    }),
  read: ({ olds, output }) =>
    Effect.sync(() => {
      const name = output?.databaseName ?? olds?.name;
      calls.read.push(name);
      const id = physical.get(name);
      return id === undefined
        ? undefined
        : { databaseId: id, databaseName: name, accountId: ACCOUNT, migrationsHashes: {} };
    }),
  reconcile: ({ news }) =>
    Effect.sync(() => ({
      databaseId: physical.get(news.name) ?? "new",
      databaseName: news.name,
      accountId: ACCOUNT,
    })),
  delete: ({ output }) => Effect.sync(() => void calls.delete.push(output.databaseId)),
});
const r2Provider = Provider.succeed(Bucket, {
  diff: () => Effect.succeed(undefined),
  read: () => Effect.succeed(undefined),
  reconcile: ({ news }) => Effect.succeed({ bucketName: news.name }),
  delete: () => Effect.void,
});

const row = (logicalId, type, props, attr, extra = {}) => ({
  kind: "resource",
  resourceType: type,
  namespace: undefined,
  fqn: logicalId,
  logicalId,
  instanceId: `i-${logicalId}`,
  providerVersion: 0,
  status: "created",
  downstream: [],
  bindings: [],
  props,
  attr,
  providerMode: "live",
  ...extra,
});

/** A kit 1.2.0 production state (alchemy beta.85 writes removalPolicy "destroy" by default). */
export function state12(extra = {}) {
  return {
    [STACK]: {
      [STAGE]: {
        UsersProduction: row(
          "UsersProduction",
          "Cloudflare.D1Database",
          { name: "app-users-production", migrations: "./migrations" },
          { databaseId: "uuid-prod", databaseName: "app-users-production", accountId: ACCOUNT },
          extra.UsersProduction,
        ),
        UsersPreview: row(
          "UsersPreview",
          "Cloudflare.D1Database",
          { name: "app-users-preview", migrations: "./migrations" },
          { databaseId: "uuid-preview", databaseName: "app-users-preview", accountId: ACCOUNT },
          extra.UsersPreview,
        ),
      },
    },
  };
}

/** Plans (or with apply: true, plans and applies) `program` (which declares resources) against `seed`; returns { fqn: action }. */
export async function plan(program, seed, stage = STAGE, apply = false) {
  const spec = { name: STACK, stage, resources: {}, bindings: {}, actions: {}, output: undefined };
  const layer = Layer.mergeAll(d1Provider, r2Provider, inMemoryState(seed));
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* program.pipe(Effect.provideService(Stack, spec));
      const p = yield* Plan.make(spec);
      if (apply)
        yield* Apply.apply(p).pipe(
          Effect.provideService(Stack, spec),
          Effect.provideService(Stage, stage),
        );
      return p;
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
  const actions = {};
  for (const [fqn, node] of Object.entries(result.resources ?? {})) actions[fqn] = node.action;
  for (const [fqn, node] of Object.entries(result.deletions ?? {})) actions[fqn] = node.action;
  const policies = {};
  for (const [fqn, node] of Object.entries(result.resources ?? {}))
    policies[fqn] = node.resource?.RemovalPolicy;
  return { actions, policies, raw: result };
}

export const db = (id, name) => Database(id, { name, migrations: "./migrations" });
export { RemovalPolicy };
export const providers = Layer.mergeAll(d1Provider, r2Provider);
