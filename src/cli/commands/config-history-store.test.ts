/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { placeIncoming, sweepIncoming } from './config-history-copy'
import { currentFlags, differingFiles, readKeptVersions } from './config-history-store'
import { snapshotConfigGraph, versionHoldingAll, writeVersion } from './config-snapshot-history'
import { historyRestore } from './history-restore'
import {
  DestinationRefused,
  belongsToAnotherAccount,
  checkDestination,
  replaceFile,
  requireReplaceable,
  sweepRestoreLeftovers,
  writeSequentially,
} from './history-restore-write'

const saved = {
  dataDir: process.env['SOVRIUM_DATA_DIR'],
  limit: process.env['SOVRIUM_CONFIG_HISTORY_LIMIT'],
}

const restoreEnv = (name: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

/** A fresh data directory and project directory, the history read from the first. */
const workspace = { base: '', data: '', project: '' }

beforeEach(async () => {
  workspace.base = await mkdtemp(join(tmpdir(), 'sovrium-history-store-'))
  workspace.data = join(workspace.base, 'data')
  workspace.project = join(workspace.base, 'project')
  await mkdir(workspace.project, { recursive: true })
  process.env['SOVRIUM_DATA_DIR'] = workspace.data
  delete process.env['SOVRIUM_CONFIG_HISTORY_LIMIT']
})

afterEach(async () => {
  restoreEnv('SOVRIUM_DATA_DIR', saved.dataDir)
  restoreEnv('SOVRIUM_CONFIG_HISTORY_LIMIT', saved.limit)
  await rm(workspace.base, { recursive: true, force: true })
})

const historyEntries = async (): Promise<readonly string[]> =>
  (await readdir(join(workspace.data, 'history')).catch(() => [])).toSorted()

/** Seed `count` versions an older binary wrote, each with a record beside it. */
const seedVersions = async (count: number): Promise<void> => {
  await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const name = `2020-01-01T00-00-${String(index).padStart(2, '0')}-000Z-${String(index).padStart(12, '0')}`
      await mkdir(join(workspace.data, 'history', name), { recursive: true })
      await writeFile(join(workspace.data, 'history', name, 'app.yaml'), `name: s${index}\n`)
      await writeFile(join(workspace.data, 'history', `${name}.json`), '{}')
    })
  )
}

/** Write the project's root config and answer its path. */
const projectRoot = async (text: string): Promise<string> => {
  const root = join(workspace.project, 'app.yaml')
  await writeFile(root, text)
  return root
}

describe('snapshotConfigGraph', () => {
  test('prunes 25 versions and their records to the twenty newest', async () => {
    await seedVersions(25)
    const root = await projectRoot('name: now\n')
    const name = await snapshotConfigGraph(root, [root], { source: 'boot' })
    const entries = await historyEntries()
    expect(entries.filter((entry) => !entry.endsWith('.json'))).toHaveLength(20)
    expect(entries.filter((entry) => entry.endsWith('.json'))).toHaveLength(20)
    expect(entries).not.toContain('2020-01-01T00-00-05-000Z-000000000005')
    expect(entries).not.toContain('2020-01-01T00-00-05-000Z-000000000005.json')
    expect(entries).toContain('2020-01-01T00-00-06-000Z-000000000006')
    expect(entries).toContain(name ?? 'missing')
  })

  test('records nothing and removes nothing at a limit of 0', async () => {
    await seedVersions(3)
    process.env['SOVRIUM_CONFIG_HISTORY_LIMIT'] = '0'
    const root = await projectRoot('name: now\n')
    expect(await snapshotConfigGraph(root, [root], { source: 'boot' })).toBe(undefined)
    expect(await historyEntries()).toHaveLength(6)
  })

  test('writes the record and keeps the version private', async () => {
    const root = await projectRoot('name: now\n')
    const name = await snapshotConfigGraph(root, [root], {
      source: 'reload',
      message: 'one\ntwo',
    })
    const [version] = await readKeptVersions()
    expect(version?.name).toBe(name)
    expect(version?.source).toBe('reload')
    expect(version?.message).toBe('one two')
    expect(version?.root).toBe('app.yaml')
    expect(((await stat(version?.directory ?? '')).mode & 0o077) === 0).toBe(true)
  })

  test('does not record a graph larger than 5 MiB', async () => {
    const root = await projectRoot(`name: big\n# ${'x'.repeat(5 * 1024 * 1024)}\n`)
    expect(await snapshotConfigGraph(root, [root], { source: 'boot' })).toBe(undefined)
    expect(existsSync(join(workspace.data, 'history'))).toBe(false)
  })
})

