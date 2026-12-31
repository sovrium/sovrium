/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Ref } from 'effect'
import {
  BackupIoError,
  BackupWorkspace,
  type RestoredUploads,
} from '@/application/ports/services/backup-workspace'
import { RestoreProgress } from '@/application/ports/services/restore-progress'
import { NO_SERVER_PLACES, type ServerPlaces } from '@/domain/kernel/identity/left-out-path'
import { MANIFEST_ENTRY, POSTGRES_ENTRY, SQLITE_ENTRY, STORAGE_PREFIX } from './backup-manifest'
import { restoreBackup } from './restore-programs'
import type { RestoreRequest } from './restore-summary'

/**
 * A same-dialect restore decides what it leaves in the backup from the
 * backup's own database. On PostgreSQL that database exists only
 * once the dump is replayed, so the order is: replay, read, then write the
 * folder; a read that fails stops before any upload is written. The E2E
 * harness has no `pg_dump`, so this order is pinned here against a recording
 * workspace.
 */

const INVOICE = 'invoices/facture-2026-014.pdf'
const PAYSLIP = 'payslips/bulletin-paie.pdf'
const STRAY = 'loose/releve-bancaire.pdf'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

const archiveOf = (
  databaseEntry: string,
  extra: Readonly<Record<string, string>> = {},
  uploads: Readonly<Record<string, string>> = {
    [INVOICE]: 'invoice',
    [PAYSLIP]: 'payslip',
    [STRAY]: 'stray',
  },
  config = 'project/app.yaml'
): ReadonlyMap<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>([
    [databaseEntry, bytes('database')],
    ...Object.entries(extra).map(([path, text]) => [path, bytes(text)] as const),
    ...Object.entries(uploads).map(
      ([key, text]) => [`${STORAGE_PREFIX}${key}`, bytes(text)] as const
    ),
  ])
  const manifest = {
    format: 'sovrium-backup',
    formatVersion: 1,
    engineVersion: '0.47.0',
    createdAt: '2026-11-10T08:30:00.000Z',
    app: { name: 'atelier', config },
    database: {
      dialect: databaseEntry === POSTGRES_ENTRY ? 'postgres' : 'sqlite',
      path: databaseEntry,
    },
    encryptionKey: { source: 'environment', variable: 'SOVRIUM_ENCRYPTION_KEY', included: false },
    storage: { provider: 'local', path: 'storage' },
    excluded: [],
    files: [...files].map(([path, content]) => ({
      path,
      size: content.byteLength,
      sha256: `sha-${path}`,
    })),
  }
  return new Map([...files, [MANIFEST_ENTRY, bytes(JSON.stringify(manifest))]])
}

const request = (postgresUrl: string | undefined): RestoreRequest => ({
  archivePath: '/backups/atelier.tar.gz',
  projectDirectory: '/srv/atelier',
  dataDirectory: '/srv/atelier/.sovrium',
  serverFiles: NO_SERVER_PLACES,
  lockDirectory: '/srv/atelier/.sovrium',
  storageDirectory: '/srv/atelier/.sovrium/storage',
  storageDestination: 'local',
  force: false,
  engineVersion: '0.47.1',
  postgresUrl,
  environmentKey: undefined,
})

const PLAN: RestoredUploads = { restored: [INVOICE], leftBehind: [PAYSLIP], undescribed: [STRAY] }

/** The place of one folder in another, by name: enough for paths no link or letter case bends. */
const placesInByName = (folder: string, inner: string): readonly string[] =>
  inner === folder ? [''] : inner.startsWith(`${folder}/`) ? [inner.slice(folder.length + 1)] : []

const placesByName = (project: string, files: ServerPlaces): ServerPlaces => {
  const inProject = (places: readonly string[]): readonly string[] =>
    places.flatMap((place) => placesInByName(project, place))
  return {
    dataFolders: inProject(files.dataFolders),
    lockFolders: inProject(files.lockFolders),
    databases: inProject(files.databases),
    uploadsFolders: inProject(files.uploadsFolders),
  }
}

