/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { hashConfigGraph } from './config-graph-hash'
import { LIVE_WATCH } from './mcp-config-write-await-live'
import { runOperationIn } from './mcp-config-write-operations'

/**
 * The wait of a change made while the running app reloads for an earlier save,
 * against a status file this test writes as that app would. This process
 * stands for the app: the lock file names it.
 */

const APP = `name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
`

const PHONE = { entity: 'Clients', name: 'Phone', kind: 'phone' } as const

const state: { dir: string; root: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
  root: '',
  saved: {},
}

const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR'] as const

beforeAll(() => {
  state.saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
})

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = state.saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

const lockDir = (): string => join(state.dir, 'lock')

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-await-live-'))
  state.root = join(state.dir, 'app.yaml')
  process.env['SOVRIUM_LOCK_DIR'] = lockDir()
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  await mkdir(lockDir())
  await writeFile(state.root, APP, 'utf-8')
  const lock = { pid: process.pid, port: 0, configHash: 'hash', configPath: state.root }
  await writeFile(join(lockDir(), 'lock'), JSON.stringify(lock), 'utf-8')
  await publish(1)
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

/** What the app publishes: its boot, or the end of a reload that read `graphHash`. */
const publish = async (
  seq: number,
  reload?: { readonly outcome: 'success' | 'kept'; readonly graphHash?: string }
): Promise<void> => {
  const status = {
    seq,
    state: reload?.outcome === 'kept' ? 'rejected' : 'serving',
    pid: process.pid,
    port: 0,
    configHash: 'hash',
    configPath: state.root,
    reloadsOnSave: true,
    updatedAt: new Date(seq * 1000).toISOString(),
    ...(reload !== undefined && {
      lastReload: {
        at: new Date(seq * 1000).toISOString(),
        durationMs: 1,
        findings: [],
        ...reload,
      },
    }),
  }
  await writeFile(join(lockDir(), 'status.json'), JSON.stringify(status), 'utf-8')
}

/** Longer than one poll of the wait, so a record published before it is seen first. */
const ONE_POLL_AND_MORE_MS = 350

const readApp = async (): Promise<string> => readFile(state.root, 'utf-8')

/** The app as it is watched now, and the change `text` written over it. */
const written = async (text: string) => {
  const running = await LIVE_WATCH.observe(state.root, lockDir())
  if (running === undefined) throw new Error('the running app was not found')
  await writeFile(state.root, text, 'utf-8')
  return running
}

/** Whether `answer` is still awaited once the wait has had time to read the last record. */
const isStillWaiting = async (answer: Promise<unknown>): Promise<boolean> =>
  Promise.race([answer.then(() => false), Bun.sleep(ONE_POLL_AND_MORE_MS).then(() => true)])

describe('the reload an answer waits for', () => {
  test.each(['success', 'kept'] as const)(
    "an earlier save's record, %s, is waited past, and this change's gives taken",
    async (outcome) => {
      await writeFile(state.root, `${APP}# an earlier save\n`, 'utf-8')
      const earlier = await hashConfigGraph(state.root)
      const running = await written(`${APP}# an earlier save\n# this change\n`)
      const answer = LIVE_WATCH.awaitTaken(running)
      await publish(2, { outcome, graphHash: earlier })
      expect(await isStillWaiting(answer)).toBe(true)
      await publish(3, { outcome: 'success', graphHash: await hashConfigGraph(state.root) })
      expect(await answer).toBe('taken')
    }
  )

  test('a reload that began before the write and read it counts', async () => {
    const running = await written(`${APP}# this change\n`)
    await publish(2, { outcome: 'success', graphHash: await hashConfigGraph(state.root) })
    expect(await LIVE_WATCH.awaitTaken(running)).toBe('taken')
  })

  test('a later save on top of this change counts once applied', async () => {
    const running = await written(`${APP}# this change\n`)
    const answer = LIVE_WATCH.awaitTaken(running)
    expect(await isStillWaiting(answer)).toBe(true)
    await writeFile(state.root, `${APP}# this change\n# a later save\n`, 'utf-8')
    await publish(2, { outcome: 'success', graphHash: await hashConfigGraph(state.root) })
    expect(await answer).toBe('taken')
  })

  test('a later save the app refuses says nothing of this change, and is waited past', async () => {
    const running = await written(`${APP}# this change\n`)
    const answer = LIVE_WATCH.awaitTaken(running)
    expect(await isStillWaiting(answer)).toBe(true)
    await writeFile(state.root, `${APP}# this change\n# a mistake\n`, 'utf-8')
    await publish(2, { outcome: 'kept', graphHash: await hashConfigGraph(state.root) })
    expect(await isStillWaiting(answer)).toBe(true)
    await writeFile(state.root, `${APP}# this change\n# corrected\n`, 'utf-8')
    await publish(3, { outcome: 'success', graphHash: await hashConfigGraph(state.root) })
    expect(await answer).toBe('taken')
  })

  test.each(['success', 'kept'] as const)(
    'the files put back as they were before this change never count, %s',
    async (outcome) => {
      const before = await hashConfigGraph(state.root)
      const running = await written(`${APP}# this change\n`)
      const answer = LIVE_WATCH.awaitTaken(running)
      expect(await isStillWaiting(answer)).toBe(true)
      await writeFile(state.root, APP, 'utf-8')
      await publish(2, { outcome, graphHash: before })
      expect(await isStillWaiting(answer)).toBe(true)
      await writeFile(state.root, `${APP}# this change\n`, 'utf-8')
      await publish(3, { outcome: 'success', graphHash: await hashConfigGraph(state.root) })
      expect(await answer).toBe('taken')
    }
  )

  test.each([
    ['success', 'unattributed'],
    ['kept', 'refused'],
  ] as const)(
    'a record that does not say what it read, %s, ends the wait at once: %s',
    async (outcome, expected) => {
      const running = await written(`${APP}# this change\n`)
      await publish(2, { outcome })
      const startedAt = Date.now()
      expect(await LIVE_WATCH.awaitTaken(running)).toBe(expected)
      expect(Date.now() - startedAt).toBeLessThan(2000)
    }
  )
})

describe('an operation whose change the running app refuses', () => {
  /** Publish the end of a reload of the change once the operation has written it. */
  const reloadOnceWritten = {
    ...LIVE_WATCH,
    awaitTaken: async (app: Parameters<typeof LIVE_WATCH.awaitTaken>[0]) => {
      await publish(2, { outcome: 'kept', graphHash: await hashConfigGraph(state.root) })
      return LIVE_WATCH.awaitTaken(app)
    },
  }

  test('is refused, and the change put back', async () => {
    const context = { appName: 'atelier', projectDir: state.dir, configPath: state.root }
    const result = await runOperationIn(context, 'add_field', PHONE, reloadOnceWritten)
    expect(result).toMatchObject({ status: 'refused', reason: 'would-break-app' })
    expect(await readApp()).toBe(APP)
  })
})
