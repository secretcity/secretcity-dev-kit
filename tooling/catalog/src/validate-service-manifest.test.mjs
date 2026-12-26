import { expect, test } from "vite-plus/test";
import {
  getGitHubRepositoryCoordinate,
  getRepositoryCoordinate,
  parseServiceManifest,
  resolveAddons,
  serviceManifestWarnings,
  validateServiceManifest,
} from "./validate-service-manifest.mjs";

const validManifest = {
  schemaVersion: 2,
  id: "secretcity-dev-kit",
  repository: "secretcity/secretcity-dev-kit",
  lifecycle: "active",
  template: { id: "secretcity-dev-kit", version: "0.2.0" },
  brand: { name: "Agent dev kit", tile: "a" },
  cloudflare: { configPath: "alchemy.run.ts", deploymentOwner: "alchemy" },
};

test("service manifest validation accepts the strict v2 shape, with or without secrets", () => {
  expect(validateServiceManifest(validManifest, process.cwd())).toEqual([]);
  expect(
    validateServiceManifest(
      {
        ...validManifest,
        secrets: { provider: "doppler", project: "secretcity-dev-kit", config: "dev" },
      },
      process.cwd(),
    ),
  ).toEqual([]);
});

test("service manifest validation rejects a tile that is not one lowercase letter", () => {
  const errors = validateServiceManifest(
    { ...validManifest, brand: { name: "Finance", tile: "Fi" } },
    process.cwd(),
  );
  expect(errors).toContain("service.brand.tile must be one lowercase letter a-z.");
});

test("service manifest validation rejects unexpected keys and credential-shaped values", () => {
  const errors = validateServiceManifest(
    {
      ...validManifest,
      unexpected: true,
      secrets: { provider: "doppler", project: "dp.st.abc=secret", config: "dev" },
    },
    process.cwd(),
  );

  expect(errors).toContain("service.unexpected is not a recognized field.");
  expect(errors).toContain("service.secrets.project must be a name, never a credential value.");
});

test("service manifest validation rejects an absolute Alchemy stack path", () => {
  const errors = validateServiceManifest(
    {
      ...validManifest,
      cloudflare: {
        ...validManifest.cloudflare,
        configPath: "/etc/alchemy.run.ts",
      },
    },
    process.cwd(),
  );

  expect(errors).toContain("service.cloudflare.configPath must be a relative path.");
});

test("service manifest parsing rejects duplicate YAML keys", () => {
  const parsed = parseServiceManifest("schemaVersion: 1\nschemaVersion: 2\n");

  expect(parsed.manifest).toBeUndefined();
  expect(parsed.errors).toHaveLength(1);
});

test("GitHub origin parsing supports HTTPS and SSH coordinates", () => {
  expect(getGitHubRepositoryCoordinate("https://github.com/owner/repository.git")).toBe(
    "owner/repository",
  );
  expect(getGitHubRepositoryCoordinate("git@github.com:owner/repository.git")).toBe(
    "owner/repository",
  );
  expect(getGitHubRepositoryCoordinate("https://example.com/owner/repository")).toBeUndefined();
});

const validV3 = {
  schemaVersion: 3,
  id: "secretcity-dev-kit",
  app: "kit",
  kind: "web",
  repository: "secretcity/secretcity-dev-kit",
  lifecycle: "active",
  baseline: { version: "0.5.0" },
  brand: { name: "Agent dev kit", tile: "a" },
  cloudflare: { configPath: "alchemy.run.ts", deploymentOwner: "alchemy" },
};

test("schema 3 accepts the baseline identity record, with or without doppler and template", () => {
  expect(validateServiceManifest(validV3, process.cwd())).toEqual([]);
  expect(serviceManifestWarnings(validV3)).toEqual([]);
  expect(
    validateServiceManifest(
      {
        ...validV3,
        doppler: { project: "kit", config: "dev" },
        template: { id: "secretcity-dev-kit", version: "0.5.0" },
      },
      process.cwd(),
    ),
  ).toEqual([]);
});

