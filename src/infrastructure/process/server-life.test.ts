/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { RunOwner } from '@/application/ports/services/run-owner'
import {
  drawRunOwnerName,
  isOfThisProcess,
  PROCESS_PART,
  RunOwnerLive,
  serverHomeOf,
} from './server-life'

describe('serverHomeOf', () => {
  test('is the same for every life of one server: same host, same data directory', () => {
    const env = { SOVRIUM_DATA_DIR: '/var/lib/sovrium' }
    expect(serverHomeOf(env, 'app-1')).toBe(serverHomeOf({ ...env }, 'app-1'))
    expect(serverHomeOf(env, 'app-1')).toMatch(/^[0-9a-f]{16}$/)
  })

  test('differs between two servers that can run at once', () => {
    const home = serverHomeOf({ SOVRIUM_DATA_DIR: '/var/lib/sovrium' }, 'app-1')
    expect(serverHomeOf({ SOVRIUM_DATA_DIR: '/var/lib/sovrium-b' }, 'app-1')).not.toBe(home)
    expect(serverHomeOf({ SOVRIUM_DATA_DIR: '/var/lib/sovrium' }, 'app-2')).not.toBe(home)
  })

  test('is not moved by a lock directory of its own (a test harness mints one per boot)', () => {
    expect(serverHomeOf({ SOVRIUM_DATA_DIR: '/srv/a', SOVRIUM_LOCK_DIR: '/tmp/l1' }, 'app-1')).toBe(
      serverHomeOf({ SOVRIUM_DATA_DIR: '/srv/a', SOVRIUM_LOCK_DIR: '/tmp/l2' }, 'app-1')
    )
  })
})

describe('drawRunOwnerName', () => {
  test('keeps the home and this process, and draws a new life each time', () => {
    const first = drawRunOwnerName()
    const second = drawRunOwnerName()
    expect(second).not.toBe(first)
    expect(second.slice(0, 34)).toBe(first.slice(0, 34))
    expect(second).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}\.[0-9a-f]{16}$/)
    expect(second.split('.')[1]).toBe(PROCESS_PART)
  })

  test("tells a name of this process from an earlier process's", () => {
    expect(isOfThisProcess(drawRunOwnerName())).toBe(true)
    expect(isOfThisProcess('0123456789abcdef.00000000000000aa.00000000000000bb')).toBe(false)
    expect(isOfThisProcess('0123456789abcdef.00000000000000aa')).toBe(false)
  })
})

const nameOf = (layer: Layer.Layer<RunOwner>) =>
  Effect.runSync(
    Effect.provide(
      Effect.map(RunOwner, (owner) => owner.name),
      layer
    )
  )

describe('RunOwnerLive', () => {
  test('draws one name per runtime: two runtimes of one process never share one', () => {
    const first = nameOf(Layer.fresh(RunOwnerLive))
    const second = nameOf(Layer.fresh(RunOwnerLive))
    expect(second).not.toBe(first)
    expect(isOfThisProcess(first) && isOfThisProcess(second)).toBe(true)
  })

  test('is the same name for every service of one runtime', () => {
    const both = Effect.runSync(
      Effect.provide(
        Effect.all([RunOwner, RunOwner]).pipe(Effect.map(([a, b]) => [a.name, b.name] as const)),
        RunOwnerLive
      )
    )
    expect(both[0]).toBe(both[1])
  })
})
