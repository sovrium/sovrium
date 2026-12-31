#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { relative } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import { FileSystemService, FileSystemServiceLive } from '../lib/effect/file-system-service'
import {
  LoggerServicePretty,
  defaultLoggerConfig,
  opening,
  progress,
  success,
} from '../lib/effect/logger-service'
import {
  INCLUDE_PATTERNS,
  LICENSE_HEADER,
  inspectHeader,
  isExcluded,
  splitShebang,
} from '../lib/license-header'
import { toolBanner } from '../lib/tool-output'

const ROOT_DIR = process.cwd()

/**
 * Add or refresh the license header on a single file.
 * - `added: true`  → header was inserted (was missing)
 * - `updated: true` → existing header was rewritten with the new year range
 * - both false      → already current, nothing to do
 */
const addLicenseHeaderToFile = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemService

    const content = yield* fs.readFile(filePath)
    const { shebang, body } = splitShebang(content)
    const inspection = inspectHeader(content)

    if (inspection.state === 'current') {
      return { filePath, added: false, updated: false }
    }

    const newBody =
      inspection.state === 'stale'
        ? LICENSE_HEADER + body.slice(inspection.staleHeader!.length)
        : LICENSE_HEADER + body

    yield* fs.writeFile(filePath, shebang + newBody)

    return {
      filePath,
      added: inspection.state === 'missing',
      updated: inspection.state === 'stale',
    }
  })

/**
 * Main license header addition program
 */
const main = Effect.gen(function* () {
  const fs = yield* FileSystemService

  yield* opening('Adding license headers to source files')

  // Find all source files matching the include patterns.
  yield* progress('Finding source files')

  const allFiles = yield* Effect.forEach(
    INCLUDE_PATTERNS,
    (pattern) =>
      fs.glob(pattern).pipe(
        // A glob that FAILS and a glob that matches nothing are the same value
        // here, and the consequence of confusing them is that this run stamps
        // no headers and reports success. The tap goes BEFORE the swallow: one
        // placed after it observes nothing, the failure being already gone.
        Effect.tapCause((cause) =>
          Effect.logWarning(`license: pattern ${pattern} could not be listed — ${String(cause)}`)
        ),
        Effect.orElseSucceed(() => [] as readonly string[])
      ),
    { concurrency: 'unbounded' }
  )

  // Dedupe in case patterns overlap, then drop generated files (owned by their
  // generators, which stamp their own header — see EXCLUDE_PATTERNS in scripts/lib/license-header.ts).
  const files = Array.from(new Set(allFiles.flat())).filter((file) => !isExcluded(file))
  yield* success(`Found ${files.length} source files`)

  // Process all files in parallel
  yield* progress('Processing files')

  const results = yield* Effect.forEach(
    files,
    (file) =>
      addLicenseHeaderToFile(file).pipe(
        Effect.catch((error) =>
          Effect.succeed({
            filePath: file,
            added: false,
            updated: false,
            error: String(error),
          })
        )
      ),
    { concurrency: 10 }
  )

  const added = results.filter((r) => r.added).length
  const updated = results.filter((r) => 'updated' in r && r.updated).length
  const skipped = results.filter(
    (r) => !r.added && !('error' in r) && !('updated' in r && r.updated)
  ).length
  const errors = results.filter((r) => 'error' in r).length

  for (const result of results) {
    const relativePath = relative(ROOT_DIR, result.filePath)
    if (result.added) {
      yield* success(`Added header to: ${relativePath}`)
    } else if ('updated' in result && result.updated) {
      yield* success(`Updated header in: ${relativePath}`)
    }
  }

  // The close is a BANNER (T4): resolved fields, one block, no rule above or
  // below it. `Noun: value` because none of these is an event — the count
  // could differ without anything having happened (T24).
  yield* Effect.sync(() =>
    toolBanner('license', [
      [
        { glyph: 'ok', text: `Added: ${added}` },
        { glyph: 'ok', text: `Updated: ${updated}` },
        { glyph: 'ok', text: `Already current: ${skipped}` },
        ...(errors > 0 ? [{ glyph: 'warn' as const, text: `Errors: ${errors}` }] : []),
      ],
    ])
  )
})

// Main layer combining all services
const MainLayer = Layer.mergeAll(
  FileSystemServiceLive,
  LoggerServicePretty({ ...defaultLoggerConfig, tag: 'license' })
)

// Run the script
const program = main.pipe(Effect.provide(MainLayer))

Effect.runPromise(program)
  .then(() => process.exit(0))
  .catch((error) => {
    printJournalError(
      'license',
      `License headers could not be stamped — no file was changed.\n${
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      }`
    )
    process.exit(1)
  })
