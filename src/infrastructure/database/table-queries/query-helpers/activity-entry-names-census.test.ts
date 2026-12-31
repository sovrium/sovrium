/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Activity-entry census: every name the engine writes at the root of an entry's
 * change set is in {@link ACTIVITY_ENTRY_KEYS}, the list the answers keep.
 *
 * The types hold each writer to the list. What a type cannot see is a writer
 * that does not use them, so this reads the source of `src/`:
 *
 * - every file that inserts into the activity log is named in {@link WRITERS};
 *   a new one fails here until it says how its names are held to the list;
 * - every name written out as a write's surface (`auditContext: { … }`) or in a
 *   share's entry (`recordActivity({ … changes: { … } })`) is in the list, and
 *   the list holds no name nobody writes.
 *
 * To answer a red: add the name to the list in `activity-entry-names-service.ts`,
 * type what the writer passes from it, and name the writer here.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ACTIVITY_ENTRY_KEYS } from '@/domain/models/app/tables/activity-entry-names-service'
import type { ActivityEntry } from './activity-log-helpers'

const SRC = join(import.meta.dir, '../../../..')

/** Each file inserting into the activity log, and what holds its names to the list. */
const WRITERS: Readonly<Record<string, string>> = {
  'infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts':
    'every record write: `RecordEntryChanges`',
  'infrastructure/database/repositories/tables/record-share-repository-live.ts':
    'a share made, changed or removed: `ShareEntryChanges`',
  'infrastructure/database/repositories/analytics/activity-log-repository-live.ts':
    "the port's own insert: `before` and `after` alone",
  'infrastructure/database/automation-run-write-undo.ts':
    "a run's write undone: an empty change set",
}

const sources = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => !/\.(test|generated)\.tsx?$/.test(file))
  .map((file) => ({ file, text: readFileSync(join(SRC, file), 'utf8') }))

/** Whether a source names the activity log (never the AI one, a table of its own). */
const namesTheLog = (text: string): boolean =>
  /drizzle\/schema(-sqlite)?\/activity-log'/.test(text) || /(?<!ai_)\bactivity_logs\b/.test(text)

const insertsRows = (text: string): boolean => /\.insert\(|INSERT INTO/i.test(text)

/** The names of an object literal's own properties. */
const namesIn = (literal: string): readonly string[] =>
  [...literal.matchAll(/(?:^|[{,\n])\s*(?:\[(\w+)\]|(\w+)):/g)].map((match) =>
    match[1] === 'RESTORED_FROM_KEY' ? 'restoredFrom' : (match[1] ?? match[2] ?? '')
  )

const literalsOf = (pattern: RegExp): readonly string[] =>
  sources.flatMap(({ text }) => [...text.matchAll(pattern)].map((match) => match[1] ?? ''))

const surfaces = literalsOf(/auditContext: \{([^{}]*)\}/g)
const shares = literalsOf(/recordActivity\(\{[^{}]*changes: \{([^{}]*)\}/g)

describe('activity-entry census', () => {
  test('every file inserting into the activity log is named, with what holds its names to the list', () => {
    const found = sources
      .filter(({ text }) => namesTheLog(text) && insertsRows(text))
      .map(({ file }) => file)
    expect(found.toSorted()).toEqual(Object.keys(WRITERS).toSorted())
  })

  test('every name written beside the sides is in the list, and the list holds no other', () => {
    expect(surfaces.length).toBeGreaterThanOrEqual(3)
    expect(shares.length).toBeGreaterThanOrEqual(2)
    const written = new Set([...surfaces, ...shares].flatMap(namesIn))
    expect([...written, 'before', 'after', 'acceptedProposals'].toSorted()).toEqual(
      [...ACTIVITY_ENTRY_KEYS].toSorted()
    )
  })

  test('the type of what a record write passes refuses a name the list does not hold', () => {
    // @ts-expect-error -- `approval` is no name of the list: the type refuses it
    const refused: ActivityEntry['changes'] = { approval: 'granted' }
    expect(ACTIVITY_ENTRY_KEYS as readonly string[]).not.toContain(Object.keys(refused)[0])
  })
})
