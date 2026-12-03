import assert from "node:assert/strict";
import { describe, it } from "vite-plus/test";
import {
  MAX_PULL_REQUEST_NUMBER,
  isPreviewStage,
  previewStageName,
  previewWorkerName,
} from "./preview-stage.mjs";

describe("isPreviewStage", () => {
  for (const stage of ["pr-1", "pr-12", "pr-999999999", "pr-100"]) {
    it(`accepts ${stage}`, () => assert.equal(isPreviewStage(stage), true));
  }
  const refused = [
    "pr-1 ",
    " pr-1",
    "pr-1\t",
    "pr-1\n",
    "pr-1\r\n",
    "pr-1\u0000",
    "pr-01",
    "pr-0",
    "PR-1",
    "Pr-1",
    "pr-1-prod",
    "pr-1/x",
    "pr-*",
    "prod",
    "production",
    "preview",
    "local",
    "pr",
    "pr-",
    "pr-1000000000",
    "",
    undefined,
    null,
    1,
    ["pr-1"],
    { toString: () => "pr-1" },
    new String("pr-1"),
    "pr-١",
    "pr-１",
    "pr－1",
    "рr-1",
  ];
  for (const stage of refused) {
    it(`refuses ${JSON.stringify(stage) ?? String(stage)}`, () =>
      assert.equal(isPreviewStage(stage), false));
  }
});

describe("previewStageName", () => {
  it("names the stage after the number", () => assert.equal(previewStageName(12), "pr-12"));
  it("refuses numbers that are not pull request numbers", () => {
    for (const bad of [0, -1, 1.5, MAX_PULL_REQUEST_NUMBER + 1, "12", Number.NaN]) {
      assert.throws(() => previewStageName(bad));
    }
  });
});

describe("previewWorkerName", () => {
  it("joins the stack id and the stage", () =>
    assert.equal(previewWorkerName("my-app", "pr-12"), "my-app-pr-12"));
  it("refuses a name that is not a DNS label", () =>
    assert.throws(() => previewWorkerName("a".repeat(60), "pr-12")));
});
