/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber, Ref } from 'effect'
import {
  BackupIoError,
  BackupWorkspace,
  type PostgresReplayEnd,
} from '@/application/ports/services/backup-workspace'
import { RestoreProgress } from '@/application/ports/services/restore-progress'
import { restoreBackup } from '@/application/use-cases/server/restore-programs'
import { NO_SERVER_PLACES } from '@/domain/kernel/identity/left-out-path'
import {
  failureWording,
  formatReport,
  interruptionWording,
  replayNotice,
  UNEXPECTED_WORDING,
} from './restore'
import type { RestoreSummary } from '@/application/use-cases/server/restore-summary'

const summary: RestoreSummary = {
  manifest: {
    format: 'sovrium-backup',
    formatVersion: 1,
    engineVersion: '0.51.0\u001b[2K',
    createdAt: '\u202e2026-12-01T08:30:00.000Z',
    app: { name: 'atelier', config: 'project/app.yaml' },
    database: { dialect: 'sqlite', path: 'database/database.db' },
    encryptionKey: { source: 'environment', variable: 'KEY\u0007', included: false },
    storage: { provider: 'local', path: 'storage/' },
    excluded: [],
    files: [],
  },
  database: 'SQLite (/srv/atelier/.sovrium/database.db)',
  keyPath: undefined,
  configFiles: 1,
  leftOut: [
    { kind: 'data-directory', path: 'apps/\u001b[2Jshop/.sovrium' },
    { kind: 'environment-file', path: '.env' },
  ],
  storageFiles: 0,
  storageFilesLeft: 0,
  storageFilesUndescribed: 0,
  storageLocation: '/srv/atelier/.sovrium/storage',
  verified: 3,
  warnings: [],
}

describe('formatReport', () => {
  test('shows what an archive says of itself with its control characters visible', () => {
    const report = formatReport(summary, '/srv/atelier')
    expect(report).toContain('by Sovrium v0.51.0\\x1b[2K.')
    expect(report).toContain('set KEY\\x07')
    expect(report.replaceAll('\n', '')).not.toMatch(/\p{Cc}|\p{Cf}/u)
  })

  test('names what it left out, one line per kind, after the figures', () => {
    const lines = formatReport(summary, '/srv/atelier').split('\n')
    expect(lines.at(-2)).toStartWith('Left out .env: ')
    expect(lines.at(-1)).toStartWith('Left out apps/\\x1b[2Jshop/.sovrium: ')
    expect(formatReport({ ...summary, leftOut: [] }, '/srv/atelier')).not.toContain('Left out')
  })
})

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

/** A backup of one kind, with a config, a key and an upload. */
const archiveOf = (dialect: 'sqlite' | 'postgres'): ReadonlyMap<string, Uint8Array> => {
  const database = dialect === 'sqlite' ? 'database/database.db' : 'database/dump.sql'
  const paths = [database, 'encryption-key', 'project/app.yaml', 'storage/invoice.pdf']
  const manifest = {
    ...summary.manifest,
    engineVersion: '0.51.0',
    createdAt: '2026-12-01T08:30:00.000Z',
    database: { dialect, path: database },
    encryptionKey: { source: 'file', path: 'encryption-key' },
    files: paths.map((path) => ({ path, size: bytes(path).byteLength, sha256: 'same' })),
  }
  return new Map([
    ...paths.map((path) => [path, bytes(path)] as const),
    ['manifest.json', bytes(JSON.stringify(manifest))] as const,
  ])
}

describe('replayNotice', () => {
  test('names the database and the role, on one line whatever their names hold', () => {
    expect(replayNotice({ database: 'atelier', role: 'marceau' })).toBe(
      'This backup is SQL: the database "atelier" runs it with the rights of the role "marceau". Restore only a backup you made or trust.'
    )
    expect(replayNotice({ database: 'a\n\u001b[2Jb', role: 'c\u202ed' })).toBe(
      'This backup is SQL: the database "a\\x0a\\x1b[2Jb" runs it with the rights of the role "c\\u202ed". Restore only a backup you made or trust.'
    )
  })
})

const cause = new Error('the disk is full')

/** The roads of a restore, and where each stops. */
interface Road {
  readonly from: 'sqlite' | 'postgres'
  readonly to: 'sqlite' | 'postgres'
  readonly force?: boolean
  readonly over?: Readonly<Record<string, unknown>>
}

