import { expect, test } from "vite-plus/test";
import { readSelection, readingsAt } from "./patterns-readings-page.tsx";

test("deep links accept only known services and whole minutes inside the sample", () => {
  const valid = { minute: 0, service: "b", detail: true };
  expect(readSelection(valid)).toEqual(valid);
  for (const minute of [-1, 31, 1.2, NaN, "0", null]) {
    expect(readSelection({ minute, service: "constructor", detail: "false" })).toEqual({
      minute: 19,
      service: "a",
      detail: false,
    });
  }
});
test("a different minute changes the actual services under review", () => {
  const affected = (m: number) =>
    readingsAt(m)
      .filter((r) => r.state !== "normal")
      .map((r) => r.id);
  expect(affected(19)).toEqual(["a", "b"]);
  expect(affected(7)).toEqual(["c"]);
  expect(affected(25)).toEqual([]);
  expect(readingsAt(26)[1]).toMatchObject({ state: "failed", ms: null });
  expect(readingsAt(26)[2]?.state).toBe("partial");
});
