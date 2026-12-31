/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census behind the rule "a migration rebuilds a table only after its
 * renames ran and its removals were judged" (`rebuild-table.ts`).
 *
 * It reads every call from the SOURCE, so a new rebuild fails here until it
 * goes through `rebuildTable`, or is named below with the reason it may not.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'

const SRC = join(import.meta.dir, '../../..')
const DATABASE = 'infrastructure/database'
const REBUILD_TABLE = `${DATABASE}/table-operations/rebuild-table.ts`

/**
 * The repairs that rebuild a table AFTER the whole migration: every rename has
 * run and every removal was refused or done, so no edit is left to settle.
 * Each is named with the step of `startup-database.ts` that runs it.
 */
const AFTER_WHOLE_MIGRATION: Readonly<Record<string, string>> = {
  [`${DATABASE}/schema/user-foreign-key-reconciler.ts`]: 'reconcileUserForeignKeys',
  [`${DATABASE}/schema/user-list-column-reconciler.ts`]: 'reconcileUserListColumns',
}

/** Also after the migration, but rebuilt from its LIVE definition, every column copied as it is. */
const COPIES_LIVE_TABLE = `${DATABASE}/schema/engine-date-column-reconciler.ts`

/** Outside any start: `sovrium seed --remove`, on the live definition too, every column copied as it is. */
const RELAXES_AUTHOR = `${DATABASE}/samples/author-column-relaxation.ts`

/**
 * Source without its comment lines, so a mention in prose is not a call. Only a
 * comment that opens a line goes: a `/*` inside a string would hide real code.
 */
const codeOf = (text: string): string =>
  text.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '')

