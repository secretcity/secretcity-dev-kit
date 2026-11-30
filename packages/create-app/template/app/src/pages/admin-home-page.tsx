import { KindBadge } from "@secretcity/ui";
import { AppLinkButton } from "../lib/router-link.tsx";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { ArrowRight, ChatCircleDots, Palette, UsersThree } from "@phosphor-icons/react";
import { APP_THEME_LABEL } from "../brand.ts";

/** Renders links to the base's user and theme administration screens. */
export function AdminHomePage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <KindBadge>Admin workspace</KindBadge>
        <h2 className="text-3xl font-semibold tracking-tight text-ink">Application settings</h2>
        <p className="max-w-2xl text-base leading-7 text-ink-muted">
          Manage the app's user directory and appearance settings. Access starts with the configured
          administrator identity.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <AdminLinkCard
          href="/admin/users"
          icon={<UsersThree size={22} />}
          title="Users"
          description="Review display names, email addresses, and app roles stored in D1."
        />
        <AdminLinkCard
          href="/admin/theme"
          icon={<Palette size={22} />}
          title="Theme and title"
          description={`Choose the ${APP_THEME_LABEL} theme or the secondary Kumo theme and set the application title.`}
        />
        <AdminLinkCard
          href="/admin/assistant"
          icon={<ChatCircleDots size={22} />}
          title="Assistant"
          description="Turn the assistant panel on the right of every page on or off for everyone."
        />
      </div>
    </div>
  );
}

function AdminLinkCard({
  href,
  icon,
  title,
  description,
}: {
  readonly href: string;
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <LayerCard className="flex flex-col gap-5 p-6">
      <span className="inline-flex size-10 items-center justify-center rounded-none bg-surface-raised text-ink">
        {icon}
      </span>
      <div className="flex flex-col gap-1.5">
        <h3 className="font-semibold text-ink">{title}</h3>
        <p className="text-sm leading-6 text-ink-muted">{description}</p>
      </div>
      <AppLinkButton href={href} variant="secondary" icon={ArrowRight}>
        Open {title.toLowerCase()}
      </AppLinkButton>
    </LayerCard>
  );
}
