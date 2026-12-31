/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, mkdtemp, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  localDelete,
  localDeleteIfPresent,
  localDownloadWithin,
  localExists,
  localGetTotalBytes,
  localList,
  localListPage,
  localStageWrite,
  localStoredSize,
  localUpload,
} from './local-adapter'

const encoder = new TextEncoder()

/** The whole file at `key`: a bounded read under a cap no test file reaches. */
const localDownload = async (directory: string, key: string): Promise<Uint8Array> => {
  const bytes = await localDownloadWithin(directory, key, Number.MAX_SAFE_INTEGER)
  if (bytes === undefined) throw new Error(`unexpected cap reached reading ${key}`)
  return bytes
}

/** A tree of 2,000 files in twenty folders, plus the two keys that pin the string order. */
const seedTree = async (root: string): Promise<void> => {
  const folders = Array.from({ length: 20 }, (_, f) => `d${String(f).padStart(2, '0')}`)
  await Promise.all(folders.map((folder) => mkdir(join(root, folder), { recursive: true })))
  await Promise.all(
    folders.flatMap((folder) =>
      Array.from({ length: 99 }, (_, i) =>
        writeFile(join(root, folder, `f${String(i).padStart(3, '0')}.txt`), 'x')
      )
    )
  )
  await mkdir(join(root, 'a'), { recursive: true })
  await writeFile(join(root, 'a', 'b'), 'x')
  await writeFile(join(root, 'a-c'), 'x')
  await Promise.all(
    Array.from({ length: 18 }, (_, i) =>
      writeFile(join(root, `top-${String(i).padStart(2, '0')}.txt`), 'x')
    )
  )
}

/**
 * A studio drive: three files at nested keys under `projects/`, a folder
 * outside the storage root holding a statement, and two links inside the root
 * — `projects/partage` to that folder, `projects/2026/raccourci.txt` to the
 * statement itself.
 */
const seedLinkedDrive = async (scratch: string): Promise<string> => {
  const root = join(scratch, 'root')
  const outside = join(scratch, 'outside')
  await mkdir(join(root, 'projects', '2026', 'maquettes', 'v2'), { recursive: true })
  await mkdir(join(outside, 'deep'), { recursive: true })
  await writeFile(join(root, 'projects', '2026', 'brief.txt'), 'brief')
  await writeFile(join(root, 'projects', '2026', 'maquettes', 'accueil.txt'), 'home')
  await writeFile(join(root, 'projects', '2026', 'maquettes', 'v2', 'contact.txt'), 'contact')
  await writeFile(join(outside, 'releve.txt'), 'a statement of 41 bytes, outside the root')
  await writeFile(join(outside, 'deep', 'more.txt'), 'more')
  await symlink(outside, join(root, 'projects', 'partage'))
  await symlink(join(outside, 'releve.txt'), join(root, 'projects', '2026', 'raccourci.txt'))
  return root
}

const DRIVE_KEYS = [
  'projects/2026/brief.txt',
  'projects/2026/maquettes/accueil.txt',
  'projects/2026/maquettes/v2/contact.txt',
]

/** Every key of a paged listing, read a page of `size` at a time. */
const readAllPages = async (
  root: string,
  prefix: string,
  size: number
): Promise<readonly string[]> => {
  const readFrom = async (after: string | undefined): Promise<readonly string[]> => {
    const page = await localListPage(root, { prefix, after, size })
    return page.after === undefined ? page.keys : [...page.keys, ...(await readFrom(page.after))]
  }
  return readFrom(undefined)
}