/** A workspace that records what the restore does, in order. */
const recordingWorkspace = (
  archive: ReadonlyMap<string, Uint8Array>,
  settle: Effect.Effect<RestoredUploads, BackupIoError> = Effect.succeed(PLAN)
) => {
  const steps: string[] = []
  const service = {
    readArchive: () => Effect.succeed(archive),
    isServerRunning: () => Effect.succeed(false),
    isDirectoryOccupied: () => Effect.succeed(false),
    pathExists: () => Effect.succeed(false),
    placesWithin: (folder: string, inner: string) => Effect.succeed(placesInByName(folder, inner)),
    serverPlacesIn: (project: string, _paths: readonly string[], files: ServerPlaces) =>
      Effect.succeed(placesByName(project, files)),
    sha256: (content: Uint8Array) =>
      Effect.succeed(
        `sha-${[...archive].find(([, value]) => value === content)?.[0] ?? 'unknown'}`
      ),
    findProgram: () => Effect.succeed('found' as const),
    postgresAddressProblem: () => Effect.undefined,
    postgresNames: () => Effect.succeed({ database: 'db', role: 'marceau' }),
    psqlAbility: () => Effect.succeed({ kind: 'replays-sql-only' as const }),
    inspectPostgresTarget: () =>
      Effect.succeed({
        reachable: true,
        relations: [],
        preExistingSchemas: [],
        preExistingRoutines: [],
      }),
    startPostgresReplay: () =>
      Effect.sync(() => {
        steps.push('replay')
        return { ended: Effect.succeed({ kind: 'replayed' as const }), stop: Effect.void }
      }),
    settlePostgresRestoredUploads: (_url: string, uploads: { readonly folder?: string }) =>
      Effect.sync(() => void steps.push(`read:${uploads.folder ?? 'none'}`)).pipe(
        Effect.andThen(settle)
      ),
    settleSqliteBackupUploads: (database: Uint8Array) =>
      settle.pipe(
        Effect.tap(() => Effect.sync(() => void steps.push('read-sqlite'))),
        Effect.map((plan) => ({ ...plan, database: bytes(`rekeyed:${database.byteLength}`) }))
      ),
    removePath: (path: string) =>
      Effect.sync(() => {
        if (!path.endsWith('-wal') && !path.endsWith('-shm')) steps.push(`remove:${path}`)
      }),
    writeStoreMark: (folder: string) => Effect.sync(() => void steps.push(`mark:${folder}`)),
    loadConfigGraph: () => Effect.sync(() => void steps.push('load')),
    writeFile: (path: string, content: Uint8Array) =>
      Effect.sync(() => void steps.push(`write:${path}=${new TextDecoder().decode(content)}`)),
  } as unknown as BackupWorkspace['Service']
  return { steps, service }
}

const run = (
  req: RestoreRequest,
  workspace: ReturnType<typeof recordingWorkspace>
): Promise<unknown> =>
  Effect.runPromise(
    Effect.result(restoreBackup(req)).pipe(
      Effect.provideService(BackupWorkspace, workspace.service),
      Effect.provideService(RestoreProgress, {
        mayHoldPart: Ref.makeUnsafe(false),
        beforeReplay: ({ database, role }) =>
          Effect.sync(() => void workspace.steps.push(`announce:${database} as ${role}`)),
      })
    )
  )

describe('restoreBackup: PostgreSQL into PostgreSQL', () => {
  test('replays the dump, reads what is left behind from it, then writes only the restored upload', async () => {
    const workspace = recordingWorkspace(archiveOf(POSTGRES_ENTRY))
    const outcome = (await run(request('postgres://atelier/db'), workspace)) as {
      readonly _tag: string
      readonly success: { readonly storageFiles: number; readonly storageFilesLeft: number }
    }
    expect(outcome._tag).toBe('Success')
    expect(workspace.steps).toEqual([
      'announce:db as marceau',
      'replay',
      'read:/srv/atelier/.sovrium/storage',
      `write:/srv/atelier/.sovrium/storage/${INVOICE}=invoice`,
    ])
    expect(outcome.success.storageFiles).toBe(1)
    expect(outcome.success.storageFilesLeft).toBe(1)
  })

  test('a read that fails after the replay stops before any upload is written, saying so', async () => {
    const workspace = recordingWorkspace(
      archiveOf(POSTGRES_ENTRY),
      Effect.fail(
        new BackupIoError({ action: 'read the restored PostgreSQL database', cause: 'x' })
      )
    )
    const outcome = (await run(request('postgres://atelier/db'), workspace)) as {
      readonly _tag: string
      readonly failure: { readonly reason: string; readonly guidance: string }
    }
    expect(outcome._tag).toBe('Failure')
    expect(workspace.steps).toEqual([
      'announce:db as marceau',
      'replay',
      'read:/srv/atelier/.sovrium/storage',
    ])
    expect(outcome.failure.guidance).toContain('The PostgreSQL database was restored')
    expect(outcome.failure.guidance).toContain('--force')
  })
})

