import { useEffect, useState, type ReactNode } from "react";
import { HealthBadge } from "@secretcity/ui";
import { loadRawSource } from "./raw-sources.ts";
import { PATTERNS, type PatternEntry } from "./registry.ts";
import { sourceUrl } from "./release-links.ts";

/** The pattern with this id, or `undefined`. */
export function patternById(id: string): PatternEntry | undefined {
  return PATTERNS.find((pattern) => pattern.id === id);
}

/** A link in the page's own text style. */
function TextLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a
      className="text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

/** The text of one source file, loaded when the component first shows. */
function useSourceText(path: string, enabled = true): string {
  const [text, setText] = useState("Loading…");
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    loadRawSource(path).then(
      (loaded) => current && setText(loaded),
      () => current && setText("This file is not bundled with the site; open it on GitHub."),
    );
    return () => {
      current = false;
    };
  }, [path, enabled]);
  return text;
}

function CodeBlock({ text, label }: { readonly text: string; readonly label: string }) {
  return (
    <pre
      aria-label={label}
      className="small max-h-96 overflow-auto border border-line bg-surface p-3 text-ink"
      // A keyboard user can scroll the block.
      tabIndex={0}
    >
      <code>{text}</code>
    </pre>
  );
}

interface ExampleProps {
  readonly kind: "do" | "dont";
  readonly caption: string;
  readonly file: string;
  readonly tag: string;
  readonly rule?: { readonly id: string; readonly says: string };
}

function Example({ kind, caption, file, tag, rule }: ExampleProps) {
  const text = useSourceText(file);
  return (
    <article
      aria-label={kind === "do" ? "Do" : "Don't"}
      className="flex min-w-0 flex-col gap-3 border border-line bg-surface p-4"
    >
      <div className="flex items-center gap-2">
        <HealthBadge
          health={kind === "do" ? "healthy" : "down"}
          label={kind === "do" ? "Do" : "Don't"}
        />
      </div>
      <p className="body">{caption}</p>
      <CodeBlock label={`${kind === "do" ? "Do" : "Don't"} example`} text={text} />
      {rule ? (
        <p className="small text-ink-muted">
          Breaks{" "}
          <TextLink href={sourceUrl(tag, "docs/baseline.md")}>
            <code>{rule.id}</code>
          </TextLink>
          : {rule.says} <code>baseline-check</code> fails this example.
        </p>
      ) : (
        <p className="small text-ink-muted">
          <code>baseline-check</code> passes this example.
        </p>
      )}
      <p className="small">
        <TextLink href={sourceUrl(tag, file)}>The file at {tag}</TextLink>
      </p>
    </article>
  );
}

function SourceFile({ path, tag }: { readonly path: string; readonly tag: string }) {
  const [open, setOpen] = useState(false);
  const text = useSourceText(path, open);
  return (
    <details
      className="min-w-0 border border-line bg-surface"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="small min-w-0 cursor-pointer p-3 text-ink [overflow-wrap:anywhere]">
        <code className="[overflow-wrap:anywhere]">{path}</code>
      </summary>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        <CodeBlock label={path} text={open ? text : ""} />
        <p className="small">
          <TextLink href={sourceUrl(tag, path)}>The file at {tag}</TextLink>
        </p>
      </div>
    </details>
  );
}

/**
 * Under a pattern page: a correct and a wrong example, the baseline rule the wrong one breaks, and
 * the Code view, the page's own source files with links pinned to the release tag.
 */
export function PatternGuidance({ id }: { readonly id: string }) {
  const pattern = patternById(id);
  if (pattern === undefined) return null;
  const { tag } = __KIT_RELEASE__;
  return (
    <section aria-label="Do and don't" className="flex flex-col gap-4" data-pattern={pattern.id}>
      <h2 className="text-h2">Do and don&rsquo;t</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <Example caption={pattern.do.caption} file={pattern.do.file} kind="do" tag={tag} />
        <Example
          caption={pattern.dont.caption}
          file={pattern.dont.file}
          kind="dont"
          rule={{ id: pattern.dont.rule, says: pattern.dont.says }}
          tag={tag}
        />
      </div>
      <h2 className="text-h2">Code</h2>
      <p className="small text-ink-muted">
        The files this page is built from, at release {__KIT_RELEASE__.release}. Copy what you need.
      </p>
      <div className="flex flex-col gap-2">
        {pattern.sources.map((path) => (
          <SourceFile key={path} path={path} tag={tag} />
        ))}
      </div>
    </section>
  );
}
