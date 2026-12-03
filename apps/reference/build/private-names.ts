/**
 * What the public reference site must never contain: names and addresses that belong to the
 * owner's private estate. Each entry is a case-insensitive pattern and a plain description. The
 * words are built from pieces so that this file does not trip over itself.
 */
export interface ForbiddenName {
  readonly why: string;
  readonly pattern: RegExp;
}

const join = (...parts: string[]) => parts.join("");

/** Email domains that are safe sample data. */
const SAMPLE_EMAIL_DOMAINS = ["example.test", "example.com", "example.org"];

export const FORBIDDEN_NAMES: readonly ForbiddenName[] = [
  { why: "the household assistant", pattern: new RegExp(join("taha", "nan"), "i") },
  {
    why: "the private domain",
    pattern: new RegExp(join("secretcity", String.raw`\.`, "tech"), "i"),
  },
  { why: "the private kit's repository", pattern: new RegExp(join("agent", "-dev-", "kit"), "i") },
  {
    why: "the private kit's working folder",
    pattern: new RegExp(join("app-starter", "-kit"), "i"),
  },
  { why: "the home lab", pattern: new RegExp(join(String.raw`\bhome`, "lab\\b"), "i") },
  { why: "the hypervisor", pattern: new RegExp(join("prox", "mox"), "i") },
  {
    why: "the owner's first name",
    pattern: new RegExp(join(String.raw`\bgr`, String.raw`eg\b`), "i"),
  },
  { why: "the owner's surname", pattern: new RegExp(join("lon", "ick"), "i") },
  { why: "the owner's machine account", pattern: new RegExp(join("tdm", "labs"), "i") },
  { why: "an internal hostname", pattern: /\.internal\b/i },
  { why: "a LAN hostname", pattern: /\.lan\b/i },
  { why: "a home network hostname", pattern: /\.home\.arpa\b/i },
  { why: "a tailnet hostname", pattern: /\.ts\.net\b/i },
  {
    why: "a private network address",
    pattern: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/,
  },
  {
    why: "an email address that is not sample data",
    pattern: new RegExp(
      String.raw`[\w.+-]+@(?!(?:${SAMPLE_EMAIL_DOMAINS.map((domain) => domain.replace(".", String.raw`\.`)).join("|")})\b)[\w-]+(?:\.[\w-]+)+`,
      "i",
    ),
  },
];
