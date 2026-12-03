import { ArrowRight } from "@phosphor-icons/react";

/** Icons are Phosphor, at the regular weight, beside a text label. */
export function NextStep() {
  return (
    <span className="flex items-center gap-2">
      Next step <ArrowRight weight="regular" />
    </span>
  );
}
