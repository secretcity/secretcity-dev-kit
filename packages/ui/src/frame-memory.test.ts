import { expect, test } from "vite-plus/test";
import {
  frameMemoryKey,
  readRememberedOpen,
  rememberOpen,
  type FrameStorage,
} from "./frame-memory.ts";

function memoryStorage(): FrameStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

test("the rail and the dock are remembered per app", () => {
  expect(frameMemoryKey("ops", "rail")).toBe("secretcity.frame.ops.rail");
  expect(frameMemoryKey("finance", "dock")).toBe("secretcity.frame.finance.dock");
  const storage = memoryStorage();
  rememberOpen(storage, "ops", "rail", false);
  rememberOpen(storage, "ops", "dock", true);
  expect(readRememberedOpen(storage, "ops", "rail", true)).toBe(false);
  expect(readRememberedOpen(storage, "ops", "dock", false)).toBe(true);
  // Another app has its own memory.
  expect(readRememberedOpen(storage, "finance", "rail", true)).toBe(true);
  expect(readRememberedOpen(storage, "finance", "dock", false)).toBe(false);
});

test("with nothing remembered, or a value it did not write, the frame takes the default", () => {
  const storage = memoryStorage();
  expect(readRememberedOpen(storage, "ops", "dock", false)).toBe(false);
  expect(readRememberedOpen(storage, "ops", "rail", true)).toBe(true);
  storage.values.set("secretcity.frame.ops.dock", "true");
  expect(readRememberedOpen(storage, "ops", "dock", false)).toBe(false);
});

test("the frame works without storage, and when storage throws", () => {
  expect(readRememberedOpen(undefined, "ops", "rail", true)).toBe(true);
  expect(() => rememberOpen(undefined, "ops", "rail", false)).not.toThrow();
  const blocked: FrameStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  expect(readRememberedOpen(blocked, "ops", "dock", false)).toBe(false);
  expect(() => rememberOpen(blocked, "ops", "dock", true)).not.toThrow();
});