test("schema 3 takes an optional brand.theme that names a theme folder present", () => {
  const kitRoot = new URL("../../../", import.meta.url).pathname;
  const withTheme = (theme) => ({ ...validV3, brand: { ...validV3.brand, theme } });
  expect(validateServiceManifest(withTheme("secretcity"), kitRoot)).toEqual([]);
  expect(validateServiceManifest(withTheme("no-such-theme"), kitRoot)).toContain(
    'service.brand.theme "no-such-theme" has no packages/ui/themes/no-such-theme/tokens.json.',
  );
  expect(validateServiceManifest(withTheme("Bad Theme"), kitRoot)).toContain(
    "service.brand.theme must be a lowercase kebab-case theme id.",
  );
});

test("forge gitlab takes a group/project path and any GitLab host as origin", () => {
  const gitlab = { ...validV3, forge: "gitlab", repository: "team/apps/chores" };
  expect(validateServiceManifest(gitlab, process.cwd())).toEqual([]);
  expect(
    validateServiceManifest({ ...validV3, repository: "team/apps/chores" }, process.cwd()),
  ).toContain("service.repository must be a GitHub owner/repository coordinate.");
  expect(validateServiceManifest({ ...validV3, forge: "bitbucket" }, process.cwd())).toContain(
    "service.forge must be github or gitlab.",
  );
  expect(getRepositoryCoordinate("git@gitlab.example.com:team/apps/chores.git", "gitlab")).toBe(
    "team/apps/chores",
  );
  expect(getRepositoryCoordinate("https://gitlab.example.com/team/chores", "gitlab")).toBe(
    "team/chores",
  );
  expect(
    getRepositoryCoordinate("git@gitlab.example.com:team/chores.git", "github"),
  ).toBeUndefined();
  expect(getRepositoryCoordinate("git@github.com:owner/chores.git", "github")).toBe("owner/chores");
});

test("schema 3 lets a headless service omit brand", () => {
  const { brand: _brand, ...withoutBrand } = validV3;
  expect(validateServiceManifest({ ...withoutBrand, kind: "service" }, process.cwd())).toEqual([]);
});

test("schema 3 requires a brand for a web app", () => {
  const { brand: _brand, ...withoutBrand } = validV3;
  expect(validateServiceManifest(withoutBrand, process.cwd())).toContain(
    "service.brand is required for a web app.",
  );
});

test("schema 3 rejects a bad app id, kind, lifecycle, baseline version and stray keys", () => {
  const errors = validateServiceManifest(
    {
      ...validV3,
      app: "Finance_App",
      kind: "worker",
      lifecycle: "paused",
      baseline: { version: "latest" },
      extra: 1,
    },
    process.cwd(),
  );
  expect(errors).toEqual(
    expect.arrayContaining([
      "service.app must be a lowercase kebab-case app id.",
      "service.kind must be web or service.",
      "service.lifecycle must be incubating, active, or deprecated.",
      "service.baseline.version must be a semantic version.",
      "service.extra is not a recognized field.",
    ]),
  );
});

test("schemas 1 and 2 still validate but warn that they are deprecated", () => {
  expect(validateServiceManifest(validManifest, process.cwd())).toEqual([]);
  expect(serviceManifestWarnings(validManifest)[0]).toContain("deprecated");
  const v1 = { schemaVersion: 1, id: "old", repository: "secretcity/old" };
  expect(validateServiceManifest(v1, process.cwd())).toEqual([]);
  expect(serviceManifestWarnings(v1)).toHaveLength(1);
});

test("an unknown schema version is rejected", () => {
  expect(validateServiceManifest({ ...validManifest, schemaVersion: 4 }, process.cwd())).toContain(
    "service.schemaVersion must be 3 (1 and 2 are deprecated).",
  );
});

