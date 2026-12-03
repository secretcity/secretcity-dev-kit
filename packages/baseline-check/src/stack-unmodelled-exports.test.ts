// Every top-level name the installed `@alchemy.run/cloudflare` exports is either modelled by the
// recorder (cloudflare-modelled.mjs) or a refusing stand-in (cloudflare-unmodelled.mjs, generated),
// so a stack that reaches something the checker does not model is refused, naming it. A new export
// in a newer release fails here until the generated file is refreshed.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";

// The evaluator's own files are plain JavaScript; load them untyped.
const load = (name: string) => import(new URL(`./stack-evaluator/${name}`, import.meta.url).href);
const { render, unmodelledMembers, unmodelledNames } = await load("generate-unmodelled.mjs");
const modelled: Record<string, unknown> = await load("cloudflare-modelled.mjs");
const { refuse } = await load("refuse.mjs");

const REGENERATE = "node packages/baseline-check/src/stack-evaluator/generate-unmodelled.mjs";
const generated = new URL("./stack-evaluator/cloudflare-unmodelled.mjs", import.meta.url);

describe("the recorder's view of the real package's exports", () => {
  test(`every real export is modelled or refused (regenerate with: ${REGENERATE})`, async () => {
    const expected = render(await unmodelledNames(), await unmodelledMembers());
    expect(readFileSync(generated, "utf8")).toBe(expected);
  });

  test("every member of a modelled namespace is modelled or refused, so a new member is noticed", async () => {
    const real = await import("@alchemy.run/cloudflare");
    const generatedMembers = (await load("cloudflare-unmodelled.mjs")).unmodelledMembers;
    for (const [family, members] of Object.entries(
      modelled.modelledMembers as Record<string, string[]>,
    )) {
      const seen = Object.keys((real as unknown as Record<string, object>)[family] ?? {});
      const accounted = new Set([...members, ...generatedMembers[family]]);
      expect(
        seen.filter((member) => !accounted.has(member)),
        family,
      ).toEqual([]);
    }
  });

  test("a namespace refuses every member it does not model, naming <Family>.<Member>", () => {
    const D1 = modelled.D1 as Record<string, unknown>;
    expect(typeof D1.Database).toBe("function");
    expect(() => (D1.QueryDatabase as () => void)()).toThrow(/Cloudflare\.D1\.QueryDatabase/);
    expect(() => (D1.NotARealMember as () => void)()).toThrow(/Cloudflare\.D1\.NotARealMember/);
  });

  test("a name is never both modelled and refused", async () => {
    const refused = new Set(await unmodelledNames());
    expect(Object.keys(modelled).filter((name) => refused.has(name))).toEqual([]);
  });

  test("the families the stack reaches are modelled", () => {
    for (const name of ["Website", "Worker", "D1", "R2", "KV", "Queues", "Access", "Hyperdrive"]) {
      expect(Object.keys(modelled)).toContain(name);
    }
  });
});

describe("a refusing stand-in", () => {
  const standIn = refuse("AiGateway");

  test("throws, naming it, when called, constructed, read from or yielded", () => {
    expect(() => (standIn as unknown as () => void)()).toThrow(/Cloudflare\.AiGateway/);
    expect(() => new (standIn as unknown as new () => void)()).toThrow(/Cloudflare\.AiGateway/);
    expect(() => (standIn as unknown as { Gateway: unknown }).Gateway).toThrow(
      /Cloudflare\.AiGateway\.Gateway/,
    );
    expect(() => [...(standIn as unknown as Iterable<unknown>)]).toThrow(/Cloudflare\.AiGateway/);
  });
});
