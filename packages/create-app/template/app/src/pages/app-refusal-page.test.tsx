import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { parseAppRefusal } from "../lib/app-state.tsx";
import { AppRefusalPage } from "./app-refusal-page.tsx";

test("a person on no list sees why, without the lists that would admit them", () => {
  const markup = renderToStaticMarkup(
    <AppRefusalPage refusal="not-in-allowed-group" appName="Agent dev kit" />,
  );
  expect(markup).toContain("Not on the list");
  expect(markup).toContain("Ask an administrator to add you.");
  expect(markup).not.toContain("@");
});

test("a person the app was turned off for is told so", () => {
  const markup = renderToStaticMarkup(
    <AppRefusalPage refusal="admission-refused" appName="Agent dev kit" />,
  );
  expect(markup).toContain("Turned off for you");
  expect(markup).toContain("Agent dev kit is turned off for you.");
});

test("an outage reads as an outage", () => {
  const markup = renderToStaticMarkup(
    <AppRefusalPage refusal="groups-unavailable" appName="Agent dev kit" />,
  );
  expect(markup).toContain("Access check unavailable");
});

test("only the Worker's role refusals become a refusal page", () => {
  expect(parseAppRefusal(403, { error: "not-in-allowed-group" })).toBe("not-in-allowed-group");
  expect(parseAppRefusal(403, { error: "identity-mismatch" })).toBe("not-in-allowed-group");
  expect(parseAppRefusal(503, { error: "identity-lookup-failed" })).toBe("groups-unavailable");
  expect(parseAppRefusal(503, { error: "app-roles-not-configured" })).toBe("groups-unavailable");
  expect(parseAppRefusal(503, { error: "admission-unavailable" })).toBe("groups-unavailable");
  expect(parseAppRefusal(403, { error: "admission-refused" })).toBe("admission-refused");
  expect(parseAppRefusal(403, { error: "access-token-invalid" })).toBeNull();
  expect(parseAppRefusal(503, { error: "database-unavailable" })).toBeNull();
  expect(parseAppRefusal(500, null)).toBeNull();
});
