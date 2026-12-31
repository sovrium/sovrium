/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * scripts/dev/knip-tag-forward-prep.ts
 *
 * Bulk-tag knip-reported orphan exports with a `@public` JSDoc tag so they
 * are excluded from the unused-exports report (see `knip.config.ts` and
 * `docs/infrastructure/quality/knip-forward-prep.md` for the policy).
 *
 * ## How it works
 *
 * 1. Runs knip --reporter json to get the structured orphan inventory.
 * 2. For each orphan, locates the export declaration in the source file.
 * 3. Inserts a JSDoc public tag line immediately above the declaration,
 *    or appends the tag to an existing JSDoc block if one is present.
 * 4. Skips if the tag is already on the export (idempotent).
 *
 * ## Usage
 *
 *   bun run scripts/dev/knip-tag-forward-prep.ts            # tag all orphans
 *   bun run scripts/dev/knip-tag-forward-prep.ts --dry-run  # preview only
 *
 * ## Limitations
 *
 * - Default exports are not auto-tagged; tag manually.
 * - Aliased re-exports tag the source name in its declaring file.
 * - Multiline export declarations are supported via regex match on the
 *   line containing the export name.
 *
 * This script is idempotent and safe to re-run. New orphans surfaced by
 * later refactors can be tagged by re-running.
 *
 * ## The tag it writes is never reclaimed automatically
 *
 * `@public` is a Knip **built-in** always-ignored tag, so knip skips tagged
 * exports before its tag-hint code path and can never warn that one of these
 * tags became unnecessary. An earlier version of this header promised such a
 * warning; no such mechanism exists.
 *
 * Every tag this script writes is therefore permanent until a human removes
 * it. Bulk-tagging is a debt-issuing operation — see the "Use it
 * deliberately, not reflexively" note in
 * `docs/infrastructure/quality/knip-forward-prep.md`, and prefer deciding export by
 * export during a cleanup pass.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'

const PROJECT_ROOT = resolve(import.meta.dir, '..', '..')
const DRY_RUN = process.argv.includes('--dry-run')

/**
 * This is an UNCACHED `knip` run (`--reporter json`, no `--cache`), unlike
 * `check-quality.ts`'s cached 30s gate invocation — it walks the whole
 * project graph cold every time this maintenance script runs. 3 minutes
 * leaves real margin over a cold run without letting a genuinely hung knip
 * (a resolver stuck on a symlink loop, say) block this script forever.
 */
const KNIP_TIMEOUT_MS = 3 * 60 * 1000

interface KnipJsonReport {
  readonly issues: ReadonlyArray<KnipFileIssues>
}

interface KnipFileIssues {
  readonly file: string
  readonly exports?: ReadonlyArray<KnipNamedItem>
  readonly types?: ReadonlyArray<KnipNamedItem>
}

interface KnipNamedItem {
  readonly name: string
  readonly line?: number
  readonly col?: number
  readonly symbol?: string
}

/**
 * Runs knip via {@link spawn} (SC2) rather than `node:child_process.spawnSync`
 * — which blocks the event loop for the whole run and has no real deadline of
 * its own. `CommandService` also reads the WHOLE stream rather than truncating
 * at a `maxBuffer`, so the 50 MB cap this replaced (knip's JSON report on this
 * repo's orphan inventory can be large) is no longer needed at all.
 */
/**
 * Why a tagged error rather than `new Error(...)`.
 *
 * Untagged errors merge indistinguishably in the Effect failure channel, so a
 * caller that wanted to handle "knip could not be run" separately from "knip
 * produced unparsable JSON" has no type-level way to tell them apart. Three
 * distinct failures reach this channel; the tag is what keeps them three.
 */
class KnipRunFailed extends Data.TaggedError('KnipRunFailed')<{
  readonly message: string
}> {}

const runKnip = (): Effect.Effect<KnipJsonReport, KnipRunFailed> =>
  spawn(['bunx', 'knip', '--reporter', 'json'], {
    cwd: PROJECT_ROOT,
    timeout: KNIP_TIMEOUT_MS,
    throwOnError: false,
  }).pipe(
    Effect.mapError(
      (error) => new KnipRunFailed({ message: `knip could not be run: ${String(error)}` })
    ),
    Effect.flatMap((result) => {
      // knip exits 1 when issues are found — that's expected here.
      if (result.exitCode !== 0 && result.exitCode !== 1) {
        return new KnipRunFailed({
          message: `knip failed (exit ${result.exitCode}): ${result.stderr}`,
        })
      }
      return Effect.try({
        try: () => JSON.parse(result.stdout) as KnipJsonReport,
        catch: (error) =>
          new KnipRunFailed({
            message: `knip produced unparsable JSON output: ${String(error)}`,
          }),
      })
    }),
    Effect.provide(CommandServiceLive)
  )

