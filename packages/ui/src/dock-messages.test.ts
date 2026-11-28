import { expect, test } from "vite-plus/test";
import { dockContextMessage, readDockFrameMessage } from "./dock-messages.ts";

const ORIGIN = "https://os.example.test";
const frameWindow = { name: "the dock's frame" };

test("the page tells the frame the app, the route and the selected entry, and nothing else", () => {
  const message = dockContextMessage("ops", "/checks", "node/paris-new");
  expect(message).toEqual({
    type: "secretcity.frame.context",
    version: 1,
    app: "ops",
    route: "/checks",
    entry: "node/paris-new",
  });
  expect(Object.keys(message).sort()).toEqual(["app", "entry", "route", "type", "version"]);
});

test("the route is the pathname only: no query string and no fragment cross", () => {
  expect(dockContextMessage("ops", "/checks?token=abc#row-3", undefined).route).toBe("/checks");
  expect(dockContextMessage("ops", "", undefined).route).toBe("/");
  expect(dockContextMessage("ops", "/", "  ").entry).toBeNull();
  expect(dockContextMessage("ops", "/", undefined).entry).toBeNull();
});

test("a message is read only from the configured origin's own frame", () => {
  const ready = { type: "secretcity.dock.ready" };
  expect(
    readDockFrameMessage({ origin: ORIGIN, source: frameWindow, data: ready }, ORIGIN, frameWindow),
  ).toEqual(ready);
  const refused = [
    // another origin, even one that looks alike
    { origin: "https://os.example.test.evil.test", source: frameWindow, data: ready },
    { origin: "http://os.example.test", source: frameWindow, data: ready },
    { origin: "https://os.example.test:8443", source: frameWindow, data: ready },
    { origin: "null", source: frameWindow, data: ready },
    // the right origin, but not the dock's frame
    { origin: ORIGIN, source: { name: "another window" }, data: ready },
    { origin: ORIGIN, source: null, data: ready },
  ];
  for (const event of refused) {
    expect(readDockFrameMessage(event, ORIGIN, frameWindow), event.origin).toBeNull();
  }
  // With no origin configured, or no frame drawn, nothing is read at all.
  expect(
    readDockFrameMessage({ origin: "", source: frameWindow, data: ready }, "", frameWindow),
  ).toBeNull();
  expect(
    readDockFrameMessage({ origin: ORIGIN, source: undefined, data: ready }, ORIGIN, undefined),
  ).toBeNull();
});

test("only the two known messages are read, and a count must be a whole number from 0 to 999", () => {
  const read = (data: unknown) =>
    readDockFrameMessage({ origin: ORIGIN, source: frameWindow, data }, ORIGIN, frameWindow);
  expect(read({ type: "secretcity.dock.waiting", count: 3 })).toEqual({
    type: "secretcity.dock.waiting",
    count: 3,
  });
  expect(read({ type: "secretcity.dock.waiting", count: 0 })).toEqual({
    type: "secretcity.dock.waiting",
    count: 0,
  });
  for (const data of [
    null,
    "secretcity.dock.ready",
    42,
    {},
    { type: "navigate", href: "https://evil.test" },
    { type: "secretcity.frame.context", app: "ops" },
    { type: "secretcity.dock.waiting" },
    { type: "secretcity.dock.waiting", count: "3" },
    { type: "secretcity.dock.waiting", count: 1.5 },
    { type: "secretcity.dock.waiting", count: -1 },
    { type: "secretcity.dock.waiting", count: 1000 },
  ]) {
    expect(read(data), JSON.stringify(data)).toBeNull();
  }
  // Extra fields on a known message are dropped, not passed on.
  expect(read({ type: "secretcity.dock.ready", href: "https://evil.test" })).toEqual({
    type: "secretcity.dock.ready",
  });
});