describe('readKeptVersions', () => {
  test('lists newest first, an unrecorded version with source unknown', async () => {
    await seedVersions(2)
    await rm(join(workspace.data, 'history', '2020-01-01T00-00-01-000Z-000000000001.json'))
    const versions = await readKeptVersions()
    expect(versions.map((version) => version.hash)).toEqual(['000000000001', '000000000000'])
    expect(versions[0]?.source).toBe('unknown')
    expect(versions[0]?.root).toBe('app.yaml')
  })

  test('reports a link a version holds, and never lists it as a file', async () => {
    await seedVersions(1)
    const dir = join(workspace.data, 'history', '2020-01-01T00-00-00-000Z-000000000000')
    await symlink('/etc/hosts', join(dir, 'pages.yaml'))
    const [version] = await readKeptVersions()
    expect(version?.links).toEqual(['pages.yaml'])
    expect(version?.files).toEqual(['app.yaml'])
  })

  test('reads a record left inside its version, and never lists it as a file', async () => {
    await seedVersions(1)
    const name = '2020-01-01T00-00-00-000Z-000000000000'
    const history = join(workspace.data, 'history')
    await rename(join(history, `${name}.json`), join(history, name, `${name}.json`))
    const [version] = await readKeptVersions()
    expect(version?.files).toEqual(['app.yaml'])
    expect(version?.root).toBe('app.yaml')
  })
})

const set = (text: string) => [{ inProject: 'app.yaml', bytes: new TextEncoder().encode(text) }]

describe('versionHoldingAll', () => {
  test('an older version holding every file byte for byte is found; one missing a file is not', async () => {
    await seedVersions(3)
    const oldest = '2020-01-01T00-00-00-000Z-000000000000'
    expect(await versionHoldingAll(set('name: s0\n'))).toBe(oldest)
    expect(
      await versionHoldingAll([
        ...set('name: s2\n'),
        { inProject: 'menu.yaml', bytes: new TextEncoder().encode('x') },
      ])
    ).toBeUndefined()
  })
})

describe('a version appears whole or not at all', () => {
  test('a copy that fails part way leaves no version and no .incoming- folder', async () => {
    const root = await projectRoot('name: now\n')
    const bytes = new TextEncoder().encode('x')
    // `a` is a file, so `a/b` cannot be written beneath it.
    await expect(
      writeVersion(
        root,
        [
          { inProject: 'a', bytes },
          { inProject: 'a/b', bytes },
        ],
        { source: 'boot' }
      )
    ).rejects.toThrow()
    expect(await historyEntries()).toEqual([])
  })

  test('a written version holds its files, its record sits beside it', async () => {
    const root = await projectRoot('name: now\n')
    const name = await writeVersion(
      root,
      [{ inProject: 'app.yaml', bytes: new TextEncoder().encode('a') }],
      {
        source: 'boot',
      }
    )
    expect(await historyEntries()).toEqual([name, `${name}.json`])
    expect(await readdir(join(workspace.data, 'history', name))).toEqual(['app.yaml'])
  })

  test('a version of the same name already there is kept untouched; only the incoming folder goes', async () => {
    const dir = join(workspace.data, 'history')
    const target = join(dir, '2026-11-01T09-00-00-000Z-aaaaaaaaaaaa')
    const incoming = join(dir, '.incoming-1-abc')
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'app.yaml'), 'first')
    await mkdir(incoming, { recursive: true })
    await writeFile(join(incoming, 'app.yaml'), 'second')
    expect(await placeIncoming(incoming, target)).toBe(false)
    expect(existsSync(incoming)).toBe(false)
    expect(await Bun.file(join(target, 'app.yaml')).text()).toBe('first')
  })

  test('an .incoming- folder older than an hour is removed; a younger one and notes/ are kept', async () => {
    const dir = join(workspace.data, 'history')
    await Promise.all(
      ['.incoming-1-old', '.incoming-2-young', 'notes'].map((name) =>
        mkdir(join(dir, name), { recursive: true })
      )
    )
    const now = Date.now()
    await utimes(
      join(dir, '.incoming-1-old'),
      new Date(now - 2 * 3_600_000),
      new Date(now - 2 * 3_600_000)
    )
    await utimes(
      join(dir, '.incoming-2-young'),
      new Date(now - 1_800_000),
      new Date(now - 1_800_000)
    )
    await sweepIncoming(dir, now)
    expect(await historyEntries()).toEqual(['.incoming-2-young', 'notes'])
    expect(await readKeptVersions()).toEqual([])
  })
})

describe('regular files only', () => {
  test('a FIFO in a version is neither a file nor a link, and never opened', async () => {
    await seedVersions(1)
    const dir = join(workspace.data, 'history', '2020-01-01T00-00-00-000Z-000000000000')
    expect(Bun.spawnSync(['mkfifo', join(dir, 'pipe.yaml')]).exitCode).toBe(0)
    const [version] = await readKeptVersions()
    expect(version?.files).toEqual(['app.yaml'])
    expect(version?.specials).toEqual(['pipe.yaml'])
    expect(version?.links).toEqual([])
  })
})

