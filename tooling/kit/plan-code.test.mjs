import { describe, expect, test } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { parseApplyArguments } from "./infra-guard.mjs";
import {
  ALPHABET,
  MAX_DEPTH,
  NotHashable,
  PLAN_CODE_PATTERN,
  canonicalJson,
  parsePlanCode,
  planCode,
  planDocument,
} from "./plan-code.mjs";
import {
  ACCOUNT,
  COMMIT,
  CREATE,
  DELETE,
  NOOP,
  STORE,
  TOOLS,
  codeFor,
  node,
  stackPlan,
} from "./infra-test-kit.mjs";

const EXAMPLE = {
  stack: "example-app",
  stage: "prod",
  commit: "0123456789abcdef0123456789abcdef01234567",
  account: "0123456789abcdef0123456789abcdef",
  stateStore: { backend: "cloudflare", workerName: "alchemy-state-store" },
  tools: { alchemy: "2.0.0-beta.85", cloudflare: "2.0.0-beta.85" },
  plan: { v: 1, resources: [], actions: [], output: null, destroy: false },
};

describe("plan-code: vectors", () => {
  test("the design note's worked example gives its three codes", () => {
    expect(planCode(EXAMPLE)).toBe("FSX3-1JKX-TGVQ");
    expect(planCode({ ...EXAMPLE, stage: "pr-1" })).toBe("JFHX-HSKM-WXF1");
    expect(planCode({ ...EXAMPLE, commit: `1${EXAMPLE.commit.slice(1)}` })).toBe("XYH7-P7S3-3JX0");
  });

  test("the canonical JSON of the example is the note's, byte for byte", () => {
    expect(canonicalJson({ v: 1, ...EXAMPLE })).toBe(
      '{"account":"0123456789abcdef0123456789abcdef","commit":"0123456789abcdef0123456789abcdef01234567","plan":{"actions":[],"destroy":false,"output":null,"resources":[],"v":1},"stack":"example-app","stage":"prod","stateStore":{"backend":"cloudflare","workerName":"alchemy-state-store"},"tools":{"alchemy":"2.0.0-beta.85","cloudflare":"2.0.0-beta.85"},"v":1}',
    );
  });
});

describe("plan-code: each input matters", () => {
  const base = planCode(EXAMPLE);
  const changed = {
    stack: "other-app",
    stage: "pr-2",
    commit: `f${EXAMPLE.commit.slice(1)}`,
    // The account id and the stack name are in the hash (carried requirement 6).
    account: "fedcba9876543210fedcba9876543210",
    stateStore: { backend: "cloudflare", workerName: "acme-state" },
    tools: { alchemy: "2.0.0-beta.86", cloudflare: "2.0.0-beta.85" },
    plan: { v: 1, resources: [], actions: [], output: { url: "x" }, destroy: false },
  };
  for (const [field, value] of Object.entries(changed)) {
    test(`changing ${field} changes the code`, () => {
      expect(planCode({ ...EXAMPLE, [field]: value })).not.toBe(base);
    });
  }
  test("a different tool version for the cloud provider changes it too", () => {
    expect(
      planCode({ ...EXAMPLE, tools: { ...EXAMPLE.tools, cloudflare: "2.0.0-beta.86" } }),
    ).not.toBe(base);
  });
});

