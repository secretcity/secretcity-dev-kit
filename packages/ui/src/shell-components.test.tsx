import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { Callout } from "./callout.tsx";
import { CurrentUserMenu } from "./current-user-menu.tsx";
import { EmptyState } from "./empty-state.tsx";
import { ProfileFieldRow, ProfileLinkList, ProfileSection } from "./profile-section.tsx";

test("the user menu is disabled until the person loads and is named after them after", () => {
  const loading = renderToStaticMarkup(
    <CurrentUserMenu colorMode="system" onColorModeChange={() => {}} person={null} />,
  );
  expect(loading).toContain('aria-label="Account menu"');
  expect(loading).toContain("disabled");

  const loaded = renderToStaticMarkup(
    <CurrentUserMenu
      colorMode="dark"
      profileHref="/profile"
      onColorModeChange={() => {}}
      person={{ displayName: "Ada Lovelace", preferredName: "Ada" }}
    />,
  );
  expect(loaded).toContain('aria-label="Account menu for Ada"');
  expect(loaded).toContain(">Ada<");
});

test("a profile section names its landmark; field rows pair a term with its value", () => {
  const markup = renderToStaticMarkup(
    <ProfileSection title="About" description="Shown to other people.">
      <dl>
        <ProfileFieldRow label="Headline" hint="Up to 120 characters">
          Mathematician
        </ProfileFieldRow>
      </dl>
    </ProfileSection>,
  );
  expect(markup).toContain('aria-label="About"');
  expect(markup).toContain("<dt");
  expect(markup).toContain("<dd");
});

test("the link list is read-only by default and shows remove and add controls on request", () => {
  const links = [{ label: "Notes", url: "https://example.com", kind: "website" as const }];
  const readOnly = renderToStaticMarkup(<ProfileLinkList links={links} />);
  expect(readOnly).not.toContain("<button");
  const editable = renderToStaticMarkup(
    <ProfileLinkList links={links} onAdd={() => {}} onRemove={() => {}} />,
  );
  expect(editable).toContain('aria-label="Remove Notes"');
  expect(editable).toContain("Add link");
  expect(renderToStaticMarkup(<ProfileLinkList links={[]} />)).toContain("No links yet.");
});

test("only a critical callout is read out as an alert and takes the red wash", () => {
  const note = renderToStaticMarkup(<Callout>Plain</Callout>);
  expect(note).toContain('role="note"');
  expect(note).not.toContain("red-wash");
  const warning = renderToStaticMarkup(<Callout kind="warning">Careful</Callout>);
  expect(warning).not.toContain("red-wash");
  const critical = renderToStaticMarkup(<Callout kind="critical">Broken</Callout>);
  expect(critical).toContain('role="alert"');
  expect(critical).toContain("bg-red-wash");
  expect(critical).toContain(">Critical<");
});

test("an empty state carries its title, description and action", () => {
  const markup = renderToStaticMarkup(
    <EmptyState title="No invoices yet" description="Add one." action={<a href="/new">New</a>} />,
  );
  expect(markup).toContain("No invoices yet");
  expect(markup).toContain("Add one.");
  expect(markup).toContain('href="/new"');
});
