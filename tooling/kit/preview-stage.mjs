// Stage names of pull request Previews. The functions live in @secretcity/app-worker (the Alchemy
// stack imports them from there, so they travel with every app); this file is where the kit's
// scripts and the Preview workflow import them from.
export {
  MAX_PULL_REQUEST_NUMBER,
  PREVIEW_STAGE_PATTERN,
  isPreviewStage,
  previewStageName,
  previewWorkerName,
} from "../../packages/app-worker/src/stack-stage.mjs";