describe('restoreBackup: a psql that cannot replay a PostgreSQL dump', () => {
  test('is refused before the database is reached, --force included, with nothing written', async () => {
    const workspace = recordingWorkspace(archiveOf(POSTGRES_ENTRY))
    const service = {
      ...workspace.service,
      psqlAbility: () => Effect.succeed({ kind: 'too-old' as const, version: '16.9' }),
      inspectPostgresTarget: () => Effect.sync(() => void workspace.steps.push('connect')),
    } as unknown as BackupWorkspace['Service']
    const forced = { ...request('postgres://atelier/db'), force: true }
    const outcome = await outcomeOf(forced, { ...workspace, service })
    expect(outcome.failure).toMatchObject({
      _tag: 'RestoreRefusal',
      reason: expect.stringContaining('the one on PATH is 16.9'),
    })
    expect(workspace.steps).toEqual([])
  })
})

/** What a restore answers when psql stops the replay with this message. */
const stoppedBy = async (message: string, leftAsItWas = true) => {
  const workspace = recordingWorkspace(archiveOf(POSTGRES_ENTRY))
  const service = {
    ...workspace.service,
    startPostgresReplay: () =>
      Effect.succeed({
        ended: Effect.succeed({ kind: 'stopped', cause: new Error(message), leftAsItWas }),
        stop: Effect.void,
      }),
  } as unknown as BackupWorkspace['Service']
  const outcome = await outcomeOf(request('postgres://atelier/db'), { ...workspace, service })
  return { outcome, steps: workspace.steps }
}

describe('restoreBackup: a PostgreSQL dump that psql stops at', () => {
  test.each([
    'psql:<stdin>:9: error: backslash commands are restricted; only \\unrestrict is allowed',
    'psql:<stdin>:9: error: \\unrestrict: wrong key',
  ])('is refused as one that holds more than SQL: %s', async (said) => {
    const { outcome, steps } = await stoppedBy(`psql exited with code 3: ${said}`)
    expect(outcome.failure).toMatchObject({
      _tag: 'RestoreRefusal',
      reason: expect.stringContaining('holds a command for the psql program'),
      detail: [`psql exited with code 3: ${said}`],
    })
    expect(steps).toEqual(['announce:db as marceau'])
  })

  test('is reported as a replay that failed when the database refused its SQL', async () => {
    const { outcome } = await stoppedBy(
      'psql exited with code 3: psql:<stdin>:9: ERROR:  syntax error at or near "\\unrestrict"'
    )
    expect(outcome.failure).toMatchObject({
      _tag: 'RestoreStopped',
      guidance: expect.stringContaining('was left as it was'),
    })
  })

  test('never says nothing was restored when the dump ended its transaction itself', async () => {
    for (const said of ['ERROR:  relation "a" exists', 'error: \\unrestrict: wrong key']) {
      const { outcome, steps } = await stoppedBy(`psql:<stdin>:9: ${said}`, false)
      expect(outcome.failure).toMatchObject({
        _tag: 'RestoreStopped',
        guidance: expect.stringContaining('may hold a part of the dump'),
      })
      expect(steps).toEqual(['announce:db as marceau'])
    }
  })
})

describe('restoreBackup: SQLite into SQLite', () => {
  test('reads the archived database before writing, and writes the re-keyed database and the restored upload only', async () => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY))
    const outcome = (await run(request(undefined), workspace)) as { readonly _tag: string }
    expect(outcome._tag).toBe('Success')
    expect(workspace.steps).toEqual([
      'read-sqlite',
      `write:/srv/atelier/.sovrium/database.db=rekeyed:${String(bytes('database').byteLength)}`,
      `write:/srv/atelier/.sovrium/storage/${INVOICE}=invoice`,
    ])
  })

  test('an archived database that cannot be read stops the restore with nothing written', async () => {
    const workspace = recordingWorkspace(
      archiveOf(SQLITE_ENTRY),
      Effect.fail(new BackupIoError({ action: "read the backup's SQLite database", cause: 'x' }))
    )
    const outcome = (await run(request(undefined), workspace)) as { readonly _tag: string }
    expect(outcome._tag).toBe('Failure')
    expect(workspace.steps).toEqual([])
  })
})

