/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readServedApps, rootNamesOf } from './mcp-apps-list'
import { listedSharedFolders } from './mcp-config-shared-folders'
import { buildConfigWriteOperations } from './mcp-config-write'

/**
 * The config MCP tools read a project's root config where it really lands, as
 * the engine's own loader does: one that leads out of the project folder is
 * neither listed, measured nor named.
 */

const dirs = { parent: '', project: '', elsewhere: '' }

beforeEach(async () => {
  dirs.parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-root-landing-')))
  dirs.project = join(dirs.parent, 'project')
  dirs.elsewhere = join(dirs.parent, 'elsewhere')
  await mkdir(dirs.project, { recursive: true })
  await mkdir(dirs.elsewhere, { recursive: true })
  await writeFile(
    join(dirs.elsewhere, 'app.yaml'),
    'name: elsewhere-app\ndisplayName: Elsewhere\nsharedFolders:\n  - ../somewhere\n'
  )
})

afterEach(async () => {
  await rm(dirs.parent, { recursive: true, force: true })
})

const operations = () =>
  buildConfigWriteOperations({
    appName: 'project',
    projectDir: dirs.project,
    configPath: join(dirs.project, 'app.yaml'),
    env: { SOVRIUM_PROJECT_DIR: dirs.project },
  })

describe('config files of a project', () => {
  test('lists nothing for a root config that lands outside the project', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(await operations().listFiles()).toEqual([])
  })

  test('still lists a root config of the project whose graph does not load', async () => {
    await writeFile(join(dirs.project, 'app.yaml'), 'name: project\npages:\n  $ref: ./none.yaml\n')
    const files = await operations().listFiles()
    expect(files.map((file) => file.path)).toEqual(['app.yaml'])
    expect(files[0]?.bytes).toBeGreaterThan(0)
  })

  test('reads no shared folder list from a root config that lands outside the project', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(
      await listedSharedFolders(join(dirs.project, 'app.yaml'), {
        SOVRIUM_PROJECT_DIR: dirs.project,
      })
    ).toEqual([])
  })
})

/** The name the list of apps serves for the project, from a list naming it alone. */
const servedNameOf = async (): Promise<string | undefined> => {
  const listPath = join(dirs.parent, 'apps.json')
  await writeFile(
    listPath,
    JSON.stringify({ version: 1, apps: [{ id: 'one', folder: dirs.project, name: 'Last seen' }] })
  )
  const served = await readServedApps(listPath)
  return served.kind === 'listed' ? served.apps[0]?.listed.name : undefined
}

describe('the list of apps', () => {
  test('names an app from its own root config', async () => {
    await writeFile(join(dirs.project, 'app.yaml'), 'name: project\ndisplayName: Project\n')
    expect(await servedNameOf()).toBe('Project')
  })

  test('keeps the last seen name when the root config lands outside the folder', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(await servedNameOf()).toBe('Last seen')
  })
})

/** The names the project's root `file` declares, judged inside the project. */
const namesOf = (file: string) => rootNamesOf(join(dirs.project, file), dirs.project)

describe('the names a root config declares', () => {
  test('reads the name from the root alone when a file it references is missing', async () => {
    await writeFile(join(dirs.project, 'app.yaml'), 'name: project\npages:\n  $ref: ./none.yaml\n')
    expect(await namesOf('app.yaml')).toEqual({ name: 'project' })
  })

  test('reads no name from a root config that lands outside the project', async () => {
    await symlink(join(dirs.elsewhere, 'app.yaml'), join(dirs.project, 'app.yaml'))
    expect(await namesOf('app.yaml')).toEqual({})
  })

  test('reads no name from a root reached through a folder linked out of the project', async () => {
    await symlink(dirs.elsewhere, join(dirs.project, 'sub'))
    expect(await namesOf(join('sub', 'app.yaml'))).toEqual({})
  })

  test('never runs a TypeScript root to learn its name', async () => {
    await writeFile(join(dirs.project, 'app.ts'), "export default { name: 'project' }\n")
    expect(await namesOf('app.ts')).toEqual({})
  })

  test('reads no name from a root that does not parse or holds no name', async () => {
    await writeFile(join(dirs.project, 'app.yaml'), 'name: [unclosed\n')
    expect(await namesOf('app.yaml')).toEqual({})
    await writeFile(join(dirs.project, 'app.json'), '{"name": ""}')
    expect(await namesOf('app.json')).toEqual({})
  })
})
