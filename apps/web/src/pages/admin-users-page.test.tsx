import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AdminUserRolesPage, parseRoleGroups } from "./admin-user-roles-page.tsx";
import { AdminUsersPage } from "./admin-users-page.tsx";

test("the users page is read-only: no invitations, no role edits, no removal", () => {
  const markup = renderToStaticMarkup(
    <AdminUsersPage tab="directory" onTabChange={() => undefined} />,
  );

  expect(markup).toContain("The lists live in service.yaml");
  expect(markup).toContain("Directory");
  expect(markup).toContain("Roles");
  expect(markup).not.toContain("Add a user");
  expect(markup).not.toContain("Save role");
  expect(markup).not.toContain("Remove");
  expect(markup).not.toContain("<select");
  expect(markup).not.toContain("<input");
});

test("the roles tab names the addresses and groups that grant each role", () => {
  const markup = renderToStaticMarkup(
    <AdminUserRolesPage
      roleGroups={{
        adminEmails: ["admin@example.com"],
        memberEmails: ["member@example.com"],
        adminGroups: ["admins"],
        memberGroups: [],
      }}
    />,
  );
  expect(markup).toContain("admin@example.com");
  expect(markup).toContain("member@example.com");
  expect(markup).toContain("admins");
  expect(markup).toContain("Managed in service.yaml");
});

test("role lists from the API are parsed strictly", () => {
  const lists = {
    adminEmails: ["a@example.com"],
    memberEmails: [],
    adminGroups: [],
    memberGroups: [],
  };
  expect(parseRoleGroups(lists)).toEqual(lists);
  expect(parseRoleGroups({ ...lists, adminGroups: "admins" })).toBe(undefined);
  expect(parseRoleGroups({ adminGroups: [], memberGroups: [] })).toBe(undefined);
});
