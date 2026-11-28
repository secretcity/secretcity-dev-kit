import { readFileSync } from "node:fs";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { readSignInSettings } from "@secretcity/app-worker/sign-in-settings";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { parseDocument } from "yaml";

const serviceYaml = new URL("./service.yaml", import.meta.url);
const stackName = readAlchemyStackName();

/** Reads the stable app stack identity from service.yaml before Alchemy plans resources. */
function readAlchemyStackName(): string {
  const document = parseDocument(readFileSync(serviceYaml, "utf8"), { uniqueKeys: true });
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

  return manifest.id;
}

/**
 * The app's supporting resources (docs/state.md, docs/first-deploy.md). The Worker itself is
 * uploaded by `cf deploy`; this stack owns what the Worker binds and the Access application in
 * front of it. Run it only through `vp run deploy` or `vp run infra:plan`
 * (tooling/kit/deploy.mjs), which pass the Worker's id and read the outputs back.
 */
export default Alchemy.Stack(
  stackName,
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    // The Worker's immutable id (its `tag`), or "none" before the first upload. The Access
    // application can only point at a Worker that exists, so the first deploy adds it in a second
    // pass. Unset means the stack was run directly: refuse rather than plan the Access
    // application away.
    const workerId = yield* Config.String("KIT_WORKER_ID").pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    );
    if (workerId === "") {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: run it through `vp run infra:plan` or `vp run deploy`, which pass KIT_WORKER_ID.",
        ),
      );
    }
    if (workerId !== "none" && !/^[0-9a-f]{32}$/.test(workerId)) {
      return yield* Effect.die(new Error("alchemy.run.ts: KIT_WORKER_ID is not a Worker id."));
    }
    // The id of the account's One-time PIN login method, found (or, after a yes, turned on) by
    // tooling/kit/deploy.mjs. The Access application allows only that method; the account's other
    // identity providers are never used, changed or removed. "missing" when the account has none
    // yet (a plan; the deploy offers to turn it on).
    const loginMethodId = yield* Config.String("KIT_LOGIN_METHOD_ID").pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    );

    const productionUsers = yield* Cloudflare.D1.Database("UsersProduction", {
      name: `${stackName}-users-production`,
      migrations: "./migrations",
    });
    const previewUsers = yield* Cloudflare.D1.Database("UsersPreview", {
      name: `${stackName}-users-preview`,
      migrations: "./migrations",
    });
    // Dated JSON exports of this stack's state, written by `vp run state:export` before every
    // deploy (docs/state.md). Private: no public access, no custom domain.
    const stateExports = yield* Cloudflare.R2.Bucket("StateExports", {
      name: `${stackName}-infra-state`,
    });

    // Cloudflare Access in front of the Worker and its Preview URLs. Only the people listed in
    // service.yaml `access` get through, by a one-time PIN sent to that address; the Worker checks
    // the same lists again (BL-205).
    const signIn = readSignInSettings(serviceYaml);
    const people = [...signIn.roles.adminEmails, ...signIn.roles.memberEmails];
    const outputs = {
      serviceId: stackName,
      productionDatabaseName: productionUsers.databaseName,
      productionDatabaseId: productionUsers.databaseId,
      previewDatabaseName: previewUsers.databaseName,
      previewDatabaseId: previewUsers.databaseId,
      stateExportBucket: stateExports.bucketName,
    };
    if (workerId === "none") return { ...outputs, accessAudience: "" };

    if (people.length === 0) {
      return yield* Effect.die(
        new Error("alchemy.run.ts: service.yaml access lists nobody; add your address first."),
      );
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(loginMethodId)) {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: the account has no One-time PIN login method yet; `vp run deploy` offers to turn it on.",
        ),
      );
    }
    const application = yield* Cloudflare.Access.Application("SignIn", {
      type: "self_hosted",
      name: stackName,
      destinations: [
        { type: "worker", workerId },
        { type: "preview_worker", workerId },
      ],
      sessionDuration: "24h",
      // Sign-in by a one-time PIN emailed to a listed address, and nothing else: no picker, no
      // other identity provider.
      allowedIdps: [loginMethodId],
      autoRedirectToIdentity: true,
      policies: [
        {
          decision: "allow",
          name: "People listed in service.yaml access",
          include: people.map((email) => ({ email })),
        },
      ],
    });
    return { ...outputs, accessAudience: application.aud };
  }),
);
