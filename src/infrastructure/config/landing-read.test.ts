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
import { loadSchemaGraphFromFile } from './file-loader'
import { readLanding, rootConfigLanding } from './landing-read'

/** What a promise answered: `'resolved'`, or its error as text. */
const refusalOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'resolved',
    (cause: unknown) => String(cause)
  )

const APP = 'name: landing-app\n'

describe('the root config is judged where it really lands', () => {
  // `parent` holds the project and a sibling folder that is not part of it.
  const dirs = { parent: '', project: '', elsewhere: '' }

  beforeEach(async () => {
    dirs.parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-root-landing-')))
    dirs.project = join(dirs.parent, 'project')
    dirs.elsewhere = join(dirs.parent, 'elsewhere')
    await mkdir(join(dirs.project, 'config'), { recursive: true })
    await mkdir(dirs.elsewhere, { recursive: true })
    await writeFile(join(dirs.project, 'config', 'app.yaml'), APP)
    await writeFile(join(dirs.elsewhere, 'app.yaml'), APP)
  })

  afterEach(async () => {
    await rm(dirs.parent, { recursive: true, force: true })
  })

  const env = (root: string = dirs.project) => ({ SOVRIUM_PROJECT_DIR: root })

  test('reads a config of the project', async () => {
    const path = join(dirs.project, 'config', 'app.yaml')
    expect(await rootConfigLanding(path, env())).toBe(path)
  })

  test('reads a config through a link that stays inside the project', async () => {
    await symlink(join(dirs.project, 'config', 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(await rootConfigLanding(join(dirs.project, 'app.yaml'), env())).toBe(
      join(dirs.project, 'config', 'app.yaml')
    )
  })

  test('refuses a config named inside the project that lands outside it', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    const message = await refusalOf(rootConfigLanding(join(dirs.project, 'app.yaml'), env()))
    expect(message).toContain('Config file resolves outside the project directory')
    expect(message).toContain(join(dirs.project, 'app.yaml'))
  })

  test('refuses a config under a linked folder of the project that lands outside it', async () => {
    await symlink(dirs.elsewhere, join(dirs.project, 'linked'))
    expect(
      await refusalOf(rootConfigLanding(join(dirs.project, 'linked', 'app.yaml'), env()))
    ).toContain('Config file resolves outside the project directory')
  })

  test('refuses it when the project is named through a link too', async () => {
    const linkedRoot = join(dirs.parent, 'linked-project')
    await symlink(dirs.project, linkedRoot)
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(
      await refusalOf(rootConfigLanding(join(dirs.project, 'app.yaml'), env(linkedRoot)))
    ).toContain('Config file resolves outside the project directory')
    expect(
      await refusalOf(rootConfigLanding(join(linkedRoot, 'app.yaml'), env(linkedRoot)))
    ).toContain('Config file resolves outside the project directory')
  })

  test('reads a config named outside the project as before', async () => {
    const path = join(dirs.elsewhere, 'app.yaml')
    expect(await rootConfigLanding(path, env())).toBe(path)
  })

  test('reads any config when no project folder is declared', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(await rootConfigLanding(join(dirs.project, 'app.yaml'), {})).toBe(
      join(dirs.elsewhere, 'app.yaml')
    )
  })

  test('refuses before reading when the loader is handed such a config', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(
      await refusalOf(loadSchemaGraphFromFile(join(dirs.project, 'app.yaml'), { env: env() }))
    ).toContain('Config file resolves outside the project directory')
  })

  test('loads a config of the project through the loader', async () => {
    const loaded = await loadSchemaGraphFromFile(join(dirs.project, 'config', 'app.yaml'), {
      env: env(),
    })
    expect(loaded.config).toEqual({ name: 'landing-app' })
  })
})

describe('readLanding', () => {
  const dirs = { parent: '' }

  beforeEach(async () => {
    dirs.parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-landing-read-')))
  })

  afterEach(async () => {
    await rm(dirs.parent, { recursive: true, force: true })
  })

  test('reads a file, and answers undefined for nothing there', async () => {
    await writeFile(join(dirs.parent, 'a.yaml'), 'a: 1\n')
    expect(await readLanding(join(dirs.parent, 'a.yaml'), 'a.yaml')).toBe('a: 1\n')
    expect(await readLanding(join(dirs.parent, 'none.yaml'), 'none.yaml')).toBeUndefined()
  })

  test('does not follow a link in the last step', async () => {
    await writeFile(join(dirs.parent, 'a.yaml'), 'a: 1\n')
    await symlink(join(dirs.parent, 'a.yaml'), join(dirs.parent, 'b.yaml'))
    expect(await readLanding(join(dirs.parent, 'b.yaml'), 'b.yaml')).toBeUndefined()
  })

  test('names a folder as written', async () => {
    await mkdir(join(dirs.parent, 'folder.yaml'))
    expect(await refusalOf(readLanding(join(dirs.parent, 'folder.yaml'), './folder.yaml'))).toBe(
      'Error: ./folder.yaml is a folder, not a file'
    )
  })
})