/** A restore of a small backup, its workspace answering well but for `over`. */
const restoreOn = ({ from, to, force = false, over = {} }: Road) => {
  const plan = { restored: ['invoice.pdf'], leftBehind: [], undescribed: [] }
  const service = {
    readArchive: () => Effect.succeed(archiveOf(from)),
    isServerRunning: () => Effect.succeed(false),
    isDirectoryOccupied: () => Effect.succeed(false),
    pathExists: () => Effect.succeed(false),
    placesWithin: () => Effect.succeed([]),
    serverPlacesIn: () => Effect.succeed(NO_SERVER_PLACES),
    sha256: () => Effect.succeed('same'),
    findProgram: () => Effect.succeed('found' as const),
    postgresAddressProblem: () => Effect.undefined,
    postgresNames: () => Effect.succeed({ database: 'atelier', role: 'marceau' }),
    psqlAbility: () => Effect.succeed({ kind: 'replays-sql-only' }),
    inspectPostgresTarget: () =>
      Effect.succeed({
        reachable: true,
        relations: [],
        preExistingSchemas: [],
        preExistingRoutines: [],
      }),
    startPostgresReplay: () =>
      Effect.succeed({ ended: Effect.succeed({ kind: 'replayed' }), stop: Effect.void }),
    settlePostgresRestoredUploads: () => Effect.succeed(plan),
    settleSqliteBackupUploads: (database: Uint8Array) => Effect.succeed({ ...plan, database }),
    createPrivateDirectory: Effect.succeed('/scratch'),
    buildSchema: () => Effect.void,
    copySqliteToPostgres: () => Effect.succeed({ rows: 0, ...plan }),
    dropCreatedObjects: () => Effect.void,
    removePath: () => Effect.void,
    writeStoreMark: () => Effect.void,
    writeFile: () => Effect.void,
    ...over,
  } as unknown as BackupWorkspace['Service']
  const mayHoldPart = Ref.makeUnsafe(false)
  const restore = restoreBackup({
    archivePath: '/backups/atelier.tar.gz',
    projectDirectory: '/srv/atelier',
    dataDirectory: '/srv/atelier/.sovrium',
    serverFiles: NO_SERVER_PLACES,
    lockDirectory: '/srv/atelier/.sovrium',
    storageDirectory: '/srv/atelier/.sovrium/storage',
    storageDestination: 'local',
    force,
    engineVersion: '0.51.1',
    postgresUrl: to === 'postgres' ? 'postgres://db/atelier' : undefined,
    environmentKey: undefined,
  }).pipe(
    Effect.provideService(BackupWorkspace, service),
    Effect.provideService(RestoreProgress, { mayHoldPart, beforeReplay: () => Effect.void })
  )
  return { restore, mayHoldPart }
}

const wordsOf = async (road: Road) => {
  const { headline, guidance } = failureWording(
    await Effect.runPromise(Effect.flip(restoreOn(road).restore))
  )
  return [headline, guidance]
}

const failing = (action: string) => () => Effect.fail(new BackupIoError({ action, cause }))

/** Fails at the config file, the scratch copy of a restore across dialects left out. */
const configNotWritten = {
  writeFile: (path: string) =>
    path === '/srv/atelier/app.yaml' ? failing(`write ${path}`)() : Effect.void,
}

const replayEnding = (end: PostgresReplayEnd) => ({
  startPostgresReplay: () => Effect.succeed({ ended: Effect.succeed(end), stop: Effect.void }),
})

const NOT_WRITTEN = 'Sovrium could not write /srv/atelier/app.yaml, and the restore stopped there.'
const AGAIN = "Fix the cause above, then run 'sovrium restore' again with --force."
const SAME_AGAIN = 'Fix the cause above, then run the same command again, --force included.'

