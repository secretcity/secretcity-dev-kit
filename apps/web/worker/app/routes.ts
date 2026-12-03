// This app's own Worker routes. The kit's Worker calls each handler in `appRoutes`, in order, after the
// person has signed in and has a role, and before it answers "not found". A handler returns a Response
// to answer the request, or `undefined` to pass it on. This file belongs to the app (kit-app.json
// "paths"); the kit ships it empty and never edits it. docs/upgrades.md says what goes where.
import type { AppUser } from "@secretcity/app-worker/directory";
import type { AppWorkerEnvironment } from "../types.ts";
import type { AppTool } from "./tools.ts";

/** What the kit hands an app route: the request, the Worker's bindings, and the person who signed in. */
export interface AppRouteContext {
  readonly request: Request;
  readonly url: URL;
  readonly env: AppWorkerEnvironment;
  /** The deployment key to scope every D1 query by (`local`, `production`, or a Preview's host). */
  readonly deploymentKey: string;
  readonly user: AppUser;
  /** The tools this app declares in `./tools.ts`. */
  readonly tools: readonly AppTool[];
}

export type AppRouteHandler = (
  context: AppRouteContext,
) => Promise<Response | undefined> | Response | undefined;

export const appRoutes: readonly AppRouteHandler[] = [];