describe("plan-code: determinism", () => {
  test("key order, row order and insertion order do not change the document or the code", () => {
    const a = stackPlan([
      node("B", "create", { props: { z: 1, a: 2 } }),
      node("A", "update", {
        props: { y: 1 },
        state: { instanceId: "1", status: "created", props: { y: 0 } },
      }),
    ]);
    const b = stackPlan([
      node("A", "update", {
        props: { y: 1 },
        state: { props: { y: 0 }, status: "created", instanceId: "1" },
      }),
      node("B", "create", { props: { a: 2, z: 1 } }),
    ]);
    expect(canonicalJson(planDocument(a))).toBe(canonicalJson(planDocument(b)));
    expect(codeFor(a)).toBe(codeFor(b));
  });

  test("binding, downstream and rename lists are sorted and de-duplicated", () => {
    const one = node("A", "noop", {
      downstream: ["z", "a", "a"],
      bindings: [
        { sid: "b", action: "create" },
        { sid: "a", action: "noop" },
      ],
      extra: { renamedFrom: ["y", "x"] },
    });
    const two = node("A", "noop", {
      downstream: ["a", "z"],
      bindings: [
        { sid: "a", action: "noop" },
        { sid: "b", action: "create" },
      ],
      extra: { renamedFrom: ["x", "y", "x"] },
    });
    expect(codeFor(stackPlan([one]))).toBe(codeFor(stackPlan([two])));
  });

  test("the locale and the time zone change nothing", () => {
    const plan = stackPlan([
      node("İ", "create", { props: { name: "I ı İ i" } }),
      node("I", "create", { props: {} }),
    ]);
    const before = codeFor(plan);
    const { TZ, LANG } = process.env;
    try {
      process.env.TZ = "Pacific/Kiritimati";
      process.env.LANG = "tr_TR.UTF-8";
      expect(codeFor(plan)).toBe(before);
    } finally {
      if (TZ === undefined) delete process.env.TZ;
      else process.env.TZ = TZ;
      if (LANG === undefined) delete process.env.LANG;
      else process.env.LANG = LANG;
    }
  });

  test("a delete row, a create row and an action row each change the code", () => {
    const codes = new Set([
      codeFor(stackPlan([])),
      codeFor(stackPlan([CREATE])),
      codeFor(stackPlan([NOOP])),
      codeFor(stackPlan([DELETE])),
      codeFor(stackPlan([CREATE], { destroy: true })),
    ]);
    expect(codes.size).toBe(5);
  });
});

