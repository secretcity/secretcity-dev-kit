import { describe, expect, expectTypeOf, test } from "vite-plus/test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  type AccessPersonPrincipal,
  type AccessPrincipal,
  authenticateAccessRequest,
  getAccessUrls,
  parseAccessPrincipal,
  parseAccessServicePrincipal,
  verifyAccessJwt,
} from "./access.ts";

const ACCESS_ISSUER = "https://test-team.cloudflareaccess.com";
const ACCESS_AUDIENCE = "secretcity-dev-kit-test-audience";

interface SignedJwtOptions {
  readonly claims?: Record<string, unknown>;
  readonly subject?: string;
  readonly expiration?: string | number;
}

const PERSON_CLAIMS = { email: "Admin@Example.test", name: "Admin Example" };
const SERVICE_TOKEN_CLIENT_ID = "0123456789abcdef.access";

async function createSignedAccessJwt(options: SignedJwtOptions = {}) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const exportedKey = await exportJWK(publicKey);
  const keyId = "secretcity-dev-kit-test-access-key";
  const jwks = createLocalJWKSet({
    keys: [{ ...exportedKey, kid: keyId, alg: "RS256", use: "sig" }],
  });
  const token = await new SignJWT(options.claims ?? PERSON_CLAIMS)
    .setProtectedHeader({ alg: "RS256", kid: keyId })
    .setIssuer(ACCESS_ISSUER)
    .setAudience(ACCESS_AUDIENCE)
    .setSubject(options.subject ?? "access-subject-123")
    .setIssuedAt()
    .setExpirationTime(options.expiration ?? "5m")
    .sign(privateKey);

  return { jwks, token };
}

const createSignedServiceTokenJwt = (options: SignedJwtOptions = {}) =>
  createSignedAccessJwt({
    claims: { common_name: SERVICE_TOKEN_CLIENT_ID, type: "app" },
    subject: "",
    ...options,
  });

test("verified Access JWT yields a normalized app identity", async () => {
  const { jwks, token } = await createSignedAccessJwt();

  await expect(verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE)).resolves.toEqual({
    ok: true,
    principal: {
      kind: "person",
      subject: "access-subject-123",
      email: "admin@example.test",
      displayName: "Admin Example",
      local: false,
    },
  });
});

test("Access JWT verification rejects wrong issuer and audience", async () => {
  const { jwks, token } = await createSignedAccessJwt();

  await expect(
    verifyAccessJwt(token, jwks, "https://other-team.cloudflareaccess.com", ACCESS_AUDIENCE),
  ).resolves.toEqual({
    ok: false,
    error: "access-token-invalid",
  });
  await expect(verifyAccessJwt(token, jwks, ACCESS_ISSUER, "wrong-audience")).resolves.toEqual({
    ok: false,
    error: "access-token-invalid",
  });
});

test("Access JWT verification rejects an invalid signature", async () => {
  const { jwks, token } = await createSignedAccessJwt();
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature)
    throw new Error("Test JWT must use compact serialization.");
  const firstSignatureCharacter = signature[0] === "A" ? "B" : "A";
  const tamperedToken = `${header}.${payload}.${firstSignatureCharacter}${signature.slice(1)}`;

  await expect(
    verifyAccessJwt(tamperedToken, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE),
  ).resolves.toEqual({
    ok: false,
    error: "access-token-invalid",
  });
});

test("Access claims without a display name use the email local part", () => {
  expect(parseAccessPrincipal({ sub: "subject-2", email: "member@example.test" })).toEqual({
    kind: "person",
    subject: "subject-2",
    email: "member@example.test",
    displayName: "member",
    local: false,
  });
});

test("malformed Access identity claims are rejected", () => {
  expect(parseAccessPrincipal({ email: "admin@example.test" })).toBeUndefined();
  expect(parseAccessPrincipal({ sub: "subject-3", email: "not-an-email" })).toBeUndefined();
});

const requestWithToken = () =>
  new Request("https://app.example/api/app/me", {
    headers: { "cf-access-jwt-assertion": "x.y.z" },
  });

