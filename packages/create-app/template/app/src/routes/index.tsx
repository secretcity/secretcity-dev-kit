import { createFileRoute } from "@tanstack/react-router";
import { KindBadge } from "@secretcity/ui";
import { useAppState } from "../lib/app-state.tsx";

export const Route = createFileRoute("/")({
  staticData: {
    page: {
      title: "Home",
      description: "A starting point: replace this page with the first screen of your app.",
    },
  },
  component: HomeRoute,
});

function HomeRoute() {
  const { settings } = useAppState();
  return (
    <section className="flex max-w-measure flex-col gap-3">
      <KindBadge>Starter</KindBadge>
      <h2 className="text-h2 text-ink">{settings.applicationTitle} is running.</h2>
      <p className="body text-ink-muted">
        You are signed in, and the shell, the profile page and the admin pages already work. Next,
        add your first page: create a file under <code>src/routes</code> and add it to the
        navigation. Read <code>AGENTS.md</code> for how this app is built and what to keep, and
        <code> docs/design-system.md</code> before you change how anything looks. The kit's
        reference site,{" "}
        <a
          href="https://kit.secretcity.dev"
          className="text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
        >
          kit.secretcity.dev
        </a>
        , shows every pattern with sample data, and <code>docs/ui-patterns.md</code> has copy-ready
        recipes. For a dashboard, start with the{" "}
        <a
          href="https://kit.secretcity.dev/patterns/readings"
          className="text-ink underline underline-offset-[3px]"
        >
          service health pattern
        </a>
        .
      </p>
    </section>
  );
}
