/// <reference types="node" />

import { expect, test } from "vite-plus/test";
import type { AppUserStoreResult } from "./directory.ts";
import { createSqliteD1Database } from "./sqlite-d1-test-database.ts";
import {
  deleteAppUser,
  findAppUser,
  getAppUserPreferences,
  listAppUserDirectory,
  saveAppUserDisplayName,
  saveAppUserPreferences,
  syncAppUser,
} from "./directory.ts";

const admin = {
  subject: "access-admin-subject",
  email: "admin@example.test",
  displayName: "Example Admin",
  local: false,
} as const;

const member = {
  subject: "access-member-subject",
  email: "member@example.test",
  displayName: "Example Member",
  local: false,
} as const;

async function expectSuccess<Value>(result: AppUserStoreResult<Value>): Promise<Value> {
  expect(result.ok).toBe(true);
  if (!result.ok)
    throw new Error(`Expected app user operation to succeed, received ${result.error}.`);
  return result.value;
}

test("an empty directory gives a first sign-in exactly the role it was given: no first-user admin", async () => {
  const database = createSqliteD1Database();
  expect(await expectSuccess(await syncAppUser(database, "local", member, "member"))).toEqual({
    id: member.subject,
    displayName: "Example Member",
    email: "member@example.test",
    role: "member",
  });
  expect(await expectSuccess(await listAppUserDirectory(database, "local"))).toEqual([
    {
      displayName: "Example Member",
      email: "member@example.test",
      role: "member",
      status: "active",
    },
  ]);
});

test("a role change in the lists is written on the person's next request, both ways", async () => {
  const database = createSqliteD1Database();
  await expectSuccess(await syncAppUser(database, "local", admin, "admin"));
  await expectSuccess(await saveAppUserPreferences(database, "local", admin.subject, "dark"));

  expect(await expectSuccess(await syncAppUser(database, "local", admin, "member"))).toMatchObject({
    role: "member",
  });
  expect(await expectSuccess(await findAppUser(database, "local", admin.subject))).toMatchObject({
    role: "member",
  });
  expect(await expectSuccess(await syncAppUser(database, "local", admin, "admin"))).toMatchObject({
    role: "admin",
  });
  // The row is a cache and profile: preferences and the display name survive role changes.
  expect(
    await expectSuccess(await getAppUserPreferences(database, "local", admin.subject)),
  ).toEqual({ colorMode: "dark" });
});

test("sync keeps a display name the person chose and is idempotent", async () => {
  const database = createSqliteD1Database();
  await expectSuccess(await syncAppUser(database, "local", member, "member"));
  await expectSuccess(await saveAppUserDisplayName(database, "local", member.subject, "Mem"));
  expect(await expectSuccess(await syncAppUser(database, "local", member, "member"))).toMatchObject(
    { displayName: "Mem", role: "member" },
  );
  expect(await expectSuccess(await listAppUserDirectory(database, "local"))).toHaveLength(1);
});

test("an address already held by another Access subject is refused, never taken over", async () => {
  const database = createSqliteD1Database();
  await expectSuccess(await syncAppUser(database, "local", admin, "admin"));
  expect(await syncAppUser(database, "local", { ...member, email: admin.email }, "member")).toEqual(
    { ok: false, error: "user-not-provisioned" },
  );
  expect(await expectSuccess(await findAppUser(database, "local", admin.subject))).toMatchObject({
    role: "admin",
  });
});

test("legacy invitations grant nothing and are not listed", async () => {
  const database = createSqliteD1Database();
  await database
    .prepare(
      "INSERT INTO app_user_invites (deployment_key, email, display_name, role) VALUES ('local', 'member@example.test', 'Invited', 'admin')",
    )
    .run();
  expect(await expectSuccess(await listAppUserDirectory(database, "local"))).toEqual([]);
  // The invite said admin; the groups said member; the groups win.
  expect(await expectSuccess(await syncAppUser(database, "local", member, "member"))).toMatchObject(
    { role: "member", displayName: "Example Member" },
  );
});

test("namespaces are separate", async () => {
  const database = createSqliteD1Database();
  await expectSuccess(await syncAppUser(database, "production", admin, "admin"));
  expect(await expectSuccess(await findAppUser(database, "preview.example", admin.subject))).toBe(
    undefined,
  );
});

test("deleting a cached row keeps at least one administrator", async () => {
  const database = createSqliteD1Database();
  await expectSuccess(await syncAppUser(database, "local", admin, "admin"));
  await expectSuccess(await syncAppUser(database, "local", member, "member"));
  expect(await deleteAppUser(database, "local", admin.email)).toEqual({
    ok: false,
    error: "last-administrator",
  });
  await expectSuccess(await saveAppUserPreferences(database, "local", member.subject, "dark"));
  expect(await expectSuccess(await deleteAppUser(database, "local", member.email))).toBe(undefined);
  expect(
    await expectSuccess(await getAppUserPreferences(database, "local", member.subject)),
  ).toEqual({ colorMode: "system" });
  expect(await deleteAppUser(database, "local", "nobody@example.test")).toEqual({
    ok: false,
    error: "user-not-found",
  });
});
