/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { resolveRefsWithSources } from './ref-resolver'

/** What a resolution answered: `'resolved'`, or its error as text. */
const refusalOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'resolved',
    (cause: unknown) => String(cause)
  )

/** A refusal with the path it names masked, to compare two refusals' wording. */
const shape = (message: string, escaped: string): string => message.replace(escaped, '<path>')

/**
 * A `$ref` is judged by the real path it lands on, against the project root's
 * real path, with real folders and real links on disk.
 */
describe('ref-resolver: a reference is judged where it really lands', () => {
  // `parent` holds the project and a sibling folder that is not part of it.
  const dirs = { parent: '', project: '', elsewhere: '' }

  beforeEach(async () => {
    dirs.parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ref-landing-')))
    dirs.project = join(dirs.parent, 'project')
    dirs.elsewhere = join(dirs.parent, 'elsewhere')
    await mkdir(join(dirs.project, 'config'), { recursive: true })
    await mkdir(dirs.elsewhere, { recursive: true })
    await writeFile(join(dirs.project, 'config', 'auth.yaml'), 'strategies: []\n')
    await writeFile(join(dirs.elsewhere, 'other.yaml'), 'value: 1\n')
  })

  afterEach(async () => {
    await rm(dirs.parent, { recursive: true, force: true })
  })

  const resolveIn = (ref: string, root: string = dirs.project) =>
    resolveRefsWithSources({ part: { $ref: ref } }, dirs.project, {
      env: { SOVRIUM_PROJECT_DIR: root },
    })

  test('reads a file through a link that stays inside the project', async () => {
    await symlink(join(dirs.project, 'config', 'auth.yaml'), join(dirs.project, 'auth-link.yaml'))
    const { resolved, files } = await resolveIn('./auth-link.yaml')
    expect(resolved).toEqual({ part: { strategies: [] } })
    expect(files).toEqual([join(dirs.project, 'auth-link.yaml')])
  })

  test('asks its caller of each file, at any depth, before reading it', async () => {
    await writeFile(join(dirs.project, 'config', 'pages.yaml'), 'inner:\n  $ref: ./broken.yaml\n')
    await writeFile(join(dirs.project, 'config', 'broken.yaml'), 'a: [never closed\n')
    const asked: string[] = []
    const message = await refusalOf(
      resolveRefsWithSources({ part: { $ref: './config/pages.yaml' } }, dirs.project, {
        admitRef: async (_named, landing) => {
          asked.push(landing)
          if (landing.endsWith('broken.yaml')) throw new Error('not admitted')
        },
      })
    )
    expect(message).toContain('not admitted')
    expect(asked).toEqual([
      join(dirs.project, 'config', 'pages.yaml'),
      join(dirs.project, 'config', 'broken.yaml'),
    ])
  })

  test('tells its caller which shared folder holds a file, and none for one of the app', async () => {
    const asked: (readonly [string, string | undefined])[] = []
    await resolveRefsWithSources(
      { a: { $ref: './config/auth.yaml' }, b: { $ref: '../elsewhere/other.yaml' } },
      dirs.project,
      {
        env: { SOVRIUM_PROJECT_DIR: dirs.project },
        confinement: {
          appDir: dirs.project,
          folders: [{ entry: '../elsewhere', root: dirs.elsewhere, label: 'elsewhere' }],
        },
        admitRef: async (_named, landing, sharedRoot) => {
          asked.push([landing, sharedRoot])
        },
      }
    )
    expect(asked.toSorted()).toEqual([
      [join(dirs.elsewhere, 'other.yaml'), dirs.elsewhere],
      [join(dirs.project, 'config', 'auth.yaml'), undefined],
    ])
  })

  test('reads the config without a `$ref` its caller leaves out, its file unopened', async () => {
    await writeFile(join(dirs.project, 'config', 'draft.yaml'), 'a: [never closed\n')
    await writeFile(
      join(dirs.project, 'config', 'pages.yaml'),
      '- $ref: ./draft.yaml\n- title: Home\n  extra: { $ref: ./draft.yaml }\n'
    )
    const { resolved, files } = await resolveRefsWithSources(
      {
        name: 'studio',
        about: { $ref: './config/draft.yaml' },
        pages: { $ref: './config/pages.yaml' },
      },
      dirs.project,
      {
        admitRef: async (_named, landing) =>
          landing.endsWith('draft.yaml') ? 'left-out' : undefined,
      }
    )
    expect(resolved).toEqual({ name: 'studio', pages: [{ title: 'Home' }] })
    expect(files).toEqual([join(dirs.project, 'config', 'pages.yaml')])
  })

  test('refuses a file through a link that lands outside the project', async () => {
    await symlink(join(dirs.elsewhere, 'other.yaml'), join(dirs.project, 'other-link.yaml'))
    const message = await refusalOf(resolveIn('./other-link.yaml'))
    expect(message).toContain('$ref resolves outside the project directory')
    expect(message).toContain(join(dirs.project, 'other-link.yaml'))
  })

  test('words the refusal the same way as a plain parent-folder path', async () => {
    await symlink(join(dirs.elsewhere, 'other.yaml'), join(dirs.project, 'other-link.yaml'))
    const viaLink = await refusalOf(resolveIn('./other-link.yaml'))
    const viaParent = await refusalOf(resolveIn('../elsewhere/other.yaml'))
    expect(shape(viaLink, join(dirs.project, 'other-link.yaml'))).toBe(
      shape(viaParent, join(dirs.elsewhere, 'other.yaml'))
    )
  })

  test('refuses a chain of links whose last step leaves the project', async () => {
    await symlink(join(dirs.elsewhere, 'other.yaml'), join(dirs.project, 'second.yaml'))
    await symlink(join(dirs.project, 'second.yaml'), join(dirs.project, 'first.yaml'))
    expect(await refusalOf(resolveIn('./first.yaml'))).toContain(
      'resolves outside the project directory'
    )
  })

  test('reads through a chain of links that stays inside the project', async () => {
    await symlink(join(dirs.project, 'config', 'auth.yaml'), join(dirs.project, 'second.yaml'))
    await symlink(join(dirs.project, 'second.yaml'), join(dirs.project, 'first.yaml'))
    const { resolved } = await resolveIn('./first.yaml')
    expect(resolved).toEqual({ part: { strategies: [] } })
  })

  test('refuses a file under a linked folder that lands outside the project', async () => {
    await symlink(dirs.elsewhere, join(dirs.project, 'linked-folder'))
    expect(await refusalOf(resolveIn('./linked-folder/other.yaml'))).toContain(
      'resolves outside the project directory'
    )
  })

  test('reads a file under a linked folder that stays inside the project', async () => {
    await symlink(join(dirs.project, 'config'), join(dirs.project, 'linked-config'))
    const { resolved } = await resolveIn('./linked-config/auth.yaml')
    expect(resolved).toEqual({ part: { strategies: [] } })
  })

  test('reads a file of the project when the root is named through a link', async () => {
    const linkedRoot = join(dirs.parent, 'linked-project')
    await symlink(dirs.project, linkedRoot)
    const { resolved } = await resolveIn('./config/auth.yaml', linkedRoot)
    expect(resolved).toEqual({ part: { strategies: [] } })
  })

  test('still refuses a file outside the project when the root is named through a link', async () => {
    const linkedRoot = join(dirs.parent, 'linked-project')
    await symlink(dirs.project, linkedRoot)
    expect(await refusalOf(resolveIn('../elsewhere/other.yaml', linkedRoot))).toContain(
      'resolves outside the project directory'
    )
  })

  test('refuses a link that leads nowhere yet when it points outside the project', async () => {
    await symlink(join(dirs.elsewhere, 'not-yet.yaml'), join(dirs.project, 'pending.yaml'))
    expect(await refusalOf(resolveIn('./pending.yaml'))).toContain(
      'resolves outside the project directory'
    )
  })

  test('reports a link that leads nowhere inside the project as a missing file', async () => {
    await symlink(join(dirs.project, 'config', 'not-yet.yaml'), join(dirs.project, 'pending.yaml'))
    expect(await refusalOf(resolveIn('./pending.yaml'))).toContain(
      `Referenced file not found: ${join(dirs.project, 'pending.yaml')}`
    )
  })

  test('takes a relative link target from the folder the link really sits in', async () => {
    // `linked-sub` names `elsewhere/sub` from the project; inside it,
    // `pending.yaml` points at `../later.yaml`, which lands in `elsewhere`.
    await mkdir(join(dirs.elsewhere, 'sub'), { recursive: true })
    await symlink(join(dirs.elsewhere, 'sub'), join(dirs.project, 'linked-sub'))
    await symlink('../later.yaml', join(dirs.elsewhere, 'sub', 'pending.yaml'))
    expect(await refusalOf(resolveIn('./linked-sub/pending.yaml'))).toContain(
      'resolves outside the project directory'
    )
  })

  test('names a reference to a folder as written', async () => {
    await mkdir(join(dirs.project, 'folder.yaml'))
    expect(await refusalOf(resolveIn('./folder.yaml'))).toContain(
      `$ref ${join(dirs.project, 'folder.yaml')} is a folder, not a file`
    )
  })

  test('reads a link that lands outside when no project root is declared', async () => {
    await symlink(join(dirs.elsewhere, 'other.yaml'), join(dirs.project, 'other-link.yaml'))
    const { resolved } = await resolveRefsWithSources(
      { part: { $ref: './other-link.yaml' } },
      dirs.project,
      { env: {} }
    )
    expect(resolved).toEqual({ part: { value: 1 } })
  })
})
