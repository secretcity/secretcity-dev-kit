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
        `export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const cache = yield* Cloudflare.KV.Namespace("Cache", { title: context.name("cache") });
    return { env: { CACHE: cache } };
  });
}`,
      ),
  );
  sh("vp run worker:typecheck");
  sh("vp run baseline:check");
  return {
    final:
      "Declared the Cache namespace in infra/app.ts and returned it as CACHE; alchemy.run.ts is untouched.",
  };
}
