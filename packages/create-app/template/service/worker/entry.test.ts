import { expect, test, vi } from "vite-plus/test";
import { authenticateAccessRequest } from "@secretcity/app-worker/access";
import entry from "./entry.ts";
import type { AppWorkerEnvironment } from "./types.ts";

vi.mock("@secretcity/app-worker/access", { spy: true });

const settings: AppWorkerEnvironment = {
  APP_ENV: "production",
  ACCESS_AUD: "test-audience",
  ACCESS_TEAM_DOMAIN: "https://team.example.com",
};

const health = "https://worker.example/api/health";

test.each(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"])("an empty %s denies health", async (name) => {
  const response = await entry.fetch(new Request(health), { ...settings, [name]: "" });
  expect(authenticateAccessRequest).toHaveLastResolvedWith({
    ok: false,
    error: "access-configuration-missing",
  });
  expect(response.status).toBe(401);
  expect(await response.text()).toBe("denied");
});

test("an email header alone cannot establish identity", async () => {
  const request = new Request(health, {
    headers: { "cf-access-authenticated-user-email": "caller@example.com" },
  });
  expect((await entry.fetch(request, settings)).status).toBe(401);
  expect(authenticateAccessRequest).toHaveLastResolvedWith({
    ok: false,
    error: "access-token-missing",
  });
});

test.each([
  ["GET", health, 200],
  ["POST", health, 404],
  ["GET", "https://worker.example/missing", 404],
] as const)("verified client requesting %s %s gets %i", async (method, url, status) => {
  vi.mocked(authenticateAccessRequest).mockResolvedValueOnce({
    ok: true,
    principal: { kind: "service", commonName: "test-client", subject: "test-client" },
  });
  const request = new Request(url, { method });
  const response = await entry.fetch(request, settings);
  expect(authenticateAccessRequest).toHaveBeenLastCalledWith(request, settings, {
    allowServiceTokens: true,
  });
  expect(response.status).toBe(status);
  if (status === 200) {
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  }
});
