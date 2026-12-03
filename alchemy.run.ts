import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { appRolesBinding } from "@secretcity/app-worker/app-roles-binding";
import {
  readAppDomain,
  readSignInEmailDomains,
  readSignInSettings,
} from "@secretcity/app-worker/sign-in-settings";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { parseDocument } from "yaml";
// The mode and stage Alchemy was started with, read as this file starts to load. infra/app.ts is
// not imported here: it is imported inside the Worker's program (below), after this file has read
// the mode, the stage and service.yaml, so app code can run only once those are fixed.
import { resolveAppSecret } from "@secretcity/app-worker/app-secret";
import { KIT_BINDINGS } from "./infra/context.ts";
import { loadedMode, requireUnchangedMode } from "@secretcity/app-worker/stack-mode";
import {
  appEnvironmentFor,
  isPreviewRun,
  isPreviewStage,
  previewSignInFrom,
  resourceNameFor,
  stageKind,
  workerNameFor,
} from "@secretcity/app-worker/stack-stage";

// A path, not a URL: the Worker's type definitions replace the global URL class, which Node's file
// functions then refuse.
const stackFolder = dirname(fileURLToPath(import.meta.url));
const serviceYaml = join(stackFolder, "service.yaml");
// The app's folder: apps/web in the kit; the stack's own folder in an app made from it, which keeps
// its Vite project beside this file.
const appRoot = existsSync(join(stackFolder, "apps/web/vite.config.ts")) ? "apps/web" : ".";
// service.yaml as it was when this file started to load, whole. The state store setting and the
// stack id come from it, and the program refuses to run if the file is different afterwards.
const serviceYamlAtLoad = readFileSync(serviceYaml, "utf8");
const { stackName, stateStore, adoptWorker } = readStackSettings();

/**
 * Reads the stable app stack identity from service.yaml before Alchemy plans resources, and the
 * state store `alchemy.stateStore` selects (docs/state.md). tooling/kit/deploy.mjs reads the same
 * setting, so the store it checks for is the one this stack uses.
 */
function readStackSettings(): {
  stackName: string;
  stateStore: { backend?: string; workerName?: string; domain?: string };
  adoptWorker: string;
} {
  const document = parseDocument(serviceYamlAtLoad, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new Error("Alchemy stack configuration: service.yaml must contain valid YAML.");
  }

  const manifest: unknown = document.toJS();
  if (
    manifest === null ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    !("id" in manifest) ||
    typeof manifest.id !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)
  ) {
    throw new Error("Alchemy stack configuration: service.yaml must contain a valid stable id.");
  }

  const stateStore: { backend?: string; workerName?: string; domain?: string } = {};
  const alchemy = "alchemy" in manifest ? manifest.alchemy : undefined;
  const setting =
    alchemy !== null && typeof alchemy === "object" && "stateStore" in alchemy
      ? alchemy.stateStore
      : undefined;
  if (setting !== undefined && setting !== null) {
    if (typeof setting !== "object" || Array.isArray(setting)) {
      throw new Error("Alchemy stack configuration: alchemy.stateStore must be a mapping.");
    }
    for (const key of ["backend", "workerName", "domain"] as const) {
      const value = key in setting ? (setting as Record<string, unknown>)[key] : undefined;
      if (value === undefined || value === null || value === "") continue;
      if (typeof value !== "string") {
        throw new Error(`Alchemy stack configuration: alchemy.stateStore.${key} must be text.`);
      }
      stateStore[key] = value;
    }
  }

  // `alchemy.adoptWorker`: the one explicit choice that lets the first 2.0 plan of a 1.x app take over
  // its production Worker (docs/state.md). It names the stack id or it is refused, before anything is evaluated.
  // A field that is present must equal the id: an empty value, null or ~ is a mistake, not "off"
  // (the catalog validator agrees). To turn it off, remove the field.
  let adoptWorker = "";
  if (alchemy !== null && typeof alchemy === "object" && "adoptWorker" in alchemy) {
    if (alchemy.adoptWorker !== manifest.id) {
      throw new Error(
        "Alchemy stack configuration: alchemy.adoptWorker must equal the service id (the production Worker's name); to turn it off, remove the field (an empty value is refused).",
      );
    }
    adoptWorker = manifest.id;
  }

  return { stackName: manifest.id, stateStore, adoptWorker };
}

