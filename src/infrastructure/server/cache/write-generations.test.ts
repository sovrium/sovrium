/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import {
  bumpNoticedTables,
  bumpWholeDatabase,
  bumpWriteGenerations,
  currentWriteGeneration,
  installWriteNotifier,
  watchWriteBumps,
  WriteGenerationsLive,
} from './write-generations'

/**
 * The clock is module-level and every test file of a `bun test` run shares it,
 * so each test names an app and tables of its own and reads values RELATIVE to
 * what it saw first, never an absolute count.
 */
const bumpThroughPort = (appId: string, tables: readonly string[]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* (yield* WriteGenerations).bump(appId, tables)
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

const currentThroughPort = (appId: string, table: string) =>
  Effect.runSync(
    Effect.gen(function* () {
      return yield* (yield* WriteGenerations).current(appId, table)
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

/** What each test installed, removed after it. */
const removals: (() => void)[] = []
const install = (notifier: Parameters<typeof installWriteNotifier>[0]) => {
  removals.push(installWriteNotifier(notifier))
}

afterEach(() => removals.splice(0).forEach((remove) => remove()))

describe('one process clock', () => {
  test('a bump gives every table of the commit the same new value, above all it held', () => {
    const before = currentWriteGeneration('clock-app', 'clock_a')
    const bumped = bumpWriteGenerations('clock-app', ['clock_a', 'clock_b', 'clock_a'])
    expect([...bumped.keys()]).toEqual(['clock_a', 'clock_b'])
    const value = bumped.get('clock_a') ?? 0
    expect(bumped.get('clock_b')).toBe(value)
    expect(value).toBeGreaterThan(before)
    expect(currentWriteGeneration('clock-app', 'clock_a')).toBe(value)
  })

  test('every write to a table answers a higher value than the one before', () => {
    const first = bumpWriteGenerations('rising-app', ['rising']).get('rising') ?? 0
    const second = bumpWriteGenerations('rising-app', ['rising']).get('rising') ?? 0
    expect(second).toBeGreaterThan(first)
  })

  test('a write to one table leaves another where it was', () => {
    bumpWriteGenerations('apart-app', ['apart_a', 'apart_b'])
    const untouched = currentWriteGeneration('apart-app', 'apart_b')
    bumpWriteGenerations('apart-app', ['apart_a'])
    expect(currentWriteGeneration('apart-app', 'apart_b')).toBe(untouched)
  })

  test('a bump naming no table moves nothing', () => {
    expect(bumpWriteGenerations('empty-app', []).size).toBe(0)
  })

  test('two apps keep their tables apart', () => {
    bumpWriteGenerations('one-app', ['shared_name'])
    const other = currentWriteGeneration('other-app', 'shared_name')
    expect(currentWriteGeneration('one-app', 'shared_name')).toBeGreaterThan(other)
  })
})

describe('the whole-database bump', () => {
  test('moves every table, a table no write ever touched included, above all it held', () => {
    bumpWriteGenerations('epoch-app', ['epoch_written'])
    const written = currentWriteGeneration('epoch-app', 'epoch_written')
    const never = currentWriteGeneration('epoch-app', 'epoch_never')
    const epoch = bumpWholeDatabase()
    expect(epoch).toBeGreaterThan(Math.max(written, never))
    expect(currentWriteGeneration('epoch-app', 'epoch_written')).toBe(epoch)
    expect(currentWriteGeneration('epoch-app', 'epoch_never')).toBe(epoch)
    expect(currentWriteGeneration('another-epoch-app', 'anything')).toBe(epoch)
  })

  test('a write after it still rises above it', () => {
    const epoch = bumpWholeDatabase()
    const after = bumpWriteGenerations('epoch-after-app', ['t']).get('t') ?? 0
    expect(after).toBeGreaterThan(epoch)
  })
})

describe('the notice bump', () => {
  test('moves exactly the tables a notice names, in every app of the process', () => {
    bumpWriteGenerations('notice-app', ['noticed_x', 'noticed_y'])
    const x = currentWriteGeneration('notice-app', 'noticed_x')
    const y = currentWriteGeneration('notice-app', 'noticed_y')
    bumpNoticedTables(['noticed_x'])
    expect(currentWriteGeneration('notice-app', 'noticed_x')).toBeGreaterThan(x)
    expect(currentWriteGeneration('notice-app', 'noticed_y')).toBe(y)
    expect(currentWriteGeneration('notice-other-app', 'noticed_x')).toBe(
      currentWriteGeneration('notice-app', 'noticed_x')
    )
  })

  test('a notice naming no table moves nothing', () => {
    const before = currentWriteGeneration('notice-empty-app', 'notice_empty')
    bumpNoticedTables([])
    expect(currentWriteGeneration('notice-empty-app', 'notice_empty')).toBe(before)
  })
})

describe('the port', () => {
  test('answers the value a bump recorded, and reads it back', async () => {
    const bumped = await bumpThroughPort('port-app', ['port_t'])
    expect(currentThroughPort('port-app', 'port_t')).toBe(bumped.get('port_t') ?? -1)
  })

  test('with no notifier installed, a bump sends nothing', async () => {
    const bumped = await bumpThroughPort('quiet-app', ['quiet_t'])
    expect(bumped.size).toBe(1)
  })

  test('with a notifier installed, each bump sends the tables it moved, after the bump', async () => {
    const sent: (readonly string[])[] = []
    install((tables) =>
      Effect.sync(() => {
        // The bump is recorded before the notice leaves.
        expect(currentWriteGeneration('notify-app', 'notify_t')).toBeGreaterThan(0)
        sent.push(tables)
      })
    )
    await bumpThroughPort('notify-app', ['notify_t', 'notify_t', 'notify_u'])
    expect(sent).toEqual([['notify_t', 'notify_u']])
  })

  test('two notifiers each hear the bump, and removing one leaves the other', async () => {
    const first: (readonly string[])[] = []
    const second: (readonly string[])[] = []
    const removeFirst = installWriteNotifier((tables) => Effect.sync(() => first.push(tables)))
    install((tables) => Effect.sync(() => second.push(tables)))
    await bumpThroughPort('two-notifiers-app', ['two_t'])
    removeFirst()
    await bumpThroughPort('two-notifiers-app', ['two_u'])
    expect(first).toEqual([['two_t']])
    expect(second).toEqual([['two_t'], ['two_u']])
  })

  test('a notice that fails is dropped: the bump still answers', async () => {
    install(() => Effect.die(new Error('database gone')))
    const bumped = await bumpThroughPort('failing-notice-app', ['failing_t'])
    expect(bumped.get('failing_t')).toBe(currentWriteGeneration('failing-notice-app', 'failing_t'))
  })

  test('a bump made outside the port reaches the notifier too', async () => {
    const sent: (readonly string[])[] = []
    install((tables) => Effect.sync(() => sent.push(tables)))
    bumpWriteGenerations('direct-app', ['direct_t', 'direct_t'])
    await Bun.sleep(5)
    expect(sent).toEqual([['direct_t']])
  })

  test('a notifier is handed the tables at the bump, before its notice is sent', () => {
    const named: string[] = []
    install((tables) => {
      named.push(...tables)
      return Effect.never
    })
    bumpWriteGenerations('named-app', ['named_t'])
    expect(named).toEqual(['named_t'])
  })
})

describe('watchWriteBumps', () => {
  test('a watcher runs at each bump of this process’s own writes, until it is removed', () => {
    const seen = { count: 0 }
    const unwatch = watchWriteBumps(() => {
      seen.count += 1
    })
    bumpWriteGenerations('watched-app', ['watched_t'])
    bumpWriteGenerations('watched-app', [])
    bumpWholeDatabase()
    bumpNoticedTables(['watched_t'])
    expect(seen.count).toBe(1)
    unwatch()
    bumpWriteGenerations('watched-app', ['watched_t'])
    expect(seen.count).toBe(1)
  })
})