test("schema 3 accepts alchemy.external for bindings another stack owns", () => {
  expect(
    validateServiceManifest(
      {
        ...validV3,
        alchemy: {
          external: [
            {
              binding: "CATALOG_DB",
              owner: "Pond (infra/pond)",
              reason: "The Pond owns the catalog.",
            },
            { binding: "LAKE", owner: "Pond (infra/pond)" },
          ],
        },
      },
      process.cwd(),
    ),
  ).toEqual([]);
  expect(validateServiceManifest({ ...validV3, alchemy: {} }, process.cwd())).toEqual([]);
});

test("schema 3 rejects a malformed alchemy.external", () => {
  const errorsFor = (alchemy) => validateServiceManifest({ ...validV3, alchemy }, process.cwd());
  expect(errorsFor({ external: "LAKE" })).toContain("service.alchemy.external must be a list.");
  expect(errorsFor({ other: [] })).toContain("service.alchemy.other is not a recognized field.");
  expect(errorsFor({ external: [{ binding: "LAKE" }] })).toContain(
    "service.alchemy.external[0].owner must be a non-empty string.",
  );
  expect(errorsFor({ external: [{ binding: "", owner: "Pond" }] })).toContain(
    "service.alchemy.external[0].binding must be a non-empty string.",
  );
  expect(errorsFor({ external: [{ binding: "LAKE", owner: "Pond", extra: 1 }] })).toContain(
    "service.alchemy.external[0].extra is not a recognized field.",
  );
  expect(errorsFor({ external: [{ binding: "LAKE", owner: "Pond", reason: 3 }] })).toContain(
    "service.alchemy.external[0].reason must be a string when set.",
  );
  expect(
    errorsFor({
      external: [
        { binding: "LAKE", owner: "Pond" },
        { binding: "LAKE", owner: "Pond" },
      ],
    }),
  ).toContain('service.alchemy.external[1].binding "LAKE" is listed twice.');
  expect(errorsFor([])).toContain("service.alchemy must be an object.");
});

test("the frame block is optional, may be empty, and takes one origin for the dock", () => {
  const withFrame = (frame) => validateServiceManifest({ ...validV3, frame }, process.cwd());
  expect(withFrame({ dockOrigin: "", atlasUrl: "" })).toEqual([]);
  expect(
    withFrame({ dockOrigin: "https://os.example.test", atlasUrl: "https://atlas.example.test" }),
  ).toEqual([]);
  for (const dockOrigin of [
    "https://os.example.test/chat",
    "https://*.example.test",
    "http://os.example.test",
    "http://localhost:8787",
    "*",
  ]) {
    expect(withFrame({ dockOrigin, atlasUrl: "" }), dockOrigin).toEqual([
      "service.frame.dockOrigin must be one origin (https, a host that is not local, an optional port, nothing after it) or empty.",
    ]);
  }
  expect(withFrame({ dockOrigin: "", atlasUrl: "atlas" })).toEqual([
    "service.frame.atlasUrl must be an https address or empty.",
  ]);
  expect(withFrame({ dockOrigin: "" })).toEqual(["service.frame.atlasUrl is required."]);
  expect(withFrame({ dockOrigin: "", atlasUrl: "", extra: 1 })).toEqual([
    "service.frame.extra is not a recognized field.",
  ]);
});

test("the frame block takes the assistant panel as origin and an optional lock", () => {
  const withFrame = (frame) => validateServiceManifest({ ...validV3, frame }, process.cwd());
  expect(withFrame({ assistant: { origin: "" }, atlasUrl: "" })).toEqual([]);
  expect(
    withFrame({
      assistant: { origin: "https://assistant.example.test", enabled: false },
      atlasUrl: "",
    }),
  ).toEqual([]);
  expect(withFrame({ assistant: { origin: "", enabled: "no" }, atlasUrl: "" })).toEqual([
    "service.frame.assistant.enabled must be true or false, or left out.",
  ]);
  expect(withFrame({ assistant: { origin: "http://localhost:8787" }, atlasUrl: "" })).toEqual([
    "service.frame.assistant.origin must be one origin (https, a host that is not local, an optional port, nothing after it) or empty.",
  ]);
  expect(withFrame({ assistant: { enabled: true }, atlasUrl: "" })).toEqual([
    "service.frame.assistant.origin is required.",
  ]);
  expect(withFrame({ assistant: { origin: "", title: "x" }, atlasUrl: "" })).toEqual([
    "service.frame.assistant.title is not a recognized field.",
  ]);
  // Both the panel block and the older key: the older key is refused.
  expect(withFrame({ assistant: { origin: "" }, dockOrigin: "", atlasUrl: "" })).toEqual([
    "service.frame.dockOrigin is not a recognized field.",
  ]);
});

