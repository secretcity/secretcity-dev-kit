#!/usr/bin/env node
// Node 24 runs the TypeScript sources directly (type stripping); the sources use erasable syntax only.
import { runCommandLine } from "../src/preview-verify-cli.ts";

process.exitCode = await runCommandLine(process.argv.slice(2), process.cwd(), process.env);
