#!/usr/bin/env node
import { cliName, run } from "./command.js"
import { MagickError } from "./core.js"

try {
  process.exitCode = await run(process.argv.slice(2))
} catch (error) {
  const code = error instanceof MagickError ? ` [${error.code}]` : ""
  process.stderr.write(`${cliName}${code}: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 2
}