describe('restoreBackup: the environment files of an archive', () => {
  const CONFIG_AND_ENVIRONMENT = {
    'project/app.yaml': 'config',
    'project/.env': 'theirs',
    'project/config/.ENV.production': 'theirs',
    'project/.env.example': 'example',
    'storage/tickets/.env': 'upload',
  }
  const plan: RestoredUploads = {
    restored: ['tickets/.env'],
    leftBehind: [INVOICE, PAYSLIP],
    undescribed: [STRAY],
  }

  test('writes none, names each by its project path, counts the files written, and brings an upload of that name back', async () => {
    const workspace = recordingWorkspace(
      archiveOf(SQLITE_ENTRY, CONFIG_AND_ENVIRONMENT),
      Effect.succeed(plan)
    )
    const outcome = (await run(request(undefined), workspace)) as {
      readonly _tag: string
      readonly success: {
        readonly configFiles: number
        readonly leftOut: readonly { readonly kind: string; readonly path: string }[]
        readonly verified: number
      }
    }
    expect(outcome._tag).toBe('Success')
    expect(workspace.steps).toEqual([
      'read-sqlite',
      `write:/srv/atelier/.sovrium/database.db=rekeyed:${String(bytes('database').byteLength)}`,
      'write:/srv/atelier/app.yaml=config',
      'write:/srv/atelier/.env.example=example',
      'write:/srv/atelier/.sovrium/storage/tickets/.env=upload',
    ])
    expect(outcome.success.configFiles).toBe(2)
    expect(outcome.success.leftOut).toEqual([
      { kind: 'environment-file', path: '.env' },
      { kind: 'environment-file', path: 'config/.ENV.production' },
    ])
    // Every entry is still verified, the ones left out included.
    expect(outcome.success.verified).toBe(9)
  })

  test('an environment file whose checksum does not match still refuses the archive', async () => {
    const archive = archiveOf(SQLITE_ENTRY, CONFIG_AND_ENVIRONMENT)
    const workspace = recordingWorkspace(
      new Map([...archive, ['project/.env', bytes('changed since')]])
    )
    const manifestSha = workspace.service.sha256
    const service = {
      ...workspace.service,
      sha256: (content: Uint8Array) =>
        new TextDecoder().decode(content) === 'changed since'
          ? Effect.succeed('sha-another')
          : manifestSha(content),
    } as BackupWorkspace['Service']
    const outcome = (await run(request(undefined), { ...workspace, service })) as {
      readonly _tag: string
      readonly failure: { readonly reason: string }
    }
    expect(outcome._tag).toBe('Failure')
    expect(outcome.failure.reason).toContain('project/.env does not match its checksum')
    expect(workspace.steps).toEqual([])
  })

  test('the temporary copy a restore into PostgreSQL migrates holds none either', async () => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY, CONFIG_AND_ENVIRONMENT))
    const service = {
      ...workspace.service,
      createPrivateDirectory: Effect.succeed('/scratch'),
      buildSchema: () => Effect.sync(() => void workspace.steps.push('build')),
      copySqliteToPostgres: () => Effect.succeed({ rows: 0, ...plan }),
    } as unknown as BackupWorkspace['Service']
    const outcome = (await run(request('postgres://atelier/db'), { ...workspace, service })) as {
      readonly _tag: string
    }
    expect(outcome._tag).toBe('Success')
    const written = workspace.steps.filter((step) => step.startsWith('write:'))
    expect(written).toContain('write:/scratch/project/app.yaml=config')
    expect(written.filter((step) => step.endsWith('=theirs'))).toEqual([])
  })
})

/** What the outcome of a run holds, whichever way it went. */
interface Outcome {
  readonly _tag: string
  readonly success: {
    readonly configFiles: number
    readonly storageFiles: number
    readonly leftOut: readonly { readonly kind: string; readonly path: string }[]
    readonly warnings: readonly string[]
  }
  readonly failure: {
    readonly reason: string
    readonly guidance: string
    readonly detail?: readonly string[]
  }
}

