import { ReadingStatus, type ReadingState } from "@secretcity/ui";

export function Result({ samples, minute }: { samples: ReadingState[]; minute: number }) {
  return <ReadingStatus state={samples[minute] ?? "unknown"} />;
}
