// Review 9 round 13 probes: alchemy beta.85's own Plan.make and Apply.apply, run in-process
// against an in-memory state seeded as a kit 1.2.0 production state, with a fake D1 provider that
// models the real one (same name: no diff; read finds a database by name: silent adopt). No account.
import * as Effect from "effect/Effect";
import { describe, expect, test } from "vite-plus/test";
import { calls, db, plan, RemovalPolicy, state12 } from "./review-9-r13-plan-harness.mjs";

const r13Production = Effect.gen(function* () {
  yield* db("UsersProduction", "app-users-production").pipe(RemovalPolicy.retain(true));
  yield* db("UsersPreview", "app-users-preview").pipe(RemovalPolicy.retain());
});

describe("a 1.2.0 production state under the round 13 stack", () => {
  test("control: the pre-fix id `Users` adopts the database and deletes UsersProduction", async () => {
    const { actions } = await plan(
      Effect.gen(function* () {
        yield* db("Users", "app-users-production");
      }),
      state12(),
    );
    expect(actions).toEqual({
      Users: "adopted",
      UsersProduction: "delete",
      UsersPreview: "delete",
    });
  });

  test("the first 2.0 plan is a noop for both databases, with retain", async () => {
    const { actions, policies } = await plan(r13Production, state12());
    expect(actions).toEqual({ UsersProduction: "noop", UsersPreview: "noop" });
    expect(policies).toEqual({ UsersProduction: "retain", UsersPreview: "retain" });
  });

  test("the first 2.0 apply writes retain onto the 1.x rows and deletes nothing", async () => {
    const seed = state12();
    calls.delete.length = 0;
    await plan(r13Production, seed, "prod", true);
    const rows = seed.app.prod;
    expect(rows.UsersProduction.removalPolicy).toBe("retain");
    expect(rows.UsersPreview.removalPolicy).toBe("retain");
    expect(rows.UsersProduction.attr.databaseId).toBe("uuid-prod");
    expect(calls.delete).toEqual([]);
  });

  test("after that apply, dropping UsersPreview orphans it and never calls delete", async () => {
    const seed = state12();
    await plan(r13Production, seed, "prod", true);
    calls.delete.length = 0;
    const { actions } = await plan(
      Effect.gen(function* () {
        yield* db("UsersProduction", "app-users-production").pipe(RemovalPolicy.retain(true));
      }),
      seed,
      "prod",
      true,
    );
    expect(actions.UsersPreview).toBe("orphaned");
    expect(calls.delete).toEqual([]);
    expect(seed.app.prod.UsersPreview).toBeUndefined();
  });

  test("ordering: dropping UsersPreview before one retained apply still deletes it", async () => {
    const { actions } = await plan(
      Effect.gen(function* () {
        yield* db("UsersProduction", "app-users-production").pipe(RemovalPolicy.retain(true));
      }),
      state12(),
    );
    expect(actions.UsersPreview).toBe("delete");
  });

  test("a Preview stage's database is destroyable, and destroyed with its stage", async () => {
    const seed = {};
    const preview = Effect.gen(function* () {
      yield* db("Users", "app-pr-1-users").pipe(RemovalPolicy.retain(false));
    });
    const first = await plan(preview, seed, "pr-1", true);
    expect(first.policies.Users).toBe("destroy");
    calls.delete.length = 0;
    const gone = await plan(Effect.void, seed, "pr-1", true);
    expect(gone.actions.Users).toBe("delete");
    expect(calls.delete.length).toBe(1);
  });
});