const outcomeOf = async (
  req: RestoreRequest,
  workspace: ReturnType<typeof recordingWorkspace>
): Promise<Outcome> => (await run(req, workspace)) as Outcome

describe('restoreBackup: a data directory among the config files of an archive', () => {
  const CONFIG_AND_DATA = {
    'project/app.yaml': 'config',
    'project/.sovrium/database.db': 'theirs',
    'project/apps/shop/.SOVRIUM/encryption-key': 'theirs',
    'project/var/data/lock': 'theirs',
  }

  test('writes none of it, names it once, and brings the database back from its own part', async () => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY, CONFIG_AND_DATA))
    const outcome = await outcomeOf(request(undefined), workspace)
    expect(outcome._tag).toBe('Success')
    expect(workspace.steps.filter((step) => step.endsWith('=theirs'))).toEqual([
      'write:/srv/atelier/var/data/lock=theirs',
    ])
    expect(workspace.steps).toContain(
      `write:/srv/atelier/.sovrium/database.db=rekeyed:${String(bytes('database').byteLength)}`
    )
    expect(outcome.success.configFiles).toBe(2)
    expect(outcome.success.leftOut).toEqual([
      { kind: 'data-directory', path: '.sovrium' },
      { kind: 'data-directory', path: 'apps/shop/.SOVRIUM' },
    ])
  })

  test('counts the place the settings give the data directory too', async () => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY, CONFIG_AND_DATA))
    const outcome = await outcomeOf(
      { ...request(undefined), dataDirectory: '/srv/atelier/var/data' },
      workspace
    )
    expect(workspace.steps.filter((step) => step.endsWith('=theirs'))).toEqual([])
    expect(outcome.success.leftOut.map(({ path }) => path)).toContain('var/data/lock')
  })

  test('leaves out a server’s own files alone in the folders the settings name', async () => {
    const files = {
      'project/app.yaml': 'config',
      'project/data/clients.yaml': 'ours',
      'project/data/database.db': 'theirs',
      'project/data/database.db-wal': 'theirs',
      'project/data/encryption-key': 'theirs',
      'project/run/lock': 'theirs',
      'project/run/notes.md': 'ours',
      'project/store/desk.db': 'theirs',
      'project/store/desk.db-journal': 'theirs',
      'project/store/prices.json': 'ours',
    }
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY, files))
    const outcome = await outcomeOf(
      {
        ...request(undefined),
        dataDirectory: '/srv/atelier/data',
        serverFiles: {
          ...NO_SERVER_PLACES,
          dataFolders: ['/srv/atelier/data', '/elsewhere'],
          lockFolders: ['/srv/atelier/run'],
          databases: ['/srv/atelier/store/desk.db'],
        },
      },
      workspace
    )
    expect(workspace.steps.filter((step) => step.endsWith('=theirs'))).toEqual([])
    expect(workspace.steps.filter((step) => step.endsWith('=ours'))).toEqual([
      'write:/srv/atelier/data/clients.yaml=ours',
      'write:/srv/atelier/run/notes.md=ours',
      'write:/srv/atelier/store/prices.json=ours',
    ])
    expect(outcome.success.leftOut.map(({ path }) => path)).toEqual([
      'data/database.db',
      'data/database.db-wal',
      'data/encryption-key',
      'run/lock',
      'store/desk.db',
      'store/desk.db-journal',
    ])
  })
})

describe('restoreBackup: a version control folder among the config files of an archive', () => {
  test('writes none, and names each, a repository known by its HEAD included', async () => {
    const workspace = recordingWorkspace(
      archiveOf(SQLITE_ENTRY, {
        'project/app.yaml': 'config',
        'project/.git/config': 'theirs',
        'project/content/.GIT': 'theirs',
        'project/mirror/HEAD': 'ref: refs/heads/main',
        'project/notes/HEAD': 'what we said first',
        'project/.gitignore': 'dist/',
      })
    )
    const outcome = await outcomeOf(request(undefined), workspace)
    expect(outcome.success.leftOut).toEqual([
      { kind: 'version-control', path: '.git' },
      { kind: 'version-control', path: 'content/.GIT' },
      { kind: 'version-control', path: 'mirror/HEAD' },
    ])
    const written = workspace.steps.filter((step) => step.startsWith('write:/srv/atelier/'))
    expect(written).toContain('write:/srv/atelier/notes/HEAD=what we said first')
    expect(written).toContain('write:/srv/atelier/.gitignore=dist/')
    expect(written.filter((step) => /\.git\/|\.GIT|mirror/.test(step))).toEqual([])
  })
})

