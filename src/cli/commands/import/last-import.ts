/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the last imports left in the app, under the data folder, in
 * `import/last/<database>/`: read before an import into the app's own tables
 * is planned, and replaced once its records are in the app, never before. One
 * folder per database, so a trial on one machine and production are each
 * remembered; in an app serving several customer organisations, what went into
 * the records of one of them is in a folder of its own, read for it alone.
 *
 * A folder that cannot be read, or that remembers a database emptied since, is
 * as if there were none: the import then writes over no value of the app.
 */

import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { requireApp } from '@/cli/commands/app-prelude'
import {
  belongsToOrganizations,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { SOURCE_ID_FIELD } from '@/domain/models/import/field-type-mappings'
import {
  isEmptiedSince,
  NO_LAST_IMPORT,
  parseLastFields,
  parseLastRecords,
  renderLastFields,
  renderLastRecords,
  type LastImport,
} from '@/domain/models/import/last-import-service'
import { lastFieldsAfter, lastImportAfter } from '@/domain/models/import/last-import-update-service'
import { sourceIdOf } from '@/domain/models/import/match-compare-service'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import type { HeldApp } from '@/cli/commands/seed/held-rows'
import type { App } from '@/domain/models/app'
import type { MatchLanding } from '@/domain/models/import/match-landing-service'

/** The memory of one database, as an import opened it. */
export interface OpenedMemory {
  readonly folder: string
  readonly organization: string | undefined
  readonly last: LastImport
}

const FIELDS_FILE = 'fields.json'
const RECORDS_EXTENSION = '.jsonl'

/** Where the memory is, whichever the database. */
export const lastImportDir = (): string => join(parseDataDir(process.env), 'import', 'last')

/** The address of the database, without its credentials: moved with its project, it is the same one. */
const databaseAddress = (): string => {
  const config = parseDatabaseDialectConfig(process.env)
  if (config.dialect === 'sqlite') {
    const inside = relative(parseDataDir(process.env), config.path)
    return `sqlite ${inside.startsWith('..') || isAbsolute(inside) ? config.path : inside}`
  }
  const { hostname, port, pathname } = new URL(config.databaseUrl)
  return `postgres ${hostname}:${port === '' ? '5432' : port}${pathname}`
}

const databaseFolder = (): string =>
  join(
    lastImportDir(),
    new Bun.CryptoHasher('sha256').update(databaseAddress()).digest('hex').slice(0, 16)
  )

/** A name as one segment of a path, whatever it holds. */
const segment = (name: string): string => encodeURIComponent(name).replaceAll('.', '%2E')

const organizationFolder = (folder: string, organization: string): string =>
  join(folder, 'organizations', segment(organization))

const recordsIn = async (folder: string): Promise<LastImport['records']> => {
  if (!existsSync(folder)) return new Map()
  const files = (await readdir(folder)).filter((name) => name.endsWith(RECORDS_EXTENSION))
  const read = await Promise.all(
    files.map(async (name) => {
      const records = parseLastRecords(await Bun.file(join(folder, name)).text())
      const table = decodeURIComponent(name.slice(0, -RECORDS_EXTENSION.length))
      return records === undefined ? [] : [[table, records] as const]
    })
  )
  return new Map(read.flat())
}

const readFolder = async (
  folder: string,
  organization: string | undefined
): Promise<LastImport> => {
  const fields = Bun.file(join(folder, FIELDS_FILE))
  return {
    fields: (await fields.exists()) ? parseLastFields(await fields.text()) : {},
    records: new Map([
      ...(await recordsIn(folder)),
      ...(organization === undefined
        ? []
        : await recordsIn(organizationFolder(folder, organization))),
    ]),
  }
}

/** The ids alone of the tables remembered. */
const idReads = (tables: Iterable<string>): ReadonlyMap<string, readonly string[]> =>
  new Map([...tables].map((table) => [table, [SOURCE_ID_FIELD]] as const))

/** Open what is remembered of the database an import goes into. */
export const openLastImport = async (held: HeldApp | undefined): Promise<OpenedMemory> => {
  const at = { folder: databaseFolder(), organization: held?.organization }
  if (held === undefined) return { ...at, last: NO_LAST_IMPORT }
  const last = await readFolder(at.folder, at.organization)
  const { readHeldTables } = await import('@/cli/commands/seed/held-rows')
  const { rows, binned } = await readHeldTables(held, idReads(last.records.keys()))
  const ids = new Map(
    [...rows].map(
      ([table, live]) =>
        [table, new Set([...live, ...(binned.get(table) ?? [])].map(sourceIdOf))] as const
    )
  )
  if (!isEmptiedSince(last.records, ids)) return { ...at, last }
  // The fields filled are the config's, which every organisation shares.
  return {
    ...at,
    last: servesOrganizations(held.app)
      ? { fields: last.fields, records: new Map() }
      : NO_LAST_IMPORT,
  }
}

const writePrivately = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, text, { mode: 0o600 })
}

/** Where the records of one table are remembered. */
const recordsPath = (app: App, { folder, organization }: OpenedMemory, table: string): string => {
  const own = organization !== undefined && belongsToOrganizations(app, table)
  return join(
    own ? organizationFolder(folder, organization) : folder,
    `${segment(table)}${RECORDS_EXTENSION}`
  )
}

/** The records files of the folders an import wrote in, by path. */
const recordFiles = async (folder: string): Promise<readonly string[]> =>
  existsSync(folder)
    ? (await readdir(folder))
        .filter((name) => name.endsWith(RECORDS_EXTENSION))
        .map((name) => join(folder, name))
    : []

/** Remember an import whose records are now in the app of `configPath`. */
export const rememberImport = async (
  configPath: string,
  memory: OpenedMemory,
  { compared, adoptions }: Pick<MatchLanding, 'compared' | 'adoptions'>
): Promise<void> => {
  const { folder, organization, last } = memory
  const { app } = await requireApp(configPath)
  const { seedScopeOf } = await import('@/cli/commands/seed/organization')
  const { readTables } = await import('@/cli/commands/seed/table-reads')
  const reads = new Map([
    ...idReads(last.records.keys()),
    ...compared.map(
      ({ table, fields }) =>
        [table, [SOURCE_ID_FIELD, ...fields.map((field) => field.name)]] as const
    ),
  ])
  const now = await readTables(app, seedScopeOf(app, organization), reads)
  const records = lastImportAfter({ compared, adoptions, last, now })
  const files = new Map(
    [...records].map(
      ([table, mine]) => [recordsPath(app, memory, table), renderLastRecords(mine)] as const
    )
  )
  const written = [
    ...(await recordFiles(folder)),
    ...(organization === undefined
      ? []
      : await recordFiles(organizationFolder(folder, organization))),
  ]
  await Promise.all(written.filter((path) => !files.has(path)).map((path) => rm(path)))
  await Promise.all([...files].map(([path, text]) => writePrivately(path, text)))
  await writePrivately(join(folder, FIELDS_FILE), renderLastFields(lastFieldsAfter(last, compared)))
}