test("access.loginMethod is optional and takes a login method's name", () => {
  const access = {
    teamDomain: "",
    adminEmails: [],
    memberEmails: [],
    adminGroups: [],
    memberGroups: [],
  };
  const check = (extra) =>
    validateServiceManifest({ ...validV3, access: { ...access, ...extra } }, process.cwd());
  expect(check({})).toEqual([]);
  expect(check({ loginMethod: "" })).toEqual([]);
  expect(check({ loginMethod: "Company SSO (Federated)" })).toEqual([]);
  expect(check({ loginMethod: 7 })).toEqual([
    "service.access.loginMethod must be a login method's name, or empty.",
  ]);
  expect(check({ loginMethod: "two\nlines" })).toHaveLength(1);
});

test("access.emailDomains is optional and takes a list of domains", () => {
  const access = {
    teamDomain: "",
    adminEmails: [],
    memberEmails: [],
    adminGroups: [],
    memberGroups: [],
  };
  const check = (extra) =>
    validateServiceManifest({ ...validV3, access: { ...access, ...extra } }, process.cwd());
  expect(check({ emailDomains: [] })).toEqual([]);
  expect(check({ emailDomains: ["example.com"] })).toEqual([]);
  for (const emailDomains of ["example.com", ["@example.com"], ["*.example.com"]]) {
    expect(check({ emailDomains })).toEqual([
      "service.access.emailDomains must be a list of domains, such as example.com.",
    ]);
  }
});

test("alchemy.adoptWorker must be the service id", () => {
  const check = (adoptWorker) =>
    validateServiceManifest({ ...validV3, alchemy: { adoptWorker } }, process.cwd());
  expect(check(validV3.id)).toEqual([]);
  expect(check("someone-else")).toEqual([
    "service.alchemy.adoptWorker must equal service.id, the production Worker's name.",
  ]);
  expect(check(true)).toEqual([
    "service.alchemy.adoptWorker must equal service.id, the production Worker's name.",
  ]);
});

test("alchemy.stateStore takes a Worker name and a hostname, both optional", () => {
  const check = (stateStore) =>
    validateServiceManifest({ ...validV3, alchemy: { stateStore } }, process.cwd());
  expect(check({})).toEqual([]);
  expect(check({ workerName: "app-state-store", domain: "state.example.com" })).toEqual([]);
  expect(check({ workerName: "Bad Name" })).toEqual([
    "service.alchemy.stateStore.workerName must be a Worker name.",
  ]);
  expect(check({ domain: "https://state.example.com" })).toEqual([
    "service.alchemy.stateStore.domain must be a hostname.",
  ]);
  expect(check({ backend: "local" })).toEqual([]);
  expect(check({ backend: "local", domain: "state.example.com" })).toEqual([
    "service.alchemy.stateStore: backend local takes no workerName or domain.",
  ]);
  expect(check({ backend: "s3" })).toEqual([
    "service.alchemy.stateStore.backend must be cloudflare or local.",
  ]);
  expect(check({ token: "x" })).toEqual([
    "service.alchemy.stateStore.token is not a recognized field.",
  ]);
});

