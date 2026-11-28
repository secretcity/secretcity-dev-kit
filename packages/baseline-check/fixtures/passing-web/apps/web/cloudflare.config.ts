// Fixture configuration. It is a plain object function so the checker can evaluate it without
// installing cf; the real defineConfig from "cf/config" returns its argument unchanged.
const text = (value: string) => ({ type: "text", value });
const d1 = (name: string, id: string) => ({ type: "d1", name, id });

// What ownDurableObject (@secretcity/app-worker/preview-bindings) returns: the raw binding in a Preview.
const ownDurableObject = (isPreview: boolean, className: string) =>
  isPreview
    ? { type: "unsafe:durable_object_namespace", class_name: className }
    : { type: "durable-object", worker: "demo-app", exportName: className };

export default (ctx: { isPreview: boolean }) => ({
  worker: {
    name: "demo-app",
    compatibilityDate: "2026-10-01",
    entrypoint: "worker/index.ts",
    observability: { enabled: true, traces: { enabled: true } },
    assets: { runWorkerFirst: ["/api/*"] },
    env: {
      APP_ENV: text(ctx.isPreview ? "preview" : "production"),
      ACCESS_TEAM_DOMAIN: text("https://demo-team.cloudflareaccess.com"),
      ACCESS_AUD: text(""),
      // What appRolesBinding (@secretcity/app-worker/app-roles-binding) produces.
      APP_ROLES: text(
        JSON.stringify({
          adminGroups: ["admins"],
          memberGroups: ["members"],
        }),
      ),
      DB: ctx.isPreview
        ? d1("demo-app-users-preview", "5f1b9c1e-0000-4000-8000-000000000002")
        : d1("demo-app-users-production", "5f1b9c1e-0000-4000-8000-000000000001"),
      ROOM: ownDurableObject(ctx.isPreview, "RoomDO"),
    },
  },
});