/**
 * True under `alchemy dev` (`vp run dev`), which sets ALCHEMY_DEV for the process that loads this
 * stack. Dev uses Alchemy's local state under `.alchemy/` and local emulation of every resource,
 * so it never reads or creates the account's state store (docs/state.md). Read from the snapshot
 * taken before infra/app.ts ran; the program refuses to run if the environment or the command line
 * has changed since, and `stageKind` refuses dev mode with any stage but `local`. So neither a
 * shell variable nor app code can give a `prod` or `pr-<n>` run local state.
 */
const isLocalDev = loadedMode.isLocalDev;

/**
 * A Preview run uses the preview account's default state store, never the store service.yaml names
 * for production: a `workerName` or `domain` there belongs to the production account, and a pr-<n>
 * stage pointed at it would cross the account boundary (decision record 0003, section 5).
 */
const previewRun = isPreviewRun({ argv: loadedMode.argv, env: process.env });

/**
 * The state store this run uses, as the options it hands to Alchemy: Alchemy's local state, or the
 * Cloudflare store with the service.yaml `workerName` and `domain` (never in a Preview, which takes
 * the default store). `stackSettings.chosenStateStore` reports it so a Preview's plan check can
 * refuse any store but the default (tooling/kit/pr-preview-plan.mjs).
 */
const chosenStateStore: { backend: "local" | "cloudflare"; workerName?: string; domain?: string } =
  isLocalDev || stateStore.backend === "local"
    ? { backend: "local" }
    : {
        backend: "cloudflare",
        ...(previewRun
          ? {}
          : {
              ...(stateStore.workerName ? { workerName: stateStore.workerName } : {}),
              ...(stateStore.domain ? { domain: stateStore.domain } : {}),
            }),
      };

// What this file read from service.yaml, for the guarded commands to compare with what they checked.
// `adoptWorker` is "" or the stack id: the guarded plan and apply refuse any adoption it does not allow.
// `chosenStateStore` is the store this run uses (above), which can differ from `stateStore` in a Preview.
export const stackSettings = { stackName, stateStore, adoptWorker, chosenStateStore };

/**
 * Dies when something changed the mode, the stage, the command line or service.yaml since this
 * file started to load: code that runs while the stack loads (infra/app.ts) must not move a run
 * to another mode, stage or state store.
 */
const requireSameMode = Effect.try({
  try: () => {
    requireUnchangedMode();
    if (readFileSync(serviceYaml, "utf8") !== serviceYamlAtLoad) {
      throw new Error("service.yaml changed after the stack began to load.");
    }
  },
  catch: (error) => new Error(`alchemy.run.ts: ${(error as Error).message}`),
}).pipe(Effect.orDie);

/** `github:<repository id>#<n>` or `gitlab:<project id>!<iid>`: who owns a Preview stage. */
const PREVIEW_OWNER_MARKER =
  /^(?:github:[1-9][0-9]*#[1-9][0-9]{0,8}|gitlab:[1-9][0-9]*![1-9][0-9]{0,8})$/;

const plainEnvironment = (name: string) =>
  Effect.orDie(
    Config.String(name).pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    ),
  );

/**
 * A secret for infra/app.ts (`context.secret("APP_API_KEY")`): a `Redacted` value read from the
 * environment of the person who runs the plan or deploy. The one place the stack treats secrets
 * specially (see resolveAppSecret): `baseline-check` evaluates without the value, a real run with
 * the variable unset stops with a message naming it, and under `alchemy dev` an unset value gets a
 * placeholder. Plain `Config.String(...).withDefault(...)` reads are not touched.
 */
const appSecret = (name: string) =>
  Effect.try({
    try: () =>
      Redacted.make(
        resolveAppSecret(name, {
          isEvaluation: loadedMode.isEvaluation,
          isLocalDev,
          read: (key) => process.env[key],
        }),
      ),
    catch: (error) => new Error(`alchemy.run.ts: ${(error as Error).message}`),
  }).pipe(Effect.orDie);

