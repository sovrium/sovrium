/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { createBackup, type BackupRequest } from './backup-programs'

const PROJECT = '/srv/atelier'

/** The archive entries of a backup whose uploads folder holds `files`, the project at `places` in it. */
const storedEntries = async (
  directory: string,
  files: readonly string[],
  places: readonly string[]
): Promise<readonly string[]> => {
  const service = {
    loadConfigGraph: () =>
      Effect.succeed({ name: 'atelier', files: [`${PROJECT}/app.yaml`], sharedFolders: [] }),
    realPath: (path: string) => Effect.succeed(path),
    placesWithin: () => Effect.succeed(places),
    pathExists: () => Effect.succeed(true),
    readFileIfExists: () => Effect.succeed(new Uint8Array([1])),
    snapshotSqlite: () => Effect.succeed(new Uint8Array([2])),
    listFiles: () => Effect.succeed(files),
    sha256: () => Effect.succeed('a'.repeat(64)),
    writeArchive: () => Effect.succeed(1),
  } as unknown as BackupWorkspace['Service']
  const request: BackupRequest = {
    configPath: `${PROJECT}/app.yaml`,
    outputPath: '/backups/atelier.tar.gz',
    workingDirectory: PROJECT,
    engineVersion: '0.51.1',
    now: new Date('2026-12-24T09:00:00.000Z'),
    database: { dialect: 'sqlite', path: `${PROJECT}/.sovrium/database.db` },
    encryptionKey: { source: 'environment' },
    storage: { provider: 'local', directory },
  }
  const { manifest } = await Effect.runPromise(
    createBackup(request).pipe(Effect.provideService(BackupWorkspace, service))
  )
  return manifest.files
    .map(({ path }) => path)
    .filter((path) => path.startsWith('storage/'))
    .map((path) => path.slice('storage/'.length))
}

describe('createBackup: the environment files of the project', () => {
  test('are left out when the uploads folder is the project folder', async () => {
    const files = ['.env', 'config/.ENV.production', '.env.example', 'invoices/facture.pdf']
    expect(await storedEntries(PROJECT, files, [''])).toEqual([
      '.env.example',
      'invoices/facture.pdf',
    ])
  })

  test('are left out when the uploads folder holds the project, and nothing beside it is', async () => {
    const files = ['atelier/.env', 'Atelier/.env.local', 'atelier/app.yaml', 'tickets/.env']
    expect(await storedEntries('/srv', files, ['atelier'])).toEqual([
      'atelier/app.yaml',
      'tickets/.env',
    ])
  })

  test('an upload of that name in a folder of its own is kept', async () => {
    const files = ['tickets/.env', 'invoices/facture.pdf']
    expect(await storedEntries(`${PROJECT}/uploads`, files, [])).toEqual(files)
  })

  test('are left out at the place the project really has, when a link leads to it', async () => {
    const files = ['live/.env', 'releases/12/.env', 'releases/12/app.yaml', 'tickets/.env']
    expect(await storedEntries('/srv', files, ['live', 'releases/12'])).toEqual([
      'releases/12/app.yaml',
      'tickets/.env',
    ])
  })
})
