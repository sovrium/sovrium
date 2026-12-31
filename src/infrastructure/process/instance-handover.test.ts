/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { handFileToUnit, readFileFromUnit, readJsonFromUnit } from './instance-handover'

/**
 * The workspace mode this process can reach: 2770, or 0770 where a sandbox
 * refuses any mode naming setgid with EPERM (systemd's `RestrictSUIDSGID=`, for
 * one).
 */
const reachableWorkspaceMode = async (): Promise<number> => {
  const probe = await mkdtemp(join(tmpdir(), 'sovrium-setgid-probe-'))
  try {
    await chmod(probe, 0o2770)
    return 0o2770
  } catch (cause) {
    if ((cause as { readonly code?: string }).code !== 'EPERM') throw cause
    return 0o770
  } finally {
    await rm(probe, { recursive: true, force: true })
  }
}

describe('handFileToUnit', () => {
  const state: { root: string; umask: number; mode: number } = { root: '', umask: 0, mode: 0 }

  beforeAll(async () => {
    state.mode = await reachableWorkspaceMode()
  })

  beforeEach(async () => {
    state.root = await mkdtemp(join(tmpdir(), 'sovrium-restore-'))
    // A restrictive umask must not decide the workspace's mode.
    state.umask = process.umask(0o077)
  })

  afterEach(async () => {
    process.umask(state.umask)
    await rm(state.root, { recursive: true, force: true })
  })

  test('creates restore/ group-writable and setgid where allowed, whatever the umask', async () => {
    const archivePath = join(state.root, 'restore', 'restore.tar.gz')
    await Effect.runPromise(handFileToUnit(archivePath, new Uint8Array([1, 2, 3])))
    expect((await stat(join(state.root, 'restore'))).mode & 0o7777).toBe(state.mode)
    expect((await stat(archivePath)).mode & 0o777).toBe(0o640)
    expect([...(await readFile(archivePath))]).toEqual([1, 2, 3])
  })

  test('repairs a workspace an earlier version left without group write', async () => {
    const workspace = join(state.root, 'restore')
    await mkdir(workspace, { mode: 0o755 })
    await Effect.runPromise(handFileToUnit(join(workspace, 'restore.tar.gz'), new Uint8Array()))
    expect((await stat(workspace)).mode & 0o7777).toBe(state.mode)
  })
})

describe('a hand-over directory the app can write to', () => {
  const state = { root: '' }

  beforeEach(async () => {
    state.root = await mkdtemp(join(tmpdir(), 'sovrium-handover-'))
  })

  afterEach(async () => {
    await rm(state.root, { recursive: true, force: true })
  })

  test('a link left in place of the request is replaced, never written through', async () => {
    const target = join(state.root, 'agent-owned.txt')
    await writeFile(target, 'untouched', { mode: 0o600 })
    await mkdir(join(state.root, 'seed'))
    const requestPath = join(state.root, 'seed', 'request.json')
    await symlink(target, requestPath)
    await Effect.runPromise(handFileToUnit(requestPath, new TextEncoder().encode('{}')))
    expect(await readFile(target, 'utf8')).toBe('untouched')
    expect((await stat(target)).mode & 0o777).toBe(0o600)
    expect(await readFile(requestPath, 'utf8')).toBe('{}')
  })

  test('a link left in place of the report is refused without reading its target', async () => {
    const target = join(state.root, 'secret.json')
    await writeFile(target, '{"error":"the agent key"}')
    const reportPath = join(state.root, 'report.json')
    await symlink(target, reportPath)
    const read = await Effect.runPromise(Effect.result(readJsonFromUnit(reportPath, 1024)))
    expect(read._tag).toBe('Failure')
    expect(JSON.stringify(read)).not.toContain('the agent key')
  })

  test('a missing file reads as none, an oversized one fails', async () => {
    expect(await Effect.runPromise(readFileFromUnit(join(state.root, 'absent')))).toBeUndefined()
    const big = join(state.root, 'big.json')
    await writeFile(big, 'x'.repeat(2048))
    const read = await Effect.runPromise(Effect.result(readFileFromUnit(big, 1024)))
    expect(read._tag).toBe('Failure')
  })

  test('a report that is not JSON fails without quoting it', async () => {
    const reportPath = join(state.root, 'report.json')
    await writeFile(reportPath, 'SOVRIUM_KEY=abc')
    const read = await Effect.runPromise(Effect.result(readJsonFromUnit(reportPath, 1024)))
    expect(read._tag).toBe('Failure')
    expect(JSON.stringify(read)).not.toContain('SOVRIUM_KEY')
  })
})
