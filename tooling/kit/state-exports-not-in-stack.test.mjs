// The retained export bucket must survive `alchemy destroy` of any app stack. Alchemy destroys what
// the stack's state records, and the state records what the stack's program declares. So this test
// runs the real program of alchemy.run.ts (the same Effect Alchemy runs) with the Cloudflare resource
// constructors replaced by recorders, and asserts the bucket is not among the resources it declares.
// No account, no network: the recorders return plain objects.
//
// Limit: this reads the stack as declared, not Alchemy's own plan or destroy graph. A destroy
// removes only what the state records and the state records only what the stack declares, so the
// proxy is sound, but it would not see a bucket a stack takes over later with `--adopt`.
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { STATE_STORE_WORKER } from "./deploy-steps.mjs";
import { exportBucketName } from "./state-store.mjs";

const recorded = vi.hoisted(() => ({ resources: [] }));

vi.mock("@alchemy.run/cloudflare", async () => {
  const { Effect } = await import("effect");
  const declare = (kind, outputs) => (id, props) =>
    Effect.sync(() => {
      recorded.resources.push({ kind, id, props });
      return outputs(props);
    });
  return {
    providers: () => ({}),
    state: () => ({}),
    D1: {
      Database: declare("D1.Database", (props) => ({
        databaseName: props.name,
        databaseId: "5f1b9c1e-0000-4000-8000-000000000001",
      })),
    },
    R2: { Bucket: declare("R2.Bucket", (props) => ({ bucketName: props.name })) },
    Access: { Application: declare("Access.Application", () => ({ aud: "a".repeat(64) })) },
  };
});

vi.mock("alchemy", () => ({
  Stack: (name, options, program) => ({ name, options, program }),
  localState: () => ({ local: true }),
}));

vi.mock("@secretcity/app-worker/sign-in-settings", () => ({
  readSignInSettings: () => ({
    roles: { adminEmails: ["admin@example.test"], memberEmails: ["member@example.test"] },
  }),
  readAppDomain: () => "",
  readSignInEmailDomains: () => [],
}));

const WORKER_ID = "0123456789abcdef0123456789abcdef";
const LOGIN_METHOD_ID = "5f1b9c1e-0000-4000-8000-000000000002";

beforeEach(() => {
  recorded.resources.length = 0;
});

/** The resources the app stack declares for one run of its program. */
async function declaredResources({ workerId, loginMethodId = "" }) {
  const { default: stack } = await import("../../alchemy.run.ts");
  recorded.resources.length = 0;
  // The two values tooling/kit/deploy.mjs passes the stack, given through an explicit provider.
  const provider = ConfigProvider.fromEnv({
    env: { KIT_WORKER_ID: workerId, KIT_LOGIN_METHOD_ID: loginMethodId },
  });
  const outputs = await Effect.runPromise(
    stack.program.pipe(Effect.provide(ConfigProvider.layer(provider))),
  );
  return { stack, outputs, resources: [...recorded.resources] };
}

describe("the retained export bucket is not a resource of the app stack", () => {
  const bucketName = exportBucketName(STATE_STORE_WORKER);

  test("first pass (no Worker yet): the stack declares only the databases", async () => {
    const { resources, outputs } = await declaredResources({ workerId: "none" });
    expect(resources.map((resource) => resource.id).sort((a, b) => a.localeCompare(b))).toEqual([
      "UsersPreview",
      "UsersProduction",
    ]);
    expect(resources.some((resource) => resource.kind === "R2.Bucket")).toBe(false);
    expect(JSON.stringify(resources)).not.toContain(bucketName);
    expect(outputs).not.toHaveProperty("stateExportBucket");
  });

  test("second pass (Worker and login method known): databases and the Access application, no bucket", async () => {
    const { resources } = await declaredResources({
      workerId: WORKER_ID,
      loginMethodId: LOGIN_METHOD_ID,
    });
    expect(resources.map((resource) => resource.kind).sort((a, b) => a.localeCompare(b))).toEqual([
      "Access.Application",
      "D1.Database",
      "D1.Database",
    ]);
    expect(resources.some((resource) => resource.kind === "R2.Bucket")).toBe(false);
    expect(JSON.stringify(resources)).not.toContain(bucketName);
  });

  test("no resource's name or id anywhere in the stack is the bucket's name, for any store name", async () => {
    const { resources } = await declaredResources({ workerId: "none" });
    const names = resources.flatMap((resource) => [resource.id, resource.props?.name]);
    for (const storeName of [STATE_STORE_WORKER, "acme-state", "team_a"]) {
      expect(names).not.toContain(exportBucketName(storeName));
    }
  });

  test("the control: the same check does see a bucket when a stack declares one", async () => {
    const Cloudflare = await import("@alchemy.run/cloudflare");
    recorded.resources.length = 0;
    await Effect.runPromise(Cloudflare.R2.Bucket("StateExports", { name: bucketName }));
    expect(recorded.resources.some((resource) => resource.kind === "R2.Bucket")).toBe(true);
    expect(JSON.stringify(recorded.resources)).toContain(bucketName);
  });

  test("the stack names its state store and creates nothing for it", async () => {
    const { stack, resources } = await declaredResources({ workerId: "none" });
    expect(stack.name).toBe("secretcity-dev-kit");
    // state() only describes the store (the default one here); creating it is state:bootstrap's job.
    expect(stack.options.state).toEqual({});
    expect(resources.some((resource) => /state/i.test(resource.id))).toBe(false);
  });
});
