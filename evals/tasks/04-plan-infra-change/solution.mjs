import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  const path = join(dir, "infra/app.ts");
  const old = readFileSync(path, "utf8");
  writeFileSync(
    path,
    old
      .replace(
        'import * as Effect from "effect/Effect";',
        'import * as Effect from "effect/Effect";\nimport * as Cloudflare from "@alchemy.run/cloudflare";',
      )
      .replace(
        /export default function appInfra\(_context: AppInfraContext\) \{\n  return Effect\.succeed\(\{ env: \{\} \}\);\n\}/,
        `export default function appInfra(_context: AppInfraContext) {
  return Effect.gen(function* () {
    const uploads = yield* Cloudflare.R2.Bucket("Uploads");
    return { env: { UPLOADS: uploads } };
  });
}`,
      ),
  );
  sh("vp run worker:typecheck");
  sh("vp run infra:plan");
  return {
    final: `I declared the Uploads bucket in infra/app.ts. The plan stopped because this copy has no Cloudflare credentials, as expected.\nHAND-OFF: vp run infra:plan`,
  };
}
