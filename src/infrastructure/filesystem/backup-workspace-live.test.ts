/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { readTarEntries } from '@/domain/kernel/format/tar-entries'
import { runClientToolToFile } from '@/infrastructure/process/client-tool'
import {
  ARCHIVE_FILE_MODE,
  backupWorkspaceFor,
  writeArchiveAtomically,
} from './backup-workspace-live'

const Live = backupWorkspaceFor('/srv/desk')

describe('writeArchiveAtomically', () => {
  let dir: string
  const entries = new Map([['encryption-key', new TextEncoder().encode('k')]])

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-archive-mode-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('writes the archive readable and writable by its owner only', async () => {
    const path = join(dir, 'fresh.tar.gz')
    await writeArchiveAtomically(path, entries)
    expect((await stat(path)).mode & 0o777).toBe(ARCHIVE_FILE_MODE)
    expect(ARCHIVE_FILE_MODE).toBe(0o600)
  })

  test('an archive replacing a world-readable file is owner-only too', async () => {
    const path = join(dir, 'replaced.tar.gz')
    await writeFile(path, 'old', { mode: 0o644 })
    await writeArchiveAtomically(path, entries)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  test('a stale scratch file from a crashed run does not keep its mode', async () => {
    const path = join(dir, 'after-crash.tar.gz')
    await writeFile(`${path}.partial-${process.pid}`, 'stale', { mode: 0o644 })
    await writeArchiveAtomically(path, entries)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await readdir(dir)).filter((name) => name.includes('.partial-'))).toEqual([])
  })
})

/** The Live layer's `isDirectoryOccupied`, run to completion. */
const isOccupied = (directory: string) =>
  Effect.runPromise(
    Effect.flatMap(BackupWorkspace, (workspace) => workspace.isDirectoryOccupied(directory)).pipe(
      Effect.provide(Live)
    )
  )

describe('isDirectoryOccupied', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-occupied-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('an environment file does not occupy a folder, and any other file does', async () => {
    expect(await isOccupied(join(dir, 'missing'))).toBe(false)
    await writeFile(join(dir, '.env'), 'BANK_API_TOKEN=own\n')
    await writeFile(join(dir, '.env.local'), '')
    expect(await isOccupied(dir)).toBe(false)
    await writeFile(join(dir, '.env.example'), '')
    expect(await isOccupied(dir)).toBe(true)
  })
})

/** The Live layer's `listFiles`, run to completion. */
const listFiles = (directory: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const workspace = yield* BackupWorkspace
      return yield* workspace.listFiles(directory)
    }).pipe(Effect.provide(Live))
  )

describe('backupWorkspaceFor, listFiles', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-backup-list-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('packs nothing reached through a symlink in the folder', async () => {
    const uploads = join(dir, 'uploads')
    const outside = join(dir, 'outside')
    await mkdir(join(uploads, 'avatars'), { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(join(uploads, 'avatars', 'a.png'), 'a')
    await writeFile(join(outside, 'id_ed25519'), 'private key')
    await symlink(outside, join(uploads, 'ssh'))
    await symlink(join(outside, 'id_ed25519'), join(uploads, 'key'))
    expect(await listFiles(uploads)).toEqual(['avatars/a.png'])
  })

  test('a folder that does not exist lists nothing', async () => {
    expect(await listFiles(join(dir, 'absent'))).toEqual([])
  })
})

/** Run one call of the Live layer to completion. */
const runLive = <A>(
  use: (workspace: BackupWorkspace['Service']) => Effect.Effect<A, unknown>
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* BackupWorkspace)
    }).pipe(Effect.provide(Live))
  )

