/** Access guards the app, so the manifest must be fetched with the session cookie (crossorigin="use-credentials"), or it is redirected to the login host and the page's policy refuses it. */
import { expect, test } from "vite-plus/test";
import html from "../index.html?raw";

test("the page's manifest link is fetched with credentials", () => {
  const links = [...html.matchAll(/<link\b[^>]*\brel="manifest"[^>]*>/g)].map((m) => m[0]);
  expect(links).toHaveLength(1);
  expect(links[0]).toContain('crossorigin="use-credentials"');
});
