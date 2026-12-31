/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { heldWithin, landProjectFiles, projectFileState } from './project-files'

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
  await symlink(join(neighbour, 'gone.md'), join(dirs.project, 'gone.md'))
  await symlink(dirs.project, dirs.projectLink)
})

afterAll(async () => {
  await rm(dirs.scratch, { recursive: true, force: true })
})

describe('projectFileState', () => {
  test('the project folder itself is a directory of the project', async () => {
    expect(await projectFileState(dirs.project, '.', 'directory')).toBe('present')
    expect(await projectFileState(dirs.projectLink, './', 'directory')).toBe('present')
  })

  test('tells a missing path from one that leads outside', async () => {
    expect(await projectFileState(dirs.project, 'content/none.md', 'file')).toBe('missing')
    expect(await projectFileState(dirs.project, 'gone.md', 'file')).toBe('missing')
    expect(await projectFileState(dirs.project, 'neighbour.md', 'file')).toBe('outside')
    expect(await projectFileState(dirs.project, 'neighbour', 'directory')).toBe('outside')
    expect(await projectFileState(dirs.project, '../app-old', 'directory')).toBe('outside')
  })

  test('a file is no directory, and a directory no file', async () => {
    expect(await projectFileState(dirs.project, 'content', 'directory')).toBe('present')
    expect(await projectFileState(dirs.project, 'content/', 'file')).toBe('missing')
    expect(await projectFileState(dirs.project, 'inside.md', 'file')).toBe('present')
    expect(await projectFileState(dirs.project, 'inside.md', 'directory')).toBe('missing')
  })
})

describe('landProjectFiles', () => {
  test('answers the real path of each file, in order', async () => {
    const about = join(dirs.project, 'content', 'about.md')
    expect(
      await landProjectFiles(dirs.projectLink, ['inside.md', 'neighbour.md', 'content/about.md'])
    ).toEqual([about, undefined, about])
  })
})

describe("files that are the project's without being its content", () => {
  // A project under a hidden folder, its own data directory `runtime`, and one of
  // each: a hidden file, a hidden folder, runtime data, and links to them.
  const workshop = { dir: '', env: {} as Record<string, string> }
  const heldBy = (path: string) => heldWithin(workshop.dir, path, workshop.env)

  beforeAll(async () => {
    workshop.dir = join(dirs.scratch, '.sites', 'workshop')
    workshop.env = { SOVRIUM_PROJECT_DIR: workshop.dir, SOVRIUM_DATA_DIR: 'runtime' }
    for (const path of [
      'content/about.md',
      'content/.draft.md',
      'content/.notes/idea.md',
      'runtime/storage/letter.md',
    ]) {
      await mkdir(dirname(join(workshop.dir, path)), { recursive: true })
      await writeFile(join(workshop.dir, path), '# Workshop')
    }
    await symlink(join(workshop.dir, 'content/.draft.md'), join(workshop.dir, 'draft.md'))
    await symlink(join(workshop.dir, 'runtime/storage'), join(workshop.dir, 'letters'))
    await symlink(join(workshop.dir, 'content/about.md'), join(workshop.dir, '.about.md'))
  })

  test('are not read, by their own name or through a link, and an ordinary file is', async () => {
    const paths = [
      'content/about.md',
      './content/about.md',
      'content/.draft.md',
      'content/.notes/idea.md',
      'draft.md',
      '.about.md',
      'runtime/storage/letter.md',
      'letters/letter.md',
    ]
    const about = join(workshop.dir, 'content/about.md')
    expect(await landProjectFiles(workshop.dir, paths, workshop.env)).toEqual([
      about,
      about,
      ...Array.from({ length: 6 }, () => undefined),
    ])
    expect(await projectFileState(workshop.dir, 'draft.md', 'file', workshop.env)).toBe('outside')
    expect(await projectFileState(workshop.dir, 'content', 'directory', workshop.env)).toBe(
      'present'
    )
    expect(await projectFileState(workshop.dir, 'letters', 'directory', workshop.env)).toBe(
      'outside'
    )
  })

  test('are told apart by what holds them', async () => {
    expect(await heldBy('draft.md')).toBe('.draft.md')
    expect(await heldBy('content/.notes/none.md')).toBe('.notes')
    expect(await heldBy('letters/letter.md')).toBe('runtime')
    expect(await heldBy('content/about.md')).toBeUndefined()
    expect(await heldBy('content/none.md')).toBeUndefined()
    expect(await heldBy('../../neighbour')).toBeUndefined()
  })

  test('include the default data directory where it leads, and a name in another letter case', async () => {
    const dir = join(dirs.scratch, 'linked')
    await mkdir(join(dir, 'state'), { recursive: true })
    await writeFile(join(dir, 'state', 'page.md'), '# State')
    await symlink(join(dir, 'state'), join(dir, '.sovrium'))
    const env = { SOVRIUM_PROJECT_DIR: dir, SOVRIUM_DATA_DIR: join(dir, 'elsewhere') }
    expect(await landProjectFiles(dir, ['state/page.md', 'STATE/page.md'], env)).toEqual([
      undefined,
      undefined,
    ])
  })

  test('are the database and the key alone where the data directory holds the project', async () => {
    const dir = join(dirs.scratch, 'mounted')
    await mkdir(dir)
    for (const name of ['about.md', 'encryption-key', 'database.db']) {
      await writeFile(join(dir, name), '# Mounted')
    }
    const paths = ['about.md', 'encryption-key', 'database.db']
    const env = { SOVRIUM_PROJECT_DIR: dir, SOVRIUM_DATA_DIR: '.' }
    expect(await landProjectFiles(dir, paths, env)).toEqual([
      join(dir, 'about.md'),
      undefined,
      undefined,
    ])
    const above = { SOVRIUM_PROJECT_DIR: dir, SOVRIUM_DATA_DIR: dirs.scratch }
    expect(await landProjectFiles(dir, ['about.md'], above)).toEqual([join(dir, 'about.md')])
  })
})
