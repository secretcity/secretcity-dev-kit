import { useEffect, useState } from "react";
import { ArrowSquareOut, Copy } from "@phosphor-icons/react";
import { LinkButton } from "@cloudflare/kumo/components/button";
import { BrandButton } from "@secretcity/ui";
import { SITE_MAP } from "./site-map.ts";

/** The Markdown edition of a page: `/` is `/index.md`, any other path is the path with `.md`. */
export function markdownPathFor(path: string): string {
  return path === "/" ? "/index.md" : `${path.replace(/\/$/, "")}.md`;
}

/** The site-map path whose page has a Markdown edition, for an address; undefined when it has none. */
export function markdownPageFor(pathname: string): string | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  return SITE_MAP.find((entry) => entry.path === path && entry.markdown)?.path;
}

const editions = new Map<string, Promise<string>>();

/**
 * The edition's text, fetched once per path. A response that is not OK, or that is HTML (the app's
 * fallback page for an address that holds no file), is an error; a failed fetch is not cached.
 */
export function loadMarkdown(path: string, fetcher: typeof fetch = fetch): Promise<string> {
  const known = editions.get(path);
  if (known) return known;
  const pending = fetcher(path, { credentials: "same-origin" }).then(async (response) => {
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || type.includes("text/html")) {
      throw new Error(`No Markdown edition at ${path} (${response.status}).`);
    }
    return response.text();
  });
  editions.set(path, pending);
  pending.catch(() => editions.delete(path));
  return pending;
}

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "copied" }
  | { readonly kind: "failed"; readonly message: string; readonly short: string };

const UNSECURE = "The clipboard needs HTTPS or localhost. Use Open as Markdown.";
const NO_CLIPBOARD = "This browser does not allow copying here. Use Open as Markdown.";

/** How long an outcome stays beside the buttons before it clears. */
export const STATUS_MS = 4000;

/**
 * Copy as Markdown and Open as Markdown for the page at `path` (a site-map path). The edition is
 * fetched when the buttons mount, so the copy runs inside the click, which browsers require for
 * clipboard access. Below 640px the buttons are icons with their names as labels, so the page title
 * beside them keeps its room. Each outcome is said in words, inline beside the buttons, in a polite
 * live region, and clears after a few seconds; where the clipboard is unavailable the message says
 * why and the Open link still works.
 */
export function MarkdownActions({ path }: { readonly path: string }) {
  const href = markdownPathFor(path);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [ready, setReady] = useState<"loading" | "ready" | "missing">("loading");

  useEffect(() => {
    let current = true;
    setStatus({ kind: "idle" });
    setReady("loading");
    loadMarkdown(href).then(
      () => current && setReady("ready"),
      () => current && setReady("missing"),
    );
    return () => {
      current = false;
    };
  }, [href]);

  useEffect(() => {
    if (status.kind === "idle") return undefined;
    const timer = setTimeout(() => setStatus({ kind: "idle" }), STATUS_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = () => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!window.isSecureContext || !clipboard) {
      setStatus({
        kind: "failed",
        message: window.isSecureContext ? NO_CLIPBOARD : UNSECURE,
        short: "Copy failed",
      });
      return;
    }
    loadMarkdown(href).then(
      (text) =>
        clipboard.writeText(text).then(
          () => setStatus({ kind: "copied" }),
          () =>
            setStatus({
              kind: "failed",
              message: "The browser refused the copy. Use Open as Markdown.",
              short: "Copy failed",
            }),
        ),
      () =>
        setStatus({
          kind: "failed",
          message: "The Markdown could not be loaded.",
          short: "Not loaded",
        }),
    );
  };

  const note =
    status.kind === "copied"
      ? { message: "Copied", short: "Copied" }
      : status.kind === "failed"
        ? { message: status.message, short: status.short }
        : ready === "missing"
          ? { message: "No Markdown edition found.", short: "No edition" }
          : undefined;

  return (
    <div className="flex items-center gap-2">
      <BrandButton aria-label="Copy as Markdown" onClick={copy} size="sm" variant="secondary">
        <Copy aria-hidden={true} size={14} />
        <span className="hidden sm:inline">Copy as Markdown</span>
      </BrandButton>
      <LinkButton
        aria-label="Open as Markdown"
        href={href}
        rel="noopener"
        size="sm"
        target="_blank"
        variant="ghost"
      >
        <ArrowSquareOut aria-hidden={true} size={14} />
        <span className="hidden sm:inline">Open as Markdown</span>
      </LinkButton>
      <span aria-live="polite" className="small max-w-[48ch] text-ink-muted" role="status">
        {note ? (
          <>
            <span className="sm:hidden">{note.short}</span>
            <span className="hidden sm:inline">{note.message}</span>
          </>
        ) : null}
      </span>
    </div>
  );
}
