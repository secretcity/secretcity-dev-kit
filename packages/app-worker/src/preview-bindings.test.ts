import { describe, expect, test } from "vite-plus/test";
import { defineConfig } from "cf/config";
import { ownDurableObject } from "./preview-bindings.ts";

describe("ownDurableObject", () => {
  test("a Preview binds the class with no script_name, so Cloudflare isolates its namespace", () => {
    expect(ownDurableObject({ isPreview: true }, "demo-app", "RoomDO")).toEqual({
      type: "unsafe:durable_object_namespace",
      class_name: "RoomDO",
    });
  });

  test("production keeps bindings.durableObject, naming the Worker and the class", () => {
    expect(ownDurableObject({ isPreview: false }, "demo-app", "RoomDO")).toEqual({
      type: "durable-object",
      worker: "demo-app",
      exportName: "RoomDO",
    });
  });

  test("both shapes fit a cf Worker env", () => {
    const config = defineConfig((ctx) => ({
      worker: {
        name: "demo-app",
        compatibilityDate: "2026-10-01",
        entrypoint: "worker/index.ts",
        env: { ROOM: ownDurableObject(ctx, "demo-app", "RoomDO") },
      },
    }));
    expect(typeof config).toBe("function");
  });
});