interface OrphanRef {
  readonly file: string
  readonly name: string
}

const collectOrphans = (report: KnipJsonReport): readonly OrphanRef[] => {
  const orphans: OrphanRef[] = []
  for (const fileIssue of report.issues) {
    for (const item of fileIssue.exports ?? []) {
      if (item.name === 'default') continue // can't anchor `@public` to default exports cleanly
      orphans.push({ file: fileIssue.file, name: item.name })
    }
    for (const item of fileIssue.types ?? []) {
      orphans.push({ file: fileIssue.file, name: item.name })
    }
  }
  return orphans
}

interface TagResult {
  readonly file: string
  readonly tagged: number
  readonly skipped: number
  readonly notFound: readonly string[]
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Locate the line index (0-based) containing the export declaration for
 * `name`. We match common Effect/TypeScript patterns:
 *   - `export const X = ...`
 *   - `export function X(...)` (also `function*`)
 *   - `export type X = ...`
 *   - `export interface X ...`
 *   - `export class X ...`
 *   - `export enum X ...`
 *   - `export { X }`     (re-exports)
 *   - `export { X as Y }` (aliased re-exports — anchors the SOURCE name X)
 */
const findExportLine = (lines: readonly string[], name: string): number => {
  const escaped = escapeRegex(name)
  const patterns = [
    new RegExp(
      `^\\s*export\\s+(?:async\\s+)?(?:const|let|var|function\\*?|type|interface|class|enum|abstract\\s+class)\\s+${escaped}\\b`
    ),
    new RegExp(`^\\s*export\\s+default\\s+(?:async\\s+)?(?:function\\*?|class)\\s+${escaped}\\b`),
    // re-export statements: `export { Foo, Bar }` or `export { Foo as Baz }`
    new RegExp(`^\\s*export\\s+(?:type\\s+)?\\{[^}]*\\b${escaped}\\b`),
  ]
  for (let i = 0; i < lines.length; i++) {
    for (const pat of patterns) {
      if (pat.test(lines[i] ?? '')) return i
    }
  }
  return -1
}

/**
 * Returns true if the line is a single-line directive that MUST stay
 * immediately before the next code line — such directives include
 * eslint-disable-next-line and @ts-expect-error / @ts-ignore. When such a
 * directive sits directly above the export, we must insert the JSDoc tag
 * ABOVE the directive, not between them.
 */
const isStickyDirective = (line: string): boolean =>
  /^\s*\/\/\s*(eslint-disable-next-line|@ts-expect-error|@ts-ignore|@ts-nocheck|biome-ignore)\b/.test(
    line
  )

const isAlreadyTagged = (lines: readonly string[], exportLine: number): boolean => {
  // Walk backwards from the export looking for a JSDoc block (or a
  // `/** @public */` line). Skip over sticky directives — the JSDoc may
  // be placed above eslint-disable-next-line / @ts-expect-error.
  for (let i = exportLine - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (/@public\b/.test(line)) return true
    // JSDoc opener — keep scanning backwards in case of multi-line block
    if (/\/\*\*/.test(line)) return false
    // Skip JSDoc body, blank lines, and sticky directives that may sit
    // between the JSDoc and the export.
    if (/^\s*\*/.test(line) || line.trim() === '' || isStickyDirective(line)) continue
    // Hit a non-comment, non-directive line — no JSDoc block above
    return false
  }
  return false
}

const findExistingJSDocOpenLine = (lines: readonly string[], exportLine: number): number => {
  // Returns the index of the `/**` line if there is a JSDoc block
  // immediately above the export, else -1. The block is "immediately
  // above" if every line between is either JSDoc body (`* ...`), the
  // closing `*/`, or empty whitespace lines BUT no other code or blank
  // lines that would orphan the JSDoc.
  let i = exportLine - 1
  // Skip leading blank lines (we'll allow up to 0 blank lines between
  // JSDoc and export — JSDoc must be adjacent for type doc tools)
  if (i < 0) return -1
  // Direct adjacency check
  if (!/^\s*\*\//.test(lines[i] ?? '')) return -1
  // Scan upward through the body
  while (i >= 0) {
    const line = lines[i] ?? ''
    if (/^\s*\/\*\*/.test(line)) return i
    i--
  }
  return -1
}

const insertPublicTag = (lines: string[], exportLine: number): boolean => {
  // Determine the actual insertion target: if the export is preceded by
  // sticky directives (eslint-disable-next-line, @ts-expect-error), we
  // must insert ABOVE those directives so they remain adjacent to the
  // declaration. Walk back over a contiguous run of sticky directives.
  let insertAt = exportLine
  while (insertAt > 0 && isStickyDirective(lines[insertAt - 1] ?? '')) {
    insertAt--
  }

  const jsdocOpen = findExistingJSDocOpenLine(lines, insertAt)
  if (jsdocOpen >= 0) {
    // Append `@public` to the existing JSDoc block, just before the
    // closing `*/`.
    for (let i = insertAt - 1; i >= jsdocOpen; i--) {
      const line = lines[i] ?? ''
      const closeMatch = /^(\s*)\*\//.exec(line)
      if (closeMatch !== null) {
        const indent = closeMatch[1] ?? ''
        lines.splice(i, 0, `${indent} * @public`)
        return true
      }
    }
    return false
  }
  // No existing JSDoc — insert a standalone `/** @public */` line above
  // the export (or above any sticky directives), preserving the export's
  // leading indent.
  const exportLineText = lines[exportLine] ?? ''
  const indentMatch = /^(\s*)/.exec(exportLineText)
  const indent = indentMatch?.[1] ?? ''
  lines.splice(insertAt, 0, `${indent}/** @public */`)
  return true
}

const tagFile = (filePath: string, names: readonly string[]): TagResult => {
  const absPath = resolve(PROJECT_ROOT, filePath)
  const original = readFileSync(absPath, 'utf-8')
  // Use Array<string> since we mutate; preserve trailing newline if present
  const trailingNewline = original.endsWith('\n')
  const lines = original.split('\n')

  let tagged = 0
  let skipped = 0
  const notFound: string[] = []

  // Tag in reverse name order to avoid shifting line numbers, but we
  // actually need to tag in reverse FILE-ORDER (descending exportLine).
  // Collect locations first, sort descending, then mutate.
  const locations: Array<{ name: string; line: number }> = []
  for (const name of names) {
    const idx = findExportLine(lines, name)
    if (idx < 0) {
      notFound.push(name)
      continue
    }
    locations.push({ name, line: idx })
  }
  locations.sort((a, b) => b.line - a.line)

  for (const loc of locations) {
    if (isAlreadyTagged(lines, loc.line)) {
      skipped++
      continue
    }
    if (insertPublicTag(lines, loc.line)) {
      tagged++
    } else {
      notFound.push(loc.name)
    }
  }

  if (tagged > 0 && !DRY_RUN) {
    const out = lines.join('\n') + (trailingNewline && !lines.join('\n').endsWith('\n') ? '' : '')
    // Reconstruct: `lines.join('\n')` already preserves all separators.
    // If the original ended with `\n` we need to ensure we still do.
    let final = lines.join('\n')
    if (trailingNewline && !final.endsWith('\n')) final += '\n'
    writeFileSync(absPath, final, 'utf-8')
    void out
  }

  return { file: filePath, tagged, skipped, notFound }
}

const main = async (): Promise<void> => {
  process.stdout.write('Running knip to collect orphans...\n')
  const report = await Effect.runPromise(runKnip())
  const orphans = collectOrphans(report)
  process.stdout.write(
    `Found ${orphans.length} orphan exports/types across ${report.issues.length} files.\n`
  )

  // Group by file
  const byFile = new Map<string, string[]>()
  for (const o of orphans) {
    if (!byFile.has(o.file)) byFile.set(o.file, [])
    byFile.get(o.file)?.push(o.name)
  }

  let totalTagged = 0
  let totalSkipped = 0
  const allNotFound: Array<{ file: string; name: string }> = []

  for (const [file, names] of byFile) {
    const result = tagFile(file, names)
    totalTagged += result.tagged
    totalSkipped += result.skipped
    for (const n of result.notFound) {
      allNotFound.push({ file: result.file, name: n })
    }
    if (result.tagged > 0 || result.notFound.length > 0) {
      process.stdout.write(
        `  ${file}: tagged=${result.tagged}, skipped=${result.skipped}, notFound=${result.notFound.length}\n`
      )
    }
  }

  process.stdout.write(
    `\n${DRY_RUN ? '[dry-run] ' : ''}Tagged: ${totalTagged}, Skipped (already tagged): ${totalSkipped}, Not found: ${allNotFound.length}\n`
  )
  if (allNotFound.length > 0) {
    process.stdout.write('\nUnable to locate the following exports — tag manually:\n')
    for (const { file, name } of allNotFound) {
      process.stdout.write(`  ${file}: ${name}\n`)
    }
  }
}

await main()
