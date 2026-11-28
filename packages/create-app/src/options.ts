import { z } from "zod";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const APP_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/;

/** The generator's options, as `vp create app -- --name chores --tile c ...` passes them. */
export const optionsShape = {
  name: z
    .string()
    .regex(SLUG, "a lowercase slug such as chores")
    .describe("App folder and stack id (apps/<name>, package @secretcity/<name>, Worker name)"),
  app: z
    .string()
    .regex(APP_ID, "a lowercase kebab-case id such as chores")
    .optional()
    .describe("App id; defaults to the name"),
  tile: z
    .string()
    .regex(/^[a-z]$/, "one lowercase letter")
    .describe("The app's tile letter, different from your other apps"),
  kind: z
    .enum(["web", "service"])
    .default("web")
    .describe("web: an app with a UI; service: a headless Worker"),
  description: z.string().trim().min(1).describe("One line on what the app does"),
  title: z.string().trim().min(1).optional().describe("Display name; defaults to the name"),
  repository: z
    .string()
    .regex(REPOSITORY, "an owner/repository coordinate")
    .default("secretcity/secretcity-dev-kit")
    .describe("GitHub repository of the monorepo"),
};

export type CreateAppOptions = z.infer<z.ZodObject<typeof optionsShape>>;

/** The options with defaults filled in: what the file builders read. */
export interface AppIdentity {
  readonly name: string;
  readonly app: string;
  readonly tile: string;
  readonly kind: "web" | "service";
  readonly description: string;
  readonly title: string;
  readonly repository: string;
}

/** "my-chores" becomes "My chores": the display name when none is given. */
export function displayNameFromSlug(name: string): string {
  const words = name.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Fills in the defaults of the optional options. */
export function resolveIdentity(options: CreateAppOptions): AppIdentity {
  return {
    name: options.name,
    app: options.app ?? options.name,
    tile: options.tile,
    kind: options.kind,
    description: options.description,
    title: options.title ?? displayNameFromSlug(options.name),
    repository: options.repository,
  };
}
