#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run design:console` — regenerate the operator console's Claude Design
 * reference from its config, in ONE pinned export.
 *
 * Runs `sovrium design-system src/admin/app.ts --format bundle --pages` into a
 * temporary directory (clock and engine version pinned, so the output is
 * byte-stable and a release changes nothing), builds the
 * interactive prototype from that export's canvas, then REPLACES the three
 * generated folders of `src/admin/design/`:
 *
 *   design-system/  ← the export's `adapters/claude-design/project/`
 *   canvas/         ← the export's `adapters/claude-design/canvas/`
 *   prototype/      ← `project/` + `build-report.json`, built from that canvas
 *
 * The `README.md` beside them is left exactly as it is.
 *
 * Replacing, not merging: a file the export stopped writing must leave the
 * folder, or the reference keeps describing a page that no longer exists. The
 * folders are two-way synced with claude.ai/design, so a newer remote edit pulled
 * into them is overwritten here; import it into the config first
 * (`sovrium design-system import`), then regenerate.
 *
 * The prototype records its design system in `designSystems` of its own index
 * (`prototype/project/canvas.json`), read back by `publishedDesignSystem` and not
 * passed by flags, because the drift check rebuilds it with the same values. The
 * committed record names no published copy (`artifact` and `version` are `null`);
 * the address of a copy you publish belongs in that copy.
 *
 * `--check` also runs the prototype's self-checks on what it built, before
 * writing anything: every board re-parses byte for byte, and every `{{hole}}` in
 * every board resolves against its own logic class, in every view and role. A
 * failure exits 1 and writes nothing.
 *
 * `Console Design Reference Drift` produces the same three folders and reports
 * when the committed ones no longer match.
 */

import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import {
  GENERATED_FOLDERS,
  committedFolder,
  diffTrees,
  generateConsoleDesign,
  hashTree,
  isEmptyDiff,
} from '../lib/console-design-reference'
import { roundTrips, unresolvedHoles } from '../lib/console-prototype/smoke'
import { CONSOLE_DESIGN_ROOT, walkSync } from '../lib/drift/walk'

/** One folder's outcome, for the summary line. */
interface Written {
  readonly target: string
  readonly files: number
  readonly bytes: number
  readonly changed: boolean
}

const replaceFolder = (target: string, fresh: string): Written => {
  const committed = committedFolder(target)
  const before = hashTree(committed)
  rmSync(committed, { recursive: true, force: true })
  cpSync(fresh, committed, { recursive: true })
  const after = hashTree(committed)
  const bytes = [...after.keys()].reduce(
    (sum, path) => sum + Bun.file(join(committed, path)).size,
    0
  )
  return { target, files: after.size, bytes, changed: !isEmptyDiff(diffTrees(before, after)) }
}

/** The self-check findings over a built prototype's boards (empty when clean). */
const selfCheck = (prototype: string): readonly string[] =>
  walkSync({ root: join(prototype, 'project'), extensions: ['.dc.html'] }).flatMap((board) => {
    const html = readFileSync(board, 'utf8')
    const name = board.slice(prototype.length + 1)
    return [
      ...(roundTrips(html) ? [] : [`${name}: does not re-emit byte for byte`]),
      ...unresolvedHoles(html).map((hole) => `${name}: unresolved ${hole}`),
    ]
  })

const main = async (argv: readonly string[]): Promise<number> => {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-console-design-'))
  try {
    const fresh = await Effect.runPromise(generateConsoleDesign(scratch))
    if (argv.includes('--check')) {
      const findings = selfCheck(fresh.get('prototype') as string)
      if (findings.length > 0) {
        printJournalError(
          'design-console',
          `the prototype failed its self-check, so nothing was written:\n  ${findings.slice(0, 20).join('\n  ')}`
        )
        return 1
      }
      console.log('✓ Every prototype board re-parses byte for byte and resolves every hole.')
    }
    const written = GENERATED_FOLDERS.map((target) =>
      replaceFolder(target, fresh.get(target) as string)
    )
    for (const folder of written) {
      console.log(
        `${CONSOLE_DESIGN_ROOT}/${folder.target}/ — ${folder.files} file(s), ` +
          `${(folder.bytes / 1024 / 1024).toFixed(1)} MiB, ${folder.changed ? 'rewritten' : 'unchanged'}`
      )
    }
    console.log(
      written.some((folder) => folder.changed)
        ? `→ Review and commit ${CONSOLE_DESIGN_ROOT}/; README.md was not touched.`
        : '✓ The console design reference already matched the config.'
    )
    return 0
  } catch (error) {
    printJournalError(
      'design-console',
      `the console design reference was not regenerated — ${error instanceof Error ? error.message : String(error)}`
    )
    return 1
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)))
}