/**
 * The app's Worker, built from apps/web with Vite and uploaded by Alchemy. Declared once here so
 * the Worker's `Env` type is inferred from it (`Cloudflare.InferEnv`): there is no generated type
 * file. Three kinds of stage:
 *
 * - production (`prod`): the Access application is declared first, from the Worker's hostnames,
 *   and the Worker binds its audience, so the Worker never exists without one (fail closed).
 * - Preview (`pr-<n>`): no Access application (the CI token cannot create one); the sign-in
 *   values come from the environment, and the Worker refuses every request while they are empty.
 * - local (`alchemy dev`): no Access application; the Worker signs in the local identity only
 *   under the Vite dev server (`import.meta.env.DEV`), never when deployed.
 */
export const web = Cloudflare.Website.Vite(
  "Web",
  Effect.gen(function* () {
    yield* requireSameMode;
    const stack = yield* Alchemy.Stack;
    const stage = stack.stage;
    const kind = yield* Effect.try({
      try: () => stageKind(stage, { isLocalDev }),
      catch: (error) => new Error(`alchemy.run.ts: ${(error as Error).message}`),
    }).pipe(Effect.orDie);
    const preview = kind === "preview";
    const production = kind === "production";
    const signIn = readSignInSettings(serviceYaml);
    const appDomain = readAppDomain(serviceYaml);
    const workerName = workerNameFor(kind, stackName, stage);
    if (adoptWorker !== "" && !production) {
      process.stderr.write(
        "note: service.yaml alchemy.adoptWorker applies to the production stage only; ignored here.\n",
      );
    }
    // Every physical resource name carries the stage outside production, so a Preview's destroy
    // can only touch resources named for it (docs/state.md).
    const resourceName = (base: string) => resourceNameFor(kind, stackName, stage, base);

    let accessAudience = "";
    let accessTeamDomain = "";
    let agentClientId = "";
    if (production) {
      // The Access application comes first and is created from the Worker's hostnames, which are
      // known before the Worker exists: its custom domain (service.yaml) and its workers.dev name.
      // The Worker then binds the application's audience. No hostname can be reached without
      // Access in front of it (the Worker's version preview URLs are off below).
      const people = [...signIn.roles.adminEmails, ...signIn.roles.memberEmails];
      const emailDomains = readSignInEmailDomains(serviceYaml);
      const subdomain = yield* plainEnvironment("CLOUDFLARE_WORKERS_SUBDOMAIN");
      const loginMethodId = yield* plainEnvironment("KIT_LOGIN_METHOD_ID");
      if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain)) {
        return yield* Effect.die(
          new Error(
            "alchemy.run.ts: the account's workers.dev name is unknown; run it through `vp run infra:plan` or `vp run infra:apply <code>`, which read it.",
          ),
        );
      }
      if (people.length === 0) {
        return yield* Effect.die(
          new Error("alchemy.run.ts: service.yaml access lists nobody; add your address first."),
        );
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(loginMethodId)) {
        return yield* Effect.die(
          new Error(
            "alchemy.run.ts: the account has no login method for the app yet (One-time PIN, or the one service.yaml access.loginMethod names); `vp run infra:plan` says why.",
          ),
        );
      }
      // Never adopted: the Worker's adoption (below) must not reach the Access application.
      const application = yield* Cloudflare.Access.Application("SignIn", {
        type: "self_hosted",
        name: stackName,
        destinations: [
          { type: "public" as const, uri: `${workerName}.${subdomain}.workers.dev` },
          ...(appDomain === "" ? [] : [{ type: "public" as const, uri: appDomain }]),
        ],
        sessionDuration: "24h",
        // Sign-in through the one login method (One-time PIN, or the one service.yaml names), and
        // nothing else: no picker, no other identity provider.
        allowedIdps: [loginMethodId],
        autoRedirectToIdentity: true,
        policies: [
          {
            decision: "allow",
            name:
              emailDomains.length === 0
                ? "People listed in service.yaml access"
                : "People listed in service.yaml access, and addresses at its email domains",
            include: [
              ...people.map((email) => ({ email })),
              ...emailDomains.map((emailDomain) => ({ emailDomain })),
            ],
          },
        ],
      }).pipe(adopt(false));
      accessAudience = application.aud as unknown as string;
      accessTeamDomain = signIn.teamDomain;
    } else if (preview) {
      // Plain values the CI Preview work sets (docs/design/pr-previews.md). Empty means the
      // Worker refuses every API request.
      ({ accessAudience, accessTeamDomain, agentClientId } = previewSignInFrom(process.env));
    }

    // The logical ids below are part of the state, so they are not renamed. An app made with kit 1.x
    // holds `UsersProduction` and `UsersPreview` in its production state; a new id for the same
    // physical name would adopt the database, and the old id would then be deleted as an orphan,
    // taking the database with it. Production keeps the 1.x id and name (docs/state.md, "An app
    // deployed with a 1.x kit"); a Preview or a local run may use any id. No database is ever
    // deleted by a removed declaration: the policy is retain, which drops the state row only.
    // Yielded here, before it goes into `env`: an un-yielded resource in `env` leaves the Worker's props
    // unresolved at plan time, which plans the 1.x Worker as a create with a deferred adoption instead of
    // `adopted` (adopt-upgrade-plan.test.mjs). Only when it is evaluated changes; the id, name, removal
    // policy and adopt pin are the same.
    const users = yield* Cloudflare.D1.Database(production ? "UsersProduction" : "Users", {
      name: production ? `${stackName}-users-production` : resourceName("users"),
      migrations: "./migrations",
    }).pipe(Alchemy.RemovalPolicy.retain(production), adopt(false));
    if (production) {
      // 1.x declared a shared Preview database here. Declaring it again keeps the first 2.0 apply from
      // deleting it as an orphan, and `retain` is written to its state row, so a later release can
      // stop declaring it and the engine then forgets it without deleting it. Nothing binds it.
      yield* Cloudflare.D1.Database("UsersPreview", {
        name: `${stackName}-users-preview`,
        migrations: "./migrations",
      }).pipe(Alchemy.RemovalPolicy.retain(), adopt(false));
    }
    // Your own resources and bindings (infra/app.ts). It is imported only now, so that it runs after
    // this file has fixed the mode, the stage and service.yaml, and the program refuses to go on if
    // it changed any of them. Its `env` is added below; the names the kit binds are refused.
    const { default: appInfra } = yield* Effect.promise(() => import("./infra/app.ts"));
    yield* requireSameMode;
    const extra = yield* appInfra({
      stage,
      isProduction: production,
      isLocal: isLocalDev,
      name: resourceName,
      secret: appSecret,
    }).pipe(adopt(false));
    const extraEnv = extra.env;
    for (const name of Object.keys(extraEnv)) {
      if (KIT_BINDINGS.includes(name)) {
        return yield* Effect.die(
          new Error(`infra/app.ts binds ${name}, which the kit binds itself; choose another name.`),
        );
      }
    }

    return {
      name: workerName,
      rootDir: appRoot,
      main: "worker/index.ts",
      compatibility: { date: "2026-10-01" },
      observability: { enabled: true, traces: { enabled: true } },
      // Version preview URLs are off: Access covers the Worker's hostnames, not those.
      workersDev: { enabled: true, previewsEnabled: false },
      // A custom domain serves production only; Previews stay on workers.dev.
      ...(production && appDomain !== "" ? { domain: appDomain } : {}),
      assets: {
        notFoundHandling: "single-page-application" as const,
        // The Worker runs before static assets for the API and admin pages, so its Access and role
        // checks apply to them. Every other path is served from the built assets.
        runWorkerFirst: ["/api/*", "/admin", "/admin/*"],
      },
      memo: {
        include: ["**/*", "../../packages/ui/src/**", "../../packages/app-worker/src/**"],
        lockfile: true,
      },
      env: {
        ...extraEnv,
        APP_ENV: appEnvironmentFor(kind),
        // Your Zero Trust team, from service.yaml `access.teamDomain` (BL-502). Empty: every API
        // request is refused with 503 until it is set (fail closed).
        ACCESS_TEAM_DOMAIN: accessTeamDomain,
        // The Access application's audience: from the application the stack declares in
        // production, from the environment in a Preview, empty locally.
        ACCESS_AUD: accessAudience,
        // Who may use the app (BL-205): the admin and member address lists in service.yaml `access`.
        APP_ROLES: appRolesBinding(signIn.roles),
        // Local development only: the local identity (honoured only under the Vite dev server).
        LOCAL_USER_EMAIL: "",
        LOCAL_USER_GROUPS: "",
        // Preview stages only: the verifier's Access service token client id (docs/delivery.md);
        // empty keeps the Preview agent off. Production and local runs bind no PREVIEW_* value at
        // all (BL-708).
        ...(preview
          ? { PREVIEW_AGENT_CLIENT_ID: agentClientId, PREVIEW_AGENT_ROLE: "member" }
          : {}),
        DB: users,
      },
    };
  }).pipe(adopt(false)),
);

