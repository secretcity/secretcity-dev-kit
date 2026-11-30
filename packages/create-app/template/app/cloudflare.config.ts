import { bindings, defineConfig } from "cf/config";
import { appRolesBinding } from "@secretcity/app-worker/app-roles-binding";
import { readDeploymentRecord } from "@secretcity/app-worker/deployment-record";
import { readAppDomain, readSignInSettings } from "@secretcity/app-worker/sign-in-settings";

const serviceYaml = new URL("../../service.yaml", import.meta.url);

/** Who may sign in, and the Access team: `service.yaml` `access` (docs/baseline.md, Sign-in). */
const signIn = readSignInSettings(serviceYaml);

/**
 * The app's own hostname, from service.yaml `cloudflare.domain`; empty when it is served on
 * workers.dev only. The stack puts the Access application in front of the same hostname.
 */
const appDomain = readAppDomain(serviceYaml);

/**
 * What `vp run deploy` wrote after the stack ran: the D1 ids and the Access audience
 * (`deployment.json`, committed; BL-603 warns while it holds placeholders).
 */
const deployment = readDeploymentRecord(new URL("./deployment.json", import.meta.url));

const productionDatabase = {
  name: "secretcity-dev-kit-users-production",
  id: deployment.productionDatabaseId,
};

/** The Preview database: the Preview mode never binds a production database (baseline BL-704). */
const previewDatabase = {
  name: "secretcity-dev-kit-users-preview",
  id: deployment.previewDatabaseId,
};

/**
 * Worker configuration for the production mode (`cf build`, `cf deploy`, `cf dev`) and the Preview
 * mode (`cf previews deploy` evaluates this function with `ctx.isPreview` set). Secrets never
 * appear here; they are Worker secrets (docs/first-deploy.md). D1 migrations live in `../../migrations`
 * and are applied with `vp run infra:dev:migrate` (local) or by Alchemy (remote).
 */
export default defineConfig((ctx) => ({
  worker: {
    name: "secretcity-dev-kit",
    compatibilityDate: "2026-10-01",
    entrypoint: "worker/index.ts",
    workersDev: true,
    // A custom domain serves production only; Previews stay on workers.dev.
    ...(appDomain === "" ? {} : { domains: [appDomain] }),
    previewUrls: true,
    observability: { enabled: true, traces: { enabled: true } },
    assets: {
      notFoundHandling: "single-page-application",
      // The Worker runs before static assets for the API and admin pages, so its Access and role
      // checks apply to them. The assistant panel needs no route here: it frames its own origin.
      // Every other path is served from the built assets.
      runWorkerFirst: ["/api/*", "/admin", "/admin/*"],
    },
    env: {
      APP_ENV: bindings.text(ctx.isPreview ? "preview" : "production"),
      // Your Zero Trust team, from service.yaml `access.teamDomain` (BL-502). Empty: every API
      // request is refused with 503 until it is set (fail closed).
      ACCESS_TEAM_DOMAIN: bindings.text(signIn.teamDomain),
      // The AUD tag of the Access application the stack declares for this Worker and its Previews
      // (deployment.json). Empty until the first deploy: every API request is refused with 503.
      ACCESS_AUD: bindings.text(deployment.accessAudience),
      // Who may use the app (BL-205): the admin and member address lists in service.yaml `access`,
      // plus identity-provider groups when you list any there. Anyone else is refused.
      APP_ROLES: appRolesBinding(signIn.roles),
      LOCAL_USER_EMAIL: bindings.text(""),
      // Local development only: the local identity's groups (default: the first admin group).
      LOCAL_USER_GROUPS: bindings.text(""),
      // Preview mode only. The Preview verifier's Access service token client id (docs/delivery.md);
      // empty keeps the Preview agent off. Never set these in the production mode (BL-704).
      ...(ctx.isPreview
        ? {
            PREVIEW_AGENT_CLIENT_ID: bindings.text(""),
            PREVIEW_AGENT_ROLE: bindings.text("member"),
          }
        : {}),
      DB: bindings.d1(ctx.isPreview ? previewDatabase : productionDatabase),
      ASSETS: bindings.assets(),
    },
  },
}));
