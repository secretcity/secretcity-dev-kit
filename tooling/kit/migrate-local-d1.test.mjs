import { expect, test } from "vite-plus/test";
import { LOCAL_STATE_FROM_APP, listDatabaseIds, migrateArguments } from "./migrate-local-d1.mjs";

test("lists each bound D1 id once and ignores other bindings", () => {
  const config = {
    worker: {
      env: {
        DB: { type: "d1", name: "a", id: "5f1b9c1e-0000-4000-8000-000000000001" },
        SECOND: { type: "d1", name: "a", id: "5f1b9c1e-0000-4000-8000-000000000001" },
        OTHER: { type: "d1", name: "b", id: "5f1b9c1e-0000-4000-8000-000000000002" },
        NO_ID: { type: "d1", name: "c" },
        APP_ENV: { type: "text", value: "production" },
      },
    },
  };
  expect(listDatabaseIds(config)).toEqual([
    "5f1b9c1e-0000-4000-8000-000000000001",
    "5f1b9c1e-0000-4000-8000-000000000002",
  ]);
});

test("a configuration without a Worker has no databases", () => {
  expect(listDatabaseIds({})).toEqual([]);
});

test("migrations go into the state directory cf dev reads, not cf d1's default", () => {
  const args = migrateArguments("5f1b9c1e-0000-4000-8000-000000000001");
  expect(args).toContain("--local");
  expect(args.slice(args.indexOf("--persist-to"), args.indexOf("--persist-to") + 2)).toEqual([
    "--persist-to",
    LOCAL_STATE_FROM_APP,
  ]);
  expect(LOCAL_STATE_FROM_APP).toBe(".cloudflare/state");
});
