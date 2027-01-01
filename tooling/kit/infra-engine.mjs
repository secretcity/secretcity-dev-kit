// The one place the guarded commands drive Alchemy: in this process, through Alchemist.plan and
// Alchemist.apply, so the plan that was hashed is the plan that runs (docs/design/guarded-apply.md,
// finding 2). It never shells out to `alchemy deploy`.
//
// Every build here passes `updateStateStore: false` and `adopt: false`, and the process runs with
// CI=true (set by infra.mjs before this module loads a stack), so Alchemy refuses to create or
// upgrade the state store (finding 3) and never takes over a resource it did not make. The apply
// needs the token `confirmStoreCurrent` issues just before it.
//
// This file is the only reader of Alchemy's engine plan shapes marked internal (`native`), through
// plan-code.mjs; engine-shape.test.mjs pins them to the catalog version.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as Alchemist from "alchemy/Alchemist";
import * as State from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { isPreviewStage, OWNER_MARKER_PATTERN } from "./preview-stage.mjs";
import { assertStoreChecked } from "./state-store.mjs";

/**
 * `{ entrypoint, stateStore, env }`: the stack file (default `alchemy.run.ts`, relative to the
 * current directory), the `service.yaml` store setting and the environment the token is checked against.
 */
export function makeEngine({ entrypoint = "alchemy.run.ts", stateStore, env = process.env } = {}) {
  const build = { adopt: false, updateStateStore: false };
  const services = () => Alchemist.layer();

  /** Runs an effect that needs a scope the caller closes later. */
  async function inScope(make) {
    const scope = await Effect.runPromise(Scope.make());
    try {
      const value = await Effect.runPromise(
        make.pipe(Effect.provideService(Scope.Scope, scope), Effect.provide(services())),
      );
      return { value, scope };
    } catch (error) {
      await Effect.runPromise(Scope.close(scope, Exit.void));
      throw error;
    }
  }
  const closer = (scope) => async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  };

  return {
    /** Plans a deploy, or inspects a Preview teardown. The handle keeps the build (and any store lease) open until `close()`. */
    async plan({ stage, previewTeardown = false }) {
      if (
        previewTeardown &&
        (!isPreviewStage(stage) ||
          env.CI !== "true" ||
          !OWNER_MARKER_PATTERN.test(env.KIT_PREVIEW_OWNER ?? "") ||
          env.KIT_PREVIEW_OWNER.split(/[#!]/)[1] !== stage.slice(3))
      ) {
        throw new Error("A removal plan needs the matching Preview stage and owner.");
      }
      const { value, scope } = await inScope(
        Effect.gen(function* () {
          const stack = yield* Alchemist.importStack(entrypoint);
          return yield* Alchemist.plan({
            stack,
            stage,
            operation: previewTeardown ? "destroy" : "deploy",
            ...build,
          });
        }),
      );
      // What the stack file read from service.yaml when it loaded (the module is cached, so this is
      // the same load): the guarded commands compare it with what they checked.
      const loaded = await import(pathToFileURL(resolve(entrypoint)).href).catch(() => ({}));
      return { stackPlan: value, stage, stackSettings: loaded.stackSettings, close: closer(scope) };
    },

    /** Applies the very plan object of `handle`. Needs a `storeChecked` token from confirmStoreCurrent. */
    async apply(handle, { signal, storeChecked }) {
      if (handle.stackPlan?.native?.destroy) throw new Error("Removal plans are read-only here.");
      assertStoreChecked(storeChecked, { env, stateStore, stage: handle.stage });
      await Effect.runPromise(Alchemist.apply(handle.stackPlan).pipe(Effect.provide(services())), {
        signal,
      });
    },

    /** The stage's persisted rows, encoded as Alchemy writes them (so they can be restored), and its output. */
    async readState(handle) {
      const { name, stage } = handle.stackPlan.stack;
      return Effect.runPromise(
        Effect.gen(function* () {
          const state = yield* Effect.flatten(State.State);
          const fqns = yield* state.list({ stack: name, stage });
          const rows = [];
          for (const fqn of fqns) {
            const row = yield* state.get({ stack: name, stage, fqn });
            if (row !== undefined) rows.push(State.encodeState(row));
          }
          const output = yield* state.getOutput({ stack: name, stage });
          return { rows, output: output === undefined ? null : State.encodeState(output) };
        }).pipe(Effect.provide(handle.stackPlan.context)),
      );
    },

    /** Alchemy's own drift scan: the cloud against the stack's record. Read-only; a repair is never run. */
    async scanDrift({ stage }) {
      const { value, scope } = await inScope(
        Effect.gen(function* () {
          const stack = yield* Alchemist.importStack(entrypoint);
          return yield* Alchemist.Drift.scan({ stack, stage, ...build });
        }),
      );
      try {
        return {
          resources: value.resources.map((resource) => ({
            fqn: resource.fqn,
            status: resource.status,
            reason: resource.reason,
          })),
        };
      } finally {
        await closer(scope)();
      }
    },

    /** The rows of a stage without a plan, for `vp run state:export`. */
    async readStandalone({ stage }) {
      const { value, scope } = await inScope(
        Effect.gen(function* () {
          const state = yield* Alchemist.State.store({ type: "configured", stage, entrypoint });
          const stackName = (yield* Alchemist.importStack(entrypoint)).stackName;
          const fqns = yield* state.list({ stack: stackName, stage });
          const rows = [];
          for (const fqn of fqns) {
            const row = yield* state.get({ stack: stackName, stage, fqn });
            if (row !== undefined) rows.push(State.encodeState(row));
          }
          const output = yield* state.getOutput({ stack: stackName, stage });
          return { rows, output: output === undefined ? null : State.encodeState(output) };
        }),
      );
      await closer(scope)();
      return value;
    },
  };
}
