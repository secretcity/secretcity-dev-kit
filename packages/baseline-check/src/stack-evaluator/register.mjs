import { register } from "node:module";
import { pathToFileURL } from "node:url";

const stackFile = process.env.BASELINE_CHECK_STACK_FILE ?? "";
register("./hooks.mjs", import.meta.url, {
  data: {
    ownEffectFrom: import.meta.url,
    stackUrl: pathToFileURL(stackFile).href,
  },
});
