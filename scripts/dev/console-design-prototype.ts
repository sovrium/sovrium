#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run design:prototype --bundle <dir> --out <dir> [--check]` — build the
 * operator console's interactive Claude Design prototype from a bundle export
 * you already have (`sovrium design-system src/admin/app.ts --format bundle
 * --pages --output <dir>`), into `<out>/project/` and `<out>/build-report.json`.
 *
 * `bun run design:console` runs this same transform as part of ONE pinned
 * export and is how `src/admin/design/prototype/` is refreshed; this entry is
 * for building a prototype of some other export (a branch, a scratch config)
 * without touching the committed reference.
 *
 * Like the committed prototype, it names no published copy of its design system
 * (`publishedDesignSystem`, `scripts/lib/console-design-reference.ts`). For a
 * build you publish yourself, `--ds-artifact` and `--ds-version` write the address
 * and version of your own copy. The instant it records is the export clock, so
 * the output is byte-stable.
 *
 * `--check` re-reads what was written: every board must re-emit byte for byte
 * and resolve every `{{hole}}` against its own logic class (exit 1 otherwise).
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import { CONSOLE_DESIGN_EXPORT_CLOCK, publishedDesignSystem } from '../lib/console-design-reference'
import { buildPrototype, consoleStrings } from '../lib/console-prototype/build'
import { roundTrips, unresolvedHoles } from '../lib/console-prototype/smoke'
import { walkSync } from '../lib/drift/walk'

const USAGE =
  'Usage: bun run design:prototype --bundle <bundle dir> --out <prototype dir> ' +
  '[--ds-artifact <url>] [--ds-version <id>] [--check]'

/** The value after `--<name>`; `undefined` when absent. */
export const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const at = argv.indexOf(`--${name}`)
  return at < 0 ? undefined : argv[at + 1]
}

const main = async (argv: readonly string[]): Promise<number> => {
  const bundle = flagValue(argv, 'bundle')
  const out = flagValue(argv, 'out')
  if (bundle === undefined || out === undefined) {
    printJournalError('design-prototype', `--bundle and --out are both required.\n${USAGE}`)
    return 2
  }
  const published = publishedDesignSystem()
  const built = await buildPrototype({
    bundle: resolve(bundle),
    out: resolve(out),
    strings: consoleStrings(),
    dsArtifact: flagValue(argv, 'ds-artifact') ?? published.artifact,
    dsVersion: flagValue(argv, 'ds-version') ?? published.version,
    clock: CONSOLE_DESIGN_EXPORT_CLOCK,
  })
  console.log(
    `Wrote ${built.boards} board(s) to ${out}/project (${built.notes} note(s) in build-report.json).`
  )
  if (!argv.includes('--check')) return 0
  const findings = walkSync({ root: resolve(out, 'project'), extensions: ['.dc.html'] }).flatMap(
    (board) => {
      const html = readFileSync(board, 'utf8')
      return [
        ...(roundTrips(html) ? [] : [`${board}: does not re-emit byte for byte`]),
        ...unresolvedHoles(html).map((hole) => `${board}: unresolved ${hole}`),
      ]
    }
  )
  if (findings.length === 0) {
    console.log('✓ Every board re-parses byte for byte and resolves every hole.')
    return 0
  }
  printJournalError('design-prototype', findings.slice(0, 20).join('\n'))
  return 1
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)))
}
