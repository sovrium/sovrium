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
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import {
  isTargetRefusal,
  openedTarget,
  refAdmission,
  refuseSymlink,
} from './mcp-config-write-guards'

const located = (projectDir: string, relativePath: string) => ({
  projectDir,
  absolutePath: join(projectDir, relativePath),
  relativePath,
})

describe('refuseSymlink', () => {
  let root = ''
  let outside = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sovrium-guard-root-'))
    outside = await mkdtemp(join(tmpdir(), 'sovrium-guard-outside-'))
    await mkdir(join(root, 'config'))
    await writeFile(join(root, 'config', 'tables.yaml'), 'tables: []\n')
    await writeFile(join(outside, 'bookings.yaml'), 'tables: []\n')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  test('admits an ordinary file, and a new file in a folder not created yet', async () => {
    expect(await refuseSymlink(located(root, 'config/tables.yaml'))).toBeUndefined()
    expect(await refuseSymlink(located(root, 'config/new/pages.yaml'))).toBeUndefined()
  })

  test('refuses a file that is itself a symlink', async () => {
    await symlink(join(root, 'config', 'tables.yaml'), join(root, 'config', 'linked.yaml'))
    expect((await refuseSymlink(located(root, 'config/linked.yaml')))?.refused).toMatch(/symlink/)
  })

  test('refuses a file reached through a linked folder that leads out of the project', async () => {
    await symlink(outside, join(root, 'config', 'shared'))
    const refusal = await refuseSymlink(located(root, 'config/shared/bookings.yaml'))
    expect(refusal?.refused).toMatch(/symlink.*outside/)
  })

  test('admits a linked folder that stays inside the project', async () => {
    await mkdir(join(root, 'partials'))
    await symlink(join(root, 'partials'), join(root, 'config', 'parts'))
    expect(await refuseSymlink(located(root, 'config/parts/rows.yaml'))).toBeUndefined()
  })
})

