/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { acquireLock } from './instance-engine-lock'

/** The pid of a process that has already exited. */
const deadPid = async (): Promise<number> => {
  const child = Bun.spawn(['true'])
  await child.exited
  return child.pid
}

describe('acquireLock', () => {
  let dir = ''
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sovrium-engine-lock-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('creates the lock holding this process id', async () => {
    const lock = join(dir, '.1.2.3.lock')
    await acquireLock(lock, 'engine 1.2.3')
    expect(await readFile(lock, 'utf8')).toBe(String(process.pid))
  })

  test('waits while a live process holds the lock, then takes it', async () => {
    const lock = join(dir, '.1.2.3.lock')
    await acquireLock(lock, 'engine 1.2.3')
    let taken = false
    const waiting = acquireLock(lock, 'engine 1.2.3').then(() => {
      taken = true
    })
    await Bun.sleep(300)
    expect(taken).toBe(false)
    await rm(lock)
    await waiting
    expect(taken).toBe(true)
  })

  test('takes over a lock its dead owner left, once, with no guard left behind', async () => {
    const lock = join(dir, '.1.2.3.lock')
    await writeFile(lock, String(await deadPid()))
    // Two waiters find the same stale lock: exactly one takes it over at a time.
    const order: string[] = []
    const holder = async (name: string) => {
      await acquireLock(lock, 'engine 1.2.3')
      order.push(`${name} in`)
      await Bun.sleep(200)
      order.push(`${name} out`)
      await rm(lock)
    }
    await Promise.all([holder('a'), holder('b')])
    expect(order).toHaveLength(4)
    expect(order[0]?.endsWith(' in')).toBe(true)
    expect(order[1]?.endsWith(' out')).toBe(true)
    expect(order[0]?.[0]).toBe(order[1]?.[0])
    expect(await readdir(dir)).toEqual([])
  })
})
