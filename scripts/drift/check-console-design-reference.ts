#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Console Design Reference Drift — REPORT-ONLY. Is the operator console's
 * committed Claude Design reference still what its config exports?
 *
 * `src/admin/design/design-system/`, `canvas/` and `prototype/` are written whole
 * by `bun run design:console` from `src/admin/app.ts`: the first two copied from
 * the bundle export, the third built from its canvas. A console edit that is not
 * followed by a re-export leaves them describing a console that no longer exists.
 * This check produces the same three folders (`generateConsoleDesign` in
 * `scripts/lib/console-design-reference.ts`, clock and engine version pinned, so a match is
 * byte-exact) in a temporary directory and compares them file by file: exported
 * but not committed, committed but no longer exported, and different bytes.
 *
 * ## Why it never fails
 *
 * The folders are two-way synced with claude.ai/design. A designer's edit
 * pulled back into them is AHEAD of the config until someone imports it
 * (`sovrium design-system import`), and during that window a difference is the
 * expected state, not a defect. Only a person can tell "the config moved on"
 * from "the design moved on", so the check says which files differ and what
 * the command is, and leaves the decision there.
 *
 * It does not fail when the export cannot run either: the export is the
 * product's own `sovrium design-system` command, gated by its own specs, and a
 * report-only check that turned red on it would be the second gate on that
 * command and the first on a reference nobody reads at build time. The report
 * names the failure instead.
 *
 * When no generated folder exists the reference has not been committed yet: the
 * check says so and runs nothing.
 *
 * `console-prototype-boards.test.ts` is the enforcing half (a board the
 * prototype cannot rebuild is broken whichever side moved), this check the
 * report-only half. The reasons are in `.claude/rules/quality-gates.md`.
 *
 * Skip flag: `--skip-console-design-reference`.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import {
  GENERATED_FOLDERS,
  committedFolder,
  diffTrees,
  generateConsoleDesign,
  hashTree,
  isEmptyDiff,
  type TreeDiff,
} from '../lib/console-design-reference'
import { CONSOLE_DESIGN_ROOT, REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const TITLE = 'Console Design Reference Drift (REPORT-ONLY)'

/** Paths listed per kind before the report summarises the rest. */
const LISTED = 5

/** One folder's comparison. */
export interface FolderComparison {
  /** The folder's name in `GENERATED_FOLDERS`. */
  readonly folder: string
  readonly diff: TreeDiff
}

/** What a run found, before it is worded. */
export type ReferenceReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'export-failed'; readonly reason: string }
  | { readonly kind: 'compared'; readonly folders: readonly FolderComparison[] }

const listed = (label: string, paths: readonly string[]): readonly string[] =>
  paths.length === 0
    ? []
    : [
        `    ${label} (${paths.length}): ${paths.slice(0, LISTED).join(', ')}${paths.length > LISTED ? `, … and ${paths.length - LISTED} more` : ''}`,
      ]

/** The outcome, from a reading. Always `ok: true` — see the module header. */
export const evaluateConsoleDesignReference = (reading: ReferenceReading): DriftOutcome => {
  if (reading.kind === 'absent') {
    return {
      ok: true,
      report: `${TITLE} — ${CONSOLE_DESIGN_ROOT}/ holds no generated folder yet; nothing to compare. Create it with \`bun run design:console\`.`,
    }
  }
  if (reading.kind === 'export-failed') {
    return {
      ok: true,
      report: `${TITLE} — the export could not run, so the committed reference was not compared: ${reading.reason}`,
    }
  }
  const drifted = reading.folders.filter((entry) => !isEmptyDiff(entry.diff))
  if (drifted.length === 0) {
    return {
      ok: true,
      report: `${TITLE} — ${reading.folders.map((entry) => `${entry.folder}/`).join(', ')} match a fresh export of the console config.`,
    }
  }
  return {
    ok: true,
    report: [
      `${TITLE} — ${drifted.length} of ${reading.folders.length} generated folder(s) differ from a fresh export of the console config:`,
      ...drifted.flatMap((entry) => [
        `  ${CONSOLE_DESIGN_ROOT}/${entry.folder}/`,
        ...listed('exported but not committed', entry.diff.added),
        ...listed('committed but no longer exported', entry.diff.removed),
        ...listed('different bytes', entry.diff.changed),
      ]),
      '  If the config moved on: re-run `bun run design:console` and commit the result.',
      '  If a Claude Design edit was pulled in: import it into the config first',
      '  (`sovrium design-system import`), then re-run. This check never fails the build.',
    ].join('\n'),
  }
}

/** Read the reference: absent, or compared with a fresh export made in a scratch directory. */
export const readConsoleDesignReference = async (
  root: string = REPO_ROOT
): Promise<ReferenceReading> => {
  if (!GENERATED_FOLDERS.some((folder) => existsSync(committedFolder(folder, root)))) {
    return { kind: 'absent' }
  }
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-console-design-check-'))
  try {
    const fresh = await Effect.runPromise(generateConsoleDesign(scratch).pipe(Effect.result))
    if (fresh._tag === 'Failure') return { kind: 'export-failed', reason: fresh.failure.message }
    return {
      kind: 'compared',
      folders: GENERATED_FOLDERS.map((folder) => ({
        folder,
        diff: diffTrees(
          hashTree(committedFolder(folder, root)),
          hashTree(fresh.success.get(folder) as string)
        ),
      })),
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export const runConsoleDesignReferenceDrift = async (): Promise<DriftOutcome> =>
  evaluateConsoleDesignReference(await readConsoleDesignReference())

if (import.meta.main) {
  const outcome = await runConsoleDesignReferenceDrift()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