describe('openedTarget', () => {
  let root = ''
  const env = () => ({ SOVRIUM_DATA_DIR: join(root, '.sovrium') })
  const answerFor = async (path: string) => {
    const opened = await openedTarget(located(root, path), env())
    return isTargetRefusal(opened) ? opened.refused : opened.relativePath
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sovrium-guard-opened-'))
    await mkdir(join(root, 'config'))
    await writeFile(join(root, 'config', 'tables.yaml'), 'tables: []\n')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('answers the file the path opens, at its real path', async () => {
    await symlink(join(root, 'config'), join(root, 'desk'))
    const opened = await openedTarget(located(root, 'desk/tables.yaml'), env())
    expect(isTargetRefusal(opened) ? opened.refused : opened.absolutePath).toBe(
      join(await realpath(root), 'config', 'tables.yaml')
    )
    expect(await answerFor('desk/new.yaml')).toBe('config/new.yaml')
  })

  test('refuses a protected location behind a folder link, created yet or not', async () => {
    await symlink(join(root, '.claude'), join(root, 'desk'))
    await symlink(join(root, '.sovrium'), join(root, 'config', 'data'))
    expect(await answerFor('desk/settings.json')).toContain('inside .claude')
    expect(await answerFor('config/data/status.json')).toContain('inside .sovrium')
    await mkdir(join(root, '.claude'))
    expect(await answerFor('desk/settings.json')).toContain('inside .claude')
  })

  test('protects a protected folder that is itself a link where it leads', async () => {
    await mkdir(join(root, 'assistant'))
    await symlink(join(root, 'assistant'), join(root, '.claude'))
    expect(await answerFor('assistant/settings.json')).toContain('inside .claude')
  })

  test('refuses another letter case of a protected name', async () => {
    for (const path of ['.Claude/a.json', '.GIT/a.json', '.Sovrium/a.json', 'config/.ENV.yaml']) {
      expect(await answerFor(path)).toMatch(/never writes/)
    }
  })

  test('refuses a name starting with a dot, at any depth, naming it', async () => {
    for (const [path, location] of [
      ['.mcp.json', '.mcp.json'],
      ['.well-known/security.yaml', '.well-known'],
      ['config/.vscode/tasks.json', '.vscode'],
      ['config/kits/.claude/settings.json', '.claude'],
      ['config/kits/.git/config.yaml', '.git'],
      ['config/.draft.yaml', '.draft.yaml'],
    ] as const) {
      expect(await answerFor(path)).toContain(`${path} is inside ${location},`)
    }
    expect(await answerFor('config/v1.2/tables.yaml')).toBe('config/v1.2/tables.yaml')
  })

  test('refuses a hidden name whichever way a link goes', async () => {
    await mkdir(join(root, 'config', '.agents'))
    await symlink(join(root, 'config', '.agents'), join(root, 'config', 'agents'))
    await symlink(join(root, 'config'), join(root, 'config', '.linked'))
    expect(await answerFor('config/agents/a.yaml')).toContain('is inside .agents,')
    expect(await answerFor('config/.linked/tables.yaml')).toContain('is inside .linked,')
  })

  test('judges only what is below the project folder', async () => {
    const project = join(root, '.claude', 'worktrees', 'studio')
    await mkdir(project, { recursive: true })
    const opened = await openedTarget(located(project, 'app.yaml'), {})
    expect(isTargetRefusal(opened) ? opened.refused : opened.relativePath).toBe('app.yaml')
    const hidden = await openedTarget(located(project, '.mcp.json'), {})
    expect(isTargetRefusal(hidden)).toBe(true)
  })

  test('asks of the file opened that it is a config file inside the project', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'sovrium-guard-opened-outside-'))
    try {
      await writeFile(join(outside, 'rows.yaml'), 'rows: []\n')
      await writeFile(join(root, 'config', 'seed.ts'), 'export {}\n')
      await symlink(join(outside, 'rows.yaml'), join(root, 'config', 'rows.yaml'))
      await symlink(join(root, 'config', 'seed.ts'), join(root, 'config', 'seed.yaml'))
      expect(await answerFor('config/rows.yaml')).toContain('outside the project')
      expect(await answerFor('config/seed.yaml')).toContain('is not a config file')
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  test('protects .sovrium beside the data directory the environment names', async () => {
    for (const [path, location] of [
      ['.sovrium/history/app.yaml', '.sovrium'],
      ['data/status.json', 'data'],
    ] as const) {
      const opened = await openedTarget(located(root, path), {
        SOVRIUM_DATA_DIR: join(root, 'data'),
      })
      expect(isTargetRefusal(opened) ? opened.refused : 'opened').toContain(`inside ${location},`)
    }
  })

  test('keeps a config writable when the data directory holds the project', async () => {
    const opened = await openedTarget(located(root, 'config/tables.yaml'), {
      SOVRIUM_DATA_DIR: root,
    })
    expect(isTargetRefusal(opened)).toBe(false)
  })
})

describe('refAdmission', () => {
  let root = ''

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-guard-ref-')))
    await mkdir(join(root, 'config'))
    await symlink(join(root, '.claude'), join(root, 'config', 'desk'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const answerFor = async (path: string) =>
    refAdmission(root, { SOVRIUM_DATA_DIR: join(root, 'data') })(
      join(root, path),
      await landingPathOf(join(root, path))
    ).then(
      () => 'admitted',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

  test('admits an ordinary file, there or not, and one of a folder beside the project', async () => {
    expect(await answerFor('config/tables.yaml')).toBe('admitted')
    expect(await answerFor('../brand-kit/design.yaml')).toBe('admitted')
  })

  test('refuses a protected location, naming it, whether or not the file exists', async () => {
    expect(await answerFor('.env.yaml')).toContain('is inside .env.yaml,')
    expect(await answerFor('config/desk/settings.json')).toContain('is inside .claude,')
    expect(await answerFor('data/history/a/app.yaml')).toContain('is inside data,')
  })

  test('refuses a protected name that is itself a link to an ordinary file', async () => {
    await writeFile(join(root, 'config', 'plain.yaml'), 'a: 1\n')
    await symlink(join(root, 'config', 'plain.yaml'), join(root, '.env.yaml'))
    expect(await answerFor('.env.yaml')).toContain('is inside .env.yaml,')
  })

  test('refuses a hidden name of the project spelled from another path to it', async () => {
    const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-guard-spelled-'))
    try {
      await symlink(root, join(elsewhere, 'studio'))
      await symlink(join(root, 'config'), join(root, '.linked'))
      const spelled = join(elsewhere, 'studio', '.linked', 'tables.yaml')
      const refused = refAdmission(root, {})(spelled, await landingPathOf(spelled))
      expect(await refused.catch(String)).toContain('is inside .linked,')
    } finally {
      await rm(elsewhere, { recursive: true, force: true })
    }
  })

  /** The answer for `path` of the shared folder `shared`. */
  const sharedAnswer = async (shared: string, path: string) => {
    const file = join(shared, path)
    return refAdmission(root, { SOVRIUM_DATA_DIR: join(root, 'data') })(
      file,
      await landingPathOf(file),
      shared
    ).then(
      () => 'admitted',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
  }

  describe('of a file in a shared folder', () => {
    test('admits an ordinary file and refuses a hidden name at any depth', async () => {
      const shared = join(root, '..', 'brand-kit')
      expect(await sharedAnswer(shared, 'design.yaml')).toBe('admitted')
      expect(await sharedAnswer(shared, 'themes/spring/design.yaml')).toBe('admitted')
      expect(await sharedAnswer(shared, '.git/config.yaml')).toContain('is inside .git,')
      expect(await sharedAnswer(shared, 'kits/a/.claude/settings.json')).toContain(
        'inside .claude,'
      )
      expect(await sharedAnswer(shared, 'kits/a/.sovrium/status.json')).toContain(
        'inside .sovrium,'
      )
      expect(await sharedAnswer(shared, 'texts/.drafts/about.yaml')).toContain('inside .drafts,')
    })

    test('protects a protected folder of it that is a link where it leads', async () => {
      const shared = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-guard-shared-')))
      try {
        await mkdir(join(shared, 'assistant'))
        await symlink(join(shared, 'assistant'), join(shared, '.claude'))
        expect(await sharedAnswer(shared, 'assistant/settings.json')).toContain('inside .claude,')
      } finally {
        await rm(shared, { recursive: true, force: true })
      }
    })

    test('refuses a nested protected folder that is itself a link, as it is spelled', async () => {
      const shared = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-guard-shared-')))
      try {
        await mkdir(join(shared, 'kits', 'assistant'), { recursive: true })
        await symlink(join(shared, 'kits', 'assistant'), join(shared, 'kits', '.claude'))
        expect(await sharedAnswer(shared, 'kits/.claude/notes.yaml')).toContain('inside .claude,')
        expect(await sharedAnswer(shared, 'kits/other/notes.yaml')).toBe('admitted')
      } finally {
        await rm(shared, { recursive: true, force: true })
      }
    })

    test('judges only what is below it, whatever folder a person listed it from', async () => {
      const shared = join(root, '..', '.claude', 'worktrees', 'brand-kit')
      expect(await sharedAnswer(shared, 'design.yaml')).toBe('admitted')
      expect(await sharedAnswer(shared, '.claude/settings.json')).toContain('inside .claude,')
    })
  })
})
