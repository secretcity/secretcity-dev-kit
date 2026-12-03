// The D1 type string the apply looks for is the one the installed provider uses.
import { describe, expect, test } from "vite-plus/test";
import { providerD1Type } from "./d1-type.mjs";
import { CREATE } from "./infra-test-kit.mjs";

describe("the D1 resource type", () => {
  // Loading the provider takes several seconds, longer than the default test limit.
  test(
    "is what the installed provider says, and the test kit's default is the same string",
    { timeout: 60_000 },
    async () => {
      // Fails when a provider update changes the type, so the fakes cannot drift from the real plan.
      expect(await providerD1Type()).toBe("Cloudflare.D1Database");
      expect(CREATE.resource.Type).toBe(await providerD1Type());
    },
  );
});
