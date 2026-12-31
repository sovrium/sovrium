/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  commitReload,
  reloadSpan,
  reportFailedReload,
  type WatchContext,
} from './watch-reload-outcome'
import type { ReloadFailure, ReloadSuccess } from './reload-server'

const KEYS = ['SOVRIUM_DATA_DIR', 'SOVRIUM_LOCK_DIR'] as const
const saved = new Map(KEYS.map((key) => [key, process.env[key]]))
const fixture = { dir: '' }

beforeEach(async () => {
  fixture.dir = await mkdtemp(join(tmpdir(), 'sovrium-commit-reload-'))
  for (const key of KEYS) process.env[key] = join(fixture.dir, key)
})

afterEach(async () => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await rm(fixture.dir, { recursive: true, force: true })
})

/** A watch of `root` serving `app`. */
const watching = (root: string, app: unknown): WatchContext =>
  ({
    configFile: root,
    options: {},
    state: { currentApp: app, watchedFiles: [root], lastSignature: '', lastAttemptSucceeded: true },
    graphWatcher: { sync: () => undefined, size: () => 1 },
    tag: 'watch',
    describeChangedFile: (path: string) => path,
  }) as unknown as WatchContext

/** When the reloads of these tests began: well before their record is published. */
const BEGAN = Date.parse('2026-01-01T09:00:00.123Z')

/** Commit a reload of `root`, whose server read `captured` (nothing captured when omitted). */
const commit = async (root: string, captured?: string): Promise<void> => {
  const app = { name: 'reloaded-app' }
  const anchor = { configHash: 'hash', configPath: root }
  const server = { port: 0, config: app }
  const ctx = watching(root, app)
  const outcome = {
    ok: true,
    server,
    files: [root],
    app,
    rawApp: app,
    anchor,
  } as unknown as ReloadSuccess
  await commitReload(ctx, outcome, {
    signature: 'signature',
    ...reloadSpan(BEGAN, BEGAN + 1),
    kind: 'hot',
    graphHash: 'read-by-the-reload',
    ...(captured !== undefined && {
      capture: { bytes: new Map([[root, new TextEncoder().encode(captured)]]), tooLarge: false },
    }),
  })
}

/** What each recorded version holds in `app.yaml`, oldest first. */
const recorded = async (): Promise<readonly string[]> => {
  const history = join(fixture.dir, 'SOVRIUM_DATA_DIR', 'history')
  const names = (await readdir(history)).filter((name) => !name.endsWith('.json')).toSorted()
  return Promise.all(names.map((name) => Bun.file(join(history, name, 'app.yaml')).text()))
}

describe('commitReload', () => {
  test('records what the reload read, not a save that landed while it was applied', async () => {
    const root = join(fixture.dir, 'app.yaml')
    await writeFile(root, 'name: saved-meanwhile\n')
    await commit(root, 'name: as-applied\n')
    expect(await recorded()).toEqual(['name: as-applied\n'])
  })

  test('records the file as it stands when nothing was captured', async () => {
    const root = join(fixture.dir, 'app.yaml')
    await writeFile(root, 'name: on-disk\n')
    await commit(root)
    expect(await recorded()).toEqual(['name: on-disk\n'])
  })

  test('adds no version when a reload was asked for and no file changed', async () => {
    const root = join(fixture.dir, 'app.yaml')
    await writeFile(root, 'name: put-back\n')
    await commit(root)
    await commit(root)
    await commit(root, 'name: put-back\n')
    expect(await recorded()).toEqual(['name: put-back\n'])
  })
})

/** The status as published, and as a reader that does not know `graphHash` sees it. */
const published = async (): Promise<{
  readonly graphHash: unknown
  readonly asBefore: unknown
}> => {
  const status = JSON.parse(
    await Bun.file(join(fixture.dir, 'SOVRIUM_LOCK_DIR', 'status.json')).text()
  ) as Record<string, unknown> & { readonly lastReload: Record<string, unknown> }
  const { graphHash, ...known } = status.lastReload
  return { graphHash, asBefore: { ...status, lastReload: known } }
}

/** Every field a 0.52.0 reader knows beside the state and the last reload. */
const instanceOf = (root: string) => ({
  seq: expect.any(Number),
  pid: process.pid,
  port: 0,
  configHash: 'hash',
  configPath: root,
  updatedAt: expect.any(String),
})

describe('the status a reload publishes', () => {
  test('says what an applied reload read, every field known before it unchanged', async () => {
    const root = join(fixture.dir, 'app.yaml')
    await writeFile(root, 'name: on-disk\n')
    await commit(root)
    const { graphHash, asBefore } = await published()
    expect(graphHash).toBe('read-by-the-reload')
    expect(asBefore).toEqual({
      ...instanceOf(root),
      state: 'serving',
      lastReload: {
        at: '2026-01-01T09:00:00.124Z',
        kind: 'hot',
        durationMs: 1,
        outcome: 'success',
        findings: [],
        summary: expect.any(String),
      },
    })
  })

  test('says what a refused reload read, every field known before it unchanged', async () => {
    const root = join(fixture.dir, 'app.yaml')
    await writeFile(root, 'name: on-disk\n')
    await commit(root)
    const finding = { path: 'tables', message: 'Unknown property', severity: 'error' as const }
    const failure = {
      ok: false,
      files: [],
      phase: 'preflight',
      serverState: 'kept',
      refusals: ['Unknown property'],
      findings: [finding],
    } as unknown as ReloadFailure
    await reportFailedReload(watching(root, {}), failure, undefined, {
      kind: 'restart',
      ...reloadSpan(BEGAN, BEGAN + 2),
      graphHash: 'read-by-the-refused-reload',
    })
    const { graphHash, asBefore } = await published()
    expect(graphHash).toBe('read-by-the-refused-reload')
    expect(asBefore).toEqual({
      ...instanceOf(root),
      state: 'rejected',
      lastReload: {
        at: '2026-01-01T09:00:00.125Z',
        kind: 'restart',
        durationMs: 2,
        outcome: 'kept',
        phase: 'preflight',
        findings: [finding],
      },
    })
  })
})

describe('reloadSpan', () => {
  test('dates the end, which less the duration is exactly the instant the reload began', () => {
    for (const took of [0, 1, 999, 61_234]) {
      const { at, durationMs } = reloadSpan(BEGAN, BEGAN + took)
      expect(durationMs).toBe(took)
      expect(Date.parse(at) - durationMs).toBe(BEGAN)
    }
  })
})
