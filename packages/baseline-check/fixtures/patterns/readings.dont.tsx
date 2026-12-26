import { Badge } from "@cloudflare/kumo/components/badge";

export function Result({ samples }: { samples: string[] }) {
  return <Badge variant="blue">{samples.at(-1)}</Badge>;
}
