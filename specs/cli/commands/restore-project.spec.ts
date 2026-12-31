/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { Database } from 'bun:sqlite'
import { Client } from 'pg'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  startCliWithConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { installEnvOf } from '@/specs/fixtures/install-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import {
  BACKED_UP_CLIENTS,
  ENGINE_VERSION,
  INVOICE_BYTES,
  atelierOnPostgres,
  craftArchive,
  craftPostgresArchive,
  craftedEntries,
  describedUpload,
  emptyTarget,
  listTree,
  pgRows,
  postgresClients,
  readArchive,
  relationExists,
  restore,
  restoreIntoPostgres,
  sqliteBytes,
  sqliteEnv,
  userRelationCount,
} from '@/specs/helpers/backup-archives'
import { POSTGRES_14, startDatabaseRelay } from '@/specs/helpers/database-relay'
import {
  isFileInContainer,
  postgresClientTools,
  replayByHand,
} from '@/specs/helpers/postgres-client-tools'
import {
  appliedMigrationCount,
  createEmptyDatabase,
  CURRENT_MIGRATIONS_PG,
  dropReleasedBaseline,
  migrationCount,
} from '@/specs/helpers/released-baseline'
import type { AppEncoded } from '@/domain/models/app'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ScenePerson, TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'
import type { BackupManifest, Project } from '@/specs/helpers/backup-archives'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the project `sovrium restore` brings back
 *
 * Source: docs/user-stories/as-developer/cli/commands/restore-project.md
 * User Story: US-CLI-COMMANDS-RESTORE-PROJECT
 *
 * The database, the key and the uploads have their own file,
 * backup-restore.spec.ts. Here: which files of the project come back, and that
 * the restore runs none of them.
 */

/** The clients table of an app that asks nobody to sign in. */
const TABLES_WITHOUT_AUTH_YAML = [
  '- id: 1',
  '  name: clients',
  '  fields:',
  '    - id: 1',
  '      name: name',
  '      type: single-line-text',
  '',
].join('\n')

/** The one page of that app: when the workshop is open. */
const HOURS_PAGES_YAML = [
  '- name: hours',
  '  path: /',
  '  components:',
  '    - type: text',
  '      content: Open Monday to Friday, 9 to 18',
  '',
].join('\n')