/** The Worker's environment, inferred from the stack (no generated types). */
export type Env = Cloudflare.InferEnv<typeof web>;

/**
 * The app's Alchemy stack: the Worker, its D1 database and, in production, the Access application
 * in front of it. Run it only through `vp run dev`, `vp run infra:plan` or `vp run infra:apply <code>`
 * (tooling/kit), which build every Alchemy command line (tooling/kit/state-store.mjs).
 */
export default Alchemy.Stack(
  stackName,
  {
    providers: Cloudflare.providers(),
    // Under `alchemy dev` state is local, so dev never reaches the account's state store. Elsewhere
    // `backend: local` keeps state in `.alchemy/state` on the machine that deploys (docs/state.md).
    // The guarded commands (`infra:plan`, `infra:apply`, `infra:drift`) refuse it, because they run
    // from a fresh clone whose `.alchemy` would be thrown away. A Preview stage runs on a CI runner
    // whose local state is also thrown away, so the program below refuses a Preview too.
    state:
      isLocalDev || stateStore.backend === "local"
        ? Alchemy.localState()
        : Cloudflare.state({
            ...(chosenStateStore.workerName ? { workerName: chosenStateStore.workerName } : {}),
            ...(chosenStateStore.domain ? { domain: chosenStateStore.domain } : {}),
          }),
  },
  Effect.gen(function* () {
    yield* requireSameMode;
    const stack = yield* Alchemy.Stack;
    const preview = isPreviewStage(stack.stage);
    if (preview && !isLocalDev && stateStore.backend === "local") {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: a Preview stage (pr-<n>) needs the account's state store; service.yaml alchemy.stateStore.backend is local, which a CI runner throws away after the job.",
        ),
      );
    }
    const owner = yield* plainEnvironment("KIT_PREVIEW_OWNER");
    if (owner !== "" && (!preview || !PREVIEW_OWNER_MARKER.test(owner))) {
      return yield* Effect.die(
        new Error("alchemy.run.ts: KIT_PREVIEW_OWNER is set for a stage that is not a Preview."),
      );
    }
    // Adoption is explicit and only for the production Worker: `alchemy.adoptWorker` equals the stack id
    // and the stage is `prod`. `adopt(true)` set here reaches everything registered inside the wrapped
    // effect, so the Worker's props effect (above) and the declarations inside it are each pinned to
    // `adopt(false)`: only the Worker's own registration is adopted. Two fences stand behind that
    // (tooling/kit/infra-adopt.mjs): `infra:plan` and `infra:apply` refuse a plan that adopts anything but
    // exactly the one Worker, or that may adopt something when it applies (a create or replace row
    // with a deferred adoption). They do not judge a takeover alchemy reports as plain `owned`.
    const adoptsWorker = Effect.gen(function* () {
      if (adoptWorker === "") return false;
      const current = yield* Alchemy.Stack;
      try {
        return stageKind(current.stage, { isLocalDev }) === "production";
      } catch {
        return false;
      }
    });
    const site = yield* web.pipe(adopt(adoptsWorker));
    return {
      serviceId: stackName,
      url: site.url,
      previewOwner: owner,
    };
  }),
);
