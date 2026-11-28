import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AVATAR_SIZES, Avatar, initialsOf } from "./avatar.tsx";

const person = { displayName: "Ada Lovelace" };

test("a person gets initials, never a photo, and the box is square and decorative", () => {
  const markup = renderToStaticMarkup(<Avatar person={person} />);
  expect(markup).toContain(">AL<");
  expect(markup).not.toContain("<img");
  expect(markup).toContain("rounded-none");
  expect(markup).toContain('aria-hidden="true"');
});

test("the preferred name drives the initials", () => {
  const markup = renderToStaticMarkup(<Avatar person={{ ...person, preferredName: "Bo" }} />);
  expect(markup).toContain(">B<");
});

test("every size renders its own box", () => {
  for (const size of AVATAR_SIZES) {
    expect(renderToStaticMarkup(<Avatar person={person} size={size} />)).toContain(
      `data-avatar-size="${size}"`,
    );
  }
});

test("initials handle one word, many words and empty names", () => {
  expect(initialsOf("Madonna")).toBe("M");
  expect(initialsOf("Mary Jane van Dyke")).toBe("MD");
  expect(initialsOf("  ")).toBe("?");
});
