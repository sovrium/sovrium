/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  ForeignWrites,
  type ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import {
  ReadSetCache,
  ReadSetCacheError,
  type ReadSetCacheShape,
} from '@/application/ports/services/read-set-cache'
import { answerKept, keptAnswerKeyOf, keptPageRows, mayKeep, type KeptRead } from './kept-answer'

const APP = {
  name: 'ledger',
  tables: [
    { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
    {
      name: 'deals',
      fields: [
        { name: 'value', type: 'decimal' },
        { name: 'company', type: 'relationship', relatedTable: 'companies' },
        { name: 'company_name', type: 'lookup', relationshipField: 'company' },
      ],
    },
    { name: 'erp', fields: [{ name: 'a', type: 'single-line-text' }], source: {} },
  ],
}

const READ: KeptRead = {
  appName: 'ledger',
  app: APP,
  readKey: '/api/tables/deals/aggregate?aggregate=value:sum',
  fingerprint: 'ines',
  tables: ['deals'],
}

/** A world a test moves: the store, the generations, the verdict, and a counter of live reads. */
const worldOf = (options: { readonly failing?: 'lookup' | 'store' } = {}) => {
  const kept = new Map<string, string>()
  const generations = new Map<string, number>()
  const state = { verdict: 'current' as ForeignWritesVerdict, computed: 0, checksum: 'digest-1' }
  const failure = Effect.fail(new ReadSetCacheError({ cause: new Error('out of memory') }))
  const cache = (): ReadSetCacheShape => ({
    keeps: true,
    configChecksumOf: () => state.checksum,
    generationOf: (_app, table) => generations.get(table) ?? 0,
    moment: () => 0,
    fits: () => true,
    lookup: (key) => (options.failing === 'lookup' ? failure : Effect.sync(() => kept.get(key))),
    store: (key, answer) =>
      options.failing === 'store' ? failure : Effect.sync(() => void kept.set(key, answer)),
  })
  const ask = (read: KeptRead = READ, during: () => void = () => undefined, keep = true) =>
    Effect.runPromise(
      answerKept(
        read,
        Effect.sync(() => {
          state.computed += 1
          during()
          return { answer: `answer ${String(state.computed)}`, keep }
        })
      ).pipe(
        Effect.provideService(ReadSetCache, cache()),
        Effect.provideService(ForeignWrites, {
          ...ForeignWrites.defaultValue(),
          catchUp: Effect.sync(() => state.verdict),
        })
      )
    )
  const write = (table: string) => generations.set(table, (generations.get(table) ?? 0) + 1)
  return { kept, state, ask, write }
}

/** One read on a context that installed no store. */
const readWithNoStore = () =>
  Effect.runPromise(answerKept(READ, Effect.succeed({ answer: 'a', keep: true })))

describe('answerKept', () => {
  test('a repeat is answered from memory, with no live read', async () => {
    const { ask, state } = worldOf()
    expect(await ask()).toEqual({ answer: 'answer 1', from: 'live' })
    expect(await ask()).toEqual({ answer: 'answer 1', from: 'memory' })
    expect(state.computed).toBe(1)
  })

  test('a write to the table read makes the next read live', async () => {
    const { ask, write } = worldOf()
    await ask()
    write('deals')
    expect(await ask()).toEqual({ answer: 'answer 2', from: 'live' })
    expect((await ask()).from).toBe('memory')
  })

  test('a write to a table reached only through a lookup makes the next read live', async () => {
    const { ask, write } = worldOf()
    await ask()
    write('companies')
    expect((await ask()).from).toBe('live')
  })

  test('another reader never gets the answer kept for one', async () => {
    const { ask } = worldOf()
    await ask()
    expect(await ask({ ...READ, fingerprint: 'theo' })).toEqual({
      answer: 'answer 2',
      from: 'live',
    })
    expect((await ask({ ...READ, fingerprint: 'theo' })).answer).toBe('answer 2')
    expect((await ask()).answer).toBe('answer 1')
  })

  test('a changed config asks for none of the answers kept before', async () => {
    const { ask, state } = worldOf()
    await ask()
    state.checksum = 'digest-2'
    expect((await ask()).from).toBe('live')
  })

  test('the generations are taken before the read: a write landing during it can only cause a miss', async () => {
    const { ask, write } = worldOf()
    // The write commits while the read runs: the answer may or may not hold it.
    expect((await ask(READ, () => write('deals'))).from).toBe('live')
    // It was kept under the generation taken BEFORE the read, which no lookup asks for again.
    expect(await ask()).toEqual({ answer: 'answer 2', from: 'live' })
    expect((await ask()).from).toBe('memory')
  })

  test('a process that cannot vouch for other processes’ writes reads live and keeps nothing', async () => {
    const { ask, state, kept } = worldOf()
    state.verdict = 'unknown'
    expect((await ask()).from).toBe('live')
    expect((await ask()).from).toBe('live')
    expect(kept.size).toBe(0)
    // Kept answers are not served while it cannot vouch, even when it holds one.
    state.verdict = 'current'
    await ask()
    state.verdict = 'unknown'
    expect((await ask()).from).toBe('live')
  })

  test('a floor this process has not reached is read live, and its answer not kept', async () => {
    const { ask, kept } = worldOf()
    await ask()
    const stored = kept.size
    const floored = await ask({ ...READ, floor: new Map([['deals', 5]]) })
    expect(floored).toEqual({ answer: 'answer 2', from: 'live' })
    expect(kept.size).toBe(stored)
    // The read with no floor is still the kept one.
    expect(await ask()).toEqual({ answer: 'answer 1', from: 'memory' })
  })

  test('a floor that is reached, or names a table outside the read set, changes nothing', async () => {
    const { ask, write } = worldOf()
    write('deals')
    await ask()
    expect((await ask({ ...READ, floor: new Map([['deals', 1]]) })).from).toBe('memory')
    expect((await ask({ ...READ, floor: new Map([['payroll', 99]]) })).from).toBe('memory')
  })

  test('a floor on a table reached through a lookup counts', async () => {
    const { ask } = worldOf()
    await ask()
    expect((await ask({ ...READ, floor: new Map([['companies', 3]]) })).from).toBe('live')
  })

  test('an answer that says nothing lasting is not kept', async () => {
    const { ask, kept } = worldOf()
    await ask(READ, undefined, false)
    expect(kept.size).toBe(0)
    expect((await ask()).from).toBe('live')
  })

  test('a lookup that fails is a live read', async () => {
    const { ask, state } = worldOf({ failing: 'lookup' })
    expect(await ask()).toEqual({ answer: 'answer 1', from: 'live' })
    expect(await ask()).toEqual({ answer: 'answer 2', from: 'live' })
    expect(state.computed).toBe(2)
  })

  test('a store that fails still answers the reader', async () => {
    const { ask } = worldOf({ failing: 'store' })
    expect(await ask()).toEqual({ answer: 'answer 1', from: 'live' })
    expect(await ask()).toEqual({ answer: 'answer 2', from: 'live' })
  })

  test('with no store installed, every read is live', async () => {
    expect((await readWithNoStore()).from).toBe('live')
    expect((await readWithNoStore()).from).toBe('live')
  })

  test('a failure of the read itself reaches the caller', async () => {
    const failing = answerKept(READ, Effect.fail('boom' as const)).pipe(Effect.flip)
    expect(await Effect.runPromise(failing)).toBe('boom')
  })
})

describe('mayKeep', () => {
  test('a read of plain tables is kept', () => {
    expect(mayKeep(READ)).toBe(true)
  })

  test('never an outside source, a table the app lacks, or a read comparing with the clock', () => {
    expect(mayKeep({ ...READ, tables: ['erp'] })).toBe(false)
    expect(mayKeep({ ...READ, tables: ['ghosts'] })).toBe(false)
    expect(mayKeep({ ...READ, readKey: '/api/tables/deals/aggregate?filter=%24today' })).toBe(false)
    expect(
      mayKeep({
        ...READ,
        readKey: '/api/tables/deals/aggregate?filter=%7B%22value%22%3A%222026-11-27%22%7D',
      })
    ).toBe(false)
  })
})

/** A key over one table's generation. */
const key = (checksum: string, fingerprint: string, readKey: string, generation: number) =>
  keptAnswerKeyOf(checksum, { fingerprint, readKey }, [['deals', generation]])

describe('keptAnswerKeyOf', () => {
  test('each part of the key changes it', () => {
    const base = key('d', 'ines', '/a', 1)
    const others = [
      key('e', 'ines', '/a', 1),
      key('d', 'theo', '/a', 1),
      key('d', 'ines', '/b', 1),
      key('d', 'ines', '/a', 2),
    ]
    expect(new Set([base, ...others]).size).toBe(5)
    expect(key('d', 'ines', '/a', 1)).toBe(base)
  })

  test('parts never run into one another', () => {
    expect(key('d', 'ab', 'c', 1)).not.toBe(key('d', 'a', 'bc', 1))
  })
})

describe('keptPageRows', () => {
  const codec = {
    encode: (rows: unknown) => JSON.stringify(rows),
    decode: (text: string) => JSON.parse(text) as unknown,
  }
  const pageRead = {
    app: APP,
    reader: ['ines', 'admin'],
    method: 'fetchRecords',
    tableName: 'deals',
    args: [{ liveOnly: true }],
  }

  const worldOfRows = () => {
    const kept = new Map<string, string>()
    const state = { reads: 0 }
    const cache: ReadSetCacheShape = {
      keeps: true,
      configChecksumOf: () => 'd',
      generationOf: () => 0,
      moment: () => 0,
      fits: () => true,
      lookup: (key) => Effect.sync(() => kept.get(key)),
      store: (key, answer) => Effect.sync(() => void kept.set(key, answer)),
    }
    const read = (overrides: Partial<typeof pageRead> = {}) =>
      Effect.runPromise(
        keptPageRows(
          { ...pageRead, ...overrides },
          Effect.sync(() => {
            state.reads += 1
            return [{ id: state.reads }]
          }),
          codec
        ).pipe(
          Effect.provideService(ReadSetCache, cache),
          Effect.provideService(ForeignWrites, {
            ...ForeignWrites.defaultValue(),
            catchUp: Effect.succeed('current' as const),
          })
        )
      )
    return { read, state, kept }
  }

  test('the same read of a table is answered from memory, equal to the rows read', async () => {
    const { read, state } = worldOfRows()
    const first = await read()
    expect(await read()).toEqual(first)
    expect(state.reads).toBe(1)
  })

  test('other arguments, another method or another reader read again', async () => {
    const { read, state } = worldOfRows()
    await read()
    await read({ args: [{ liveOnly: false }] })
    await read({ method: 'countRecords' })
    await read({ reader: ['theo', 'member'] })
    expect(state.reads).toBe(4)
  })

  test('a read whose arguments are not plain data is made live, and nothing is kept', async () => {
    const { read, state, kept } = worldOfRows()
    await read({ args: [{ at: new Date(0) }] as never })
    await read({ args: [{ at: new Date(0) }] as never })
    expect(state.reads).toBe(2)
    expect(kept.size).toBe(0)
  })

  test('a table that cannot be kept is read every time', async () => {
    const { read, state } = worldOfRows()
    await read({ tableName: 'erp' })
    await read({ tableName: 'erp' })
    expect(state.reads).toBe(2)
  })
})
