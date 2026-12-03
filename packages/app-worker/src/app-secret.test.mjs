import { describe, expect, test } from "vite-plus/test";
import { EVALUATION_PLACEHOLDER, LOCAL_DEV_PLACEHOLDER, resolveAppSecret } from "./app-secret.mjs";

const unset = () => undefined;

describe("resolveAppSecret", () => {
  test("an evaluation returns a placeholder and never reads the variable", () => {
    const read = () => {
      throw new Error("read must not be called");
    };
    expect(resolveAppSecret("APP_API_KEY", { isEvaluation: true, isLocalDev: false, read })).toBe(
      EVALUATION_PLACEHOLDER,
    );
  });

  test("a real run returns the value", () => {
    expect(
      resolveAppSecret("APP_API_KEY", {
        isEvaluation: false,
        isLocalDev: false,
        read: () => "s3cret-value",
      }),
    ).toBe("s3cret-value");
  });

  test.each([undefined, "", "   "])(
    "a real run with the value %j refuses, naming the secret and where to set it",
    (value) => {
      let message = "";
      try {
        resolveAppSecret("APP_API_KEY", {
          isEvaluation: false,
          isLocalDev: false,
          read: () => value,
        });
      } catch (error) {
        message = error.message;
      }
      expect(message).toContain("APP_API_KEY");
      expect(message).toContain("docs/first-deploy.md");
      expect(message).toContain("Nothing was uploaded");
    },
  );

  test("local development with the variable unset gets a placeholder", () => {
    expect(
      resolveAppSecret("APP_API_KEY", { isEvaluation: false, isLocalDev: true, read: unset }),
    ).toBe(LOCAL_DEV_PLACEHOLDER);
  });
});