describe('what a restore says when it stops', () => {
  test('a refusal before the first write', async () => {
    const over = { isServerRunning: () => Effect.succeed(true) }
    const [headline] = await wordsOf({ from: 'sqlite', to: 'sqlite', over })
    expect(headline).toEndWith(' — nothing was restored.')
  })

  test('a file that cannot be read before the first write', async () => {
    const over = { readArchive: failing('read /backups/atelier.tar.gz') }
    expect(await wordsOf({ from: 'sqlite', to: 'sqlite', over })).toEqual([
      'Sovrium could not read /backups/atelier.tar.gz — nothing was restored.',
      "Fix the cause above, then run the same 'sovrium restore' command again.",
    ])
  })

  test.each([
    [
      { kind: 'socket-name', file: 'proxy.sock' },
      'its socket file proxy.sock is not named .s.PGSQL.<port>',
      'Name the server by its host and port, or by the folder of a socket with that name',
    ],
    [
      { kind: 'key-passphrase' },
      'it holds sslpassword, which Sovrium gives to no other program',
      'Use a key file with no passphrase, readable by you alone',
    ],
  ])('an address the PostgreSQL programs cannot be given: %p', async (problem, why, way) => {
    const over = {
      postgresAddressProblem: () => Effect.succeed(problem),
      inspectPostgresTarget: () => Effect.die(new Error('the database was read')),
    }
    for (const from of ['sqlite', 'postgres'] as const) {
      expect(await wordsOf({ from, to: 'postgres', force: true, over })).toEqual([
        `The PostgreSQL programs cannot open the address in DATABASE_URL: ${why} — nothing was restored.`,
        `${way}, then run 'sovrium restore' again.`,
      ])
    }
  })

  test('a dump PostgreSQL refused', async () => {
    const over = replayEnding({ kind: 'stopped', cause, leftAsItWas: true })
    expect(await wordsOf({ from: 'postgres', to: 'postgres', over })).toEqual([
      'Sovrium could not replay the PostgreSQL dump with psql, and the restore stopped there.',
      "The PostgreSQL database was left as it was, and so were the data directory and the project. Fix the cause above, then run the same 'sovrium restore' command again.",
    ])
  })

  test('a dump that ended the transaction itself', async () => {
    const guidance =
      "The PostgreSQL database may hold a part of the dump. The data directory and the project were not written. Look at the database before you run 'sovrium restore' again."
    const sql = replayEnding({ kind: 'stopped', cause, leftAsItWas: false })
    expect(await wordsOf({ from: 'postgres', to: 'postgres', over: sql })).toEqual([
      'Sovrium could not replay the PostgreSQL dump with psql, and the restore stopped there.',
      guidance,
    ])
    const command = replayEnding({
      kind: 'stopped',
      cause: new Error('psql:<stdin>:9: error: only \\unrestrict is allowed'),
      leftAsItWas: false,
    })
    expect(await wordsOf({ from: 'postgres', to: 'postgres', over: command })).toEqual([
      'The PostgreSQL dump holds a command for the psql program itself, and a restore replays SQL only.',
      guidance,
    ])
  })

  test.each([
    [false, AGAIN],
    [true, SAME_AGAIN],
  ])('uploads that cannot be matched after the database, --force %p', async (force, again) => {
    const over = { settlePostgresRestoredUploads: failing('read the restored PostgreSQL database') }
    expect(await wordsOf({ from: 'postgres', to: 'postgres', force, over })).toEqual([
      'Sovrium could not read the restored PostgreSQL database, so the restore stopped after the database.',
      `The PostgreSQL database was restored. The encryption key, the uploads and the project were not written. ${again}`,
    ])
  })

  test.each([
    [false, AGAIN],
    [true, SAME_AGAIN],
  ])('a file that cannot be written, on each road, --force %p', async (force, again) => {
    const over = configNotWritten
    expect(await wordsOf({ from: 'sqlite', to: 'sqlite', force, over })).toEqual([
      NOT_WRITTEN,
      `A part of the backup may be in the data directory and the project. ${again}`,
    ])
    expect(await wordsOf({ from: 'postgres', to: 'postgres', force, over })).toEqual([
      NOT_WRITTEN,
      `The PostgreSQL database was restored, and a part of the files may be in the data directory and the project. ${again}`,
    ])
    expect(await wordsOf({ from: 'sqlite', to: 'postgres', force, over })).toEqual([
      NOT_WRITTEN,
      `The PostgreSQL database is empty again. A part of the files may be in the data directory and the project. ${again}`,
    ])
  })

  test('a database that cannot be emptied again is never called empty or untouched', async () => {
    const over = {
      copySqliteToPostgres: () =>
        Effect.fail({ _tag: 'CrossDialectCopyFailure', table: 'clients', problem: 'too long' }),
      dropCreatedObjects: failing('empty the PostgreSQL database again'),
    }
    const [headline, guidance] = await wordsOf({ from: 'sqlite', to: 'postgres', over })
    expect(headline).toBe('The copy into PostgreSQL stopped at the table clients: too long.')
    expect(guidance).toStartWith('The PostgreSQL database could not be emptied again: drop and')
  })

  test('an error of its own', () => {
    expect(UNEXPECTED_WORDING).toEqual({
      headline: 'The restore stopped on an unexpected error.',
      guidance:
        'A part of the backup may have been written. Run the command again; if it keeps failing, report it with sovrium report.',
    })
  })
})