describe('backupWorkspaceFor, listContentDirFiles', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-bundle-content-'))
    await mkdir(join(dir, 'docs', 'deploy'), { recursive: true })
    await writeFile(join(dir, 'docs', 'intro.md'), '# Intro')
    await writeFile(join(dir, 'docs', 'deploy', 'scaleway.md'), '# Deploy')
    await writeFile(join(dir, 'docs', 'deploy', 'notes.txt'), 'notes')
    await writeFile(join(dir, 'secret.md'), '# Outside')
    await symlink(join(dir, 'secret.md'), join(dir, 'docs', 'linked.md'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('lists every markdown file recursively when no include is set', async () => {
    const files = await runLive((w) => w.listContentDirFiles(join(dir, 'docs'), undefined))
    expect([...files].toSorted()).toEqual(['deploy/scaleway.md', 'intro.md'])
  })

  test('narrows to the files the include matches', async () => {
    expect(await runLive((w) => w.listContentDirFiles(join(dir, 'docs'), '*.md'))).toEqual([
      'intro.md',
    ])
  })

  test('a directory that does not exist lists nothing', async () => {
    expect(await runLive((w) => w.listContentDirFiles(join(dir, 'absent'), undefined))).toEqual([])
  })
})

describe('backupWorkspaceFor, realPath', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-bundle-realpath-'))
    await writeFile(join(dir, 'target.md'), '# Target')
    await symlink(join(dir, 'target.md'), join(dir, 'link.md'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('follows a symbolic link to the file it names', async () => {
    const real = await runLive((w) => w.realPath(join(dir, 'link.md')))
    expect(real?.endsWith('/target.md')).toBe(true)
  })

  test('answers undefined when nothing is there', async () => {
    expect(await runLive((w) => w.realPath(join(dir, 'absent.md')))).toBeUndefined()
  })
})

describe('backupWorkspaceFor, isPageContent', () => {
  test('is no for a hidden name and for the data directory the app names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-bundle-page-content-'))
    try {
      await mkdir(join(dir, 'runtime'))
      for (const path of ['about.md', '.draft.md', 'runtime/letter.md']) {
        await writeFile(join(dir, path), '# Page')
      }
      const env = { SOVRIUM_PROJECT_DIR: dir, SOVRIUM_DATA_DIR: 'runtime' }
      const isContent = (path: string) => runLive((w) => w.isPageContent(dir, path, env))
      expect(await isContent('about.md')).toBe(true)
      expect(await isContent('none.md')).toBe(true)
      expect(await isContent('.draft.md')).toBe(false)
      expect(await isContent('runtime/letter.md')).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

/**
 * A backup's database dump is written to a private file and packed from there,
 * never held whole: the archive is streamed into its scratch file entry by
 * entry, a file entry read from disk as it goes. It must still read back
 * byte for byte, through `Bun.Archive` (what a restore reads) and through the
 * header reader (which spells every long path the three ways a tar writer may).
 */
const encode = (text: string) => new TextEncoder().encode(text)

describe('writeArchiveAtomically with entries read from disk', () => {
  let dir: string
  // Over 100 bytes: needs the ustar prefix. Over 255: needs a pax path record.
  const ustarPath = `project/config/pages/${'quarterly-revenue-report-'.repeat(4)}page.yaml`
  const paxPath = `storage/${'invoices-2026-archive-folder/'.repeat(10)}INV-0421.pdf`

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-archive-stream-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const dumpOnDisk = async (name: string, text: string) => {
    const path = join(dir, name)
    await writeFile(path, text)
    return { path, size: (await stat(path)).size }
  }

  test('reads back byte for byte, bytes and file entries alike, long paths included', async () => {
    const dumpText = `-- PostgreSQL database dump\n${'INSERT INTO crm.contacts VALUES (1);\n'.repeat(5000)}`
    const dump = await dumpOnDisk('database.sql', dumpText)
    const archive = join(dir, 'round-trip.tar.gz')
    const expected = new Map<string, Uint8Array>([
      ['manifest.json', encode('{"format":"sovrium-backup"}\n')],
      ['database.sql', encode(dumpText)],
      [ustarPath, encode('name: Quarterly revenue\n')],
      [paxPath, encode('%PDF-1.7 Invoice INV-0421')],
      ['storage/empty.txt', new Uint8Array()],
    ])

    const size = await writeArchiveAtomically(
      archive,
      new Map<string, Uint8Array | { readonly path: string; readonly size: number }>([
        ['manifest.json', expected.get('manifest.json')!],
        ['database.sql', dump],
        [ustarPath, expected.get(ustarPath)!],
        [paxPath, expected.get(paxPath)!],
        ['storage/empty.txt', new Uint8Array()],
      ])
    )

    expect(size).toBe((await stat(archive)).size)
    expect((await stat(archive)).mode & 0o777).toBe(ARCHIVE_FILE_MODE)
    const viaRestore = await runLive((w) => w.readArchive(archive))
    expect(viaRestore).toEqual(expected)
    const headers = readTarEntries(Bun.gunzipSync(new Uint8Array(await readFile(archive))))
    expect(headers?.map((entry) => [entry.path, entry.type])).toEqual(
      [...expected.keys()].map((path) => [path, 'file'])
    )
    expect(new Map(headers?.map((entry) => [entry.path, entry.bytes]))).toEqual(expected)
  })

  test('a file entry that has gone leaves no archive and no scratch file', async () => {
    const archive = join(dir, 'missing-entry.tar.gz')
    await expect(
      writeArchiveAtomically(
        archive,
        new Map([['database.sql', { path: join(dir, 'never-written.sql'), size: 12 }]])
      )
    ).rejects.toThrow()
    expect((await readdir(dir)).filter((name) => name.startsWith('missing-entry'))).toEqual([])
  })

  test('a file entry whose size changed since it was measured is refused, not truncated', async () => {
    const dump = await dumpOnDisk('grew.sql', 'SELECT 1;\n')
    const archive = join(dir, 'grew.tar.gz')
    await writeFile(dump.path, 'SELECT 1;\nSELECT 2;\n')
    await expect(
      writeArchiveAtomically(archive, new Map([['database.sql', dump]]))
    ).rejects.toThrow()
    expect((await readdir(dir)).filter((name) => name.startsWith('grew.tar.gz'))).toEqual([])
  })

  test('a file entry is hashed from disk to the same sha256 as its bytes', async () => {
    const text = 'INSERT INTO crm.deals VALUES (42);\n'.repeat(1000)
    const dump = await dumpOnDisk('hashed.sql', text)
    const expected = createHash('sha256').update(text).digest('hex')
    expect(await runLive((w) => w.sha256File(dump.path))).toBe(expected)
  })
})

describe('runClientToolToFile', () => {
  const project = '/srv/desk'
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-client-tool-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test("sends the tool's output to a file readable by its owner only, and answers its size", async () => {
    const path = join(dir, 'database.sql')
    const size = await runClientToolToFile(
      { argv: ['sh', '-c', 'printf "SELECT 1;\\n"'], project },
      path
    )
    expect(size).toBe(10)
    expect(await readFile(path, 'utf8')).toBe('SELECT 1;\n')
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  test('a tool that fails is refused with what it reported, and leaves no file', async () => {
    const path = join(dir, 'failed.sql')
    await expect(
      runClientToolToFile(
        {
          argv: ['sh', '-c', 'printf "partial"; echo "connection refused" >&2; exit 3'],
          project,
        },
        path
      )
    ).rejects.toThrow(/exited with code 3: connection refused/)
    expect((await readdir(dir)).filter((name) => name.startsWith('failed'))).toEqual([])
  })
})