test("a web app can pin its production account with or without a custom domain", () => {
  const check = (extra) =>
    validateServiceManifest(
      { ...validV3, cloudflare: { ...validV3.cloudflare, ...extra } },
      process.cwd(),
    );
  const accountId = "0123456789abcdef0123456789abcdef";
  expect(check({ accountId })).toEqual([]);
  expect(check({ accountId, domain: "app.example.com" })).toEqual([]);
  for (const invalid of [null, 1, "", "bad", accountId.toUpperCase()]) {
    expect(check({ accountId: invalid })).toEqual([
      "service.cloudflare.accountId must be a 32-character lowercase hexadecimal account id.",
    ]);
  }
  expect(check({ accountId, unknown: true })).not.toEqual([]);
});

test("cloudflare.domain is optional and takes a hostname", () => {
  const check = (domain) =>
    validateServiceManifest(
      { ...validV3, cloudflare: { ...validV3.cloudflare, domain } },
      process.cwd(),
    );
  expect(check("app.example.com")).toEqual([]);
  expect(check("")).toEqual([]);
  expect(check("https://app.example.com")).toEqual([
    "service.cloudflare.domain must be a hostname, or empty.",
  ]);
});

test("the addons map is optional and accepts both reserved keys", () => {
  const withAddons = (addons) => validateServiceManifest({ ...validV3, addons }, process.cwd());
  expect(validateServiceManifest(validV3, process.cwd())).toEqual([]);
  expect(withAddons({})).toEqual([]);
  expect(withAddons({ intentUi: { pages: ["/", "/admin/design"] } })).toEqual([]);
  expect(withAddons({ intentUi: {} })).toEqual([]);
  expect(withAddons({ underTheHood: { enabled: false } })).toEqual([]);
  expect(withAddons({ underTheHood: {} })).toEqual([]);
  expect(withAddons({ intentUi: { pages: [] }, underTheHood: { enabled: true } })).toEqual([]);
});

test("underTheHood.enabled must be a boolean and counts as false when left out", () => {
  const withAddons = (addons) => validateServiceManifest({ ...validV3, addons }, process.cwd());
  for (const enabled of ["false", 0, 1, null, "yes"]) {
    expect(withAddons({ underTheHood: { enabled } }), String(enabled)).toEqual([
      "service.addons.underTheHood.enabled must be true or false.",
    ]);
  }
  expect(resolveAddons(validV3).underTheHood).toEqual({ enabled: false });
  expect(resolveAddons({ ...validV3, addons: { underTheHood: {} } }).underTheHood.enabled).toBe(
    false,
  );
  expect(
    resolveAddons({ ...validV3, addons: { underTheHood: { enabled: true } } }).underTheHood.enabled,
  ).toBe(true);
  expect(resolveAddons(validV3).intentUi.pages).toEqual([]);
});

test("intentUi.pages is a list of route paths that start with a slash", () => {
  const withPages = (pages) =>
    validateServiceManifest({ ...validV3, addons: { intentUi: { pages } } }, process.cwd());
  expect(withPages("/")).toEqual(["service.addons.intentUi.pages must be a list of route paths."]);
  for (const page of ["admin", "", "//evil.example", "/a b", "/a?x=1", "/a#top", 3, null]) {
    expect(withPages(["/ok", page]), String(page)).toEqual([
      "service.addons.intentUi.pages[1] must be a route path that starts with / (no query, fragment or spaces).",
    ]);
  }
  expect(
    validateServiceManifest({ ...validV3, addons: { intentUi: { page: [] } } }, process.cwd()),
  ).toEqual(["service.addons.intentUi.page is not a recognized field."]);
});

test("an add-on name the kit has not reserved is an error that says the names are reserved", () => {
  const errors = validateServiceManifest({ ...validV3, addons: { analytics: {} } }, process.cwd());
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("service.addons.analytics is not a reserved add-on name");
  expect(errors[0]).toContain("The reserved names are intentUi and underTheHood");
  expect(validateServiceManifest({ ...validV3, addons: [] }, process.cwd())).toEqual([
    "service.addons must be an object.",
  ]);
});
