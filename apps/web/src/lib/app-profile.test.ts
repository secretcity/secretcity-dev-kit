import { expect, test } from "vite-plus/test";
import { parseAppDisplayName, parseAppProfile } from "./app-profile.ts";

test("display name parsing trims valid names and rejects blank or oversized values", () => {
  expect(parseAppDisplayName("  Admin Example  ")).toBe("Admin Example");
  expect(parseAppDisplayName(" ")).toBeUndefined();
  expect(parseAppDisplayName("n".repeat(81))).toBeUndefined();
});

test("current app profile parses the verified identity and personal color mode", () => {
  expect(
    parseAppProfile({
      displayName: " Admin Example ",
      email: "ADMIN@EXAMPLE.TEST",
      role: "admin",
      colorMode: "dark",
    }),
  ).toEqual({
    ok: true,
    value: {
      displayName: "Admin Example",
      email: "admin@example.test",
      role: "admin",
      colorMode: "dark",
    },
  });
});

test("current app profile rejects unknown roles and color modes", () => {
  expect(
    parseAppProfile({
      displayName: "Member",
      email: "member@example.test",
      role: "owner",
      colorMode: "system",
    }),
  ).toEqual({ ok: false, reason: "invalid-role" });
  expect(
    parseAppProfile({
      displayName: "Member",
      email: "member@example.test",
      role: "member",
      colorMode: "auto",
    }),
  ).toEqual({ ok: false, reason: "invalid-color-mode" });
});