const sources: ReadonlyMap<string, string> = new Map(
  [...new Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .map((path) => [path, codeOf(readFileSync(join(SRC, path), 'utf8'))] as const)
)

const filesWhere = (matches: (code: string) => boolean): readonly string[] =>
  [...sources]
    .filter(([, code]) => matches(code))
    .map(([path]) => path)
    .toSorted()

/** How many times `code` calls `name`: an import, a type or a mention without a call is not one. */
const callsOf = (code: string, name: string): number =>
  [...code.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].length

/** The files that name `identifier` at all, its own module left out: an alias or a re-export counts. */
const usersOf = (identifier: string, home: string): readonly string[] =>
  [...sources]
    .filter(([path, code]) => path !== home && new RegExp(`\\b${identifier}\\b`).test(code))
    .map(([path]) => path)
    .toSorted()

const at = (path: string): string => {
  const code = sources.get(path)
  if (code === undefined) throw new Error(`${path} is not in the scanned source: update this test`)
  return code
}

/** The body of one exported function of `rebuild-table.ts`. */
const functionOf = (name: string): string => {
  const [, body] = at(REBUILD_TABLE).split(`export const ${name} = `)
  if (body === undefined) throw new Error(`rebuild-table.ts exports no ${name}: update this test`)
  return body.split('\nexport const ')[0] ?? ''
}

/** A file as written, its comments included: where a type error is silenced. */
const commentedCodeOf = (path: string): string => readFileSync(join(SRC, path), 'utf8')

const STARTUP = 'infrastructure/server/startup-database.ts'
const REPAIRS = Object.keys(AFTER_WHOLE_MIGRATION).toSorted()
const MIGRATION_UTILS = `${DATABASE}/table-operations/migration-utils.ts`
const REBUILD_COLUMNS = `${DATABASE}/table-operations/rebuild-columns.ts`

/**
 * Every file that gives a relation another name in SQL. A rebuild cannot do
 * without it, whatever it calls the copy it fills, so a new one is met here.
 */
const RENAMES_A_TABLE: Readonly<Record<string, string>> = {
  [MIGRATION_UTILS]: 'the one rebuild of a migration',
  [COPIES_LIVE_TABLE]: 'copies the live table as it is',
  [RELAXES_AUTHOR]: 'copies the live table as it is, its author free to be empty',
  [`${DATABASE}/schema-migration/table-operations.ts`]: 'a renamed table, its rows with it',
  [`${DATABASE}/schema-migration/renamed-table-companions.ts`]: 'the indexes of a renamed table',
  [`${DATABASE}/schema-migration/renamed-relation-indexes.ts`]:
    'an index of a table that moved beside its view',
  [`${DATABASE}/schema-migration/link-table-renames.ts`]: 'a link table, its rows with it',
  [`${DATABASE}/schema-migration/link-table-splits.ts`]: 'a link table split in two',
}

/** Every way to hand a rebuild columns nobody settled: a cast, or a silenced type error. */
const FORCED_TYPE = /\bas\s+(?!const\b)\w|<(?:never|any|unknown)>/
const SILENCED_TYPE = /@ts-(?:expect-error|ignore|nocheck)/

describe('table rebuild call sites', () => {
  test('a table is rebuilt by rebuildTable or repairTable only', () => {
    expect(usersOf('recreateTableWithDataEffect', MIGRATION_UTILS)).toEqual([REBUILD_TABLE])
    expect(usersOf('repairTable', REBUILD_TABLE)).toEqual(REPAIRS)
    expect(callsOf(at(REBUILD_TABLE), 'recreateTableWithDataEffect')).toBe(2)
  })

  test('rebuildTable settles the edit before the one rebuild it runs', () => {
    const body = functionOf('rebuildTable')
    const settles = body.indexOf('yield* settleColumnChanges(params)')
    expect(settles).toBeGreaterThan(0)
    expect(body.indexOf('recreateTableWithDataEffect(')).toBeGreaterThan(settles)
    expect(callsOf(body, 'recreateTableWithDataEffect')).toBe(1)
  })

  test('repairTable asks what it would drop, and stands aside, before the one rebuild it runs', () => {
    const body = functionOf('repairTable')
    const asks = body.indexOf('yield* columnsNoRepairMayDrop(')
    const standsAside = body.indexOf('return false')
    expect(asks).toBeGreaterThan(0)
    expect(standsAside).toBeGreaterThan(asks)
    expect(body.indexOf('recreateTableWithDataEffect(')).toBeGreaterThan(standsAside)
    expect(callsOf(body, 'recreateTableWithDataEffect')).toBe(1)
  })

  test('settled columns are made by the settle step and by the repairs alone', () => {
    expect(usersOf('settledColumns', REBUILD_COLUMNS)).toEqual([REBUILD_TABLE])
    expect(usersOf('columnsAfterWholeMigration', REBUILD_COLUMNS)).toEqual([REBUILD_TABLE])
    expect(callsOf(functionOf('repairTable'), 'columnsAfterWholeMigration')).toBe(1)
    expect(callsOf(at(REBUILD_TABLE), 'columnsAfterWholeMigration')).toBe(1)
    expect(usersOf('RebuildColumns', REBUILD_COLUMNS)).toEqual([MIGRATION_UTILS, REBUILD_TABLE])
  })

  test('no cast hands a rebuild columns nobody settled', () => {
    // The brand is given by one cast, in the module that declares it.
    expect(at(REBUILD_COLUMNS).match(new RegExp(FORCED_TYPE, 'g'))).toHaveLength(1)
    expect(at(REBUILD_COLUMNS)).toContain('columns as RebuildColumns')
    // `rebuild-table.ts` alone may call the rebuild, and forces no type.
    expect(FORCED_TYPE.test(at(REBUILD_TABLE))).toBe(false)
    expect(SILENCED_TYPE.test(commentedCodeOf(REBUILD_TABLE))).toBe(false)
  })

  test('each repair runs after the whole migration', () => {
    const startup = at(STARTUP)
    const migrated = startup.indexOf('initializeOwnSchema(')
    expect(migrated).toBeGreaterThan(0)
    expect(callsOf(startup, 'initializeOwnSchema')).toBe(1)
    Object.entries(AFTER_WHOLE_MIGRATION).forEach(([home, step]) => {
      // One call in all, so none before the migration hides behind a later one.
      expect(callsOf(startup, step)).toBe(1)
      expect(startup.indexOf(`${step}(`)).toBeGreaterThan(migrated)
      expect(usersOf(step, home)).toEqual([STARTUP])
      expect(callsOf(at(home), step)).toBe(0)
    })
  })

  test('no other code copies a table into its replacement', () => {
    expect(usersOf('copyDataAndResetSequences', MIGRATION_UTILS)).toEqual([
      RELAXES_AUTHOR,
      COPIES_LIVE_TABLE,
    ])
    expect(
      usersOf('buildTempTableDDL', `${DATABASE}/table-operations/scratch-table-ddl.ts`)
    ).toEqual([MIGRATION_UTILS])
    const renaming = filesWhere((code) => /\bRENAME\s+TO\b/i.test(code))
    // The word list of the config and the embedded manual name the statement, and run none.
    expect(renaming.filter((path) => path.startsWith(`${DATABASE}/`))).toEqual(
      Object.keys(RENAMES_A_TABLE).toSorted()
    )
    expect(callsOf(at(MIGRATION_UTILS), 'copyDataAndResetSequences')).toBe(1)
    expect(callsOf(at(COPIES_LIVE_TABLE), 'copyDataAndResetSequences')).toBe(1)
    expect(callsOf(at(RELAXES_AUTHOR), 'copyDataAndResetSequences')).toBe(1)
  })

  test('the census reads the source it was written against', () => {
    expect(sources.size).toBeGreaterThan(1000)
    expect(usersOf('rebuildTable', REBUILD_TABLE)).toEqual([
      `${DATABASE}/table-operations/table-migrate-effects.ts`,
    ])
  })
})