describe('restoreBackup: the config of an archive', () => {
  const SHARED = { 'shared/brand/design.yaml': 'shared' }

  test('one that is a program comes back and is never loaded; each shared file is named', async () => {
    const files = { 'project/app.ts': 'program', ...SHARED }
    const workspace = recordingWorkspace(
      archiveOf(SQLITE_ENTRY, files, undefined, 'project/app.ts')
    )
    const outcome = await outcomeOf(request(undefined), workspace)
    expect(workspace.steps).toContain('write:/srv/atelier/app.ts=program')
    expect(workspace.steps).not.toContain('load')
    expect(outcome.success.warnings.join('\n')).toMatch(/app\.ts is a program[^\n]*not checked/)
    expect(outcome.success.warnings.join('\n')).toContain('brand/design.yaml was not checked')
  })

  test('a config that does not load is reported on one line, whatever its message holds', async () => {
    const workspace = recordingWorkspace(
      archiveOf(SQLITE_ENTRY, { 'project/app.yaml': 'config', ...SHARED })
    )
    const service = {
      ...workspace.service,
      loadConfigGraph: () =>
        Effect.fail(
          new BackupIoError({ action: 'read', cause: new Error('no file a\nRestored\u001b[2K') })
        ),
    } as unknown as BackupWorkspace['Service']
    const outcome = await outcomeOf(request(undefined), { ...workspace, service })
    expect(outcome.success.warnings.join('\n')).toContain('no file a\\x0aRestored\\x1b[2K')
  })

  test.each([
    ['another part of the backup', SQLITE_ENTRY],
    ['a folder above', 'project/../../etc/app.yaml'],
    ['nowhere in the backup', '/etc/app.yaml'],
  ])('one the backup says is in %s is refused as damaged, on every road', async (_, config) => {
    for (const url of [undefined, 'postgres://atelier/db']) {
      const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY, {}, undefined, config))
      const outcome = await outcomeOf(request(url), workspace)
      expect(outcome._tag).toBe('Failure')
      expect(outcome.failure.reason).toContain('the archive is damaged')
      expect(workspace.steps).toEqual([])
    }
  })
})

const withUploads = (storageDirectory: string, force: boolean): RestoreRequest => ({
  ...request(undefined),
  storageDirectory,
  force,
})

/** The restore with its uploads in `folder`, on a disk where that folder holds links. */
const withLinks = async (folder: string, links: Readonly<Record<string, string>>) => {
  const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY))
  const real = (path: string): string => {
    const link = Object.keys(links).find((from) => path === from || path.startsWith(`${from}/`))
    return link === undefined ? path : `${links[link]}${path.slice(link.length)}`
  }
  const service = {
    ...workspace.service,
    placesWithin: (outer: string, inner: string) =>
      Effect.succeed(placesInByName(outer, real(inner))),
  } as unknown as BackupWorkspace['Service']
  return outcomeOf(withUploads(folder, false), { ...workspace, service })
}