describe('currentFlags', () => {
  test('the newest equal version is current, an older equal one is not', async () => {
    await seedVersions(3)
    await writeFile(
      join(workspace.data, 'history', '2020-01-01T00-00-00-000Z-000000000000', 'app.yaml'),
      'name: s2\n'
    )
    await projectRoot('name: s2\n')
    const versions = await readKeptVersions()
    expect(await currentFlags(versions, workspace.project, ['app.yaml'])).toEqual([
      true,
      false,
      false,
    ])
    expect(await differingFiles(versions[1]!, workspace.project)).toEqual(['app.yaml'])
  })
})

describe('checkDestination', () => {
  test('absent or a plain file is ok; two hard links, a folder, a FIFO or a link on the way are not', async () => {
    await writeFile(join(workspace.project, 'plain.yaml'), 'a')
    await writeFile(join(workspace.project, 'linked.yaml'), 'b')
    await link(join(workspace.project, 'linked.yaml'), join(workspace.project, 'twin.yaml'))
    await mkdir(join(workspace.project, 'folder.yaml'))
    expect(Bun.spawnSync(['mkfifo', join(workspace.project, 'pipe.yaml')]).exitCode).toBe(0)
    await mkdir(join(workspace.base, 'elsewhere'))
    await symlink(join(workspace.base, 'elsewhere'), join(workspace.project, 'config'))
    const verdict = (file: string) => checkDestination(workspace.project, file)
    expect(await verdict('absent.yaml')).toEqual({ kind: 'ok' })
    expect(await verdict('plain.yaml')).toEqual({ kind: 'ok' })
    expect(await verdict('linked.yaml')).toEqual({ kind: 'not-plain' })
    expect(await verdict('folder.yaml')).toEqual({ kind: 'not-plain' })
    expect(await verdict('pipe.yaml')).toEqual({ kind: 'not-plain' })
    expect(await verdict('config/pages.yaml')).toEqual({ kind: 'link', path: 'config' })
  })
})

describe('replaceFile', () => {
  test("keeps the replaced file's mode, and creates a new one at 0644 under the umask", async () => {
    const owner = join(workspace.project, 'owner.yaml')
    const group = join(workspace.project, 'group.yaml')
    await writeFile(owner, 'a', { mode: 0o600 })
    await writeFile(group, 'a')
    await chmod(group, 0o640)
    await replaceFile(owner, new TextEncoder().encode('b'))
    await replaceFile(group, new TextEncoder().encode('b'))
    const fresh = join(workspace.project, 'fresh.yaml')
    const previous = process.umask(0o022)
    try {
      await replaceFile(fresh, new TextEncoder().encode('c'))
    } finally {
      process.umask(previous)
    }
    expect((await stat(owner)).mode & 0o777).toBe(0o600)
    expect((await stat(group)).mode & 0o777).toBe(0o640)
    expect((await stat(fresh)).mode & 0o777).toBe(0o644)
    expect(await Bun.file(owner).text()).toBe('b')
  })

  test('a file another account owns is refused', async () => {
    await writeFile(join(workspace.project, 'theirs.yaml'), 'a')
    const me = process.getuid?.() ?? 0
    expect(await checkDestination(workspace.project, 'theirs.yaml', me)).toEqual({ kind: 'ok' })
    expect(await checkDestination(workspace.project, 'theirs.yaml', me + 1)).toEqual({
      kind: 'foreign',
    })
    expect(await belongsToAnotherAccount(join(workspace.project, 'theirs.yaml'), me + 1)).toBe(true)
    expect(await belongsToAnotherAccount(join(workspace.project, 'absent.yaml'), me + 1)).toBe(
      false
    )
  })
})

