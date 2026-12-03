// The resource type Alchemy's plan gives a D1 database, read from the installed provider rather
// than written out here, so a provider that renames it changes this and not a string in the guard.
// Imported on use: the provider is loaded by the process that plans, never by the one that prompts.
export async function providerD1Type() {
  const { D1 } = await import("@alchemy.run/cloudflare");
  const type = D1?.Database?.Type;
  if (typeof type !== "string" || type === "") {
    throw new Error(
      "the installed @alchemy.run/cloudflare has no D1.Database.Type, so a D1 database cannot be recognised in a plan",
    );
  }
  return type;
}
