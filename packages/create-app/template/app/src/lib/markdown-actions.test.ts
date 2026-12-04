import { expect, test } from "vite-plus/test";
import { loadMarkdown, markdownPageFor, markdownPathFor } from "./markdown-actions.tsx";

test("the Markdown path of Home is /index.md and of any other page its path with .md", () => {
  expect(markdownPathFor("/")).toBe("/index.md");
  expect(markdownPathFor("/guides/colour")).toBe("/guides/colour.md");
  expect(markdownPathFor("/kumo")).toBe("/kumo.md");
});

test("only a page whose site-map entry has markdown: true gets the buttons", () => {
  expect(markdownPageFor("/")).toBe("/");
  expect(markdownPageFor("/patterns/tables/")).toBe("/patterns/tables");
  expect(markdownPageFor("/profile")).toBeUndefined();
  expect(markdownPageFor("/admin/users")).toBeUndefined();
  expect(markdownPageFor("/nowhere")).toBeUndefined();
});

const reply = (body: string, type: string, status = 200) =>
  Promise.resolve(new Response(body, { status, headers: { "content-type": type } }));

test("an edition is fetched once and cached", async () => {
  let calls = 0;
  const fetcher = (() => {
    calls += 1;
    return reply("# One", "text/markdown; charset=utf-8");
  }) as typeof fetch;
  expect(await loadMarkdown("/cache-test.md", fetcher)).toBe("# One");
  expect(await loadMarkdown("/cache-test.md", fetcher)).toBe("# One");
  expect(calls).toBe(1);
});

test("a missing file, or the app's HTML fallback, is an error and is not cached", async () => {
  const html = (() => reply("<!doctype html>", "text/html")) as typeof fetch;
  await expect(loadMarkdown("/missing.md", html)).rejects.toThrow(/No Markdown edition/);
  const notFound = (() => reply("no", "text/plain", 404)) as typeof fetch;
  await expect(loadMarkdown("/missing.md", notFound)).rejects.toThrow(/404/);
  const found = (() => reply("# Back", "text/markdown")) as typeof fetch;
  expect(await loadMarkdown("/missing.md", found)).toBe("# Back");
});