describe('leftovers and bind mounts', () => {
  test("a dead process's temporary file is removed; a live one's and other names are kept", async () => {
    const dest = join(workspace.project, 'app.yaml')
    await Promise.all(
      ['app.yaml.4242.1731.restore', 'app.yaml.4343.1731.restore', 'app.yaml.bak'].map((name) =>
        writeFile(join(workspace.project, name), 'x')
      )
    )
    await sweepRestoreLeftovers(dest, (pid) => pid === 4343)
    expect((await readdir(workspace.project)).toSorted()).toEqual([
      'app.yaml.4343.1731.restore',
      'app.yaml.bak',
    ])
  })

  test('a matching folder or FIFO is kept; a matching link is removed, its target kept', async () => {
    const dest = join(workspace.project, 'pages.yaml')
    const outside = join(workspace.base, 'outside.yaml')
    await writeFile(outside, 'keep me')
    await mkdir(join(workspace.project, 'pages.yaml.1.1.restore'))
    expect(
      Bun.spawnSync(['mkfifo', join(workspace.project, 'pages.yaml.2.2.restore')]).exitCode
    ).toBe(0)
    await symlink(outside, join(workspace.project, 'pages.yaml.3.3.restore'))
    await sweepRestoreLeftovers(dest, () => false)
    expect((await readdir(workspace.project)).toSorted()).toEqual([
      'pages.yaml.1.1.restore',
      'pages.yaml.2.2.restore',
    ])
    expect(await Bun.file(outside).text()).toBe('keep me')
  })

  test.each(['EXDEV', 'EBUSY'])(
    'a rename refused with %s writes the file in place, keeping its mode',
    async (code) => {
      const dest = join(workspace.project, 'mounted.yaml')
      await writeFile(dest, 'old', { mode: 0o640 })
      await chmod(dest, 0o640)
      await replaceFile(dest, new TextEncoder().encode('new'), {
        rename: async () => {
          throw Object.assign(new Error(code), { code })
        },
      })
      expect(await Bun.file(dest).text()).toBe('new')
      expect((await stat(dest)).mode & 0o777).toBe(0o640)
      expect(await readdir(workspace.project)).toEqual(['mounted.yaml'])
    }
  )

  test('an in-place write re-checks the destination: one that became a link is refused, nothing written', async () => {
    const dest = join(workspace.project, 'config.yaml')
    const outside = join(workspace.base, 'outside.yaml')
    await writeFile(dest, 'old')
    await writeFile(outside, 'outside')
    await expect(
      replaceFile(dest, new TextEncoder().encode('new'), {
        root: workspace.project,
        beforeInPlace: () => requireReplaceable(workspace.project, 'config.yaml'),
        rename: async () => {
          await rm(dest)
          await symlink(outside, dest)
          throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' })
        },
      })
    ).rejects.toBeInstanceOf(DestinationRefused)
    expect(await Bun.file(outside).text()).toBe('outside')
  })

  test('missing folders are created inside the project one at a time', async () => {
    const dest = join(workspace.project, 'config', 'tables', 'new.yaml')
    await replaceFile(dest, new TextEncoder().encode('x'), { root: workspace.project })
    expect(await Bun.file(dest).text()).toBe('x')
  })

  test('any other rename failure is a part-way stop', async () => {
    const source = join(workspace.base, 'source')
    await mkdir(source)
    await writeFile(join(source, 'a.yaml'), 'a')
    const outcome = await writeSequentially(source, workspace.project, ['a.yaml'], async () => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    })
    expect(outcome.failure).toBe('EACCES')
    expect(outcome.notWritten).toEqual(['a.yaml'])
  })
})

describe('writeSequentially', () => {
  test('a failing second rename leaves the first written and the rest not, in path order', async () => {
    const source = join(workspace.base, 'source')
    await mkdir(source)
    await Promise.all(['a.yaml', 'b.yaml', 'c.yaml'].map((f) => writeFile(join(source, f), f)))
    const calls = { count: 0 }
    const outcome = await writeSequentially(
      source,
      workspace.project,
      ['c.yaml', 'a.yaml', 'b.yaml'],
      async (from, to) => {
        calls.count += 1
        if (calls.count === 2) throw new Error('disk full')
        await rename(from, to)
      }
    )
    expect(outcome).toEqual({
      written: ['a.yaml'],
      notWritten: ['b.yaml', 'c.yaml'],
      failure: 'disk full',
    })
    expect(existsSync(join(workspace.project, 'a.yaml'))).toBe(true)
    expect(existsSync(join(workspace.project, 'b.yaml'))).toBe(false)
    expect((await readdir(workspace.project)).toSorted()).toEqual(['a.yaml'])
  })
})

describe('historyRestore', () => {
  test('refuses a version holding a link, writing no file and no before-restore entry', async () => {
    await seedVersions(1)
    const dir = join(workspace.data, 'history', '2020-01-01T00-00-00-000Z-000000000000')
    await symlink('/etc/hosts', join(dir, 'pages.yaml'))
    const root = await projectRoot('name: edited by hand\n')
    const exit = await Effect.runPromiseExit(historyRestore('1', root, false))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(JSON.stringify(exit)).toContain('holds a link (pages.yaml)')
    expect(await Bun.file(root).text()).toBe('name: edited by hand\n')
    expect(await historyEntries()).toHaveLength(2)
  })

  test('writes the files of a version that still holds its record, the record left out', async () => {
    await seedVersions(1)
    const name = '2020-01-01T00-00-00-000Z-000000000000'
    const history = join(workspace.data, 'history')
    await rename(join(history, `${name}.json`), join(history, name, `${name}.json`))
    const root = await projectRoot('name: edited by hand\n')
    await Effect.runPromise(historyRestore('1', root, false))
    expect(await Bun.file(root).text()).toBe('name: s0\n')
    expect(existsSync(join(workspace.project, `${name}.json`))).toBe(false)
  })
})