/** What a restore interrupted once `reached` says it got there prints. */
const interruptedWords = async (road: Road, reached: Promise<void>) => {
  const { restore, mayHoldPart } = restoreOn(road)
  const fiber = Effect.runFork(restore)
  await reached
  await Effect.runPromise(Fiber.interrupt(fiber))
  const { headline, guidance } = interruptionWording('SIGTERM', {
    mayHoldPart: Ref.getUnsafe(mayHoldPart),
    force: road.force ?? false,
  })
  return [headline, guidance]
}

/** A step that says it was reached, then lasts until it is interrupted. */
const lasting = () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  return {
    reached: promise,
    step: Effect.andThen(
      Effect.sync(() => resolve()),
      Effect.never
    ),
  }
}

describe('what an interrupted restore says', () => {
  const NOTHING = [
    'The restore was interrupted by SIGTERM — nothing was restored.',
    "Run 'sovrium restore' again when you are ready.",
  ]
  const A_PART = [
    'The restore was interrupted by SIGTERM.',
    "A part of the backup may have been written. Run 'sovrium restore' again with --force.",
  ]

  test('before anything could be kept', async () => {
    const { reached, step } = lasting()
    const over = { readArchive: () => step }
    expect(await interruptedWords({ from: 'sqlite', to: 'sqlite', over }, reached)).toEqual(NOTHING)
  })

  test.each([
    [true, NOTHING],
    [false, A_PART],
  ])('during a replay, the database left as it was: %p', async (leftAsItWas, words) => {
    const { reached, step } = lasting()
    const ending = Promise.withResolvers<PostgresReplayEnd>()
    const over = {
      startPostgresReplay: () =>
        Effect.sync(() => {
          Effect.runFork(Effect.timeoutOption(step, 1))
          return {
            ended: Effect.promise(() => ending.promise),
            stop: Effect.sync(() => ending.resolve({ kind: 'stopped', cause, leftAsItWas })),
          }
        }),
    }
    expect(await interruptedWords({ from: 'postgres', to: 'postgres', over }, reached)).toEqual(
      words
    )
  })

  test('during a copy, as the database could be emptied again or not', async () => {
    for (const [dropCreatedObjects, words] of [
      [() => Effect.void, NOTHING],
      [failing('empty the PostgreSQL database again'), A_PART],
    ] as const) {
      const { reached, step } = lasting()
      const over = { copySqliteToPostgres: () => step, dropCreatedObjects }
      expect(await interruptedWords({ from: 'sqlite', to: 'postgres', over }, reached)).toEqual(
        words
      )
    }
  })

  test('never names as missing the flag that was given', async () => {
    const { reached, step } = lasting()
    const road = { from: 'sqlite', to: 'sqlite', force: true } as const
    expect(await interruptedWords({ ...road, over: { writeFile: () => step } }, reached)).toEqual([
      'The restore was interrupted by SIGTERM.',
      'A part of the backup may have been written. Run the same command again, --force included.',
    ])
  })

  test('while files are written, on each road', async () => {
    for (const [from, to] of [
      ['sqlite', 'sqlite'],
      ['postgres', 'postgres'],
      ['sqlite', 'postgres'],
    ] as const) {
      const { reached, step } = lasting()
      const over = {
        writeFile: (path: string) => (path.startsWith('/scratch') ? Effect.void : step),
      }
      expect(await interruptedWords({ from, to, over }, reached)).toEqual(A_PART)
    }
  })
})
