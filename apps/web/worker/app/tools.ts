// The tools this app declares: named actions with a description, which its own routes (and, later,
// an assistant) can call. The kit passes this list to each route as `context.tools` and does nothing
// else with it. This file belongs to the app (kit-app.json "paths"); the kit ships it empty.
import type { AppRouteContext } from "./routes.ts";

export interface AppTool {
  /** A short name, lowercase with dashes, unique in this app. */
  readonly name: string;
  /** One sentence saying what the tool does, for the person or assistant choosing it. */
  readonly description: string;
  readonly run: (context: AppRouteContext, input: unknown) => Promise<unknown> | unknown;
}

export const appTools: readonly AppTool[] = [];
