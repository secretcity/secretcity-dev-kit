import { bindings } from "cf/config";

/** A raw Durable Object namespace binding with no `script_name`, which Cloudflare isolates per Preview. */
export type PreviewOwnDurableObjectBinding = {
  readonly type: "unsafe:durable_object_namespace";
  readonly class_name: string;
};

/**
 * Binds one of this Worker's own Durable Object classes so a Preview gets its own namespace and
 * never production's. `bindings.durableObject` always sets `script_name` (cf 1.0.0-beta.28), and
 * Cloudflare resolves a `script_name` binding to the production namespace, so a Preview that used
 * it would read and write production Durable Objects through production's code. Cloudflare
 * isolates a Preview's Durable Objects only for a same-Worker binding without `script_name`: in
 * Preview mode this returns the raw binding, in production `bindings.durableObject`. For another
 * Worker's class, call `bindings.durableObject` directly (baseline BL-707).
 *
 * @param context - the `ctx` that `defineConfig` passes; only `isPreview` is read.
 * @param worker - this Worker's own `name` in `cloudflare.config.ts`.
 * @param className - the exported Durable Object class.
 */
export function ownDurableObject(
  context: { readonly isPreview: boolean },
  worker: string,
  className: string,
): ReturnType<typeof bindings.durableObject> | PreviewOwnDurableObjectBinding {
  return context.isPreview
    ? { type: "unsafe:durable_object_namespace", class_name: className }
    : bindings.durableObject({ worker, exportName: className });
}
