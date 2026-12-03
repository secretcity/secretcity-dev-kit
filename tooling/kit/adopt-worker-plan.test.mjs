// The adoption choice as alchemy beta.85 really applies it: its own Plan.make, in-process, with a
// fake provider that reports an existing resource as not owned (what a 1.x Worker reads as). No
// account, no network. It pins the three facts the guarded path rests on:
//   - the build's `adopt: false` default (an ambient AdoptPolicy of false) refuses an unowned resource,
//   - `adopt(effect)` on one resource takes that resource over and the plan row is `adopted`,
//   - a sibling that is not wrapped, or is wrapped in adopt(false), is still refused.
import { describe, expect, test } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Stack } from "alchemy/Stack";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Unowned, adopt, AdoptPolicy } from "alchemy/AdoptPolicy";
import { inMemoryState } from "alchemy/State";
import { Database } from "@alchemy.run/cloudflare/D1";

const provider = Provider.succeed(Database, {
  stables: ["databaseId", "accountId"],
  diff: () => Effect.succeed(undefined),
  // Both exist in the account with no Alchemy marker.
  read: ({ olds }) =>
    Effect.succeed(
      Unowned({
        databaseId: `id-${olds?.name}`,
        databaseName: olds?.name,
        accountId: "acc",
        migrationsHashes: {},
      }),
    ),
  reconcile: ({ news }) =>
    Effect.succeed({ databaseId: `id-${news.name}`, databaseName: news.name, accountId: "acc" }),
  delete: () => Effect.void,
});

const db = (id) => Database(id, { name: id, migrations: "./migrations" });

async function planOf(program) {
  const spec = {
    name: "app",
    stage: "prod",
    resources: {},
    bindings: {},
    actions: {},
    output: undefined,
  };
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* program.pipe(Effect.provideService(Stack, spec));
      return yield* Plan.make(spec);
    }).pipe(
      // What the kit's engine provides: adopt false for everything.
      Effect.provideService(AdoptPolicy, false),
      Effect.provide(Layer.mergeAll(provider, inMemoryState({}))),
      Effect.scoped,
    ),
  );
  return Object.fromEntries(
    Object.entries(result.resources ?? {}).map(([fqn, n]) => [fqn, n.action]),
  );
}

describe("adopt on one resource, under the build's adopt false", () => {
  test("without it the unowned resource is refused", async () => {
    await expect(planOf(db("Web").pipe(Effect.asVoid))).rejects.toThrow(
      /not owned|OwnedBySomeoneElse/,
    );
  });
  test("adopt(true) takes that resource over, and the row says adopted", async () => {
    const actions = await planOf(db("Web").pipe(adopt(true), Effect.asVoid));
    expect(actions.Web).toBe("adopted");
  });
  test("adopt given an effect (the stack's form) works the same", async () => {
    const actions = await planOf(db("Web").pipe(adopt(Effect.succeed(true)), Effect.asVoid));
    expect(actions.Web).toBe("adopted");
  });
  test("an adopt(false) value (a Preview, or no field) is refused like no wrapper", async () => {
    await expect(
      planOf(db("Web").pipe(adopt(Effect.succeed(false)), Effect.asVoid)),
    ).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
  });
  test("a sibling that is not wrapped is still refused", async () => {
    const program = Effect.gen(function* () {
      yield* db("Web").pipe(adopt(true));
      yield* db("Other");
    });
    await expect(planOf(program)).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
  });
  test("a sibling pinned with adopt(false) inside the wrapped effect is still refused", async () => {
    const program = Effect.gen(function* () {
      yield* db("Other").pipe(adopt(false));
    }).pipe(adopt(true));
    await expect(planOf(program)).rejects.toThrow(/not owned|OwnedBySomeoneElse/);
  });
  test("without the pin, a sibling registered inside the wrapped effect inherits the adoption", async () => {
    const program = Effect.gen(function* () {
      yield* db("Other");
    }).pipe(adopt(true));
    expect((await planOf(program)).Other).toBe("adopted");
  });
});
