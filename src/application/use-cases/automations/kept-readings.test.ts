/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  BootLedgerRepository,
  type KeptStart,
} from '@/application/ports/repositories/admin/boot-ledger-repository'
import { loadKeptReadings } from './kept-readings'

const DAY = 86_400_000
const at = (day: number) => new Date(Date.UTC(2026, 11, 1) + day * DAY)

const start = (id: string, configHash: string, day: number, appName = 'atelier'): KeptStart => ({
  id,
  appName,
  configHash,
  bootedAt: at(day),
})

const config = (name: string, password: string) =>
  JSON.stringify({
    name: 'atelier',
    automations: [
      {
        name,
        actions: [
          {
            name: 'open',
            type: 'auth',
            operator: 'createUser',
            props: { email: '{{trigger.data.email}}', password },
          },
        ],
      },
    ],
  })

/** What the ledger of `starts` says, and which snapshots were asked for, a page at a time. */
const load = async (starts: readonly KeptStart[], texts: Readonly<Record<string, string>>) => {
  const asked: ReadonlyArray<string>[] = []
  const kept = await Effect.runPromise(
    loadKeptReadings().pipe(
      Effect.provideService(BootLedgerRepository, {
        listStarts: Effect.succeed(starts),
        readSnapshotTexts: (ids: readonly string[]) => {
          asked.push(ids)
          return Effect.succeed(
            new Map(ids.flatMap((id) => (texts[id] === undefined ? [] : [[id, texts[id]]])))
          )
        },
      } as unknown as BootLedgerRepository['Service'])
    )
  )
  return { kept, asked }
}

describe('what the configurations the app was started with say', () => {
  test('is put together, one of them being enough to hold a past run concerned', async () => {
    const { kept } = await load([start('a', 'one', 0), start('b', 'two', 3)], {
      a: config('open-account', '{{trigger.data.city}}-{{trigger.data.year}}'),
      b: config('open-account', '{{trigger.data.password}}'),
    })
    expect(kept.readings.get('open-account')?.concerned).toBe(true)
    expect(kept.unreadable).toBe(false)
    expect(kept.since).toEqual(at(0))
  })

  test('says which automation handled failures, however its trigger was spelt', async () => {
    const handler = { type: 'automation-failure' }
    const text = JSON.stringify({
      name: 'atelier',
      automations: [
        { name: 'one', trigger: handler, actions: [] },
        { name: 'list', triggers: [{ type: 'manual' }, handler], actions: [] },
        { name: 'none', triggers: [{ type: 'manual' }], actions: [] },
      ],
    })
    const { kept } = await load([start('a', 'one', 0)], { a: text })
    expect(kept.unreadable).toBe(false)
    expect([...kept.readings].map(([name, { tells }]) => [name, tells])).toEqual([
      ['one', true],
      ['list', true],
      ['none', false],
    ])
  })

  test('says under which names the app was started', async () => {
    const text = config('open-account', '{{trigger.data.password}}')
    const { kept } = await load([start('a', 'one', 0, 'coop'), start('b', 'two', 1)], {
      a: text,
      b: text,
    })
    expect(kept.appNames).toEqual(['coop', 'atelier'])
  })

  test('is read once for a configuration the app went back to, ten at a time', async () => {
    const text = config('open-account', '{{trigger.data.password}}')
    const starts = Array.from({ length: 24 }, (_, index) =>
      start(`s${index}`, `hash-${index % 12}`, index)
    )
    const { asked } = await load(starts, Object.fromEntries(starts.map(({ id }) => [id, text])))
    expect(asked.map((ids) => ids.length)).toEqual([10, 2])
  })

  test.each([
    ['cut short', '{"name":"atelier","automations":['],
    ['of another shape', '[]'],
  ])('is unknown, and logged, when one is %s', async (_, text) => {
    const { kept } = await load([start('a', 'one', 0), start('b', 'two', 1)], {
      a: text,
      b: config('open-account', '{{trigger.data.password}}'),
    })
    expect(kept.unreadable).toBe(true)
    // The others still say what they say.
    expect(kept.readings.has('open-account')).toBe(true)
  })

  test('is unknown when one left no text', async () => {
    const { kept } = await load([start('a', 'one', 0)], {})
    expect(kept.unreadable).toBe(true)
  })

  test('is nothing when no start was kept', async () => {
    const { kept, asked } = await load([], {})
    expect(kept).toEqual({ readings: new Map(), since: undefined, unreadable: false, appNames: [] })
    expect(asked).toEqual([])
  })
})
