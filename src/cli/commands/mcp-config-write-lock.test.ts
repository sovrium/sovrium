/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { WRITE_LOCK_NAME, withConfigWriteLock, writeLockPathOf } from './mcp-config-write-lock'

const state: { dir: string } = { dir: '' }

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-write-lock-'))
  await writeFile(join(state.dir, 'app.yaml'), 'name: lock\n', 'utf-8')
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

const configPath = (): string => join(state.dir, 'app.yaml')

/**
 * A child process that adds one to a counter file `rounds` times, each a read,
 * a yield, and a write, under the lock. Without the lock two children read the
 * same value and one increment is lost; with it the total is exact, whatever
 * the interleaving, so the proof does not depend on timing.
 */
const CHILD = (modulePath: string): string => `
import { readFile, writeFile } from 'node:fs/promises'
import { withConfigWriteLock } from ${JSON.stringify(modulePath)}
const [configPath, counterPath, rounds] = process.argv.slice(2)
for (let round = 0; round < Number(rounds); round++) {
  const outcome = await withConfigWriteLock(configPath, async () => {
    const value = Number(await readFile(counterPath, 'utf-8'))
    await Bun.sleep(1)
    await writeFile(counterPath, String(value + 1), 'utf-8')
  }, { waitMs: 120000 })
  if (outcome._tag !== 'Ran') { console.error(outcome._tag); process.exit(2) }
}
`

describe('withConfigWriteLock', () => {
  test('serialises writers in separate processes: no increment is lost', async () => {
    const script = join(state.dir, 'child.ts')
    const counter = join(state.dir, 'counter')
    await writeFile(script, CHILD(join(import.meta.dir, 'mcp-config-write-lock.ts')), 'utf-8')
    await writeFile(counter, '0', 'utf-8')
    const children = 4
    const rounds = 15
    const exits = await Promise.all(
      Array.from({ length: children }, async () => {
        const child = Bun.spawn([process.execPath, script, configPath(), counter, String(rounds)], {
          stdout: 'ignore',
          stderr: 'pipe',
        })
        return child.exited
      })
    )
    expect(exits).toEqual(Array.from({ length: children }, () => 0))
    expect(Number(await readFile(counter, 'utf-8'))).toBe(children * rounds)
    // AND: every holder released it
    expect(await Bun.file(writeLockPathOf(configPath())).exists()).toBe(false)
  }, 180_000)

  test('answers what the work returned and leaves no lock behind', async () => {
    const outcome = await withConfigWriteLock(configPath(), async () => 'written')
    expect(outcome).toEqual({ _tag: 'Ran', value: 'written' })
    expect(await Bun.file(join(state.dir, WRITE_LOCK_NAME)).exists()).toBe(false)
  })

  test('releases the lock when the work throws, and rethrows it', async () => {
    const thrown = await withConfigWriteLock(configPath(), async () => {
      throw new Error('disk full')
    }).catch((error: unknown) => error)
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe('disk full')
    expect(await Bun.file(join(state.dir, WRITE_LOCK_NAME)).exists()).toBe(false)
  })

  test('breaks a lock its crashed holder left behind', async () => {
    // A process that ran and is gone: its pid names no live process now.
    const gone = Bun.spawn([process.execPath, '--version'], { stdout: 'ignore' })
    await gone.exited
    await writeFile(
      writeLockPathOf(configPath()),
      `${String(gone.pid)} ${hostname()} crashed-holder\n`,
      'utf-8'
    )
    const outcome = await withConfigWriteLock(configPath(), async () => 'written', { waitMs: 0 })
    expect(outcome).toEqual({ _tag: 'Ran', value: 'written' })
  })

  test('refuses, bounded, while a live holder keeps it', async () => {
    // This very process holds it under another token: alive, and not released.
    await writeFile(
      writeLockPathOf(configPath()),
      `${String(process.pid)} ${hostname()} live-holder\n`,
      'utf-8'
    )
    const ran: string[] = []
    const outcome = await withConfigWriteLock(
      configPath(),
      async () => {
        ran.push('ran')
      },
      { waitMs: 200 }
    )
    expect(outcome._tag).toBe('ConfigWriteBusy')
    expect(outcome._tag === 'ConfigWriteBusy' ? outcome.holder : undefined).toBe(process.pid)
    expect(ran).toEqual([])
    // AND: the holder's lock is left alone
    expect(await readFile(writeLockPathOf(configPath()), 'utf-8')).toContain('live-holder')
  })
})
