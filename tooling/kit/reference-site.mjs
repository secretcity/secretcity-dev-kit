// The reference site's scripts (docs/reference-site.md).
//
//   vp -C apps/reference run plan            offline plan of the site's own stack; nothing is contacted
//   vp -C apps/reference run release-check   read-only: this checkout is the release branch, at its tag
//
// Neither applies anything. The site's live plan and its apply are the guarded commands
// (`infra:plan` and `infra:apply`), run by the owner from the `release` branch; this file does not
// reimplement them.
import { REFERENCE_DOMAIN_VARIABLE } from "../../apps/reference/stack-settings.ts";
import { evaluateReferenceStack, renderReferencePlan } from "./reference-plan.mjs";
import { readRelease } from "./reference-release.mjs";

const [mode, ...rest] = process.argv.slice(2);
if (rest.length > 0 || !["plan", "release-check"].includes(mode ?? "")) {
  console.error("usage: node tooling/kit/reference-site.mjs <plan|release-check>");
  process.exit(2);
}

if (mode === "plan") {
  try {
    // The domain switch is read from the environment, as the stack reads it, so a person can
    // preview the plan with the domain on: KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp -C apps/reference run plan
    const env = { [REFERENCE_DOMAIN_VARIABLE]: process.env[REFERENCE_DOMAIN_VARIABLE] ?? "" };
    console.log(renderReferencePlan(evaluateReferenceStack(env)));
  } catch (error) {
    console.error(`STOP: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
} else {
  const release = readRelease();
  if (release.problems.length > 0) {
    for (const problem of release.problems) console.error(`STOP: ${problem}`);
    process.exit(1);
  }
  console.log(`Release ${release.tag} at ${release.head}: clean, and the commit of the tag.`);
}
