import { HealthBadge } from "@secretcity/ui";

/** Health is a badge from the design system: green, yellow or red, with a word. */
export function CheckState() {
  return <HealthBadge health="healthy" label="Healthy" />;
}
