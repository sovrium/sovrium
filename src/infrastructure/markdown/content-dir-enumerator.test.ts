/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  clearContentDirCache,
  enumerateContentDir,
  loadContentDirCorpus,
  scanContentDirFiles,
} from './content-dir-enumerator'

// The project folder, read as the server reads it: named by `SOVRIUM_CONTENT_DIR`.
let dir: string
let previousContentDir: string | undefined

beforeEach(async () => {
  clearContentDirCache()
  dir = await mkdtemp(join(tmpdir(), 'sovrium-content-dir-cache-'))
  previousContentDir = process.env['SOVRIUM_CONTENT_DIR']
  process.env['SOVRIUM_CONTENT_DIR'] = dir
})

afterEach(async () => {
  clearContentDirCache()
  if (previousContentDir === undefined) delete process.env['SOVRIUM_CONTENT_DIR']
  else process.env['SOVRIUM_CONTENT_DIR'] = previousContentDir
  await rm(dir, { recursive: true, force: true })
})

const writeArticle = (name: string, title: string, body: string): Promise<void> =>
  writeFile(join(dir, name), `---\ntitle: ${title}\n---\n\n${body}\n`)

describe('loadContentDirCorpus caching', () => {
  test('an unchanged directory is served from cache (same array reference)', async () => {
    await writeArticle('a.md', 'Alpha', 'First body')
    const first = await loadContentDirCorpus('.')
    const second = await loadContentDirCorpus('.')
    expect(second).toBe(first)
    expect(first.map((f) => f.relativePath)).toEqual(['a.md'])
  })

  test('editing a file changes the stat signature and refreshes the corpus', async () => {
    await writeArticle('a.md', 'Alpha', 'First body')
    const first = await loadContentDirCorpus('.')
    expect(first[0]?.body).toContain('First body')

    await writeArticle('a.md', 'Alpha', 'Second body, longer than the first one')
    // Force a distinct mtime even on coarse-mtime filesystems.
    await utimes(join(dir, 'a.md'), new Date(), new Date(Date.now() + 5000))

    const second = await loadContentDirCorpus('.')
    expect(second).not.toBe(first)
    expect(second[0]?.body).toContain('Second body')
  })

  test('adding and removing files invalidates the cache', async () => {
    await writeArticle('a.md', 'Alpha', 'A')
    expect((await loadContentDirCorpus('.')).length).toBe(1)

    await writeArticle('b.md', 'Beta', 'B')
    expect((await loadContentDirCorpus('.')).length).toBe(2)

    await rm(join(dir, 'b.md'))
    expect((await loadContentDirCorpus('.')).length).toBe(1)
  })

  test('distinct include globs are distinct cache entries', async () => {
    await writeArticle('a.md', 'Alpha', 'A')
    await writeArticle('b.md', 'Beta', 'B')
    const all = await loadContentDirCorpus('.')
    const onlyA = await loadContentDirCorpus('.', 'a.md')
    expect(all.length).toBe(2)
    expect(onlyA.length).toBe(1)
    expect(onlyA[0]?.relativePath).toBe('a.md')
  })

  test('lists the ordinary articles of a folder that also holds hidden names', async () => {
    await writeArticle('a.md', 'Alpha', 'A')
    await writeFile(join(dir, '.DS_Store'), '')
    for (const folder of ['.git', '.notes']) await mkdir(join(dir, folder))
    await writeArticle('.notes/idea.md', 'Idea', 'I')
    await writeArticle('.draft.md', 'Draft', 'D')
    expect((await loadContentDirCorpus('.')).map((file) => file.relativePath)).toEqual(['a.md'])
    expect(await loadContentDirCorpus('.', '.notes/*.md')).toEqual([])
    expect(await loadContentDirCorpus('.', '.*.md')).toEqual([])
  })

  test('production mode trusts the cache without re-statting', async () => {
    await writeArticle('a.md', 'Alpha', 'Original')
    const first = await loadContentDirCorpus('.')

    const previousNodeEnv = process.env['NODE_ENV']
    process.env['NODE_ENV'] = 'production'
    try {
      await writeArticle('a.md', 'Alpha', 'Changed on disk but cache is trusted')
      await utimes(join(dir, 'a.md'), new Date(), new Date(Date.now() + 5000))
      const second = await loadContentDirCorpus('.')
      expect(second).toBe(first)
      expect(second[0]?.body).toContain('Original')
    } finally {
      process.env['NODE_ENV'] = previousNodeEnv
    }
  })
})

const titlesOf = async (directory: string, include?: string): Promise<readonly string[]> =>
  (await loadContentDirCorpus(directory, include)).map((file) => file.frontmatter['title'] ?? '')

describe('loadContentDirCorpus in the project folder', () => {
  test('holds only files that really are in it', async () => {
    const neighbour = await mkdtemp(join(tmpdir(), 'sovrium-content-dir-neighbour-'))
    try {
      await writeFile(join(neighbour, 'plan.md'), '---\ntitle: Plan\n---\n')
      await mkdir(join(dir, 'notes'))
      await mkdir(join(dir, 'drafts'))
      await writeArticle('notes/kiln.md', 'Kiln', 'K')
      await writeArticle('drafts/prices.md', 'Prices', 'P')
      await symlink(join(neighbour, 'plan.md'), join(dir, 'notes', 'plan.md'))
      await symlink(neighbour, join(dir, 'notes', 'neighbour'))
      await symlink(neighbour, join(dir, 'neighbour'))
      await symlink(join(dir, 'drafts', 'prices.md'), join(dir, 'notes', 'prices.md'))

      expect(await titlesOf('notes')).toEqual(['Kiln'])
      expect(await titlesOf('notes', 'prices.md')).toEqual(['Prices'])
      expect(await titlesOf('notes', 'plan.md')).toEqual([])
      expect(await titlesOf('notes', 'neighbour/*.md')).toEqual([])
      expect(await titlesOf('neighbour')).toEqual([])
      expect(await titlesOf(neighbour)).toEqual([])
    } finally {
      await rm(neighbour, { recursive: true, force: true })
    }
  })
})

describe('enumerateContentDir through the cache', () => {
  test('enumeration still filters, sorts, and derives slugs from the cached corpus', async () => {
    await writeFile(join(dir, 'one.md'), '---\ntitle: One\norder: "2"\n---\n\nBody one\n')
    await writeFile(join(dir, 'two.md'), '---\ntitle: Two\norder: "1"\n---\n\nBody two\n')

    const entries = await enumerateContentDir(
      {
        directory: '.',
        sort: { field: 'order', direction: 'asc' },
      } as never,
      '/docs/:slug'
    )
    expect(entries.map((entry) => entry.slug)).toEqual(['two', 'one'])
    expect(entries[0]?.path).toBe('/docs/two')

    // A second enumeration with a different sort still works off the same corpus.
    const reversed = await enumerateContentDir(
      {
        directory: '.',
        sort: { field: 'order', direction: 'desc' },
      } as never,
      '/docs/:slug'
    )
    expect(reversed.map((entry) => entry.slug)).toEqual(['one', 'two'])
  })
})

describe('scanContentDirFiles', () => {
  test('never lists a file an include pattern reaches outside the directory', async () => {
    const content = join(dir, 'content')
    await mkdir(content)
    await mkdir(join(dir, 'outside'))
    await writeFile(join(content, 'inside.md'), 'in')
    await writeFile(join(dir, 'outside', 'secret.md'), 'out')

    expect(await scanContentDirFiles(content, '../outside/*.md')).toEqual([])
    expect(await scanContentDirFiles(content, '*.md')).toEqual(['inside.md'])
  })
})