test("authentication fails closed when the audience or team domain is empty", async () => {
  const failed = { ok: false, error: "access-configuration-missing" };
  await expect(authenticateAccessRequest(requestWithToken(), {})).resolves.toEqual(failed);
  await expect(
    authenticateAccessRequest(requestWithToken(), {
      ACCESS_AUD: "  ",
      ACCESS_TEAM_DOMAIN: "https://t.cloudflareaccess.com",
    }),
  ).resolves.toEqual(failed);
  await expect(
    authenticateAccessRequest(requestWithToken(), { ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "" }),
  ).resolves.toEqual(failed);
  await expect(
    authenticateAccessRequest(requestWithToken(), {
      ACCESS_AUD: "aud",
      ACCESS_TEAM_DOMAIN: "http://t.cloudflareaccess.com",
    }),
  ).resolves.toEqual(failed);
});

test("authentication fails closed without a token and with a bogus one", async () => {
  const env = { ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com" };
  await expect(
    authenticateAccessRequest(new Request("https://app.example/api/app/me"), env),
  ).resolves.toEqual({ ok: false, error: "access-token-missing" });
  await expect(authenticateAccessRequest(requestWithToken(), env)).resolves.toEqual({
    ok: false,
    error: "access-token-invalid",
  });
});

test("the local identity is used only when the caller opts in", async () => {
  const request = new Request("https://app.example/api/app/me");
  const env = { LOCAL_USER_EMAIL: " Dev@Example.test " };
  await expect(authenticateAccessRequest(request, env)).resolves.toMatchObject({ ok: false });
  await expect(
    authenticateAccessRequest(request, env, { allowLocalIdentity: true }),
  ).resolves.toEqual({
    ok: true,
    principal: {
      kind: "person",
      subject: "local:dev@example.test",
      email: "dev@example.test",
      displayName: "dev",
      local: true,
    },
  });
  await expect(
    authenticateAccessRequest(request, {}, { allowLocalIdentity: true }),
  ).resolves.toMatchObject({ ok: true, principal: { email: "admin@example.test" } });
});

test("a team domain without https:// is normalised", () => {
  expect(getAccessUrls("team.cloudflareaccess.com")).toMatchObject({
    issuer: "https://team.cloudflareaccess.com",
  });
  expect(getAccessUrls("https://team.cloudflareaccess.com")?.certsUrl.href).toBe(
    "https://team.cloudflareaccess.com/cdn-cgi/access/certs",
  );
  expect(getAccessUrls("http://team.cloudflareaccess.com")).toBeUndefined();
  expect(getAccessUrls("")).toBeUndefined();
});

describe("service tokens (opt-in)", () => {
  const SERVICE_PRINCIPAL = {
    kind: "service",
    subject: SERVICE_TOKEN_CLIENT_ID,
    commonName: SERVICE_TOKEN_CLIENT_ID,
  };

  test("a service token is accepted only when the caller opts in", async () => {
    const { jwks, token } = await createSignedServiceTokenJwt();

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: true }),
    ).resolves.toEqual({ ok: true, principal: SERVICE_PRINCIPAL });
    await expect(verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE)).resolves.toEqual({
      ok: false,
      error: "access-identity-invalid",
    });
    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: false }),
    ).resolves.toEqual({ ok: false, error: "access-identity-invalid" });
  });

  test("a service token keeps the JWT subject when Access sets one", async () => {
    const { jwks, token } = await createSignedServiceTokenJwt({ subject: "token-subject" });

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: true }),
    ).resolves.toEqual({
      ok: true,
      principal: { ...SERVICE_PRINCIPAL, subject: "token-subject" },
    });
  });

  test("opting in leaves the person path unchanged", async () => {
    const { jwks, token } = await createSignedAccessJwt();

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: true }),
    ).resolves.toEqual({
      ok: true,
      principal: {
        kind: "person",
        subject: "access-subject-123",
        email: "admin@example.test",
        displayName: "Admin Example",
        local: false,
      },
    });
  });

  test("a person token with a malformed email never becomes a service principal", async () => {
    const { jwks, token } = await createSignedAccessJwt({
      claims: { email: "not-an-email", common_name: SERVICE_TOKEN_CLIENT_ID },
    });

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: true }),
    ).resolves.toEqual({ ok: false, error: "access-identity-invalid" });
  });

  test("a verified token with neither a person nor a service identity is rejected", async () => {
    const { jwks, token } = await createSignedAccessJwt({ claims: { name: "No identity" } });

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, { allowServiceTokens: true }),
    ).resolves.toEqual({ ok: false, error: "access-identity-invalid" });
  });

  test("service tokens get the same signature, audience, issuer and expiry checks", async () => {
    const options = { allowServiceTokens: true };
    const { jwks, token } = await createSignedServiceTokenJwt();

    await expect(
      verifyAccessJwt(token, jwks, ACCESS_ISSUER, "wrong-audience", options),
    ).resolves.toEqual({ ok: false, error: "access-token-invalid" });
    await expect(
      verifyAccessJwt(
        token,
        jwks,
        "https://other-team.cloudflareaccess.com",
        ACCESS_AUDIENCE,
        options,
      ),
    ).resolves.toEqual({ ok: false, error: "access-token-invalid" });

    const [header, payload, signature] = token.split(".");
    if (!header || !payload || !signature) throw new Error("Test JWT must be compact.");
    const tampered = `${header}.${payload}.${signature[0] === "A" ? "B" : "A"}${signature.slice(1)}`;
    await expect(
      verifyAccessJwt(tampered, jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, options),
    ).resolves.toEqual({ ok: false, error: "access-token-invalid" });

    const expired = await createSignedServiceTokenJwt({
      expiration: Math.floor(Date.now() / 1000) - 60,
    });
    await expect(
      verifyAccessJwt(expired.token, expired.jwks, ACCESS_ISSUER, ACCESS_AUDIENCE, options),
    ).resolves.toEqual({ ok: false, error: "access-token-invalid" });
  });

  test("service claims need a non-empty common_name and no email", () => {
    expect(parseAccessServicePrincipal({ sub: "", common_name: "abc.access" })).toEqual({
      kind: "service",
      subject: "abc.access",
      commonName: "abc.access",
    });
    expect(parseAccessServicePrincipal({ sub: "", common_name: "  " })).toBeUndefined();
    expect(parseAccessServicePrincipal({ sub: "s", common_name: 7 })).toBeUndefined();
    expect(parseAccessServicePrincipal({ sub: "s" })).toBeUndefined();
    expect(
      parseAccessServicePrincipal({ sub: "s", common_name: "abc.access", email: "a@b.test" }),
    ).toBeUndefined();
  });

  test("authenticateAccessRequest still fails closed for service tokens without configuration", async () => {
    const request = requestWithToken();
    await expect(
      authenticateAccessRequest(request, {}, { allowServiceTokens: true }),
    ).resolves.toEqual({ ok: false, error: "access-configuration-missing" });
    await expect(
      authenticateAccessRequest(
        new Request("https://app.example/"),
        { ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com" },
        { allowServiceTokens: true },
      ),
    ).resolves.toEqual({ ok: false, error: "access-token-missing" });
  });

  test("the local identity is a person even when service tokens are allowed", async () => {
    await expect(
      authenticateAccessRequest(
        new Request("https://app.example/"),
        {},
        { allowServiceTokens: true, allowLocalIdentity: true },
      ),
    ).resolves.toMatchObject({ ok: true, principal: { kind: "person", local: true } });
  });

  test("a web app that does not opt in only sees people (compile-time)", async () => {
    const result = await authenticateAccessRequest(requestWithToken(), {});
    if (result.ok) {
      expectTypeOf(result.principal).toEqualTypeOf<AccessPersonPrincipal>();
      expectTypeOf(result.principal.email).toBeString();
    }
    const opted = await authenticateAccessRequest(
      requestWithToken(),
      {},
      { allowServiceTokens: true },
    );
    if (opted.ok) expectTypeOf(opted.principal).toEqualTypeOf<AccessPrincipal>();
  });
});
