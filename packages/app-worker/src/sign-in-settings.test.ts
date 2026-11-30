import { describe, expect, test } from "vite-plus/test";
import { parseSignInSettings } from "./sign-in-settings.ts";

describe("sign-in settings from service.yaml", () => {
  test("a manifest without an access block means sign-in is not set up", () => {
    expect(parseSignInSettings({ id: "app" })).toEqual({
      teamDomain: "",
      roles: { adminEmails: [], memberEmails: [], adminGroups: [], memberGroups: [] },
    });
  });

  test("reads the team domain and lists, lower-casing and de-duplicating addresses", () => {
    expect(
      parseSignInSettings({
        access: {
          teamDomain: "https://my-team.cloudflareaccess.com",
          adminEmails: ["Owner@Example.com", "owner@example.com"],
          memberEmails: ["friend@example.com"],
          adminGroups: ["Admins"],
        },
      }),
    ).toEqual({
      teamDomain: "https://my-team.cloudflareaccess.com",
      roles: {
        adminEmails: ["owner@example.com"],
        memberEmails: ["friend@example.com"],
        adminGroups: ["Admins"],
        memberGroups: [],
      },
    });
  });

  test.each([
    ["a team domain on another host", { teamDomain: "https://evil.example.com" }],
    ["a team domain over http", { teamDomain: "http://team.cloudflareaccess.com" }],
    ["a team domain with a path", { teamDomain: "https://team.cloudflareaccess.com/x" }],
    ["a look-alike team domain", { teamDomain: "https://team.cloudflareaccess.com.evil.test" }],
    ["a malformed address", { adminEmails: ["owner"] }],
    ["a non-ASCII look-alike address", { adminEmails: ["\u212Aate@example.com"] }],
    ["a list given as text", { adminEmails: "owner@example.com" }],
    ["a wildcard group", { adminGroups: ["*"] }],
  ])("refuses %s", (_label, access) => {
    expect(() => parseSignInSettings({ access })).toThrow(/service\.yaml/);
  });
});

describe("the app's own hostname", () => {
  test("reads cloudflare.domain, and is empty when the app is on workers.dev only", async () => {
    const { parseAppDomain } = await import("./sign-in-settings.ts");
    expect(parseAppDomain({ cloudflare: { domain: "app.example.com" } })).toBe("app.example.com");
    expect(parseAppDomain({ cloudflare: {} })).toBe("");
    expect(parseAppDomain({})).toBe("");
    for (const domain of ["https://app.example.com", "app.example.com/x", "APP.example.com", 7]) {
      expect(() => parseAppDomain({ cloudflare: { domain } })).toThrow(/cloudflare\.domain/);
    }
  });
});

describe("the address domains Access admits", () => {
  test("reads access.emailDomains, and is empty when there are none", async () => {
    const { parseSignInEmailDomains } = await import("./sign-in-settings.ts");
    expect(parseSignInEmailDomains({ access: { emailDomains: ["example.com"] } })).toEqual([
      "example.com",
    ]);
    expect(parseSignInEmailDomains({ access: {} })).toEqual([]);
    expect(parseSignInEmailDomains({})).toEqual([]);
    for (const domain of ["@example.com", "*.example.com", "https://example.com", 7]) {
      expect(() => parseSignInEmailDomains({ access: { emailDomains: [domain] } })).toThrow(
        /access\.emailDomains/,
      );
    }
  });
});