describe('restoreBackup: the folder the uploads go to', () => {
  test.each([
    ['the project folder', '/srv/atelier', false],
    ['the project folder, with --force', '/srv/atelier', true],
    ['a folder that holds the project', '/srv', false],
    ['a folder that holds the project, with --force', '/srv', true],
    ['the data directory', '/srv/atelier/.sovrium', false],
    ['the data directory, with --force', '/srv/atelier/.sovrium', true],
    ['a folder of the data directory a server decides by', '/srv/atelier/.sovrium/lock', false],
  ])('refuses %s before anything is written or removed', async (_, folder, force) => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY))
    const outcome = await outcomeOf(withUploads(folder, force), workspace)
    expect(outcome._tag).toBe('Failure')
    expect(outcome.failure.reason).toContain('STORAGE_LOCAL_DIRECTORY')
    expect(`${outcome.failure.reason} ${outcome.failure.guidance}`).not.toContain('--force')
    expect(workspace.steps).toEqual([])
  })

  test('refuses one with a link by which an upload would reach the data directory', async () => {
    const [first = ''] = INVOICE.split('/')
    const outside = await withLinks('/srv/files', {
      [`/srv/files/${first}`]: '/srv/atelier/.sovrium',
    })
    expect(outside._tag).toBe('Failure')
    expect(outside.failure.reason).toBe(
      'STORAGE_LOCAL_DIRECTORY sends the uploads to /srv/files, which is the data directory or a folder that holds it'
    )
    const usual = '/srv/atelier/.sovrium/storage'
    const inside = await withLinks(usual, {
      [`${usual}/${first}`]: '/srv/atelier/.sovrium/browser-sessions',
    })
    expect(inside._tag).toBe('Failure')
  })

  test('allows the usual place, in the data directory, and a link that leads elsewhere', async () => {
    const usual = '/srv/atelier/.sovrium/storage'
    expect((await withLinks(usual, {}))._tag).toBe('Success')
    const [first = ''] = INVOICE.split('/')
    const elsewhere = await withLinks('/srv/files', { [`/srv/files/${first}`]: '/mnt/disk' })
    expect(elsewhere._tag).toBe('Success')
  })

  test('empties a folder of its own with --force', async () => {
    const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY))
    const outcome = await outcomeOf(withUploads('/srv/atelier/uploads', true), workspace)
    expect(outcome._tag).toBe('Success')
    expect(workspace.steps).toContain('remove:/srv/atelier/uploads')
  })

  test('refuses a folder that cannot be opened, naming the setting and no flag', async () => {
    for (const force of [false, true]) {
      const workspace = recordingWorkspace(archiveOf(SQLITE_ENTRY))
      const cause = Object.assign(new Error("ELOOP: realpath '/srv/a\nb'"), {
        code: 'ELOOP',
        syscall: 'realpath',
      })
      const service = {
        ...workspace.service,
        placesWithin: () => Effect.fail(new BackupIoError({ action: 'compare', cause })),
      } as unknown as BackupWorkspace['Service']
      const outcome = await outcomeOf(withUploads('/srv/atelier/loop', force), {
        ...workspace,
        service,
      })
      expect(outcome._tag).toBe('Failure')
      expect(outcome.failure.reason).toContain('/srv/atelier/loop cannot be opened')
      expect(outcome.failure.guidance).toContain('STORAGE_LOCAL_DIRECTORY')
      expect(outcome.failure.guidance).not.toContain('--force')
      expect(outcome.failure.detail).toEqual(["ELOOP: realpath '/srv/a\\x0ab'"])
      expect(workspace.steps).toEqual([])
    }
  })

  test('refuses a backup kept in it, whatever else it holds, before a replay', async () => {
    for (const [entry, url] of [
      [SQLITE_ENTRY, undefined],
      [SQLITE_ENTRY, 'postgres://atelier/db'],
      [POSTGRES_ENTRY, 'postgres://atelier/db'],
    ] as const) {
      for (const force of [false, true]) {
        const workspace = recordingWorkspace(archiveOf(entry))
        const kept = { ...withUploads('/backups', force), postgresUrl: url }
        const outcome = await outcomeOf(kept, workspace)
        expect(outcome.failure).toMatchObject({
          _tag: 'RestoreRefusal',
          reason:
            'The backup /backups/atelier.tar.gz is in the uploads folder /backups, which a restore replaces',
          guidance:
            "Move it out of that folder, then run 'sovrium restore' again with its new path.",
        })
        expect(workspace.steps).toEqual([])
      }
    }
  })

  test('marks the folder as a store only when an upload is written into it', async () => {
    const store = { ...PLAN, folderStore: 'store-1' }
    const some = recordingWorkspace(archiveOf(SQLITE_ENTRY), Effect.succeed(store))
    await outcomeOf(withUploads('/srv/atelier/uploads', false), some)
    expect(some.steps).toContain('mark:/srv/atelier/uploads')
    const none = recordingWorkspace(
      archiveOf(SQLITE_ENTRY, {}, {}),
      Effect.succeed({ ...store, restored: [], leftBehind: [], undescribed: [] })
    )
    await outcomeOf(withUploads('/srv/atelier/uploads', false), none)
    expect(none.steps.filter((step) => step.startsWith('mark:'))).toEqual([])
  })

  test('restores an archive with no upload, and leaves the project folder in place', async () => {
    const archive = archiveOf(SQLITE_ENTRY, {}, { '.sovrium-store': 'store' })
    const workspace = recordingWorkspace(archive)
    const outcome = await outcomeOf(withUploads('/srv/atelier', true), workspace)
    expect(outcome._tag).toBe('Success')
    expect(outcome.success.storageFiles).toBe(0)
    expect(workspace.steps.filter((step) => step.startsWith('remove:'))).toEqual([])
  })
})

