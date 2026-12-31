/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { contentBaseDir, isPageDirectory, pageFileModifiedAt, readPageFile } from './page-files'

// `scratch` holds the project `app` beside a neighbour whose name starts the
// same way, `app-old`, and `app-link`, a link to the project.
const dirs = { scratch: '', project: '', projectLink: '' }

beforeAll(async () => {
  dirs.scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-page-files-')))
  dirs.project = join(dirs.scratch, 'app')
  dirs.projectLink = join(dirs.scratch, 'app-link')
  const neighbour = join(dirs.scratch, 'app-old')
  await mkdir(join(dirs.project, 'content'), { recursive: true })
  await mkdir(neighbour)
  await writeFile(join(dirs.project, 'content', 'about.md'), '# About')
  await writeFile(join(neighbour, 'about.md'), '# Neighbour')
  await symlink(join(dirs.project, 'content', 'about.md'), join(dirs.project, 'inside.md'))
  await symlink(join(neighbour, 'about.md'), join(dirs.project, 'neighbour.md'))
  await symlink(neighbour, join(dirs.project, 'neighbour'))
  await symlink(join(dirs.project, 'content'), join(dirs.project, 'content-link'))
  await symlink(join(neighbour, 'gone.md'), join(dirs.project, 'gone.md'))
  await symlink(dirs.project, dirs.projectLink)
})

afterAll(async () => {
  await rm(dirs.scratch, { recursive: true, force: true })
})

describe('readPageFile', () => {
  test.each(['content/about.md', './content/about.md', 'content//about.md'])(
    'reads %s, a file of the project',
    async (path) => {
      expect(await readPageFile(dirs.project, path)).toBe('# About')
    }
  )

  test('follows a link that leads to a file of the project', async () => {
    expect(await readPageFile(dirs.project, 'inside.md')).toBe('# About')
    expect(await readPageFile(dirs.project, 'content-link/about.md')).toBe('# About')
  })

  test('answers a file really outside the project as a missing one', async () => {
    expect(await readPageFile(dirs.project, 'neighbour.md')).toBeUndefined()
    expect(await readPageFile(dirs.project, 'neighbour/about.md')).toBeUndefined()
  })

  test('answers a path that is not written from the project folder as a missing file', async () => {
    for (const path of [
      join(dirs.project, 'content', 'about.md'),
      '../app-old/about.md',
      '../app/content/about.md',
      'content/../content/about.md',
      'content\\about.md',
    ]) {
      expect(await readPageFile(dirs.project, path), path).toBeUndefined()
    }
  })

  test('answers nothing for a missing file, a folder, or a missing project', async () => {
    expect(await readPageFile(dirs.project, 'content/none.md')).toBeUndefined()
    expect(await readPageFile(dirs.project, 'gone.md')).toBeUndefined()
    expect(await readPageFile(dirs.project, 'content')).toBeUndefined()
    expect(await readPageFile(dirs.project, 'content/a\0b.md')).toBeUndefined()
    expect(await readPageFile(join(dirs.scratch, 'none'), 'about.md')).toBeUndefined()
  })

  test('reads a project that is itself reached through a link', async () => {
    expect(await readPageFile(dirs.projectLink, 'content/about.md')).toBe('# About')
    expect(await readPageFile(dirs.projectLink, 'inside.md')).toBe('# About')
    expect(await readPageFile(dirs.projectLink, 'neighbour.md')).toBeUndefined()
  })

  test('drops a byte-order mark, so a front matter block stays the first line', async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('---\n---\n')])
    await writeFile(join(dirs.project, 'content', 'marked.md'), bytes)
    expect(await readPageFile(dirs.project, 'content/marked.md')).toBe('---\n---\n')
  })
})

describe('pageFileModifiedAt', () => {
  test('dates a file of the project, and no other', async () => {
    const at = new Date('2026-05-04T10:00:00.000Z')
    await utimes(join(dirs.project, 'content', 'about.md'), at, at)
    expect(await pageFileModifiedAt(dirs.project, 'inside.md')).toEqual(at)
    expect(await pageFileModifiedAt(dirs.project, 'neighbour.md')).toBeUndefined()
    expect(await pageFileModifiedAt(dirs.project, 'content/none.md')).toBeUndefined()
  })
})

describe('isPageDirectory', () => {
  test('is true of a directory of the project only', async () => {
    expect(await isPageDirectory(dirs.project, 'content')).toBe(true)
    expect(await isPageDirectory(dirs.project, '.')).toBe(true)
    expect(await isPageDirectory(dirs.project, 'inside.md')).toBe(false)
    expect(await isPageDirectory(dirs.project, 'neighbour')).toBe(false)
  })
})

describe('contentBaseDir', () => {
  test('is the declared content folder, else the working directory', () => {
    expect(contentBaseDir({ SOVRIUM_CONTENT_DIR: '/srv/app' })).toBe('/srv/app')
    expect(contentBaseDir({})).toBe(process.cwd())
  })
})
