// Fixture configuration; see the web fixture for why it avoids importing cf/config.
const text = (value: string) => ({ type: "text", value });

export default (ctx: { isPreview: boolean }) => ({
  worker: {
    name: "demo-ingest",
    compatibilityDate: "2026-10-01",
    entrypoint: "worker/index.ts",
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      APP_ENV: text(ctx.isPreview ? "preview" : "production"),
      ACCESS_TEAM_DOMAIN: text("https://demo-team.cloudflareaccess.com"),
      ACCESS_AUD: text(""),
      CATALOG_DB: {
        type: "d1",
        name: ctx.isPreview ? "pond-catalog-preview" : "pond-catalog",
        id: ctx.isPreview
          ? "5f1b9c1e-0000-4000-8000-0000000000b1"
          : "5f1b9c1e-0000-4000-8000-0000000000a1",
      },
      LAKE: { type: "r2", name: ctx.isPreview ? "pond-lake-preview" : "pond-lake" },
      INGEST_QUEUE: { type: "queue", name: ctx.isPreview ? "pond-ingest-preview" : "pond-ingest" },
    },
  },
});