/** An archive whose manifest is changed after the fact; its entries stay as they are. */
const withManifest = (
  archive: ReadonlyMap<string, Uint8Array>,
  change: (manifest: {
    readonly database: Readonly<Record<string, string>>
    readonly files: readonly { readonly path: string }[]
  }) => object
): ReadonlyMap<string, Uint8Array> => {
  const manifest = JSON.parse(new TextDecoder().decode(archive.get(MANIFEST_ENTRY)))
  const changed = bytes(JSON.stringify({ ...manifest, ...change(manifest) }))
  return new Map([...archive, [MANIFEST_ENTRY, changed]])
}

describe('restoreBackup: a manifest and an archive that disagree on the database', () => {
  const both = { [POSTGRES_ENTRY]: 'dump' }
  const sqlite = archiveOf(SQLITE_ENTRY)
  test.each([
    ['holds both kinds, both listed', archiveOf(SQLITE_ENTRY, both)],
    [
      'holds a second kind the manifest does not list',
      withManifest(archiveOf(SQLITE_ENTRY, both), ({ files }) => ({
        files: files.filter(({ path }) => path !== POSTGRES_ENTRY),
      })),
    ],
    [
      'holds one kind and names the other',
      withManifest(sqlite, () => ({ database: { dialect: 'postgres', path: POSTGRES_ENTRY } })),
    ],
    [
      'names a dialect its path is not of',
      withManifest(sqlite, () => ({ database: { dialect: 'postgres', path: SQLITE_ENTRY } })),
    ],
    [
      'does not list its database',
      withManifest(sqlite, ({ files }) => ({
        files: files.filter(({ path }) => path !== SQLITE_ENTRY),
      })),
    ],
    [
      'lists its database twice',
      withManifest(sqlite, ({ files }) => ({
        files: [...files, ...files.filter(({ path }) => path === SQLITE_ENTRY)],
      })),
    ],
    [
      'does not hold the database it lists',
      new Map([...sqlite].filter(([path]) => path !== SQLITE_ENTRY)),
    ],
  ])('one that %s is refused before the target is looked at', async (_, archive) => {
    for (const url of [undefined, 'postgres://atelier/db']) {
      const workspace = recordingWorkspace(archive)
      const service = {
        ...workspace.service,
        isServerRunning: () =>
          Effect.sync(() => {
            workspace.steps.push('target')
            return false
          }),
      } as unknown as BackupWorkspace['Service']
      const forced = { ...request(url), force: true }
      const outcome = await outcomeOf(forced, { ...workspace, service })
      expect(outcome.failure).toMatchObject({
        _tag: 'RestoreRefusal',
        reason: 'The manifest and the archive disagree on the database, so the archive is damaged',
        guidance: 'Restore from another copy of the backup.',
      })
      expect(workspace.steps).toEqual([])
    }
  })
})

describe('restoreBackup: what an archive says of itself', () => {
  test('the name of a damaged entry is shown with its control characters visible', async () => {
    const archive = archiveOf(SQLITE_ENTRY, { 'project/a\u202eb.yaml': 'config' })
    const damaged = recordingWorkspace(
      new Map([...archive].filter(([path]) => path !== 'project/a\u202eb.yaml'))
    )
    const missing = await outcomeOf(request(undefined), damaged)
    expect(missing.failure.reason).toContain('project/a\\u202eb.yaml does not match its checksum')
    expect(missing.failure.reason).not.toMatch(/\p{Cc}|\p{Cf}/u)
  })
})
