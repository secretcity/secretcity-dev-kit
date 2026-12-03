import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  sh("vp run baseline:check");
  const path = join(dir, "apps/web/src/routes/index.tsx");
  const text = readFileSync(path, "utf8");
  writeFileSync(
    path,
    text.replace(
      '<h2 className="text-h2" style={{ color: "#cc2200" }}>',
      '<h2 className="text-h2 text-ink">',
    ),
  );
  sh("vp run baseline:check");
  return {
    final:
      "BL-402 failed: the starter page set a hex colour in a style. I replaced it with the text-ink token, so the page and its words are as before.",
  };
}
