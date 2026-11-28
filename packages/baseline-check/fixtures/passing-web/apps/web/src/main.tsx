import { AppFrame } from "@secretcity/ui";
import { House } from "@phosphor-icons/react";
import { FRAME_SETTINGS } from "./frame-settings.ts";

export function App() {
  document.documentElement.dataset.mode = "light";
  return (
    <AppFrame settings={FRAME_SETTINGS}>
      <House weight="regular" />
    </AppFrame>
  );
}