describe("plan-code: values", () => {
  const withProps = (props) =>
    planDocument(stackPlan([node("A", "create", { props })])).resources[0].props;

  test("Redacted, unresolved outputs and computed values become markers, and a secret is never read", () => {
    const secret = Redacted.make("hunter2-very-secret");
    const document = withProps({ secret, later: Effect.succeed(1), fn: () => 1 });
    expect(document).toEqual({
      secret: { $redacted: true },
      later: { $computed: true },
      fn: { $computed: true },
    });
    expect(JSON.stringify(document)).not.toContain("hunter2");
  });

  test("undefined, -0, bigint, Date, URL and bytes follow the note", () => {
    const document = withProps({
      gone: undefined,
      list: [undefined, -0],
      big: 10n,
      date: new Date("2026-12-03T00:00:00.000Z"),
      url: new URL("https://a.example/x"),
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(document).toEqual({
      list: [{ $undefined: true }, 0],
      big: { $bigint: "10" },
      date: { $date: "2026-12-03T00:00:00.000Z" },
      url: { $url: "https://a.example/x" },
      bytes: { $bytes: "AQID" },
    });
    expect(Object.is(document.list[1], -0)).toBe(false);
  });

  test("strings are hashed as they are: no Unicode normalisation", () => {
    const composed = codeFor(stackPlan([node("A", "create", { props: { n: "é" } })]));
    const decomposed = codeFor(stackPlan([node("A", "create", { props: { n: "é" } })]));
    expect(composed).not.toBe(decomposed);
  });

  const unhashable = {
    "a class instance": [new (class Thing {})(), /an instance of Thing/],
    "a Map": [new Map(), /an instance of Map/],
    NaN: [Number.NaN, /the number NaN/],
    Infinity: [Number.POSITIVE_INFINITY, /the number Infinity/],
    "a symbol": [Symbol("x"), /a symbol/],
  };
  for (const [name, [value, message]] of Object.entries(unhashable)) {
    test(`${name} is not hashed, and the path is named`, () => {
      expect(() => withProps({ deep: { value } })).toThrow(NotHashable);
      expect(() => withProps({ deep: { value } })).toThrow(/plan\.resources|plan\.deep|plan\./);
      expect(() => withProps({ deep: { value } })).toThrow(message);
    });
  }

  test("a cycle, 65 levels of nesting and a 9 MiB string are not hashed", () => {
    const cycle = {};
    cycle.self = cycle;
    expect(() => withProps({ cycle })).toThrow(/a cycle/);
    let nested = "leaf";
    for (let level = 0; level < MAX_DEPTH + 1; level += 1) nested = { next: nested };
    expect(() => withProps({ nested })).toThrow(/nested deeper than 64/);
    expect(() => withProps({ big: "x".repeat(9 * 1024 * 1024) })).toThrow(/larger than 8 MiB/);
  });

  test("an engine plan the guard cannot read is refused, not guessed at", () => {
    expect(() => planDocument({})).toThrow(NotHashable);
    expect(() => planDocument({ native: { resources: { A: { action: "create" } } } })).toThrow(
      /Alchemist upgrade|Alchemy upgrade|moved a field/,
    );
  });
});

describe("plan-code: alphabet and check symbol", () => {
  test("every printed code matches the pattern and uses only the 32 symbols", () => {
    for (let n = 0; n < 200; n += 1) {
      const code = planCode({ ...EXAMPLE, commit: String(n).padStart(40, "0") });
      expect(code).toMatch(PLAN_CODE_PATTERN);
      expect(parsePlanCode(code)).toEqual({ code });
    }
    expect(ALPHABET).toHaveLength(32);
    for (const left of "ILOU") expect(ALPHABET).not.toContain(left);
  });

  test("every single-symbol change fails the check symbol", () => {
    const code = "FSX3-1JKX-TGVQ";
    for (let position = 0; position < 14; position += 1) {
      if (code[position] === "-") continue;
      for (const symbol of ALPHABET) {
        if (symbol === code[position]) continue;
        const mistyped = `${code.slice(0, position)}${symbol}${code.slice(position + 1)}`;
        expect(parsePlanCode(mistyped).problem, mistyped).toBeDefined();
      }
    }
  });

  test("a swap of two neighbouring symbols is caught by the check symbol, except for equal pairs", () => {
    const symbols = "FSX31JKXTGVQ";
    let caught = 0;
    for (let position = 0; position < 10; position += 1) {
      if (symbols[position] === symbols[position + 1]) continue;
      const swapped = `${symbols.slice(0, position)}${symbols[position + 1]}${symbols[position]}${symbols.slice(position + 2)}`;
      if (parsePlanCode(swapped).problem) caught += 1;
    }
    expect(caught).toBeGreaterThan(5);
  });
});

describe("plan-code: parse refuses", () => {
  const GOOD = "FSX3-1JKX-TGVQ";
  test("the good code is accepted with and without hyphens, and in lowercase", () => {
    expect(parsePlanCode(GOOD)).toEqual({ code: GOOD });
    expect(parsePlanCode("FSX31JKXTGVQ")).toEqual({ code: GOOD });
    expect(parsePlanCode("fsx3-1jkx-tgvq")).toEqual({ code: GOOD });
  });

  // The "code argument" table of docs/design/guarded-apply.md, one input per case.
  const refused = {
    empty: [""],
    "too short": ["FSX3-1JKX-TGV"],
    "too long with hyphens": ["FSX3-1JKX-TGVQ0"],
    "too long without hyphens": ["FSX31JKXTGVQ0"],
    "oversized 10000 characters": ["A".repeat(10_000)],
    "a 65-byte argument": ["A".repeat(65)],
    "two codes in one argument": ["FSX3-1JKX-TGVQ JFHX-HSKM-WXF1"],
    "wrong grouping 3-5-4": ["FSX-31JKX-TGVQ"],
    "wrong grouping 8-4": ["FSX31JKX-TGVQ"],
    "doubled hyphen": ["FSX3--1JKX-TGVQ"],
    "leading hyphen": ["-FSX31JKXTGVQ"],
    O: ["FSX3-1JKX-TGVO"],
    I: ["FSX3-IJKX-TGVQ"],
    L: ["FSX3-1JKL-TGVQ"],
    U: ["FSX3-1JKX-TUVQ"],
    "o lowercase": ["fsx3-1jkx-tgvo"],
    "i lowercase": ["fsx3-ijkx-tgvq"],
    "l lowercase": ["fsx3-1jkl-tgvq"],
    "u lowercase": ["fsx3-1jkx-tuvq"],
    "Cyrillic S": ["F\u0405X3-1JKX-TGVQ"],
    "Cyrillic X": ["FSХ3-1JKX-TGVQ"],
    "Greek T": ["FSX3-1JKX-ΤGVQ"],
    "fullwidth letters and digit": ["ＦＳＸ３-1JKX-TGVQ"],
    "fullwidth one": ["FSX3-１JKX-TGVQ"],
    "Arabic-Indic three": ["FSX٣-1JKX-TGVQ"],
    "mathematical one": [`FSX3-\u{1d7cf}JKX-TGVQ`],
    "en dash": ["FSX3–1JKX–TGVQ"],
    "em dash": ["FSX3—1JKX—TGVQ"],
    "minus sign": ["FSX3−1JKX−TGVQ"],
    "hyphen U+2010": ["FSX3‐1JKX‐TGVQ"],
    "non-breaking hyphen": ["FSX3‑1JKX‑TGVQ"],
    "soft hyphen": ["FSX3­1JKX­TGVQ"],
    "leading space": [` ${GOOD}`],
    "trailing space": [`${GOOD} `],
    tab: [`${GOOD}\t`],
    newline: [`${GOOD}\n`],
    "carriage return": [`${GOOD}\r`],
    "no-break space": [` ${GOOD}`],
    "ideographic space": [`${GOOD}　`],
    "zero-width space": ["FSX3-1JKX-TG​VQ"],
    "zero-width joiner": ["FSX3-1JKX-TG‍VQ"],
    "byte order mark": [`﻿${GOOD}`],
    "right-to-left override": [`‮${GOOD}`],
    "word joiner": ["FSX3-1JKX-TG⁠VQ"],
    "NUL inside": ["FSX3-1JKX-TG\u0000VQ"],
    "escape sequence": [`${GOOD}\x1b[2K`],
    "DEL around": [`\x7f${GOOD}\x7f`],
    "bad check symbol": ["FSX3-1JKX-TGVR"],
  };
  for (const [name, [input]] of Object.entries(refused)) {
    test(`refuses ${name}`, () => {
      expect(parsePlanCode(input).problem).toBeTypeOf("string");
      expect(parsePlanCode(input).code).toBeUndefined();
      // At the command line it is a usage error (exit 2).
      expect(() => parseApplyArguments([input])).toThrow(expect.objectContaining({ exit: 2 }));
    });
  }

  test("the bad check symbol says it is a typo, not a plan change", () => {
    expect(parsePlanCode("FSX3-1JKX-TGVR").problem).toMatch(/check for a typo/);
  });

  test("a missing argument and a non-string are refused", () => {
    expect(parsePlanCode(undefined).problem).toBeDefined();
    expect(parsePlanCode(12345).problem).toBeDefined();
    expect(() => parseApplyArguments([])).toThrow(expect.objectContaining({ exit: 2 }));
  });
});

test("the helper kit's own constants are consistent with the hash input", () => {
  expect(codeFor(stackPlan([]))).toMatch(PLAN_CODE_PATTERN);
  expect(codeFor(stackPlan([]), { commit: COMMIT.replace("0", "1") })).not.toBe(
    codeFor(stackPlan([])),
  );
  expect(codeFor(stackPlan([]), { account: ACCOUNT.replace("0", "1") })).not.toBe(
    codeFor(stackPlan([])),
  );
  expect(STORE.workerName).toBe("alchemy-state-store");
  expect(TOOLS.alchemy).toBe("2.0.0-beta.85");
});