describe('local storage adapter', () => {
  let testDir: string

  beforeAll(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'sovrium-storage-test-'))
  })

  afterAll(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  describe('upload and download', () => {
    test('writes and reads a file', async () => {
      const content = encoder.encode('hello world')
      await localUpload(testDir, 'test-file.txt', content)
      const downloaded = await localDownload(testDir, 'test-file.txt')
      expect(new TextDecoder().decode(downloaded)).toBe('hello world')
    })

    test('creates nested directories automatically', async () => {
      const content = encoder.encode('nested content')
      await localUpload(testDir, 'a/b/c/nested.txt', content)
      const downloaded = await localDownload(testDir, 'a/b/c/nested.txt')
      expect(new TextDecoder().decode(downloaded)).toBe('nested content')
    })
  })

  describe('bounded download', () => {
    test('reads a file within the cap', async () => {
      await localUpload(testDir, 'bounded/small.txt', encoder.encode('a short note'))
      const read = await localDownloadWithin(testDir, 'bounded/small.txt', 12)
      expect(read === undefined ? undefined : new TextDecoder().decode(read)).toBe('a short note')
    })

    test('answers over the cap for a larger file, without reading it whole', async () => {
      // A sparse 64 MiB file: reading it whole would buffer every byte.
      await mkdir(join(testDir, 'bounded'), { recursive: true })
      const path = join(testDir, 'bounded', 'large.bin')
      await writeFile(path, '')
      await truncate(path, 64 * 1024 * 1024)
      expect(await localDownloadWithin(testDir, 'bounded/large.bin', 1024)).toBeUndefined()
    })

    test('rejects for a file that is not there, as a download does', async () => {
      await expect(localDownloadWithin(testDir, 'bounded/missing.bin', 10)).rejects.toThrow()
    })

    test('still refuses a traversal', async () => {
      await expect(localDownloadWithin(testDir, '../escape.txt', 10)).rejects.toThrow()
    })
  })

  describe('staged write', () => {
    test('staged bytes reach the key only on commit, and no listing shows them', async () => {
      await localUpload(testDir, 'staged/plan.txt', encoder.encode('settled'))
      const staged = await localStageWrite(testDir, 'staged/plan.txt', encoder.encode('staged'))
      expect(new TextDecoder().decode(await localDownload(testDir, 'staged/plan.txt'))).toBe(
        'settled'
      )
      expect(await localList(testDir, 'staged/')).toEqual(['staged/plan.txt'])
      expect(await readAllPages(testDir, 'staged/', 10)).toEqual(['staged/plan.txt'])
      await staged.commit()
      expect(new TextDecoder().decode(await localDownload(testDir, 'staged/plan.txt'))).toBe(
        'staged'
      )
      expect(await readdir(join(testDir, 'staged'))).toEqual(['plan.txt'])
    })

    test('discarded bytes leave the key as it was, and nothing beside it', async () => {
      await localUpload(testDir, 'discarded/plan.txt', encoder.encode('settled'))
      const staged = await localStageWrite(testDir, 'discarded/plan.txt', encoder.encode('late'))
      await staged.discard()
      await staged.discard()
      expect(new TextDecoder().decode(await localDownload(testDir, 'discarded/plan.txt'))).toBe(
        'settled'
      )
      expect(await readdir(join(testDir, 'discarded'))).toEqual(['plan.txt'])
    })
  })

  describe('exists', () => {
    test('returns true for existing file', async () => {
      await localUpload(testDir, 'exists-test.txt', encoder.encode('data'))
      expect(await localExists(testDir, 'exists-test.txt')).toBe(true)
    })

    test('returns false for non-existing file', async () => {
      expect(await localExists(testDir, 'does-not-exist.txt')).toBe(false)
    })
  })

  describe('delete', () => {
    test('removes an existing file', async () => {
      await localUpload(testDir, 'to-delete.txt', encoder.encode('bye'))
      expect(await localExists(testDir, 'to-delete.txt')).toBe(true)
      await localDelete(testDir, 'to-delete.txt')
      expect(await localExists(testDir, 'to-delete.txt')).toBe(false)
    })
  })

  describe('deleteIfPresent (erasure, after the catalog row is gone)', () => {
    test('removes a file that is there', async () => {
      await localUpload(testDir, 'erasure/passport-scan.pdf', encoder.encode('scan'))
      await localDeleteIfPresent(testDir, 'erasure/passport-scan.pdf')
      expect(await localExists(testDir, 'erasure/passport-scan.pdf')).toBe(false)
    })

    test('treats a file that is already gone as done, not as a failure', async () => {
      await expect(
        localDeleteIfPresent(testDir, 'erasure/never-stored.pdf')
      ).resolves.toBeUndefined()
    })

    test('still refuses a traversal', async () => {
      await expect(localDeleteIfPresent(testDir, '../../etc/hosts')).rejects.toThrow(
        'Path traversal detected'
      )
    })
  })

  describe('list', () => {
    test('lists files with prefix', async () => {
      await localUpload(testDir, 'list-dir/file1.txt', encoder.encode('1'))
      await localUpload(testDir, 'list-dir/file2.txt', encoder.encode('2'))
      const files = await localList(testDir, 'list-dir')
      expect(files).toContain('list-dir/file1.txt')
      expect(files).toContain('list-dir/file2.txt')
    })

    test('returns empty array for non-existing prefix', async () => {
      const files = await localList(testDir, 'nonexistent-prefix')
      expect(files).toEqual([])
    })
  })

  describe('path traversal protection', () => {
    test('rejects key with ../ traversal', async () => {
      await expect(
        localUpload(testDir, '../../../etc/passwd', encoder.encode('hack'))
      ).rejects.toThrow('Path traversal detected')
    })

    test('rejects download with traversal', async () => {
      await expect(localDownload(testDir, '../../etc/shadow')).rejects.toThrow(
        'Path traversal detected'
      )
    })

    test('rejects delete with traversal', async () => {
      await expect(localDelete(testDir, '../outside-file')).rejects.toThrow(
        'Path traversal detected'
      )
    })

    test('rejects exists check with traversal', async () => {
      await expect(localExists(testDir, '../../etc/hosts')).rejects.toThrow(
        'Path traversal detected'
      )
    })

    test('rejects list with traversal prefix', async () => {
      await expect(localList(testDir, '../..')).rejects.toThrow('Path traversal detected')
    })

    // A key the filesystem would rewrite into ANOTHER key's path is as dangerous as
    // one that leaves the directory: the catalog looks the literal key up, finds no
    // owner, and the write lands on somebody else's file.
    test.each([
      'victim.txt/',
      'victim.txt//',
      './victim.txt',
      'elsewhere/../victim.txt',
      'nested//victim.txt',
      'nested/./victim.txt',
      'victim.txt/.',
      '/victim.txt',
      '',
      'victim.txt\u0000.png',
    ])('refuses %j, which does not name exactly one stored file', async (key) => {
      await localUpload(testDir, 'victim.txt', encoder.encode('original'))
      await mkdir(join(testDir, 'nested'), { recursive: true })
      await expect(localUpload(testDir, key, encoder.encode('overwritten'))).rejects.toThrow(
        'Path traversal detected'
      )
      expect(new TextDecoder().decode(await localDownload(testDir, 'victim.txt'))).toBe('original')
    })

    test('refuses a backslash, which some platforms read as a separator', async () => {
      await expect(localUpload(testDir, 'nested\\victim.txt', encoder.encode('x'))).rejects.toThrow(
        'Path traversal detected'
      )
    })

    test('reads a non-canonical key as nothing, never as a neighbour', async () => {
      await localUpload(testDir, 'victim.txt', encoder.encode('original'))
      await expect(localDownload(testDir, 'x/../victim.txt')).rejects.toThrow(
        'Path traversal detected'
      )
    })

    test('keeps a filename that merely contains dots', async () => {
      await localUpload(testDir, 'report..final.v2.pdf', encoder.encode('ok'))
      expect(await localExists(testDir, 'report..final.v2.pdf')).toBe(true)
    })

    test('allows valid nested paths', async () => {
      await localUpload(testDir, 'safe/nested/path.txt', encoder.encode('ok'))
      expect(await localExists(testDir, 'safe/nested/path.txt')).toBe(true)
    })
  })

  describe('storedSize (sized from the disk, no catalog row needed)', () => {
    test('reports the byte length of a file another process wrote', async () => {
      await mkdir(join(testDir, 'deployments/crm'), { recursive: true })
      await writeFile(join(testDir, 'deployments/crm/r5.tar.gz'), encoder.encode('twelve bytes'))
      expect(await localStoredSize(testDir, 'deployments/crm/r5.tar.gz')).toBe(12)
    })

    test('reports a sparse file by its length, without reading it', async () => {
      await writeFile(join(testDir, 'sparse.bin'), new Uint8Array())
      await truncate(join(testDir, 'sparse.bin'), 101 * 1024 * 1024)
      expect(await localStoredSize(testDir, 'sparse.bin')).toBe(101 * 1024 * 1024)
    })

    test('answers undefined when nothing is stored under the key', async () => {
      expect(await localStoredSize(testDir, 'deployments/crm/never.tar.gz')).toBeUndefined()
    })

    test('answers undefined for a directory, which holds no object', async () => {
      await mkdir(join(testDir, 'a-directory'), { recursive: true })
      expect(await localStoredSize(testDir, 'a-directory')).toBeUndefined()
    })

    test('refuses a key that escapes the storage directory', async () => {
      await expect(localStoredSize(testDir, '../../etc/passwd')).rejects.toThrow('Path traversal')
    })
  })

  describe('a listing returns files only, under their stored keys, and follows no link', () => {
    let scratch: string
    let root: string

    beforeAll(async () => {
      scratch = await mkdtemp(join(tmpdir(), 'sovrium-storage-links-'))
      root = await seedLinkedDrive(scratch)
    })

    afterAll(async () => {
      await rm(scratch, { recursive: true, force: true })
    })

    test('list names no directory', async () => {
      expect(await localList(root, 'projects')).toEqual(DRIVE_KEYS)
    })

    test('a paged listing names no directory, in key order', async () => {
      expect(await readAllPages(root, 'projects', 1)).toEqual(DRIVE_KEYS)
      expect(await readAllPages(root, 'projects', 100)).toEqual(DRIVE_KEYS)
    })

    test('a prefix ending in "/" gives keys with a single separator, on both listings', async () => {
      expect(await localList(root, 'projects/')).toEqual(DRIVE_KEYS)
      expect(await readAllPages(root, 'projects/', 2)).toEqual(DRIVE_KEYS)
      expect(await localList(root, 'projects/2026/maquettes/')).toEqual(DRIVE_KEYS.slice(1))
    })

    test('a linked directory is neither listed nor entered, on both listings', async () => {
      const listed = await localList(root, '')
      const paged = await readAllPages(root, '', 2)
      for (const keys of [listed, paged]) {
        expect(keys.some((key) => key.includes('partage'))).toBe(false)
        expect(keys.some((key) => key.includes('more.txt'))).toBe(false)
      }
      expect(await localList(root, 'projects/partage')).toEqual([])
      expect(await localList(root, 'projects/partage/deep')).toEqual([])
      expect(
        await localListPage(root, { prefix: 'projects/partage/', after: undefined, size: 5 })
      ).toEqual({ keys: [], after: undefined })
    })

    test('a linked file is not listed, on both listings', async () => {
      const listed = await localList(root, 'projects/2026')
      const paged = await readAllPages(root, 'projects/2026', 10)
      expect(listed).not.toContain('projects/2026/raccourci.txt')
      expect(paged).not.toContain('projects/2026/raccourci.txt')
    })

    test('no key a temp sweep would delete reaches a file through a link', async () => {
      // The temp and browser-artifact sweeps delete every key `list` returns
      // under their prefix: a linked folder there must give them no key.
      await mkdir(join(root, 'tmp', 'automations'), { recursive: true })
      await writeFile(join(root, 'tmp', 'automations', 'old.txt'), 'old')
      await symlink(join(scratch, 'outside'), join(root, 'tmp', 'automations', 'link'))
      expect(await localList(root, 'tmp/automations')).toEqual(['tmp/automations/old.txt'])
    })

    test('total bytes count no linked file', async () => {
      const own = 'brief'.length + 'home'.length + 'contact'.length
      const tmp = 'old'.length
      expect(await localGetTotalBytes(root)).toBe(own + tmp)
    })
  })

  describe('a prefix and an order as an object store has them', () => {
    let root: string

    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'sovrium-storage-order-'))
      await mkdir(join(root, 'projects', '2026'), { recursive: true })
      await mkdir(join(root, 'projects', '2019'), { recursive: true })
      await writeFile(join(root, 'projects', '2026', 'brief.txt'), 'b')
      await writeFile(join(root, 'projects', '2019', 'old.txt'), 'o')
      await writeFile(join(root, 'projects', '20-notes.txt'), 'n')
      await writeFile(join(root, 'projects', '1999.txt'), 'x')
      await writeFile(join(root, 'projects-archive.txt'), 'a')
      // U+1F4C4 is above U+FFFF: UTF-16 order puts it before U+FFFD, byte order after.
      await mkdir(join(root, 'notes'), { recursive: true })
      await writeFile(join(root, 'notes', '\u{1F4C4}.txt'), 'e')
      await writeFile(join(root, 'notes', '\uFFFD.txt'), 'r')
      await writeFile(join(root, 'notes', 'a.txt'), 'a')
    })

    afterAll(async () => {
      await rm(root, { recursive: true, force: true })
    })

    const UNDER_20 = ['projects/20-notes.txt', 'projects/2019/old.txt', 'projects/2026/brief.txt']

    test('a prefix that ends inside a name matches every key starting with it, on both', async () => {
      expect(await localList(root, 'projects/20')).toEqual(UNDER_20)
      expect(await readAllPages(root, 'projects/20', 1)).toEqual(UNDER_20)
      expect(await localList(root, 'projects')).toEqual([
        'projects-archive.txt',
        'projects/1999.txt',
        ...UNDER_20,
      ])
    })

    test('keys come in UTF-8 byte order, and pages are cut in that order', async () => {
      const expected = ['notes/a.txt', 'notes/\uFFFD.txt', 'notes/\u{1F4C4}.txt']
      expect(await localList(root, 'notes/')).toEqual(expected)
      expect(await readAllPages(root, 'notes/', 1)).toEqual(expected)
      const first = await localListPage(root, { prefix: 'notes/', after: undefined, size: 2 })
      expect(first).toEqual({ keys: expected.slice(0, 2), after: expected[1] })
    })
  })

  describe('total bytes', () => {
    test('a link cycle neither fails the walk nor zeroes the total', async () => {
      const root = await mkdtemp(join(tmpdir(), 'sovrium-storage-cycle-'))
      try {
        await mkdir(join(root, 'a'), { recursive: true })
        await writeFile(join(root, 'a', 'f.txt'), 'twelve bytes')
        await symlink('..', join(root, 'a', 'up'))
        expect(await localGetTotalBytes(root)).toBe(12)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })

    test('a missing directory holds no bytes', async () => {
      expect(await localGetTotalBytes(join(tmpdir(), 'sovrium-never-made-dir'))).toBe(0)
    })

    test.skipIf(process.getuid?.() === 0)(
      'a directory that cannot be read fails, never reports an empty store',
      async () => {
        const root = await mkdtemp(join(tmpdir(), 'sovrium-storage-locked-'))
        try {
          await mkdir(join(root, 'locked'))
          await writeFile(join(root, 'locked', 'f.txt'), 'x')
          await chmod(join(root, 'locked'), 0o000)
          await expect(localGetTotalBytes(root)).rejects.toMatchObject({ code: 'EACCES' })
          await expect(localList(root, '')).rejects.toMatchObject({ code: 'EACCES' })
        } finally {
          await chmod(join(root, 'locked'), 0o755)
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  describe('paged listing', () => {
    test('reads every key once, in string order, a page of 100 at a time', async () => {
      const root = await mkdtemp(join(testDir, 'paged-'))
      await seedTree(root)
      const reads = new Map<string, number>()
      const counting = (path: string) => {
        reads.set(path, (reads.get(path) ?? 0) + 1)
        return readdir(path, { withFileTypes: true })
      }

      const pages: (readonly string[])[] = []
      const readFrom = async (after: string | undefined): Promise<void> => {
        const page = await localListPage(root, { prefix: '', after, size: 100 }, counting)
        pages.push(page.keys)
        if (page.after !== undefined) await readFrom(page.after)
      }
      await readFrom(undefined)
      const listed = pages.flat()

      // The same keys, in the same order, as the whole listing sorted.
      expect(listed).toEqual((await localList(root, '')).toSorted())
      expect(listed.filter((key) => key.endsWith('.txt'))).toHaveLength(2000 - 2)
      expect(listed.indexOf('a-c')).toBeLessThan(listed.indexOf('a/b'))
      expect(pages.every((keys) => keys.length <= 100)).toBe(true)
      // Each folder is read at most twice — the page it starts and the one it
      // finishes; only the root is read once per page.
      const folderReads = [...reads].filter(([path]) => path !== root).map(([, n]) => n)
      expect(Math.max(...folderReads)).toBeLessThanOrEqual(2)
      expect(reads.get(root)).toBe(pages.length)
    })

    test('lists nothing for a prefix that names no directory', async () => {
      expect(
        await localListPage(testDir, { prefix: 'never-made', after: undefined, size: 10 })
      ).toEqual({ keys: [], after: undefined })
    })
  })
})

describe('a staged write holds no stored bytes', () => {
  test('total bytes leave out a staged file beside its key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sovrium-storage-staged-'))
    await mkdir(join(root, 'docs'), { recursive: true })
    await writeFile(join(root, 'docs', 'brief.txt'), 'brief')
    await writeFile(
      join(root, 'docs', '.sovrium-staging-94c1c3e6-a6eb-4c59-b5e4-99ad157886f7'),
      'a write in progress'
    )
    expect(await localGetTotalBytes(root)).toBe('brief'.length)
    await rm(root, { recursive: true, force: true })
  })
})
