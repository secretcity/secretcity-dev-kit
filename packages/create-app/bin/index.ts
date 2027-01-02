#!/usr/bin/env node

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Template } from "bingo";
import { z } from "zod";
import { optionsShape, resolveIdentity } from "../src/options.ts";
import { findWorkspaceRoot } from "../src/workspace-root.ts";

/**
 * The generator (bingo, the template and its file writers) loads only once it will run, so a
 * refusal such as an existing folder answers without reading it from disk.
 */
async function loadGenerator() {
  const [bingo, { default: template }, { followUps }, { writeBinaryAssets }] = await Promise.all([
    import("bingo"),
    import("../src/template.ts"),
    import("../src/build-app.ts"),
    import("../src/write-binary-assets.ts"),
  ]);
  return { ...bingo, template, followUps, writeBinaryAssets };
}

async function main(): Promise<number> {
  // A fully specified local app needs neither a repository prompt nor a separate Git setup.
  // Vite+ may set its interactive flag even when all three required options were supplied.
  const args = process.argv.slice(2);
  const complete = ["--name", "--tile", "--description"].every((flag) =>
    args.some((arg) => arg === flag || arg.startsWith(`${flag}=`)),
  );
  if (
    (!complete && process.env.VP_CREATE_INTERACTIVE !== "0") ||
    process.argv.includes("--help") ||
    process.argv.includes("--version")
  ) {
    const { runTemplateCli, template } = await loadGenerator();
    // runTemplateCli accepts a wider type than createTemplate returns.
    const status = await runTemplateCli(template as unknown as Template);
    return status;
  }

  const { values } = parseArgs({
    options: {
      directory: { type: "string" },
      name: { type: "string" },
      app: { type: "string" },
      tile: { type: "string" },
      kind: { type: "string" },
      description: { type: "string" },
      title: { type: "string" },
      repository: { type: "string" },
      offline: { type: "boolean" },
      "skip-requests": { type: "boolean" },
      "skip-files": { type: "boolean" },
      "skip-scripts": { type: "boolean" },
    },
  });
  const {
    directory,
    offline,
    "skip-requests": skipRequests,
    "skip-files": skipFiles,
    "skip-scripts": skipScripts,
    ...rest
  } = values;
  const options = z.object(optionsShape).parse(rest);
  // Default: apps/<name> under the monorepo root, wherever the generator was started from.
  const cwd = process.cwd();
  const target = directory?.trim()
    ? resolve(cwd, directory.trim())
    : join(findWorkspaceRoot(cwd) ?? cwd, "apps", options.name);
  if (existsSync(target)) throw new Error(`Directory already exists: ${target}`);

  const { runTemplate, template, followUps, writeBinaryAssets } = await loadGenerator();
  await runTemplate(template, {
    directory: target,
    mode: "setup",
    options,
    ...(offline === undefined ? {} : { offline }),
    skips: {
      ...(skipRequests === undefined ? {} : { requests: skipRequests }),
      ...(skipFiles === undefined ? {} : { files: skipFiles }),
      ...(skipScripts === undefined ? {} : { scripts: skipScripts }),
    },
  });
  if (!skipFiles) writeBinaryAssets(target, options);
  console.log(`\nCreated ${target}. Next:`);
  for (const [index, step] of followUps(resolveIdentity(options)).entries()) {
    console.log(`${index + 1}. ${step}`);
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