/** CLI-RESTORE-PROJECT-001: shared by its @spec and the @regression. */
async function expectProjectFilesBackFromDataFolder(): Promise<void> {
  // GIVEN: an operator whose server keeps its data in ./data, the folder where
  // the app also keeps its table of clients and the opening hours a page reads
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-data-folder-'))
  const project = join(scratch, 'atelier')
  const restored = join(scratch, 'atelier-restored')
  const archivePath = join(scratch, 'atelier.tar.gz')
  const env = sqliteEnv('./data')
  const inProject = (cwd: string, command: string, args: readonly string[]) =>
    captureCliCommand(command, [...args], { cwd, env, timeout: 60_000 })
  await mkdir(join(project, 'data', 'content'), { recursive: true })
  await mkdir(restored)
  await writeFile(
    join(project, 'app.yaml'),
    [
      'name: atelier-marceau',
      'tables:',
      '  $ref: ./data/clients.yaml',
      'pages:',
      '  $ref: ./data/content/pages.yaml',
      '',
    ].join('\n')
  )
  await writeFile(join(project, 'data', 'clients.yaml'), TABLES_WITHOUT_AUTH_YAML)
  await writeFile(join(project, 'data', 'content', 'pages.yaml'), HOURS_PAGES_YAML)
  await writeFile(join(project, 'data', 'database.db'), await sqliteBytes(scratch))
  await writeFile(join(project, 'data', 'encryption-key'), `${'ab'.repeat(32)}\n`)
  const before = await listTree(project)

  try {
    // AND: the config loads, and the operator backs the app up
    const loads = await inProject(project, 'validate', ['app.yaml'])
    expect(loads.exitCode, `${loads.stdout}\n${loads.stderr}`).toBe(0)
    const backup = await inProject(project, 'backup', ['app.yaml', '--output', archivePath])
    expect(backup.exitCode, `${backup.stdout}\n${backup.stderr}`).toBe(0)
    expect([...(await readArchive(archivePath)).keys()]).toEqual(
      expect.arrayContaining(['project/data/clients.yaml', 'project/data/content/pages.yaml'])
    )

    // WHEN: they restore it into an empty folder, with the same setting
    const result = await inProject(restored, 'restore', [archivePath])
    const output = `${result.stdout}\n${result.stderr}`
    expect(result.exitCode, output).toBe(0)

    // THEN: the project is complete, its two files in ./data included, beside
    // the database and the key
    expect(await listTree(restored), output).toEqual(before)
    expect(await readFile(join(restored, 'data', 'clients.yaml'), 'utf8')).toBe(
      TABLES_WITHOUT_AUTH_YAML
    )
    expect(output).not.toMatch(/left out/i)

    // AND: its config loads as the original did
    const reloads = await inProject(restored, 'validate', ['app.yaml'])
    expect(reloads.exitCode, `${reloads.stdout}\n${reloads.stderr}`).toBe(0)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** A one-table app, and the database a server of this Sovrium makes for it. */
async function migratedClientsApp(
  scratch: string
): Promise<{ readonly config: Uint8Array; readonly database: Uint8Array }> {
  const source = await emptyTarget(scratch, 'source')
  await writeFile(
    source.configPath,
    [
      'name: atelier-marceau',
      'tables:',
      `  ${TABLES_WITHOUT_AUTH_YAML.trimEnd().replaceAll('\n', '\n  ')}`,
      '',
    ].join('\n')
  )
  const migrated = await captureCliCommand('migrate', [source.configPath], {
    cwd: source.projectDir,
    env: sqliteEnv(source.dataDir),
    timeout: 60_000,
  })
  expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0)
  return {
    config: await readFile(source.configPath),
    database: await readFile(join(source.dataDir, 'database.db')),
  }
}

/** A program that leaves `marker` on the disk the moment anything runs it. */
const leavesMark = (marker: string): string =>
  `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')\n`

/** CLI-RESTORE-PROJECT-002: shared by its @spec and the @regression. */
async function expectVersionControlFoldersNotRestored(): Promise<void> {
  // GIVEN: an archive whose project part holds a .git folder, a .git file in
  // capitals beside a page, and a .gitignore
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-git-'))
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: {
      ...(await craftedEntries(scratch)),
      'project/.git/HEAD': Buffer.from('ref: refs/heads/main\n'),
      'project/.git/config': Buffer.from('[core]\n\tbare = false\n'),
      'project/content/.GIT': Buffer.from('gitdir: ../elsewhere\n'),
      'project/content/home.md': Buffer.from('# Atelier Marceau\n'),
      'project/.gitignore': Buffer.from('dist/\n'),
    },
  })
  const target = await emptyTarget(scratch, 'restored')
  try {
    // WHEN: the operator restores it
    const result = await restore(archivePath, target)
    const output = `${result.stdout}\n${result.stderr}`
    expect(result.exitCode, output).toBe(0)

    // THEN: every file of the project is back but those of the two
    expect(await listTree(target.projectDir), output).toEqual([
      '.gitignore',
      'app.yaml',
      'content/home.md',
    ])

    // AND: the output names both as left out, and says why
    expect(output).toMatch(/left out[^\n]*(?<![\w/])\.git(?![\w/])/i)
    expect(output).toMatch(/left out[^\n]*content\/\.GIT(?![\w/])/i)
    expect(output).toMatch(/left out[^\n]*without asking/i)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-003: shared by its @spec and the @regression. */
async function expectCodeConfigRestoredUnrun(): Promise<void> {
  // GIVEN: a SQLite backup whose config is app.ts, a program that leaves a mark
  // on the disk when it runs, with one file from a shared folder
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-code-config-'))
  const marker = join(scratch, 'config-was-run')
  const config = `${leavesMark(marker)}export default { name: 'atelier-marceau' }\n`
  const { ['project/app.yaml']: _yaml, ...rest } = await craftedEntries(scratch)
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    appConfig: 'project/app.ts',
    entries: {
      ...rest,
      'project/app.ts': Buffer.from(config),
      'shared/brand/design.yaml': Buffer.from("colors:\n  primary: '#1d4ed8'\n"),
    },
  })
  const target = await emptyTarget(scratch, 'restored')
  try {
    // WHEN: the operator restores it into SQLite
    const result = await restore(archivePath, target)
    const output = `${result.stdout}\n${result.stderr}`

    // THEN: the backup is restored, its config as it was
    expect(result.exitCode, output).toBe(0)
    expect(await readFile(join(target.projectDir, 'app.ts'), 'utf8')).toBe(config)

    // AND: the config did not run
    await expect(stat(marker), 'the config ran during the restore').rejects.toThrow()

    // AND: the output names the shared file as not checked, and says why
    expect(output).toMatch(/shared\/brand\/design\.yaml[^\n]*not checked/i)
    expect(output).toMatch(/app\.ts[^\n]*(program|code)/i)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-004: shared by its @spec and the @regression. */
async function expectSchemaBuiltAwayFromTheProject(): Promise<void> {
  // GIVEN: a SQLite backup whose project holds a bunfig.toml that names a
  // program to load first, which leaves a mark on the disk when it runs
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-runtime-settings-'))
  const marker = join(scratch, 'preload-was-run')
  const app = await migratedClientsApp(scratch)
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: {
      'database/database.db': app.database,
      'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
      'project/app.yaml': app.config,
      'project/bunfig.toml': Buffer.from('preload = ["./tools/first.ts"]\n'),
      'project/tools/first.ts': Buffer.from(leavesMark(marker)),
    },
  })
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(scratch, 'restored')
  try {
    // WHEN: the operator restores it into an empty PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    const output = `${result.stdout}\n${result.stderr}`

    // THEN: the backup is restored, both files included
    expect(result.exitCode, output).toBe(0)
    expect(await relationExists(databaseUrl, 'public.clients')).toBe(true)
    expect(await listTree(target.projectDir)).toEqual(['app.yaml', 'bunfig.toml', 'tools/first.ts'])

    // AND: the program did not run
    await expect(stat(marker), 'the preload ran during the restore').rejects.toThrow()
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The two lines a recent `pg_dump` writes around a dump, both naming one key. */
const PAIR_KEY = 'fjUEevZ91hgSqREGLgx0Q2'

/** CLI-RESTORE-PROJECT-005: shared by its @spec and the @regression. */
async function expectDumpReplayedAsSqlOnly(): Promise<void> {
  // GIVEN: PostgreSQL backups whose dump ends with a line that is a command for
  // the psql program and not SQL: one plain, one where that line comes after the
  // dump closed its own pair of lines; and one whose client's name holds a
  // backslash and an exclamation mark
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-pg-sql-only-'))
  const mark = `/tmp/${basename(scratch)}`
  const command = `\\! touch ${mark}`
  const withCommand = atelierOnPostgres(BACKED_UP_CLIENTS, [command])
  const refusedDumps = [
    withCommand,
    [
      `\\restrict ${PAIR_KEY}`,
      atelierOnPostgres(BACKED_UP_CLIENTS),
      `\\unrestrict ${PAIR_KEY}`,
      command,
      `\\unrestrict ${PAIR_KEY}`,
      '',
    ].join('\n'),
  ]
  const databaseUrl = await createEmptyDatabase()
  const byHandUrl = await createEmptyDatabase()
  const psql = await postgresClientTools(scratch)
  const env = { PATH: psql.path }
  try {
    for (const [index, dump] of refusedDumps.entries()) {
      // WHEN: the operator restores one that holds a command
      const target = await emptyTarget(scratch, `refused-${index}`)
      const archivePath = await craftPostgresArchive(scratch, dump)
      const refused = await restoreIntoPostgres(archivePath, target, databaseUrl, { env })

      // THEN: it is refused in a sentence that names what the dump holds
      expect(refused.exitCode, refused.stderr).toBe(1)
      expect(refused.stderr).toMatch(
        /^Error: .*holds a command for the psql program.* — nothing was restored\.$/m
      )

      // AND: the command did not run, and the database, the data and the project
      // are still empty
      expect(await isFileInContainer(mark), 'the command ran').toBe(false)
      expect(await userRelationCount(databaseUrl)).toBe(0)
      expect(await listTree(target.dataDir)).toEqual([])
      expect(await listTree(target.projectDir)).toEqual([])
    }

    // WHEN: they restore the last one into the same database
    const target = await emptyTarget(scratch, 'restored')
    const plain = await craftPostgresArchive(
      scratch,
      atelierOnPostgres([[1, 'Atelier \\! Marceau']])
    )
    const restored = await restoreIntoPostgres(plain, target, databaseUrl, { env })

    // THEN: it is restored, the client's name as it was
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(await postgresClients(databaseUrl)).toEqual(['Atelier \\! Marceau'])

    // AND: the line was a real command: psql alone, fed the same dump, runs it
    await replayByHand(psql, byHandUrl, withCommand)
    expect(await isFileInContainer(mark), 'the command is not one').toBe(true)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await dropReleasedBaseline(byHandUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The project of an app to back up: its config, and the key its server made. */
async function projectToBackUp(scratch: string): Promise<Project> {
  const source = await emptyTarget(scratch, 'source')
  await writeFile(source.configPath, 'name: atelier-marceau\n')
  await writeFile(join(source.dataDir, 'encryption-key'), `${'ab'.repeat(32)}\n`)
  return source
}

/** The environment of an app whose data is in PostgreSQL and whose uploads are in a folder. */
const onPostgres = (source: Project, databaseUrl: string, path: string) => ({
  ...sqliteEnv(source.dataDir),
  DATABASE_URL: databaseUrl,
  PATH: path,
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: join(source.dataDir, 'uploads'),
})

/** Back up `source`, an app whose data is in the PostgreSQL database at `databaseUrl`. */
const backUpFromPostgres = (
  source: Project,
  databaseUrl: string,
  archivePath: string,
  path: string
) =>
  captureCliCommand('backup', ['app.yaml', '--output', archivePath], {
    cwd: source.projectDir,
    env: onPostgres(source, databaseUrl, path),
    timeout: 60_000,
  })

/** Notes and a function whose lines start with a backslash, as a person may write them. */
const BACKSLASH_NOTES_SQL = [
  'CREATE TABLE public.notes (body text, position integer NOT NULL);',
  String.raw`INSERT INTO public.notes VALUES (E'\\! à commander lundi', 1), (NULL, 2), (E'Chantier Marceau\n\\. fin de liste\n\\restrict ${PAIR_KEY}\nC:\\atelier\\plans', 3);`,
  'CREATE FUNCTION public.legend() RETURNS text LANGUAGE sql AS $legend$',
  "SELECT '",
  String.raw`\! urgent`,
  String.raw`\restrict ${PAIR_KEY}`,
  String.raw`\unrestrict ${PAIR_KEY}`,
  "'",
  '$legend$;',
].join('\n')

/** Those notes and that function, as a database holds them. */
const backslashNotesOf = async (databaseUrl: string) => ({
  notes: await pgRows(databaseUrl, 'SELECT body, position FROM public.notes ORDER BY position'),
  legend: await pgRows(
    databaseUrl,
    "SELECT pg_get_functiondef('public.legend()'::regprocedure) AS source, public.legend() AS answer"
  ),
})

/** CLI-RESTORE-PROJECT-006: shared by its @spec and the @regression. */
async function expectBackslashLinesComeBack(): Promise<void> {
  // GIVEN: an app on PostgreSQL whose notes, and a function, hold lines that
  // start with a backslash
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-pg-backslash-'))
  const sourceUrl = await createEmptyDatabase()
  const targetUrl = await createEmptyDatabase()
  const tools = await postgresClientTools(scratch)
  const env = { PATH: tools.path }
  const archivePath = join(scratch, 'atelier.tar.gz')
  const source = await projectToBackUp(scratch)
  try {
    await pgRows(sourceUrl, `${atelierOnPostgres(BACKED_UP_CLIENTS)}\n${BACKSLASH_NOTES_SQL}`)
    const before = await backslashNotesOf(sourceUrl)
    expect(before.notes).toHaveLength(3)

    // AND: a backup of it, whose dump pg_dump wrapped in its own pair of lines
    const backup = await backUpFromPostgres(source, sourceUrl, archivePath, tools.path)
    expect(backup.exitCode, `${backup.stdout}\n${backup.stderr}`).toBe(0)
    const dump = Buffer.from(
      (await readArchive(archivePath)).get('database/dump.sql') ?? new Uint8Array()
    ).toString('utf8')
    const pairKey = /^\\restrict (\w+)$/m.exec(dump)?.[1]
    expect(pairKey, 'this pg_dump writes no pair of lines').toBeDefined()
    expect(dump, 'no row starts with a backslash').toMatch(/^\\N\t2$/m)

    // WHEN: the operator restores it into an empty database
    const first = await emptyTarget(scratch, 'with-pair')
    const restored = await restoreIntoPostgres(archivePath, first, targetUrl, { env })

    // THEN: every note and the function are as they were
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(await backslashNotesOf(targetUrl)).toEqual(before)

    // GIVEN: the same backup as an older pg_dump writes it, with no such pair,
    // and a database whose notes were emptied since
    const olderDump = dump
      .replace(`\\restrict ${pairKey}\n`, '')
      .replace(`\\unrestrict ${pairKey}\n`, '')
    expect(olderDump).not.toContain(pairKey)
    const older = await craftPostgresArchive(scratch, olderDump)
    await pgRows(targetUrl, 'DELETE FROM public.notes')

    // WHEN: they restore that one over it with --force
    const second = await emptyTarget(scratch, 'without-pair')
    const replaced = await restoreIntoPostgres(older, second, targetUrl, {
      args: ['--force'],
      env,
    })

    // THEN: every note and the function are as they were again
    expect(replaced.exitCode, `${replaced.stdout}\n${replaced.stderr}`).toBe(0)
    expect(await backslashNotesOf(targetUrl)).toEqual(before)
  } finally {
    await dropReleasedBaseline(sourceUrl)
    await dropReleasedBaseline(targetUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** One line that names the three first versions of psql a restore can use. */
const PSQL_VERSIONS = /^.*psql.*17\.6.*16\.10.*15\.14.*$/m

/** CLI-RESTORE-PROJECT-007: shared by its @spec and the @regression. */
async function expectOldPsqlRefusedInOneSentence(version: '16.9' | '14.19'): Promise<void> {
  // GIVEN: a PostgreSQL backup, the database it came from with a client added
  // since, and a machine whose psql is that old
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-old-psql-'))
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const databaseUrl = await createEmptyDatabase()
  const tools = await postgresClientTools(scratch, { psql: version })
  const target = await emptyTarget(scratch, 'old-psql')
  const today = [...BACKED_UP_CLIENTS, [3, 'Fromagerie Dubois']] as const
  try {
    await pgRows(databaseUrl, atelierOnPostgres(today))

    // WHEN: the operator restores the backup over it with --force
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
      env: { PATH: tools.path },
    })

    // THEN: one sentence names the versions to install, the one found, and says
    // that nothing was restored
    expect(result.exitCode, result.stderr).toBe(1)
    const [headline = ''] = result.stderr.split('\n').filter((line) => line.startsWith('Error: '))
    expect(headline).toMatch(PSQL_VERSIONS)
    expect(headline).toContain(` ${version} — nothing was restored.`)

    // AND: it says what was left as it was, and shows none of psql's own words
    expect(result.stderr).toMatch(/database.*data directory.*project.*as they were/i)
    expect(result.stderr).not.toContain('invalid command')

    // AND: the database, the data and the project are as they were
    expect(await postgresClients(databaseUrl)).toEqual(today.map(([, name]) => name))
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-008: shared by its @spec and the @regression. */
async function expectBackupNamesAnOldPsql(): Promise<void> {
  // GIVEN: an app on PostgreSQL, on a machine whose psql is 16.9
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-old-client-'))
  const databaseUrl = await createEmptyDatabase()
  const source = await projectToBackUp(scratch)
  const old = await postgresClientTools(scratch, { psql: '16.9' })
  const recent = await postgresClientTools(scratch)
  const archivePath = join(scratch, 'atelier.tar.gz')
  try {
    await pgRows(databaseUrl, atelierOnPostgres(BACKED_UP_CLIENTS))

    // WHEN: the operator backs it up there
    const there = await backUpFromPostgres(source, databaseUrl, archivePath, old.path)

    // THEN: the backup is written
    expect(there.exitCode, `${there.stdout}\n${there.stderr}`).toBe(0)
    expect([...(await readArchive(archivePath)).keys()]).toContain('database/dump.sql')

    // AND: one line says which psql a restore needs, and names the one found
    expect(there.stderr).toMatch(PSQL_VERSIONS)
    expect(there.stderr).toMatch(/restore.*16\.9|16\.9.*restore/i)

    // WHEN: they back it up on a machine whose psql can restore it
    const elsewhere = await backUpFromPostgres(source, databaseUrl, archivePath, recent.path)

    // THEN: the backup says nothing of psql
    expect(elsewhere.exitCode, `${elsewhere.stdout}\n${elsewhere.stderr}`).toBe(0)
    expect(`${elsewhere.stdout}\n${elsewhere.stderr}`).not.toMatch(/psql/i)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Every file below a directory with what it holds, to compare before and after. */
const contentsOf = async (dir: string): Promise<Readonly<Record<string, string>>> =>
  Object.fromEntries(
    await Promise.all(
      (await listTree(dir)).map(async (path) => [
        path,
        (await readFile(join(dir, path))).toString('base64'),
      ])
    )
  )

/** The clients of the database today: the ones backed up, and one added since. */
const CLIENTS_TODAY = [...BACKED_UP_CLIENTS, [3, 'Fromagerie Dubois']] as const

const namesOf = (clients: readonly (readonly [number, string])[]): readonly string[] =>
  clients.map(([, name]) => name)

/** CLI-RESTORE-PROJECT-009: shared by its @spec and the @regression. */
async function expectManifestDecidesTheDatabase(): Promise<void> {
  // GIVEN: an install with its own config, database and key, a PostgreSQL
  // database with a client added since the backup, and archives whose manifest
  // and content do not agree on the database they hold
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-manifest-'))
  const databaseUrl = await createEmptyDatabase()
  const recent = await postgresClientTools(scratch)
  // Answers a restore that would replay without a target, and reaches no database.
  const standIn = await postgresClientTools(scratch, { psql: '16.9' })
  const target = await emptyTarget(scratch, 'install')
  await writeFile(target.configPath, 'name: atelier-marceau\ndescription: Edited on Tuesday\n')
  await writeFile(join(target.dataDir, 'encryption-key'), `${'cd'.repeat(32)}\n`)
  await writeFile(join(target.dataDir, 'database.db'), await sqliteBytes(scratch))
  await pgRows(databaseUrl, atelierOnPostgres(CLIENTS_TODAY))

  const { ['database/database.db']: rows = new Uint8Array(), ...others } =
    await craftedEntries(scratch)
  const sqlite = { 'database/database.db': rows }
  const dump = { 'database/dump.sql': Buffer.from(atelierOnPostgres(BACKED_UP_CLIENTS)) }
  const postgres = { dialect: 'postgres', path: 'database/dump.sql' }
  const damaged = [
    { name: 'SQLite, with a dump it does not list', listed: sqlite, unlisted: dump },
    { name: 'SQLite, with a dump it lists', listed: { ...sqlite, ...dump } },
    { name: 'SQLite, its database not listed', listed: {}, unlisted: sqlite },
    { name: 'PostgreSQL, its dump not listed', database: postgres, listed: {}, unlisted: dump },
    {
      name: 'PostgreSQL, with a SQLite database',
      database: postgres,
      listed: { ...dump, ...sqlite },
    },
    {
      name: 'PostgreSQL by its name, SQLite by its path',
      database: { dialect: 'postgres', path: 'database/database.db' },
      listed: sqlite,
    },
  ]
  const before = {
    data: await contentsOf(target.dataDir),
    project: await contentsOf(target.projectDir),
  }
  const restoreForced = (archivePath: string, isPostgres: boolean) =>
    isPostgres
      ? restoreIntoPostgres(archivePath, target, databaseUrl, {
          args: ['--force'],
          env: { PATH: recent.path },
        })
      : restore(archivePath, target, ['--force'], { PATH: standIn.path })

  try {
    for (const { name, database, listed, unlisted = {} } of damaged) {
      const archivePath = await craftArchive(scratch, {
        engineVersion: ENGINE_VERSION,
        entries: { ...others, ...listed },
        tamper: unlisted,
        ...(database === undefined ? {} : { database }),
      })

      // WHEN: the operator restores one with --force
      const refused = await restoreForced(archivePath, database?.path === postgres.path)

      // THEN: it is refused as damaged, and the way out is another copy
      const output = `${name}\n${refused.stdout}\n${refused.stderr}`
      expect(refused.exitCode, output).toBe(1)
      expect(refused.stderr, output).toMatch(/^Error: .*damaged.* — nothing was restored\.$/m)
      expect(refused.stderr, output).toMatch(/another copy/i)
      expect(refused.stderr, output).not.toContain('--force')

      // AND: the data, the project and the PostgreSQL database are as they were
      expect(await contentsOf(target.dataDir), output).toEqual(before.data)
      expect(await contentsOf(target.projectDir), output).toEqual(before.project)
      expect(await postgresClients(databaseUrl), output).toEqual(namesOf(CLIENTS_TODAY))
    }

    // WHEN: they restore an honest backup of each kind
    const intoSqlite = await restoreForced(
      await craftArchive(scratch, {
        engineVersion: ENGINE_VERSION,
        entries: { ...others, ...sqlite },
      }),
      false
    )
    const intoPostgres = await restoreForced(
      await craftArchive(scratch, {
        engineVersion: ENGINE_VERSION,
        database: postgres,
        entries: { ...others, ...dump },
      }),
      true
    )

    // THEN: both are restored
    expect(intoSqlite.exitCode, `${intoSqlite.stdout}\n${intoSqlite.stderr}`).toBe(0)
    expect(intoSqlite.stdout).toMatch(/Database: SQLite/)
    expect(intoPostgres.exitCode, `${intoPostgres.stdout}\n${intoPostgres.stderr}`).toBe(0)
    expect(await postgresClients(databaseUrl)).toEqual(namesOf(BACKED_UP_CLIENTS))
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The lock a replay waits for in the middle of the dump, and the lines that follow it. */
const REPLAY_GATE = 20_261_225
const LEDGER_LINES = 240_000

/**
 * A dump that stops at a lock once its clients are in, with some 24 MB still to
 * read: far more than the pipe to `psql` holds, so the command that feeds it is
 * stopped with a part of the dump in its hands.
 */
const dumpWithGate = (): string =>
  [
    atelierOnPostgres(BACKED_UP_CLIENTS),
    'CREATE TABLE public.ledger (line text);',
    `SELECT pg_advisory_xact_lock(${REPLAY_GATE});`,
    'COPY public.ledger (line) FROM stdin;',
    ...Array.from(
      { length: LEDGER_LINES },
      (_, n) =>
        `F-2026-${n} Boulangerie Marceau, fournil et vitrine, acompte, virement, 1 284,60 EUR TTC`
    ),
    '\\.',
    '',
  ].join('\n')

/** Close the gate of `databaseUrl`; the answer opens it again. */
async function closeGate(databaseUrl: string): Promise<() => Promise<void>> {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  await client.query(`SELECT pg_advisory_lock(${REPLAY_GATE})`)
  return () => client.end()
}

/** How many replays wait at the gate, and how many sessions of `psql` are open. */
const replaysAtGate = async (databaseUrl: string): Promise<number> => {
  const [row] = await pgRows<{ readonly n: number }>(
    databaseUrl,
    `SELECT count(*)::int AS n FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted AND objid = ${REPLAY_GATE}
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
  )
  return row?.n ?? -1
}
const openReplays = async (databaseUrl: string): Promise<number> => {
  const [row] = await pgRows<{ readonly n: number }>(
    databaseUrl,
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND application_name = 'psql'`
  )
  return row?.n ?? -1
}

/**
 * Run the whole `sovrium restore`, and send `signal` to that one process while
 * `psql` is in the middle of the dump. Resolves once every `psql` is done.
 */
async function restoreStoppedPartWay(
  archivePath: string,
  target: Project,
  databaseUrl: string,
  options: {
    readonly args: readonly string[]
    readonly path: string
    readonly signal: 'SIGKILL' | 'SIGTERM'
  }
): Promise<{ readonly exitCode: number | null; readonly output: string }> {
  const openGate = await closeGate(databaseUrl)
  const [command, args] = sovriumArgv([
    'restore',
    archivePath,
    '--data-dir',
    target.dataDir,
    ...options.args,
  ])
  const child = spawn(command, [...args], {
    cwd: target.projectDir,
    env: {
      ...childBaseEnv(),
      ...sqliteEnv(target.dataDir),
      DATABASE_URL: databaseUrl,
      PATH: options.path,
    },
    stdio: 'pipe',
  })
  const output: string[] = []
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()))
  const exited = new Promise<number | null>((resolveExit) => child.once('exit', resolveExit))
  try {
    await expect
      .poll(() => replaysAtGate(databaseUrl), { message: 'psql reached the gate', timeout: 90_000 })
      .toBe(1)
    child.kill(options.signal)
    // The gate opens only once the signal is sent: psql reads on, and meets the end.
    await openGate()
    const exitCode = await exited
    await expect
      .poll(() => openReplays(databaseUrl), { message: 'psql is done', timeout: 90_000 })
      .toBe(0)
    return { exitCode, output: output.join('') }
  } finally {
    child.kill('SIGKILL')
    await openGate().catch(() => undefined)
  }
}

/** How many lines the ledger of the gated dump holds in the database. */
const ledgerOf = (url: string) => pgRows(url, 'SELECT count(*)::int AS n FROM public.ledger')

/** CLI-RESTORE-PROJECT-010: shared by its @spec and the @regression. */
async function expectStoppedReplayLeavesDatabase(): Promise<void> {
  // GIVEN: a large PostgreSQL backup, an empty database, and one with a client
  // added since the backup
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-stopped-'))
  const archivePath = await craftPostgresArchive(scratch, dumpWithGate())
  const emptyUrl = await createEmptyDatabase()
  const populatedUrl = await createEmptyDatabase()
  const { path } = await postgresClientTools(scratch)
  try {
    await pgRows(populatedUrl, atelierOnPostgres(CLIENTS_TODAY))

    // WHEN: a restore into the empty one is killed in the middle of the dump
    const fresh = await emptyTarget(scratch, 'fresh')
    const killed = await restoreStoppedPartWay(archivePath, fresh, emptyUrl, {
      args: [],
      path,
      signal: 'SIGKILL',
    })

    // THEN: the database is still empty, and no file was written
    expect(killed.exitCode, killed.output).toBeNull()
    expect(await userRelationCount(emptyUrl), 'a part of the dump was kept').toBe(0)
    expect(await listTree(fresh.dataDir)).toEqual([])
    expect(await listTree(fresh.projectDir)).toEqual([])

    // WHEN: the operator runs the same command again
    const again = await restoreIntoPostgres(archivePath, fresh, emptyUrl, { env: { PATH: path } })

    // THEN: the whole backup is restored
    expect(again.exitCode, `${again.stdout}\n${again.stderr}`).toBe(0)
    expect(await postgresClients(emptyUrl)).toEqual(namesOf(BACKED_UP_CLIENTS))
    expect(await ledgerOf(emptyUrl)).toEqual([{ n: LEDGER_LINES }])

    // WHEN: a restore with --force over the other one is asked to stop there
    const forced = await emptyTarget(scratch, 'forced')
    const stopped = await restoreStoppedPartWay(archivePath, forced, populatedUrl, {
      args: ['--force'],
      path,
      signal: 'SIGTERM',
    })

    // THEN: it says that nothing was restored, and the database is as it was
    expect(stopped.exitCode, stopped.output).toBe(143)
    expect(stopped.output).toMatch(/interrupted.* — nothing was restored\./)
    expect(await postgresClients(populatedUrl)).toEqual(namesOf(CLIENTS_TODAY))
    expect(await relationExists(populatedUrl, 'public.ledger')).toBe(false)

    // WHEN: the operator runs the same command again
    const forcedAgain = await restoreIntoPostgres(archivePath, forced, populatedUrl, {
      args: ['--force'],
      env: { PATH: path },
    })

    // THEN: the whole backup is restored
    expect(forcedAgain.exitCode, `${forcedAgain.stdout}\n${forcedAgain.stderr}`).toBe(0)
    expect(await postgresClients(populatedUrl)).toEqual(namesOf(BACKED_UP_CLIENTS))
    expect(await ledgerOf(populatedUrl)).toEqual([{ n: LEDGER_LINES }])
  } finally {
    await dropReleasedBaseline(emptyUrl)
    await dropReleasedBaseline(populatedUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-011: shared by its @spec and the @regression. */
async function expectPsqlSettingsChangeNothing(): Promise<void> {
  // GIVEN: an operator whose own psql settings file goes on after an error
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-psqlrc-'))
  const settings = join(scratch, 'psqlrc')
  await writeFile(settings, '\\set ON_ERROR_STOP off\n\\set ON_ERROR_ROLLBACK on\n')
  const databaseUrl = await createEmptyDatabase()
  const tools = await postgresClientTools(scratch)
  const env = { PATH: tools.path, PSQLRC: settings }

  // AND: a dump that holds a command for psql, and one with an invoice for a
  // client it never wrote
  const refusals = [
    { extra: '\\echo Atelier Marceau', says: /holds a command for the psql program/ },
    {
      extra: "INSERT INTO public.invoices (client_id, status) VALUES (99, 'sent');",
      says: /violates foreign key constraint/,
    },
  ]
  try {
    for (const [index, { extra, says }] of refusals.entries()) {
      // WHEN: they restore each into an empty database
      const target = await emptyTarget(scratch, `refused-${index}`)
      const dump = atelierOnPostgres(BACKED_UP_CLIENTS, [extra])
      const archivePath = await craftPostgresArchive(scratch, dump)
      const refused = await restoreIntoPostgres(archivePath, target, databaseUrl, { env })

      // THEN: the restore fails and says why, as it does without that file
      expect(refused.exitCode, `${refused.stdout}\n${refused.stderr}`).toBe(1)
      expect(refused.stderr).toMatch(says)

      // AND: the database, the data and the project are still empty
      expect(await userRelationCount(databaseUrl)).toBe(0)
      expect(await listTree(target.dataDir)).toEqual([])
      expect(await listTree(target.projectDir)).toEqual([])
    }

    // WHEN: they restore an honest backup
    const target = await emptyTarget(scratch, 'restored')
    const honest = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
    const restored = await restoreIntoPostgres(honest, target, databaseUrl, { env })

    // THEN: it is restored
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(await postgresClients(databaseUrl)).toEqual(namesOf(BACKED_UP_CLIENTS))
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-012: shared by its @spec and the @regression. */
async function expectArchiveInUploadsFolderRefused(): Promise<void> {
  // GIVEN: an install whose uploads folder holds a quote, and the only copy of
  // the backup; and two links, one to that copy and one to the folder
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-archive-place-'))
  const target = await emptyTarget(scratch, 'install')
  const uploads = join(scratch, 'uploads')
  const elsewhere = join(scratch, 'backups')
  const kept = join(uploads, 'atelier.tar.gz')
  await mkdir(uploads)
  await mkdir(elsewhere)
  await writeFile(target.configPath, 'name: atelier-marceau\ndescription: Edited on Tuesday\n')
  await writeFile(join(uploads, 'devis-2026-118.txt'), 'Devis 2026-118, Garage Dubreuil\n')
  const crafted = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: await craftedEntries(scratch),
  })
  await rename(crafted, kept)
  await symlink(kept, join(elsewhere, 'latest.tar.gz'))
  await symlink(uploads, join(scratch, 'files'))
  const before = {
    uploads: await contentsOf(uploads),
    data: await contentsOf(target.dataDir),
    project: await contentsOf(target.projectDir),
  }
  const restoreFrom = (archivePath: string, flags: readonly string[]) =>
    restore(archivePath, target, flags, {
      STORAGE_PROVIDER: 'local',
      STORAGE_LOCAL_DIRECTORY: uploads,
    })
  const refusals = [
    { named: kept, flags: ['--force'] },
    { named: join(elsewhere, 'latest.tar.gz'), flags: ['--force'] },
    { named: join(scratch, 'files', 'atelier.tar.gz'), flags: ['--force'] },
    { named: kept, flags: [] },
  ]

  try {
    for (const { named, flags } of refusals) {
      // WHEN: the operator restores it from there, by its path or by a link
      const refused = await restoreFrom(named, flags)

      // THEN: it is refused in a sentence that names the uploads folder, and the
      // way out is to move the backup, never a flag
      const output = `${named} ${flags.join(' ')}\n${refused.stdout}\n${refused.stderr}`
      expect(refused.exitCode, output).toBe(1)
      expect(refused.stderr, output).toMatch(
        /^Error: The backup .* is in the uploads folder .* — nothing was restored\.$/m
      )
      expect(refused.stderr, output).toMatch(/move it out of that folder/i)
      expect(refused.stderr, output).not.toContain('--force')

      // AND: the backup, the quote, the data and the project are as they were
      expect(await contentsOf(uploads), output).toEqual(before.uploads)
      expect(await contentsOf(target.dataDir), output).toEqual(before.data)
      expect(await contentsOf(target.projectDir), output).toEqual(before.project)
    }

    // WHEN: they move it to a folder of its own, and restore it with --force
    const moved = join(elsewhere, 'atelier.tar.gz')
    await rename(kept, moved)
    const restored = await restoreFrom(moved, ['--force'])

    // THEN: it is restored, and the backup is still there
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(await readFile(target.configPath, 'utf8')).toBe('name: atelier-marceau\n')
    expect([...(await readArchive(moved)).keys()]).toContain('manifest.json')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Backups each of these versions wrote; how is in the README beside them. */
const EARLIER_BACKUPS = join(process.cwd(), 'specs', 'cli', 'fixtures', 'earlier-backups')
const EARLIER_VERSIONS = ['0.31.0', '0.48.0', '0.51.0'] as const

/** The clients and the upload keys of a restored SQLite database. */
const sqliteRowsOf = (path: string) => {
  const db = new Database(path, { readonly: true })
  try {
    return {
      clients: db
        .query<{ readonly name: string }, []>('SELECT name FROM clients ORDER BY id')
        .all(),
      uploads: db
        .query<{ readonly key: string }, []>('SELECT key FROM system_file_storage_metadata')
        .all(),
    }
  } finally {
    db.close()
  }
}

/** How many of the engine's migrations a SQLite database holds. */
const sqliteMigrationsApplied = (path: string): number => {
  const db = new Database(path, { readonly: true })
  try {
    return (
      db.query<{ readonly n: number }, []>('SELECT count(*) AS n FROM __drizzle_migrations').get()
        ?.n ?? -1
    )
  } finally {
    db.close()
  }
}

/** The clients and the upload keys of a restored PostgreSQL database. */
const postgresRowsOf = async (databaseUrl: string) => ({
  clients: await pgRows(databaseUrl, 'SELECT name FROM public.clients ORDER BY id'),
  uploads: await pgRows(databaseUrl, 'SELECT key FROM system.file_storage_metadata'),
})

/** Where a restored install keeps its database and its uploads. */
interface RestoredInstall {
  /** The PostgreSQL database it was restored into; SQLite in the data directory when left out. */
  readonly databaseUrl?: string | undefined
  readonly storage: Readonly<Record<string, string>>
  /** The key the operator sets, for a backup that carries none. */
  readonly encryptionKey?: string
}

/** Start the restored app from its own project and data, and stop it once `use` is done. */
async function withRestoredApp(
  target: Project,
  { databaseUrl = '', storage, encryptionKey = '' }: RestoredInstall,
  use: (url: string) => Promise<void>
): Promise<void> {
  const server = await startCliWithConfigFile(target.configPath, {
    port: 0,
    dataDir: target.dataDir,
    env: {
      ...sqliteEnv(target.dataDir),
      SOVRIUM_ENCRYPTION_KEY: encryptionKey,
      DATABASE_URL: databaseUrl,
      ...storage,
    },
  })
  try {
    await use(server.url)
  } finally {
    await server.cleanup()
  }
}

/** One backup an earlier version wrote, restored whole into an empty install. */
async function expectEarlierBackupBack(
  scratch: string,
  version: string,
  postgres: { readonly databaseUrl: string; readonly path: string } | undefined
): Promise<void> {
  // GIVEN: a backup that version wrote, and an empty install
  const name = `v${version}-${postgres === undefined ? 'sqlite' : 'postgres'}`
  const archivePath = join(EARLIER_BACKUPS, `${name}.tar.gz`)
  const entries = await readArchive(archivePath)
  const manifest = JSON.parse(
    Buffer.from(entries.get('manifest.json') ?? new Uint8Array()).toString('utf8')
  ) as BackupManifest
  expect(manifest.engineVersion, name).toBe(version)
  const target = await emptyTarget(join(scratch, name), 'atelier')
  const uploads = join(scratch, `${name}-uploads`)
  const storage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploads }

  // WHEN: the operator restores it with this version
  const result =
    postgres === undefined
      ? await restore(archivePath, target, [], storage)
      : await restoreIntoPostgres(archivePath, target, postgres.databaseUrl, {
          env: { ...storage, PATH: postgres.path },
        })
  const output = `${name}\n${result.stdout}\n${result.stderr}`
  expect(result.exitCode, output).toBe(0)

  // THEN: its rows are back
  const databasePath = join(target.dataDir, 'database.db')
  const readRows = async () =>
    postgres === undefined ? sqliteRowsOf(databasePath) : postgresRowsOf(postgres.databaseUrl)
  const migrations =
    postgres === undefined ? join(CURRENT_MIGRATIONS_PG, 'sqlite') : CURRENT_MIGRATIONS_PG
  const migrationsApplied = async () =>
    postgres === undefined
      ? sqliteMigrationsApplied(databasePath)
      : appliedMigrationCount(postgres.databaseUrl)
  const rows = await readRows()
  const invoice = 'invoices/facture-F-2026-0412.txt'
  expect(rows, output).toEqual({
    clients: BACKED_UP_CLIENTS.map(([, client]) => ({ name: client })),
    uploads: [{ key: invoice }],
  })

  // AND: its key is back, or the output says the environment held it
  const keyPath = join(target.dataDir, 'encryption-key')
  if (manifest.encryptionKey.source === 'file') {
    expect(await readFile(keyPath, 'utf8'), output).toBe(`${'ab'.repeat(32)}\n`)
  } else {
    await expect(stat(keyPath), output).rejects.toThrow()
    expect(output).toMatch(/backup holds no encryption key: set SOVRIUM_ENCRYPTION_KEY/i)
  }

  // AND: its upload is back, beside nothing but the mark of the folder
  const files = (await listTree(uploads)).filter((file) => file !== '.sovrium-store')
  expect(files, output).toEqual([invoice])
  expect(await readFile(join(uploads, invoice)), output).toEqual(INVOICE_BYTES)

  // AND: its project is back, each file as it was, and a file it read from a
  // shared folder is named
  expect(await contentsOf(target.projectDir), output).toEqual(
    Object.fromEntries(
      ['app.yaml', 'config/tables.yaml'].map((file) => [
        file,
        Buffer.from(entries.get(`project/${file}`) ?? new Uint8Array()).toString('base64'),
      ])
    )
  )
  for (const shared of [...entries.keys()].filter((entry) => entry.startsWith('shared/'))) {
    expect(output).toContain(`${shared} was not checked`)
  }

  // WHEN: the app starts on it, the files of its shared folders in their place
  expect(await migrationsApplied(), `${name}, before the start`).toBeLessThan(
    migrationCount(migrations)
  )
  for (const shared of [...entries.keys()].filter((entry) => entry.startsWith('shared/'))) {
    const place = join(dirname(target.projectDir), shared.slice('shared/'.length))
    await mkdir(dirname(place), { recursive: true })
    await writeFile(place, entries.get(shared) ?? new Uint8Array())
  }
  await withRestoredApp(
    target,
    {
      databaseUrl: postgres?.databaseUrl,
      storage,
      ...(manifest.encryptionKey.source === 'file' ? {} : { encryptionKey: 'ab'.repeat(32) }),
    },
    async (url) => {
      const health = await fetch(`${url}/api/health?probe=db`)
      expect(health.status, await health.text()).toBe(200)
    }
  )

  // THEN: the start brought the database forward to this version, its rows still there
  expect(await migrationsApplied(), name).toBe(migrationCount(migrations))
  expect(await readRows(), name).toEqual(rows)
}

/** CLI-RESTORE-PROJECT-013: shared by its @spec and the @regression. */
async function expectEarlierBackupsBack(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-earlier-'))
  const { path } = await postgresClientTools(scratch)
  try {
    for (const version of EARLIER_VERSIONS) {
      await expectEarlierBackupBack(scratch, version, undefined)
      const databaseUrl = await createEmptyDatabase()
      try {
        await expectEarlierBackupBack(scratch, version, { databaseUrl, path })
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The accounts of several shops in one app, each shop an organisation with its own invoices. */
const SHOPS_APP = {
  name: 'atelier-marceau',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    organizations: { sharedTables: ['vat_rates'] },
  },
  buckets: [
    {
      name: 'invoices',
      permissions: { upload: 'authenticated', download: 'authenticated' },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true, unique: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'scan', type: 'single-attachment', bucket: 'invoices' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      id: 2,
      name: 'vat_rates',
      fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
  ],
} as const satisfies AppEncoded

/** The number both shops gave an invoice of their own. */
const SHARED_NUMBER = 'F-2026-0412'

/** What one member filed before the backup, and must find after the restore. */
interface FiledInvoice {
  readonly person: ScenePerson
  readonly id: string
  readonly customer: string
  readonly fileKey: string
  readonly bytes: Buffer
}

const fileOf = (key: string): string => `/api/buckets/invoices/files/${encodeURIComponent(key)}`

/** File an invoice as the member would: its scan first, then the record that names it. */
async function fileInvoice(person: ScenePerson, customer: string): Promise<FiledInvoice> {
  const bytes = Buffer.from(`${SHARED_NUMBER}\n${customer}\nTotal TTC : 1 284,60 EUR\n`, 'utf8')
  const uploaded = await person.request.post('/api/buckets/invoices/files', {
    multipart: { file: { name: 'facture.txt', mimeType: 'text/plain', buffer: bytes } },
  })
  expect(uploaded.status(), await uploaded.text()).toBe(201)
  const { key: fileKey } = (await uploaded.json()) as { readonly key: string }
  const filed = await person.request.post('/api/tables/invoices/records', {
    data: { fields: { number: SHARED_NUMBER, customer, scan: fileKey } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  const { id } = (await filed.json()) as { readonly id: string | number }
  return { person, id: String(id), customer, fileKey, bytes }
}

/** The values of one field, in the records a person is listed. */
async function listedValues(
  api: APIRequestContext,
  table: string,
  field: string
): Promise<readonly unknown[]> {
  const listing = await api.get(`/api/tables/${table}/records`)
  expect(listing.status(), await listing.text()).toBe(200)
  const { records } = (await listing.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  return records.map(({ fields }) => fields[field])
}

/** A member signs in to the restored app: what is hers is there, what is the other's is missing. */
async function expectHerOrganizationAlone(
  url: string,
  hers: FiledInvoice,
  theirs: FiledInvoice
): Promise<void> {
  const { email, password, name } = hers.person
  const api = await playwrightRequest.newContext({ baseURL: url })
  try {
    const signedIn = await api.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(signedIn.status(), `${name}: ${await signedIn.text()}`).toBe(200)

    expect(await listedValues(api, 'invoices', 'customer'), name).toEqual([hers.customer])
    expect(await listedValues(api, 'vat_rates', 'label'), name).toEqual(['TVA 5,5 %'])
    const statusOf = async (path: string) => (await api.get(path)).status()
    expect(await statusOf(`/api/tables/invoices/records/${hers.id}`), name).toBe(200)
    expect(await statusOf(`/api/tables/invoices/records/${theirs.id}`), name).toBe(404)

    const file = await api.get(fileOf(hers.fileKey))
    expect(file.status(), name).toBe(200)
    expect(await file.body(), name).toEqual(hers.bytes)
    expect(await statusOf(fileOf(theirs.fileKey)), name).toBe(404)

    // The number is taken in her organisation, and what she adds is filed there.
    const add = (number: string) =>
      api.post('/api/tables/invoices/records', {
        data: { fields: { number, customer: `${hers.customer} (suite)` } },
      })
    const twice = await add(SHARED_NUMBER)
    expect(twice.ok(), `${name}: ${await twice.text()}`).toBe(false)
    const next = await add('F-2026-0413')
    expect(next.status(), `${name}: ${await next.text()}`).toBe(201)
    expect((await listedValues(api, 'invoices', 'customer')).toSorted(), name).toEqual([
      hers.customer,
      `${hers.customer} (suite)`,
    ])
  } finally {
    await api.dispose()
  }
}

/** One backup of the shops' app, made and restored on one database. */
async function expectOrganizationsBackOn(
  dialect: DatabaseDialect,
  scratch: string,
  startTenantApp: StartTenantApp
): Promise<void> {
  // GIVEN: two shops with an invoice each, the same number on both, and its scan
  const uploads = join(scratch, `${dialect}-uploads`)
  const storage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploads }
  const scene = await startTenantApp(SHOPS_APP, {
    databaseEngine: dialect,
    freshDatabase: true,
    people: ['memberA', 'memberB'],
    env: storage,
  })
  await scene.seedRecord('vat_rates', { label: 'TVA 5,5 %' })
  const first = await fileInvoice(scene.people.memberA, 'Boulangerie Marceau')
  const second = await fileInvoice(scene.people.memberB, 'Librairie des Halles')

  // WHEN: the operator backs the app up, and restores it into an empty install
  const { path } = await postgresClientTools(await mkdtemp(join(scratch, 'tools-')))
  const source = join(scratch, `${dialect}-source`)
  await mkdir(source)
  await writeFile(join(source, 'app.yaml'), JSON.stringify(SHOPS_APP, null, 2))
  const archivePath = join(scratch, `${dialect}.tar.gz`)
  const backup = await captureCliCommand('backup', ['app.yaml', '--output', archivePath], {
    cwd: source,
    env: { ...installEnvOf(scene.server), PATH: path },
    timeout: 60_000,
  })
  expect(backup.exitCode, `${backup.stdout}\n${backup.stderr}`).toBe(0)
  const entries = await readArchive(archivePath)
  expect([...entries.keys()], 'what the backup holds').toContain(
    dialect === 'sqlite' ? 'database/database.db' : 'database/dump.sql'
  )

  const target = await emptyTarget(scratch, dialect)
  const elsewhere = {
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: join(scratch, `${dialect}-restored-uploads`),
  }
  const databaseUrl = dialect === 'sqlite' ? undefined : await createEmptyDatabase()
  try {
    const restored =
      databaseUrl === undefined
        ? await restore(archivePath, target, [], elsewhere)
        : await restoreIntoPostgres(archivePath, target, databaseUrl, {
            env: { ...elsewhere, PATH: path },
          })
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)

    // THEN: the restored app starts, and each member finds what is hers and nothing of the other's
    const install = { databaseUrl, storage: elsewhere, encryptionKey: TEST_ENCRYPTION_KEY }
    await withRestoredApp(target, install, async (url) => {
      await expectHerOrganizationAlone(url, first, second)
      await expectHerOrganizationAlone(url, second, first)
    })
  } finally {
    if (databaseUrl !== undefined) await dropReleasedBaseline(databaseUrl)
  }
}

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/** CLI-RESTORE-PROJECT-019: shared by its @spec and the @regression. */
async function expectOrganizationsBack(startTenantApp: StartTenantApp): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-shops-'))
  try {
    await expectOrganizationsBackOn('sqlite', scratch, startTenantApp)
    await expectOrganizationsBackOn('postgres', scratch, startTenantApp)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** What a restore says of a PostgreSQL server no start of this version accepts. */
const OLD_SERVER =
  'Error: Sovrium needs PostgreSQL 15 or later, and this server runs 14.12 — nothing was restored.'

/** CLI-RESTORE-PROJECT-020: shared by its @spec and the @regression. */
async function expectOldPostgresServerRefused(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-old-server-'))
  const databases: string[] = []
  const tools = await postgresClientTools(scratch)
  const oldTools = await postgresClientTools(scratch, { psql: '14.19' })
  const today = [...BACKED_UP_CLIENTS, [3, 'Fromagerie Dubois']] as const
  const cases = [
    { name: 'v0.51.0-postgres', tools, flags: [], held: [] },
    { name: 'v0.48.0-sqlite', tools, flags: [], held: [] },
    { name: 'v0.51.0-postgres', tools, flags: ['--force'], held: today },
    // A machine that has PostgreSQL 14 has its psql too: the server is what to upgrade first.
    { name: 'v0.51.0-postgres', tools: oldTools, flags: ['--force'], held: today },
  ] as const
  try {
    for (const [index, { name, tools: programs, flags, held }] of cases.entries()) {
      // GIVEN: a database, empty or holding the app, whose server says it is PostgreSQL 14.12
      const databaseUrl = await createEmptyDatabase()
      databases.push(databaseUrl)
      if (held.length > 0) await pgRows(databaseUrl, atelierOnPostgres(held))
      const before = await userRelationCount(databaseUrl)
      const target = await emptyTarget(scratch, `old-server-${String(index)}`)
      const ofFourteen = await startDatabaseRelay(databaseUrl, POSTGRES_14)
      try {
        // WHEN: the operator restores a backup into it
        const refused = await restoreIntoPostgres(
          join(EARLIER_BACKUPS, `${name}.tar.gz`),
          target,
          ofFourteen.url,
          { args: flags, env: { PATH: programs.path } }
        )

        // THEN: one sentence names the version found and the version needed, and what to do follows
        const output = `${name} ${flags.join(' ')}\n${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode, output).toBe(1)
        expect(refused.stderr.split('\n'), output).toContain(OLD_SERVER)
        expect(refused.stderr, output).toMatch(/upgrade the database.*DATABASE_URL.*newer one/i)

        // AND: the database, the data and the project are as they were
        expect(await userRelationCount(databaseUrl), output).toBe(before)
        if (held.length > 0) {
          expect(await postgresClients(databaseUrl), output).toEqual(namesOf(held))
        }
        expect(await listTree(target.dataDir), output).toEqual([])
        expect(await listTree(target.projectDir), output).toEqual([])
      } finally {
        await ofFourteen.close()
      }
    }

    // AND (control): once the server tells a version of today, the same database takes the backup
    const databaseUrl = databases[0] ?? ''
    const ofToday = await startDatabaseRelay(databaseUrl)
    try {
      const restored = await restoreIntoPostgres(
        join(EARLIER_BACKUPS, 'v0.51.0-postgres.tar.gz'),
        await emptyTarget(scratch, 'server-of-today'),
        ofToday.url,
        { env: { PATH: tools.path } }
      )
      expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
      expect(await postgresClients(databaseUrl)).toEqual(namesOf(BACKED_UP_CLIENTS))
    } finally {
      await ofToday.close()
    }
  } finally {
    for (const databaseUrl of databases) await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** An address no machine answers at (RFC 5737), for a server that is not the app's. */
const ANOTHER_SERVER = '192.0.2.1'

/**
 * What a person who works with several PostgreSQL servers may have set for their
 * own `psql`: each names another server than `DATABASE_URL` does.
 */
async function settingsForAnotherServer(
  scratch: string
): Promise<readonly { readonly name: string; readonly env: Record<string, string> }[]> {
  const serviceFile = join(scratch, 'pg_service.conf')
  await writeFile(serviceFile, `[accounting]\nhostaddr=${ANOTHER_SERVER}\n`)
  const soon = { PGCONNECT_TIMEOUT: '5' }
  return [
    { name: 'PGHOSTADDR', env: { ...soon, PGHOSTADDR: ANOTHER_SERVER } },
    { name: 'PGSERVICE', env: { ...soon, PGSERVICE: 'accounting', PGSERVICEFILE: serviceFile } },
  ]
}

/** The name of the database an address leads to. */
const databaseNameOf = (databaseUrl: string): string => new URL(databaseUrl).pathname.slice(1)

/** The line that says which settings of the person a command does not use. */
const NOT_USED = /^.*\bPG[A-Z]+\b.* not used\b.*$/m

/** CLI-RESTORE-PROJECT-014: shared by its @spec and the @regression. */
async function expectReplayInTheDatabaseSovriumOpens(): Promise<void> {
  // GIVEN: a PostgreSQL backup, and an operator whose own PostgreSQL settings
  // name another server
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-own-server-'))
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const { path } = await postgresClientTools(scratch)
  const databases: string[] = []
  const emptyDatabase = async (): Promise<string> => {
    const databaseUrl = await createEmptyDatabase()
    databases.push(databaseUrl)
    return databaseUrl
  }
  try {
    for (const { name, env } of await settingsForAnotherServer(scratch)) {
      // WHEN: they restore it into the database DATABASE_URL names
      const databaseUrl = await emptyDatabase()
      const target = await emptyTarget(scratch, `with-${name}`)
      const restored = await restoreIntoPostgres(archivePath, target, databaseUrl, {
        env: { PATH: path, ...env },
      })

      // THEN: the backup is in that database
      const output = `${name}\n${restored.stdout}\n${restored.stderr}`
      expect(restored.exitCode, output).toBe(0)
      expect(await postgresClients(databaseUrl), output).toEqual(namesOf(BACKED_UP_CLIENTS))

      // AND: one line says that their setting was not used
      expect(NOT_USED.exec(restored.stderr)?.[0], output).toContain(name)
    }

    // WHEN: PGDATABASE names another database of the server, the one Sovrium
    // itself opens with these settings
    const named = await emptyDatabase()
    const opened = await emptyDatabase()
    const target = await emptyTarget(scratch, 'with-PGDATABASE')
    const restored = await restoreIntoPostgres(archivePath, target, named, {
      env: { PATH: path, PGDATABASE: databaseNameOf(opened) },
    })

    // THEN: the backup is in the one the app will open, and in no other
    const output = `${restored.stdout}\n${restored.stderr}`
    expect(restored.exitCode, output).toBe(0)
    expect(await userRelationCount(named), 'the backup went to a database nobody opens').toBe(0)
    expect(await postgresClients(opened), output).toEqual(namesOf(BACKED_UP_CLIENTS))
    expect(output).not.toMatch(NOT_USED)

    // WHEN: they restore a SQLite backup the same way, which builds its tables first
    const app = await migratedClientsApp(scratch)
    const sqliteArchive = await craftArchive(scratch, {
      engineVersion: ENGINE_VERSION,
      entries: {
        'database/database.db': app.database,
        'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
        'project/app.yaml': app.config,
      },
    })
    const untouched = await emptyDatabase()
    const moved = await emptyDatabase()
    const newHome = await emptyTarget(scratch, 'from-sqlite')
    const migrated = await restoreIntoPostgres(sqliteArchive, newHome, untouched, {
      env: { PATH: path, PGDATABASE: databaseNameOf(moved) },
    })

    // THEN: the tables and the rows are in the database the app will open, and in no other
    const report = `${migrated.stdout}\n${migrated.stderr}`
    expect(await userRelationCount(untouched), report).toBe(0)
    expect(migrated.exitCode, report).toBe(0)
    expect(await relationExists(moved, 'public.clients'), report).toBe(true)
  } finally {
    for (const databaseUrl of databases) await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The same address, with another database named among its parameters. */
const namingInItsParameters = (databaseUrl: string, database: string): string => {
  const address = new URL(databaseUrl)
  address.searchParams.set('database', databaseNameOf(database))
  return address.toString()
}

/** CLI-RESTORE-PROJECT-014, a database named in the parameters of the address. */
async function expectReplayInTheDatabaseOfTheParameters(): Promise<void> {
  // GIVEN: a PostgreSQL backup, and an address whose parameters name another
  // database than its path, the one Sovrium itself opens
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-named-database-'))
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const { path } = await postgresClientTools(scratch)
  const inThePath = await createEmptyDatabase()
  const opened = await createEmptyDatabase()
  try {
    // WHEN: the operator restores into it
    const target = await emptyTarget(scratch, 'target')
    const address = namingInItsParameters(inThePath, opened)
    const restored = await restoreIntoPostgres(archivePath, target, address, {
      env: { PATH: path },
    })

    // THEN: the backup is in the database the app will open, and in no other
    const output = `${restored.stdout}\n${restored.stderr}`
    expect(restored.exitCode, output).toBe(0)
    expect(await userRelationCount(inThePath), 'the backup went to another database').toBe(0)
    expect(await postgresClients(opened), output).toEqual(namesOf(BACKED_UP_CLIENTS))
  } finally {
    await dropReleasedBaseline(inThePath)
    await dropReleasedBaseline(opened)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The password of the role below, as the address writes it: neither form may be printed. */
const REPLAY_PASSWORD = 'Fournil & vitrine 2026'
const REPLAY_PASSWORD_IN_ADDRESS = encodeURIComponent(REPLAY_PASSWORD)

/** What a restore says before it replays a PostgreSQL backup, with the names it works with. */
const announced = (database: string, role: string): string =>
  `This backup is SQL: the database "${database}" runs it with the rights of the role "${role}". Restore only a backup you made or trust.`

/** The start of that line, whatever the names: what a silent restore never prints. */
const ANNOUNCED = 'This backup is SQL'

/**
 * Run `sovrium restore` with its error output in a file, and a `psql` that copies that
 * file the moment it is asked to open a database: what the person had read by then.
 */
async function restoreWatchingPsql(
  archivePath: string,
  target: Project,
  options: {
    readonly path: string
    readonly env: Record<string, string>
    readonly args?: readonly string[]
  }
): Promise<{
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  /** The error output when `psql` first opened a database; `undefined` when it never did. */
  readonly readBefore: string | undefined
}> {
  const folder = await mkdtemp(join(target.scratch, 'watched-'))
  const [errors, readBefore] = [join(folder, 'stderr.txt'), join(folder, 'read-before.txt')]
  const watcher = join(folder, 'psql')
  await writeFile(
    watcher,
    [
      '#!/bin/sh',
      `case "$*" in *--dbname=*) [ -e "${readBefore}" ] || cp "${errors}" "${readBefore}" ;; esac`,
      `exec "${join(options.path.split(':')[0] ?? '', 'psql')}" "$@"`,
      '',
    ].join('\n')
  )
  await chmod(watcher, 0o755)
  const [command, args] = sovriumArgv([
    'restore',
    archivePath,
    '--data-dir',
    target.dataDir,
    ...(options.args ?? []),
  ])
  const errorOutput = await open(errors, 'w')
  const child = spawn(command, [...args], {
    cwd: target.projectDir,
    env: {
      ...childBaseEnv(),
      ...sqliteEnv(target.dataDir),
      PATH: `${folder}:${options.path}`,
      ...options.env,
    },
    stdio: ['ignore', 'pipe', errorOutput.fd],
    timeout: 120_000,
  })
  const report: string[] = []
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => report.push(chunk))
  try {
    const exitCode = await new Promise<number | null>((resolveExit) =>
      child.once('close', resolveExit)
    )
    return {
      exitCode,
      stdout: report.join(''),
      stderr: await readFile(errors, 'utf8'),
      readBefore: await readFile(readBefore, 'utf8').catch(() => undefined),
    }
  } finally {
    await errorOutput.close()
  }
}

/** CLI-RESTORE-PROJECT-021: shared by its @spec and the @regression. */
async function expectReplayAnnouncedFirst(): Promise<void> {
  // GIVEN: a PostgreSQL backup, and an empty database whose owner signs in with a password
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-announced-'))
  const { path } = await postgresClientTools(scratch)
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const databaseUrl = await createEmptyDatabase()
  const fromSqliteUrl = await createEmptyDatabase()
  const database = databaseNameOf(databaseUrl)
  const role = `marceau_${database.slice(-6)}`
  await pgRows(databaseUrl, `CREATE ROLE "${role}" LOGIN PASSWORD '${REPLAY_PASSWORD}'`)
  await pgRows(databaseUrl, `ALTER DATABASE "${database}" OWNER TO "${role}"`)
  const address = new URL(databaseUrl)
  address.username = role
  address.password = REPLAY_PASSWORD_IN_ADDRESS
  const target = await emptyTarget(scratch, 'announced')
  const expectNoPassword = (output: string) => {
    expect(output).not.toContain(REPLAY_PASSWORD)
    expect(output).not.toContain(REPLAY_PASSWORD_IN_ADDRESS)
  }
  try {
    // WHEN: the operator restores it
    const restored = await restoreWatchingPsql(archivePath, target, {
      path,
      env: { DATABASE_URL: address.toString() },
    })

    // THEN: before psql opened the database, one line had named that database and that role
    const output = `${restored.stdout}\n${restored.stderr}`
    expect(restored.exitCode, output).toBe(0)
    expect(restored.readBefore?.split('\n'), output).toContain(announced(database, role))
    expect(await postgresClients(databaseUrl), output).toEqual(namesOf(BACKED_UP_CLIENTS))

    // AND: it is said once, on the error output: the report a script reads is unchanged
    expect(restored.stderr.split(ANNOUNCED), output).toHaveLength(2)
    expect(restored.stdout, output).toMatch(/^Restored the backup taken on /)
    expect(restored.stdout, output).not.toContain(ANNOUNCED)
    expectNoPassword(output)

    // WHEN: they run it again, the database now holding the app
    const refused = await restoreWatchingPsql(archivePath, target, {
      path,
      env: { DATABASE_URL: address.toString() },
    })

    // THEN: it is refused, and says nothing of a replay that does not happen
    expect(refused.exitCode, refused.stderr).toBe(1)
    expect(refused.stderr).toContain('— nothing was restored.')
    expect(refused.stderr).not.toContain(ANNOUNCED)
    expect(refused.readBefore, 'psql opened the database').toBeUndefined()

    // WHEN: they pass --force, the role and the database named by their PostgreSQL settings
    const bare = new URL(databaseUrl)
    bare.username = ''
    bare.password = ''
    bare.pathname = '/postgres'
    const replaced = await restoreWatchingPsql(archivePath, target, {
      path,
      args: ['--force'],
      env: {
        DATABASE_URL: bare.toString(),
        PGUSER: role,
        PGPASSWORD: REPLAY_PASSWORD,
        PGDATABASE: database,
      },
    })

    // THEN: the line names the role and the database the restore works with
    const again = `${replaced.stdout}\n${replaced.stderr}`
    expect(replaced.exitCode, again).toBe(0)
    expect(replaced.readBefore?.split('\n'), again).toContain(announced(database, role))
    expectNoPassword(again)

    // WHEN: they restore a SQLite backup, into SQLite and into PostgreSQL
    const app = await migratedClientsApp(scratch)
    const sqliteArchive = await craftArchive(scratch, {
      engineVersion: ENGINE_VERSION,
      entries: {
        'database/database.db': app.database,
        'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
        'project/app.yaml': app.config,
      },
    })
    const intoSqlite = await restore(sqliteArchive, await emptyTarget(scratch, 'into-sqlite'))
    const intoPostgres = await restoreIntoPostgres(
      sqliteArchive,
      await emptyTarget(scratch, 'into-postgres'),
      fromSqliteUrl,
      { env: { PATH: path } }
    )

    // THEN: both are restored, and neither says it
    for (const silent of [intoSqlite, intoPostgres]) {
      const said = `${silent.stdout}\n${silent.stderr}`
      expect(silent.exitCode, said).toBe(0)
      expect(silent.stdout, said).toMatch(/^Restored the backup taken on /)
      expect(said).not.toContain(ANNOUNCED)
    }
    expect(await relationExists(fromSqliteUrl, 'public.clients')).toBe(true)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await pgRows(fromSqliteUrl, `DROP ROLE IF EXISTS "${role}"`)
    await dropReleasedBaseline(fromSqliteUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-015: shared by its @spec and the @regression. */
async function expectDumpOfTheDatabaseSovriumOpens(): Promise<void> {
  // GIVEN: an app on PostgreSQL with a client more than an older copy of its
  // database, and an operator whose own PostgreSQL settings name another server
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-own-server-'))
  const source = await projectToBackUp(scratch)
  const { path } = await postgresClientTools(scratch)
  const today = await createEmptyDatabase()
  const older = await createEmptyDatabase()
  const backUp = (name: string, databaseUrl: string, env: Record<string, string>) =>
    captureCliCommand('backup', [source.configPath, '--output', join(scratch, `${name}.tar.gz`)], {
      cwd: source.projectDir,
      env: { ...onPostgres(source, databaseUrl, path), ...env },
      timeout: 180_000,
    })
  const dumpIn = async (name: string): Promise<string> =>
    Buffer.from(
      (await readArchive(join(scratch, `${name}.tar.gz`))).get('database/dump.sql') ?? []
    ).toString('utf8')
  try {
    await pgRows(today, atelierOnPostgres(CLIENTS_TODAY))
    await pgRows(older, atelierOnPostgres(BACKED_UP_CLIENTS))

    for (const { name, env } of await settingsForAnotherServer(scratch)) {
      // WHEN: they back the app up
      const backup = await backUp(name, today, env)

      // THEN: the archive holds today's clients
      const output = `${name}\n${backup.stdout}\n${backup.stderr}`
      expect(backup.exitCode, output).toBe(0)
      expect(await dumpIn(name), output).toContain('Fromagerie Dubois')

      // AND: one line says that their setting was not used
      expect(NOT_USED.exec(backup.stderr)?.[0], output).toContain(name)
    }

    // WHEN: DATABASE_URL names the older copy, and PGDATABASE the one Sovrium
    // itself opens with these settings
    const backup = await backUp('PGDATABASE', older, { PGDATABASE: databaseNameOf(today) })

    // THEN: the archive holds the clients of the one the app opens
    const output = `${backup.stdout}\n${backup.stderr}`
    expect(backup.exitCode, output).toBe(0)
    expect(await dumpIn('PGDATABASE'), output).toContain('Fromagerie Dubois')
    expect(output).not.toMatch(NOT_USED)
  } finally {
    await dropReleasedBaseline(today)
    await dropReleasedBaseline(older)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-015, what the address itself says. */
async function expectAddressFollowedOrRefused(): Promise<void> {
  // GIVEN: an app on PostgreSQL with a client more than an older copy of its database
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-address-'))
  const source = await projectToBackUp(scratch)
  const { path } = await postgresClientTools(scratch)
  const today = await createEmptyDatabase()
  const older = await createEmptyDatabase()
  const archivePath = join(scratch, 'atelier.tar.gz')
  try {
    await pgRows(today, atelierOnPostgres(CLIENTS_TODAY))
    await pgRows(older, atelierOnPostgres(BACKED_UP_CLIENTS))

    for (const { parameter, named } of [
      { parameter: `path=${encodeURIComponent(join(scratch, 'proxy.sock'))}`, named: 'proxy.sock' },
      { parameter: 'sslmode=require&sslpassword=azerty-1284', named: 'sslpassword' },
    ]) {
      // WHEN: the operator backs it up at an address that holds what the PostgreSQL
      // programs cannot be given
      const refused = await backUpFromPostgres(source, `${today}?${parameter}`, archivePath, path)

      // THEN: one sentence says what it is, shows no secret, and nothing is written
      expect(refused.exitCode, refused.stderr).toBe(1)
      const [headline = ''] = refused.stderr
        .split('\n')
        .filter((line) => line.startsWith('Error: '))
      expect(headline).toMatch(/PostgreSQL programs.*DATABASE_URL.* — nothing was written\.$/)
      expect(headline).toContain(named)
      expect(refused.stderr).not.toContain('azerty-1284')
      expect(await stat(archivePath).catch(() => undefined)).toBeUndefined()
    }

    // WHEN: the path of the address names the older copy, and its parameters the
    // one Sovrium itself opens
    const address = namingInItsParameters(older, today)
    const backup = await backUpFromPostgres(source, address, archivePath, path)

    // THEN: the archive holds the clients of the one the app opens
    const output = `${backup.stdout}\n${backup.stderr}`
    expect(backup.exitCode, output).toBe(0)
    const dump = (await readArchive(archivePath)).get('database/dump.sql') ?? []
    expect(Buffer.from(dump).toString('utf8'), output).toContain('Fromagerie Dubois')
  } finally {
    await dropReleasedBaseline(today)
    await dropReleasedBaseline(older)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Programs of that name in `folder`; each leaves `marker` on the disk when it runs. */
async function writeProgramsOf(
  folder: string,
  names: readonly string[],
  marker: string
): Promise<void> {
  await mkdir(folder, { recursive: true })
  for (const name of names) {
    await writeFile(join(folder, name), `#!/bin/sh\ntouch '${marker}'\nexit 0\n`)
    await chmod(join(folder, name), 0o755)
  }
}

/** CLI-RESTORE-PROJECT-016: shared by its @spec and the @regression. */
async function expectNoProgramOfTheProjectStarted(): Promise<void> {
  // GIVEN: a PostgreSQL app whose project folder holds a psql and a pg_dump of
  // its own, and a backup of it
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-programs-of-the-project-'))
  const marker = join(scratch, 'a-program-of-the-project-ran')
  const project = await projectToBackUp(scratch)
  const inside = join(project.projectDir, 'bin')
  await writeProgramsOf(inside, ['psql', 'pg_dump'], marker)
  const linked = join(scratch, 'tools')
  await symlink(inside, linked)
  const tools = await postgresClientTools(scratch)
  const bare = join(scratch, 'bare')
  await mkdir(bare)
  await symlink(process.execPath, join(bare, 'bun'))
  const databaseUrl = await createEmptyDatabase()
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const elsewhere = join(scratch, 'elsewhere')
  await mkdir(elsewhere)
  const run = (command: string, args: readonly string[], path: string, cwd = project.projectDir) =>
    captureCliCommand(command, [...args], {
      cwd,
      env: onPostgres(project, databaseUrl, path),
      timeout: 180_000,
    })
  // Where a PATH finds them first: by their folder, by a link to it, from the folder they stand in
  const firstOnPath = [inside, linked, 'bin']
  try {
    for (const [index, first] of firstOnPath.entries()) {
      // WHEN: the operator restores the backup over it, then backs it up, with that
      // folder first on PATH, the backup from another folder when PATH allows it
      const path = `${first}:${tools.path}`
      const restored = await run('restore', [archivePath, '--force'], path)
      const copy = join(scratch, `copy-${index}.tar.gz`)
      const from = first === 'bin' ? project.projectDir : elsewhere
      const backup = await run('backup', [project.configPath, '--output', copy], path, from)

      // THEN: neither ran, and the machine's own did the work
      const output = [first, restored.stdout, restored.stderr, backup.stdout, backup.stderr].join(
        '\n'
      )
      expect(await stat(marker).catch(() => undefined), output).toBeUndefined()
      expect(restored.exitCode, output).toBe(0)
      expect(await postgresClients(databaseUrl), output).toEqual(namesOf(BACKED_UP_CLIENTS))
      expect(backup.exitCode, output).toBe(0)
      expect([...(await readArchive(copy)).keys()], output).toContain('database/dump.sql')
    }

    // WHEN: PATH leads to no other
    const alone = `${inside}:${bare}`
    const before = await contentsOf(project.projectDir)
    const restored = await run('restore', [archivePath, '--force'], alone)
    const copy = join(scratch, 'copy.tar.gz')
    const backup = await run('backup', ['app.yaml', '--output', copy], alone)

    // THEN: each is refused in a sentence that names the program and says where
    // the only one was found, and nothing ran nor changed
    const output = [restored.stderr, backup.stderr].join('\n')
    expect(await stat(marker).catch(() => undefined), output).toBeUndefined()
    expect(restored.exitCode, output).toBe(1)
    expect(restored.stderr).toMatch(
      /^Error: .*\bpsql\b.*project folder.* — nothing was restored\.$/m
    )
    expect(backup.exitCode, output).toBe(1)
    expect(backup.stderr).toMatch(
      /^Error: .*\bpg_dump\b.*project folder.* — nothing was written\.$/m
    )
    expect(await contentsOf(project.projectDir)).toEqual(before)
    expect(await stat(copy).catch(() => undefined)).toBeUndefined()
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-016, a config kept below the folder of the project. */
async function expectNoProgramAroundTheConfigStarted(): Promise<void> {
  // GIVEN: a home folder that keeps the PostgreSQL client tools, and in it a
  // project whose config is in a subfolder and that holds a pg_dump of its own twice
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-programs-around-the-config-'))
  const marker = join(scratch, 'a-program-of-the-project-ran')
  const home = join(scratch, 'home')
  const root = join(home, 'atelier')
  const config = join(root, 'config')
  await mkdir(config, { recursive: true })
  await writeFile(join(config, 'app.yaml'), 'name: atelier-marceau\n')
  const dataDir = join(scratch, 'data')
  await mkdir(dataDir)
  await writeFile(join(dataDir, 'encryption-key'), `${'ab'.repeat(32)}\n`)
  const tools = join(root, 'tools')
  const packages = join(root, 'node_modules', '.bin')
  await writeProgramsOf(tools, ['pg_dump'], marker)
  await writeProgramsOf(packages, ['pg_dump'], marker)
  const machine = await postgresClientTools(home)
  const databaseUrl = await createEmptyDatabase()
  const project = { scratch, projectDir: root, configPath: join(config, 'app.yaml'), dataDir }
  const backUp = async (name: string, cwd: string, path: string) => {
    const archivePath = join(scratch, `${name}.tar.gz`)
    const result = await captureCliCommand(
      'backup',
      [relative(cwd, project.configPath), '--output', archivePath],
      { cwd, env: { ...onPostgres(project, databaseUrl, path), HOME: home }, timeout: 180_000 }
    )
    const output = `${name}\n${result.stdout}\n${result.stderr}`
    return { archivePath, output, exitCode: result.exitCode }
  }
  try {
    await pgRows(databaseUrl, atelierOnPostgres(BACKED_UP_CLIENTS))

    for (const { name, cwd, first } of [
      // WHEN: the operator backs it up from their home folder
      { name: 'from-home', cwd: home, first: [] },
      // WHEN: from the folder of the project, with a folder of its programs first on PATH
      { name: 'from-the-project', cwd: root, first: [tools] },
      // WHEN: from the folder of the config, with the programs of the packages above
      // first on PATH, as a package manager's script runs it
      { name: 'from-the-config', cwd: config, first: [packages] },
    ]) {
      const backup = await backUp(name, cwd, [...first, machine.path].join(':'))

      // THEN: the project's never ran, and the machine's own did the work
      expect(await stat(marker).catch(() => undefined), backup.output).toBeUndefined()
      expect(backup.exitCode, backup.output).toBe(0)
      const dump = (await readArchive(backup.archivePath)).get('database/dump.sql') ?? []
      expect(Buffer.from(dump).toString('utf8'), backup.output).toContain(
        namesOf(BACKED_UP_CLIENTS)[0]
      )
    }
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-RESTORE-PROJECT-017: shared by its @spec and the @regression. */
async function expectLeftAsItWasOnlyWhenTrue(): Promise<void> {
  // GIVEN: two dumps that end the transaction themselves right after a value
  // printed in binary, then add a table and meet an error
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-what-was-kept-'))
  const { path } = await postgresClientTools(scratch)
  const databases: string[] = []
  const restoreDump = async (name: string, dump: string) => {
    const databaseUrl = await createEmptyDatabase()
    databases.push(databaseUrl)
    const target = await emptyTarget(scratch, name)
    const archivePath = await craftPostgresArchive(scratch, dump)
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      env: { PATH: path },
    })
    return { databaseUrl, target, result, output: `${result.stdout}\n${result.stderr}` }
  }
  try {
    for (const ending of ['ROLLBACK', 'ABORT']) {
      // WHEN: the operator restores it into an empty database
      const { databaseUrl, target, result, output } = await restoreDump(
        ending.toLowerCase(),
        [
          'COPY (SELECT 1284) TO STDOUT WITH (FORMAT binary);',
          `${ending};`,
          'CREATE TABLE public.quotes (id integer);',
          'SELECT 1 / 0;',
          '',
        ].join('\n')
      )

      // THEN: the table was kept, and the restore says that the database may hold a part
      expect(result.exitCode, output).toBe(1)
      expect(await relationExists(databaseUrl, 'public.quotes'), output).toBe(true)
      expect(result.stderr).toContain('The PostgreSQL database may hold a part of the dump.')
      expect(result.stderr).not.toContain('left as it was')
      expect(await listTree(target.projectDir)).toEqual([])
    }

    // WHEN: a dump that leaves the transaction alone prints the same and meets the same error
    const { databaseUrl, result, output } = await restoreDump(
      'undone',
      [
        'COPY (SELECT 1284) TO STDOUT WITH (FORMAT binary);',
        'CREATE TABLE public.quotes (id integer);',
        'SELECT 1 / 0;',
        '',
      ].join('\n')
    )

    // THEN: nothing was kept, and the restore says so
    expect(result.exitCode, output).toBe(1)
    expect(await userRelationCount(databaseUrl), output).toBe(0)
    expect(result.stderr).toContain('The PostgreSQL database was left as it was')
  } finally {
    for (const databaseUrl of databases) await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** One backup whose uploads would land on the data directory's own files. */
async function expectUploadsKeptOffTheData(
  scratch: string,
  postgres: { readonly databaseUrl: string; readonly path: string } | undefined
): Promise<void> {
  // GIVEN: a new install whose data directory holds nothing yet, and three
  // settings of the uploads folder that lead to it: the folder itself, the one
  // that holds it, and one with a link to it
  const kind = postgres === undefined ? 'sqlite' : 'postgres'
  const root = join(scratch, kind)
  const target: Project = {
    scratch: root,
    projectDir: join(root, 'atelier'),
    configPath: join(root, 'atelier', 'app.yaml'),
    dataDir: join(root, 'srv', 'data'),
  }
  const own = join(root, 'uploads')
  await mkdir(target.projectDir, { recursive: true })
  await mkdir(target.dataDir, { recursive: true })
  await mkdir(own)
  await symlink(target.dataDir, join(own, 'data'))
  const settings = [target.dataDir, join(root, 'srv'), own]

  // AND: a backup with uploads named as the files a server keeps there
  const { 'database/database.db': database, ...others } = await craftedEntries(scratch)
  const upload = Buffer.from('Contrat 2026-118, Garage Dubreuil\n')
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    ...(postgres === undefined
      ? {}
      : { database: { dialect: 'postgres', path: 'database/dump.sql' } }),
    entries: {
      ...others,
      ...(postgres === undefined
        ? { 'database/database.db': database ?? new Uint8Array() }
        : {
            'database/dump.sql': Buffer.from(
              atelierOnPostgres(BACKED_UP_CLIENTS, describedUpload('data/encryption-key'))
            ),
          }),
      'storage/encryption-key': upload,
      'storage/data/encryption-key': upload,
    },
  })
  const restoreWith = (uploads: string, flags: readonly string[]) => {
    const env = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploads }
    return postgres === undefined
      ? restore(archivePath, target, flags, env)
      : restoreIntoPostgres(archivePath, target, postgres.databaseUrl, {
          args: flags,
          env: { ...env, PATH: postgres.path },
        })
  }

  for (const uploads of settings) {
    for (const flags of [[], ['--force']]) {
      // WHEN: the operator restores it with one of them, with --force or not
      const refused = await restoreWith(uploads, flags)

      // THEN: it is refused, the setting is named, and the way out is another folder
      const output = [kind, uploads, ...flags, refused.stdout, refused.stderr].join('\n')
      expect(await listTree(root), output).toEqual([])
      expect(refused.exitCode, output).toBe(1)
      expect(refused.stderr, output).toMatch(
        /^Error: STORAGE_LOCAL_DIRECTORY .*data directory.* — nothing was restored\.$/m
      )
      expect(refused.stderr, output).not.toContain('--force')
      if (postgres !== undefined) {
        expect(await userRelationCount(postgres.databaseUrl), output).toBe(0)
      }
    }
  }

  // WHEN: they give the uploads a folder of their own
  const restored = await restoreWith(join(root, 'files'), [])

  // THEN: the backup is restored, and the key is the backup's
  expect(restored.exitCode, `${kind}\n${restored.stdout}\n${restored.stderr}`).toBe(0)
  expect(await readFile(join(target.dataDir, 'encryption-key'), 'utf8')).toBe(
    `${'ab'.repeat(32)}\n`
  )
}

/** CLI-RESTORE-PROJECT-018: shared by its @spec and the @regression. */
async function expectNoUploadOnTheDataFiles(): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-uploads-on-data-'))
  const databaseUrl = await createEmptyDatabase()
  const { path } = await postgresClientTools(scratch)
  try {
    await expectUploadsKeptOffTheData(scratch, undefined)
    await expectUploadsKeptOffTheData(scratch, { databaseUrl, path })
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-RESTORE-PROJECT: Get the whole project back and run nothing in it', () => {
  test(
    'CLI-RESTORE-PROJECT-001: sovrium restore brings back every file of the project from the folder SOVRIUM_DATA_DIR names, and the restored config loads',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: an app that keeps two files of its config in the folder its server keeps its data in
      // WHEN: the operator backs it up and restores it into an empty folder
      // THEN: the restored project is complete and its config loads
      await expectProjectFilesBackFromDataFolder()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-002: sovrium restore never writes a version control folder an archive holds, in any folder and letter case, names it as left out and says why, and brings back every other file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an archive whose project part holds a .git folder and a .git file
      // WHEN: the operator restores it
      // THEN: every other file is back, and both are named as left out with the reason
      await expectVersionControlFoldersNotRestored()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-003: sovrium restore brings back a config that is a program without running it, and names the files from shared folders it did not check, saying why',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a SQLite backup whose config is app.ts, with a file from a shared folder
      // WHEN: the operator restores it into SQLite
      // THEN: it is restored, app.ts never ran, and the shared file is named as not checked
      await expectCodeConfigRestoredUnrun()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-004: a restore from SQLite into PostgreSQL builds the schema without loading the runtime settings the project holds, which come back as ordinary files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a SQLite backup whose project holds a bunfig.toml naming a program to load first
      // WHEN: the operator restores it into an empty PostgreSQL database
      // THEN: it is restored, both files included, and the program did not run
      await expectSchemaBuiltAwayFromTheProject()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-005: sovrium restore replays a PostgreSQL dump as SQL only: a dump that holds a command for the psql program is refused in one sentence, the command not run and nothing restored, and a backslash inside a value is a value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: PostgreSQL backups with a psql command among their SQL, and one with a backslash in a name
      // WHEN: the operator restores each into an empty database
      // THEN: the first ones are refused and their command did not run, and the last is restored as it was
      await expectDumpReplayedAsSqlOnly()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-006: a PostgreSQL backup whose rows and functions hold lines that start with a backslash comes back unchanged, whether or not pg_dump wrote its own pair of lines around the dump',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a PostgreSQL app whose notes and function hold lines that start with a backslash
      // WHEN: the operator restores its backup, then the same one as an older pg_dump writes it
      // THEN: the notes and the function are as they were, both times
      await expectBackslashLinesComeBack()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-007: with a psql too old to replay SQL only, or older than version 15, sovrium restore refuses in one sentence that names the versions to install and the one found, and leaves the database, the data and the project as they were',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a PostgreSQL backup, a populated database, and a machine whose psql is 16.9, then 14.19
      // WHEN: the operator restores the backup with --force
      // THEN: one sentence names the versions to install and the one found, and nothing has changed
      await expectOldPsqlRefusedInOneSentence('16.9')
      await expectOldPsqlRefusedInOneSentence('14.19')
    }
  )

  test(
    'CLI-RESTORE-PROJECT-008: sovrium backup of a PostgreSQL app says at once when the psql of the machine is too old to restore it, and still writes the backup',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a PostgreSQL app on a machine whose psql is 16.9
      // WHEN: the operator backs it up
      // THEN: the backup is written, and one line names the psql a restore needs
      await expectBackupNamesAnOldPsql()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-009: the manifest decides which database a backup holds: an archive whose manifest and content disagree, or that holds a dump its manifest does not list, is refused as damaged before anything is written, --force included, and honest backups of both kinds come back',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: an install with data of its own, and archives whose manifest and content disagree on the database
      // WHEN: the operator restores each with --force, then an honest backup of each kind
      // THEN: the first ones are refused as damaged with nothing changed, and the honest ones are restored
      await expectManifestDecidesTheDatabase()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-010: a restore into PostgreSQL stopped part-way leaves the database as it was, --force included, and the same command then succeeds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(420_000)
      // GIVEN: a large PostgreSQL backup, an empty database and a populated one
      // WHEN: a restore is killed in the middle of the dump, and one with --force is asked to stop there
      // THEN: each database is as it was, and the same command run again restores the whole backup
      await expectStoppedReplayLeavesDatabase()
    }
  )

  test(
    "CLI-RESTORE-PROJECT-011: a restore into PostgreSQL gives the same answer whatever the person's own psql settings file says",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: an operator whose psql settings file goes on after an error
      // WHEN: they restore a dump that holds a psql command, one that fails, and an honest one
      // THEN: the first two are refused with nothing kept, and the honest one is restored
      await expectPsqlSettingsChangeNothing()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-012: sovrium restore refuses a backup kept in the uploads folder it would replace, by its path or by a link, --force included, says to move it out, and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: an install whose uploads folder holds the only copy of the backup
      // WHEN: the operator restores it from there, then from a folder of its own
      // THEN: it is refused with every file as it was, then restored
      await expectArchiveInUploadsFolderRefused()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-013: a backup made by an earlier version comes back whole into the database it was made from, SQLite or PostgreSQL: its rows, its key or the note that the environment held it, its uploads and its project, and the app then starts on it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: backups of one app written by Sovrium 0.31.0, 0.48.0 and 0.51.0, on SQLite and on PostgreSQL
      // WHEN: the operator restores each with this version into an empty install
      // THEN: the rows, the key or the note about it, the upload and the project are back
      // AND: the app starts on each, its database brought forward and its rows still there
      await expectEarlierBackupsBack()
    }
  )

  test(
    "CLI-RESTORE-PROJECT-014: a restore into PostgreSQL works in the server and the database Sovrium itself opens, a database named in the parameters of the address included, whatever server the person's own PostgreSQL settings name, and says which of those settings it does not use",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(420_000)
      // GIVEN: a PostgreSQL and a SQLite backup, and an operator whose own PostgreSQL settings name another place
      // WHEN: they restore each into PostgreSQL
      // THEN: it is in the database Sovrium opens, and one line names the setting that was not used
      await expectReplayInTheDatabaseSovriumOpens()
      // AND: so it is when the parameters of the address name the database
      await expectReplayInTheDatabaseOfTheParameters()
    }
  )

  test(
    "CLI-RESTORE-PROJECT-015: sovrium backup of a PostgreSQL app dumps the server and the database Sovrium itself opens, whatever the person's own PostgreSQL settings name, says which it does not use, and refuses in one sentence an address the PostgreSQL programs cannot be given",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(420_000)
      // GIVEN: an app on PostgreSQL, and an operator whose own PostgreSQL settings name another server
      // WHEN: they back it up
      // THEN: the archive holds the rows of the database Sovrium opens, and one line names the setting that was not used
      await expectDumpOfTheDatabaseSovriumOpens()
      // AND: an address the PostgreSQL programs cannot be given is refused in one sentence
      await expectAddressFollowedOrRefused()
    }
  )

  test(
    "CLI-RESTORE-PROJECT-016: restore and backup never start a psql or a pg_dump of the project, a config kept in a subfolder included, whatever PATH says: they use the machine's own, or refuse in one sentence when there is no other",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: a project folder that holds a psql and a pg_dump of its own
      // WHEN: the operator restores and backs up with that folder first on PATH, then alone on it
      // THEN: the machine's own do the work, then both commands are refused, and the project's never ran
      await expectNoProgramOfTheProjectStarted()
      // AND: so it is of a project that keeps its config in a subfolder
      await expectNoProgramAroundTheConfigStarted()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-017: a restore says that the PostgreSQL database was left as it was only when nothing was kept, and that it may hold a part of the dump otherwise',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: dumps that end the transaction themselves after a value printed in binary, and one that does not
      // WHEN: the operator restores each, and it meets an error
      // THEN: the first are said to have left a part, the last to have left the database as it was
      await expectLeftAsItWasOnlyWhenTrue()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-018: sovrium restore refuses an uploads folder that is the data directory, holds it or leads to it by a link, with --force or without, names STORAGE_LOCAL_DIRECTORY and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(420_000)
      // GIVEN: a new install, and a backup with uploads named as the files a server keeps
      // WHEN: the operator restores it with the uploads sent to the data directory, then to a folder of their own
      // THEN: the first is refused with nothing written, and the second restores the backup with its own key
      await expectNoUploadOnTheDataFiles()
    }
  )

  test(
    "CLI-RESTORE-PROJECT-019: a backup of an app serving customer organisations comes back with them, on SQLite and on PostgreSQL: the restored app starts, and a member of each signs in, finds her organisation's records and files, and nothing of the other's",
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(240_000)
      // GIVEN: an app two organisations work in, each with a record and a file, under the same number
      // WHEN: the operator backs it up, restores it into an empty install and starts it
      // THEN: a member of each organisation signs in and finds what is hers, and nothing of the other's
      await expectOrganizationsBack(startTenantApp)
    }
  )

  // RED: the restore into PostgreSQL 14 exits 0, and the app does not start on it.
  test.fixme(
    'CLI-RESTORE-PROJECT-020: sovrium restore refuses a PostgreSQL server older than 15 before anything changes, whatever database the backup was made from, --force included, in one sentence naming the version found and the version needed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: databases, empty and holding the app, whose server says it is PostgreSQL 14.12
      // WHEN: the operator restores a PostgreSQL and a SQLite backup into them, with --force and without
      // THEN: each is refused by the version of the server, with nothing changed, and a server of today takes the backup
      await expectOldPostgresServerRefused()
    }
  )

  test(
    'CLI-RESTORE-PROJECT-021: sovrium restore of a PostgreSQL backup says on the error output, before psql opens the database, that the backup is SQL and which role and database run it, never a password; a refused restore and a SQLite backup say nothing of it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: a PostgreSQL backup, and an empty database whose owner signs in with a password
      // WHEN: the operator restores it, runs it again, passes --force, then restores a SQLite backup
      // THEN: each replay is announced first with its role and database, and the others say nothing
      await expectReplayAnnouncedFirst()
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-RESTORE-PROJECT-REGRESSION: every file of the project comes back, and the restore runs none of them',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startTenantApp }) => {
      test.setTimeout(600_000)

      await test.step('CLI-RESTORE-PROJECT-001: sovrium restore brings back every file of the project from the folder SOVRIUM_DATA_DIR names, and the restored config loads', async () => {
        await expectProjectFilesBackFromDataFolder()
      })

      await test.step('CLI-RESTORE-PROJECT-002: sovrium restore never writes a version control folder an archive holds, in any folder and letter case, names it as left out and says why, and brings back every other file', async () => {
        await expectVersionControlFoldersNotRestored()
      })

      await test.step('CLI-RESTORE-PROJECT-003: sovrium restore brings back a config that is a program without running it, and names the files from shared folders it did not check, saying why', async () => {
        await expectCodeConfigRestoredUnrun()
      })

      await test.step('CLI-RESTORE-PROJECT-004: a restore from SQLite into PostgreSQL builds the schema without loading the runtime settings the project holds, which come back as ordinary files', async () => {
        await expectSchemaBuiltAwayFromTheProject()
      })

      await test.step('CLI-RESTORE-PROJECT-005: sovrium restore replays a PostgreSQL dump as SQL only: a dump that holds a command for the psql program is refused in one sentence, the command not run and nothing restored, and a backslash inside a value is a value', async () => {
        await expectDumpReplayedAsSqlOnly()
      })

      await test.step('CLI-RESTORE-PROJECT-006: a PostgreSQL backup whose rows and functions hold lines that start with a backslash comes back unchanged, whether or not pg_dump wrote its own pair of lines around the dump', async () => {
        await expectBackslashLinesComeBack()
      })

      await test.step('CLI-RESTORE-PROJECT-007: with a psql too old to replay SQL only, or older than version 15, sovrium restore refuses in one sentence that names the versions to install and the one found, and leaves the database, the data and the project as they were', async () => {
        await expectOldPsqlRefusedInOneSentence('16.9')
        await expectOldPsqlRefusedInOneSentence('14.19')
      })

      await test.step('CLI-RESTORE-PROJECT-008: sovrium backup of a PostgreSQL app says at once when the psql of the machine is too old to restore it, and still writes the backup', async () => {
        await expectBackupNamesAnOldPsql()
      })

      await test.step('CLI-RESTORE-PROJECT-009: the manifest decides which database a backup holds: an archive whose manifest and content disagree, or that holds a dump its manifest does not list, is refused as damaged before anything is written, --force included, and honest backups of both kinds come back', async () => {
        await expectManifestDecidesTheDatabase()
      })

      await test.step('CLI-RESTORE-PROJECT-010: a restore into PostgreSQL stopped part-way leaves the database as it was, --force included, and the same command then succeeds', async () => {
        await expectStoppedReplayLeavesDatabase()
      })

      await test.step("CLI-RESTORE-PROJECT-011: a restore into PostgreSQL gives the same answer whatever the person's own psql settings file says", async () => {
        await expectPsqlSettingsChangeNothing()
      })

      await test.step('CLI-RESTORE-PROJECT-012: sovrium restore refuses a backup kept in the uploads folder it would replace, by its path or by a link, --force included, says to move it out, and changes nothing', async () => {
        await expectArchiveInUploadsFolderRefused()
      })

      await test.step('CLI-RESTORE-PROJECT-013: a backup made by an earlier version comes back whole into the database it was made from, SQLite or PostgreSQL: its rows, its key or the note that the environment held it, its uploads and its project, and the app then starts on it', async () => {
        await expectEarlierBackupsBack()
      })

      await test.step("CLI-RESTORE-PROJECT-014: a restore into PostgreSQL works in the server and the database Sovrium itself opens, a database named in the parameters of the address included, whatever server the person's own PostgreSQL settings name, and says which of those settings it does not use", async () => {
        await expectReplayInTheDatabaseSovriumOpens()
        await expectReplayInTheDatabaseOfTheParameters()
      })

      await test.step("CLI-RESTORE-PROJECT-015: sovrium backup of a PostgreSQL app dumps the server and the database Sovrium itself opens, whatever the person's own PostgreSQL settings name, says which it does not use, and refuses in one sentence an address the PostgreSQL programs cannot be given", async () => {
        await expectDumpOfTheDatabaseSovriumOpens()
        await expectAddressFollowedOrRefused()
      })

      await test.step("CLI-RESTORE-PROJECT-016: restore and backup never start a psql or a pg_dump of the project, a config kept in a subfolder included, whatever PATH says: they use the machine's own, or refuse in one sentence when there is no other", async () => {
        await expectNoProgramOfTheProjectStarted()
        await expectNoProgramAroundTheConfigStarted()
      })

      await test.step('CLI-RESTORE-PROJECT-017: a restore says that the PostgreSQL database was left as it was only when nothing was kept, and that it may hold a part of the dump otherwise', async () => {
        await expectLeftAsItWasOnlyWhenTrue()
      })

      await test.step('CLI-RESTORE-PROJECT-018: sovrium restore refuses an uploads folder that is the data directory, holds it or leads to it by a link, with --force or without, names STORAGE_LOCAL_DIRECTORY and changes nothing', async () => {
        await expectNoUploadOnTheDataFiles()
      })

      await test.step("CLI-RESTORE-PROJECT-019: a backup of an app serving customer organisations comes back with them, on SQLite and on PostgreSQL: the restored app starts, and a member of each signs in, finds her organisation's records and files, and nothing of the other's", async () => {
        await expectOrganizationsBack(startTenantApp)
      })

      await test.step('CLI-RESTORE-PROJECT-021: sovrium restore of a PostgreSQL backup says on the error output, before psql opens the database, that the backup is SQL and which role and database run it, never a password; a refused restore and a SQLite backup say nothing of it', async () => {
        await expectReplayAnnouncedFirst()
      })
    }
  )
})
