/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Data, Effect } from 'effect'
import { Hono } from 'hono'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { ForeignWrites } from '@/application/ports/services/foreign-writes'
import { ReadSetCache } from '@/application/ports/services/read-set-cache'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { makeReadSetStore } from '@/infrastructure/server/cache/read-set-cache-live'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { batchedReadCallerEnv } from '@/presentation/api/runtime/batched-read-caller'
import { keptRead, requestMemoryOf } from './kept-read'
import { recordReadLanguageOf, servesRecordLanguage } from './record-read-language'
import type { CallerFacts } from '@/application/ports/services/identity-stamp'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const app = {
  name: 'shop',
  tables: [{ id: 1, name: 'orders', fields: [{ id: 1, name: 'total', type: 'decimal' }] }],
} as unknown as App

/** A server keeping answers, whose one read route counts how often its handler ran. */
const serve = () => {
  const store = makeReadSetStore({ generationOf: () => 1 })
  const context = Context.make(ReadSetCache, store.cache).pipe(
    Context.add(ForeignWrites, {
      ...ForeignWrites.defaultValue(),
      catchUp: Effect.succeed('current' as const),
    })
  )
  const ran = { count: 0 }
  const hono = new Hono()
    .use('*', domainContextMiddleware(context as unknown as DomainContext))
    .use('*', async (c, next) => {
      // What the middlewares ahead of a handler say of one request.
      c.header('X-Request-Id', c.req.header('x-request-id') ?? 'none')
      const origin = c.req.header('origin')
      if (origin !== undefined) c.header('Access-Control-Allow-Origin', origin)
      const named = c.req.header('x-test-key-records')
      const apiKeyScope = { access: 'write', records: { table: 'orders', ids: [named] } }
      const session = { userId: 'u-1', ...(named === undefined ? {} : { apiKeyScope }) }
      c.set('session' as never, session as never)
      c.set('tableName' as never, 'orders' as never)
      c.set('tableId' as never, '1' as never)
      c.set('userRole' as never, 'member' as never)
      c.set('userGroups' as never, [] as never)
      await next()
    })
    .get('/api/tables/orders/aggregate', (c) =>
      keptRead(c, app, 'figures', () => {
        ran.count += 1
        c.header('X-Figures', 'orders')
        return c.json({ count: c.req.header('x-test-key-records') === undefined ? 3 : 1 })
      })
    )
  const ask = (headers: Readonly<Record<string, string>>, query = '') =>
    hono.fetch(new Request(`http://shop.example/api/tables/orders/aggregate${query}`, { headers }))
  return { ask, ran }
}

describe('keptRead', () => {
  test('a kept answer is the handler’s: its status, its body and the headers it set', async () => {
    const { ask, ran } = serve()
    const first = await ask({ 'x-request-id': 'first' })
    const second = await ask({ 'x-request-id': 'second' })
    expect(ran.count).toBe(1)
    expect(second.status).toBe(first.status)
    expect(await second.text()).toBe(await first.text())
    expect(second.headers.get('content-type')).toBe(first.headers.get('content-type'))
    expect(second.headers.get('x-figures')).toBe('orders')
  })

  test('a kept answer carries the id of the request it answers', async () => {
    const { ask, ran } = serve()
    await ask({ 'x-request-id': 'first' })
    const second = await ask({ 'x-request-id': 'second' })
    expect(ran.count).toBe(1)
    expect(second.headers.get('x-request-id')).toBe('second')
  })

  test('a read whose query does not decode is read on every request', async () => {
    const { ask, ran } = serve()
    await ask({}, '?q=%41%FF')
    await ask({}, '?q=A%FF')
    await ask({}, '?q=A%FF')
    expect(ran.count).toBe(3)
    await ask({}, '?q=caf%C3%A9')
    await ask({}, '?q=caf%C3%A9')
    expect(ran.count).toBe(4)
  })

  test('a kept answer names the origin of the request it answers, or none', async () => {
    const { ask, ran } = serve()
    await ask({ origin: 'https://one.example' })
    const other = await ask({ origin: 'https://two.example' })
    const none = await ask({})
    expect(ran.count).toBe(1)
    expect(other.headers.get('access-control-allow-origin')).toBe('https://two.example')
    expect(none.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('figures a key limited to some records asks are its own, never its owner’s, nor hers its', async () => {
    const { ask, ran } = serve()
    const countOf = async (headers: Readonly<Record<string, string>>) =>
      ((await (await ask(headers)).json()) as { readonly count: number }).count
    expect(await countOf({})).toBe(3)
    expect(await countOf({ 'x-test-key-records': '7' })).toBe(1)
    expect(await countOf({ 'x-test-key-records': '7' })).toBe(1)
    expect(await countOf({})).toBe(3)
    expect(ran.count).toBe(3)
  })
})

/** The directory of accounts does not answer. */
class DirectoryDown extends Data.TaggedError('DirectoryDown') {}

describe('keptRead, when a fact about the caller cannot be read', () => {
  const guarded = {
    name: 'shop',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'total', type: 'decimal' },
          { id: 2, name: 'owner_email', type: 'single-line-text' },
        ],
        rowLevelPermissions: {
          read: { when: { field: 'owner_email', operator: 'eq', value: '$currentUser.email' } },
        },
      },
    ],
  } as unknown as App

  /** A server whose directory fails to read the caller's address while `down`, or on its `failAt`-th reading. */
  const serveGuarded = (handlerReads: boolean) => {
    const store = makeReadSetStore({ generationOf: () => 1 })
    const state = { down: false, ran: 0, readings: 0, failAt: 0 }
    const emailOf = () =>
      Effect.suspend(() => {
        state.readings += 1
        return state.down || state.readings === state.failAt
          ? Effect.fail(new DirectoryDown())
          : Effect.succeed('ada@example.com')
      })
    const context = Context.make(ReadSetCache, store.cache).pipe(
      Context.add(ForeignWrites, {
        ...ForeignWrites.defaultValue(),
        catchUp: Effect.succeed('current' as const),
      }),
      Context.add(AuthRepository, { findUserEmailById: emailOf } as never),
      Context.add(DataSourceRepository, {
        fetchUserAccessRoles: () => Effect.succeed([]),
      } as never)
    )
    const hono = new Hono()
      .use('*', domainContextMiddleware(context as unknown as DomainContext))
      .use('*', async (c, next) => {
        c.set('session' as never, { userId: 'u-1' } as never)
        c.set('tableName' as never, 'orders' as never)
        c.set('tableId' as never, '1' as never)
        c.set('userRole' as never, 'member' as never)
        c.set('userGroups' as never, [] as never)
        await next()
      })
      .get('/api/tables/orders/aggregate', (c) =>
        keptRead(c, guarded, 'figures', async () => {
          state.ran += 1
          const email = handlerReads
            ? await runDomainPromise(c, findUserEmailById('u-1') as never)
            : 'not read'
          return c.json({ count: email === undefined ? 0 : 3 })
        })
      )
    const ask = () => hono.fetch(new Request('http://shop.example/api/tables/orders/aggregate'))
    return { ask, state, size: store.size }
  }

  test('an answer made while her address could not be read is not kept', async () => {
    const { ask, state, size } = serveGuarded(false)
    state.down = true
    await ask()
    await ask()
    expect(state.ran).toBe(2)
    expect(size()).toBe(0)
    state.down = false
    await ask()
    await ask()
    expect(state.ran).toBe(3)
    expect(size()).toBe(1)
  })

  test('nor is one made when she could not be read again once it was answered', async () => {
    const { ask, state, size } = serveGuarded(true)
    // Her address is read for her fingerprint first, and once more after the handler.
    state.failAt = 2
    const first = await ask()
    expect(await first.json()).toEqual({ count: 3 })
    expect(size()).toBe(0)
    const whole = await ask()
    expect(await whole.json()).toEqual({ count: 3 })
    expect(size()).toBe(1)
    const again = await ask()
    expect(await again.json()).toEqual({ count: 3 })
    expect(state.ran).toBe(2)
  })

  test('her fingerprint and the handler read her address once between them', async () => {
    const { ask, state, size } = serveGuarded(true)
    await ask()
    // One reading for the request, one more before the answer is kept.
    expect(state.readings).toBe(2)
    expect(size()).toBe(1)
    await ask()
    // A kept answer costs the one reading her fingerprint takes.
    expect(state.readings).toBe(3)
    expect(state.ran).toBe(1)
  })
})

describe('keptRead, when the caller changes while her read is answered', () => {
  const ruled = {
    name: 'shop',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'total', type: 'decimal' },
          { id: 2, name: 'owner_email', type: 'single-line-text' },
        ],
        rowLevelPermissions: {
          read: { when: { field: 'owner_email', operator: 'eq', value: '$currentUser.email' } },
        },
      },
    ],
  } as unknown as App

  /** A server whose directory answers `addresses` in turn, then the last one for good. */
  const serveChanging = (addresses: readonly string[]) => {
    const store = makeReadSetStore({ generationOf: () => 1 })
    const state = { readings: 0, ran: 0, seen: [] as string[] }
    const emailOf = () =>
      Effect.sync(() => {
        state.readings += 1
        return addresses[Math.min(state.readings, addresses.length) - 1]
      })
    const context = Context.make(ReadSetCache, store.cache).pipe(
      Context.add(ForeignWrites, {
        ...ForeignWrites.defaultValue(),
        catchUp: Effect.succeed('current' as const),
      }),
      Context.add(AuthRepository, { findUserEmailById: emailOf } as never),
      Context.add(DataSourceRepository, { fetchUserAccessRoles: () => Effect.succeed([]) } as never)
    )
    const hono = new Hono()
      .use('*', domainContextMiddleware(context as unknown as DomainContext))
      .use('*', async (c, next) => {
        c.set('session' as never, { userId: 'u-1' } as never)
        c.set('tableName' as never, 'orders' as never)
        c.set('tableId' as never, '1' as never)
        c.set('userRole' as never, 'member' as never)
        c.set('userGroups' as never, [] as never)
        await next()
      })
      .get('/api/tables/orders/aggregate', (c) =>
        keptRead(c, ruled, 'figures', async () => {
          state.ran += 1
          const email = await runDomainPromise(c, findUserEmailById('u-1') as never)
          state.seen.push(String(email))
          return c.json({ owner: email })
        })
      )
    const ask = (query = '', env?: object) =>
      hono.fetch(new Request(`http://shop.example/api/tables/orders/aggregate${query}`), env)
    return { ask, state, size: store.size }
  }

  test('the reads one request makes together for her read her again once between them', async () => {
    const { ask, state, size } = serveChanging(['ada@example.com'])
    const together = batchedReadCallerEnv({ userId: 'u-1' } as never, undefined, undefined)
    await ask('?part=1', together)
    await ask('?part=2', together)
    // Her address for each read's fingerprint, and once more for the two of them.
    expect(state.readings).toBe(3)
    expect(size()).toBe(2)
    // Two reads asked apart each read her again.
    await ask('?part=3')
    await ask('?part=4')
    expect(state.readings).toBe(7)
  })

  test('the handler answers for the reader her fingerprint was taken of', async () => {
    const { ask, state } = serveChanging(['ada@example.com', 'bob@example.com'])
    const answer = await ask()
    expect(await answer.json()).toEqual({ owner: 'ada@example.com' })
    expect(state.seen).toEqual(['ada@example.com'])
  })

  test('an answer made while she changed is handed back and not kept', async () => {
    const { ask, state, size } = serveChanging(['ada@example.com', 'bob@example.com'])
    await ask()
    expect(size()).toBe(0)
    // She reads the same from here on: the next answer is kept, and served again.
    const next = await ask()
    expect(await next.json()).toEqual({ owner: 'bob@example.com' })
    expect(size()).toBe(1)
    await ask()
    expect(state.ran).toBe(2)
  })
})

/** A read answering `values` in turn, then the last one for good, counting its readings. */
const counted = (values: readonly string[]) => {
  const state = { readings: 0 }
  const read = Effect.sync(() => {
    state.readings += 1
    return values[Math.min(state.readings, values.length) - 1]
  })
  return { state, read }
}

const scoped = (scope: string) => ({ kind: 'assignments', scope }) as const

describe('requestMemoryOf', () => {
  const fact = { kind: 'email' } as const
  test('a fact is read once, whoever asks, when the request publishes no memory', async () => {
    const { facts } = requestMemoryOf(undefined, () => {})
    const { state, read } = counted(['one', 'two'])
    const first = await Effect.runPromise(facts.remember(fact, 'u-1', read))
    const second = await Effect.runPromise(facts.remember(fact, 'u-1', read))
    expect([first, second]).toEqual(['one', 'one'])
    expect(state.readings).toBe(1)
  })

  test('two askers at once are given the same reading', async () => {
    const { facts } = requestMemoryOf(undefined, () => {})
    const { read } = counted(['one', 'two'])
    const slow = Effect.flatMap(Effect.sleep('5 millis'), () => read)
    const both = await Effect.runPromise(
      Effect.all([facts.remember(fact, 'u-1', slow), facts.remember(fact, 'u-1', slow)], {
        concurrency: 2,
      })
    )
    expect(new Set(both).size).toBe(1)
  })

  test('a fact about someone else, or of another scope, is its own', async () => {
    const { facts } = requestMemoryOf(undefined, () => {})
    const { read } = counted(['one', 'two', 'three'])
    expect(await Effect.runPromise(facts.remember(scoped('a'), 'u-1', read))).toBe('one')
    expect(await Effect.runPromise(facts.remember(scoped('b'), 'u-1', read))).toBe('two')
    expect(await Effect.runPromise(facts.remember(scoped('a'), 'u-2', read))).toBe('three')
    expect(await Effect.runPromise(facts.remember(scoped('a'), 'u-1', read))).toBe('one')
  })

  test('a reading that fails is noted and read again by the next asker', async () => {
    const noted = { count: 0 }
    const { facts } = requestMemoryOf(undefined, () => {
      noted.count += 1
    })
    const failed = await Effect.runPromise(
      Effect.result(facts.remember(fact, 'u-1', Effect.fail(new DirectoryDown())))
    )
    expect(failed._tag).toBe('Failure')
    expect(noted.count).toBe(1)
    expect(await Effect.runPromise(facts.remember(fact, 'u-1', Effect.succeed('one')))).toBe('one')
  })

  test('a fact is asked of the request’s published memory when it has one', async () => {
    const asked: string[] = []
    const outer = {
      remember: ((given, _userId, read) => {
        asked.push(given.kind)
        return read
      }) as CallerFacts['remember'],
    }
    const { facts } = requestMemoryOf(outer, () => {})
    const { state, read } = counted(['one', 'two'])
    await Effect.runPromise(facts.remember(fact, 'u-1', read))
    await Effect.runPromise(facts.remember(fact, 'u-1', read))
    expect(asked).toEqual(['email'])
    expect(state.readings).toBe(1)
  })

  test('once closed, every fact is read as it stands', async () => {
    const { facts, close } = requestMemoryOf(undefined, () => {})
    const { read } = counted(['one', 'two'])
    await Effect.runPromise(facts.remember(fact, 'u-1', read))
    close()
    expect(await Effect.runPromise(facts.remember(fact, 'u-1', read))).toBe('two')
  })
})

describe('keptRead, for an answer the store would not take', () => {
  test('an answer larger than the store admits is handed back and not kept', async () => {
    const store = makeReadSetStore({ generationOf: () => 1, budgetBytes: 400 })
    const context = Context.make(ReadSetCache, store.cache).pipe(
      Context.add(ForeignWrites, {
        ...ForeignWrites.defaultValue(),
        catchUp: Effect.succeed('current' as const),
      })
    )
    const body = { rows: 'x'.repeat(200) }
    const hono = new Hono()
      .use('*', domainContextMiddleware(context as unknown as DomainContext))
      .use('*', async (c, next) => {
        c.set('session' as never, { userId: 'u-1' } as never)
        c.set('tableName' as never, 'orders' as never)
        c.set('userRole' as never, 'member' as never)
        c.set('userGroups' as never, [] as never)
        await next()
      })
      .get('/api/tables/orders/aggregate', (c) => keptRead(c, app, 'figures', () => c.json(body)))
    const answer = await hono.fetch(new Request('http://shop.example/api/tables/orders/aggregate'))
    expect(await answer.json()).toEqual(body)
    expect(store.size()).toBe(0)
  })
})

/** A signed-in reader's session cookie, as her browser sends it. */
const SESSION = 'better-auth.session_token=tok.sig'

/**
 * A server keeping a records list, read by the account `userId` names, in the
 * languages the shop declares; the store's generation of `orders` is `write`'s.
 */
const serveRecords = () => {
  const generation = { orders: 1 }
  const store = makeReadSetStore({ generationOf: () => generation.orders })
  const context = Context.make(ReadSetCache, store.cache).pipe(
    Context.add(ForeignWrites, {
      ...ForeignWrites.defaultValue(),
      catchUp: Effect.succeed('current' as const),
    })
  )
  const shop = {
    ...app,
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    },
  } as unknown as App
  const ran: string[] = []
  const hono = new Hono()
    .use('*', domainContextMiddleware(context as unknown as DomainContext))
    .use('*', async (c, next) => {
      const userId = c.req.header('x-test-account')
      if (userId !== undefined) c.set('session' as never, { userId } as never)
      c.set('tableName' as never, 'orders' as never)
      c.set('tableId' as never, '1' as never)
      c.set('userRole' as never, 'member' as never)
      c.set('userGroups' as never, [] as never)
      await next()
    })
    .use('*', servesRecordLanguage(shop))
    .get('/api/tables/orders/records', (c) =>
      keptRead(c, shop, 'page', () => {
        const asked = `${c.req.header('x-test-account') ?? 'visitor'} ${c.req.query('sort') ?? ''} ${recordReadLanguageOf(c) ?? ''}`
        ran.push(asked)
        return c.json({ asked, run: ran.length })
      })
    )
  const ask = async (headers: Readonly<Record<string, string>>, query = '') => {
    const response = await hono.fetch(
      new Request(`http://shop.example/api/tables/orders/records${query}`, { headers })
    )
    return (await response.json()) as { readonly asked: string; readonly run: number }
  }
  return {
    ask,
    ran,
    write: () => {
      generation.orders += 1
    },
  }
}

/** Ana, signed in through her browser. */
const ANA = { cookie: SESSION, 'x-test-account': 'u-ana' }

describe('keptRead, a records read a signed-in reader asks with her session cookie', () => {
  test('is kept: asked again with nothing written, it is not read again', async () => {
    const { ask, ran } = serveRecords()
    const first = await ask(ANA, '?sort=total:desc')
    const again = await ask(ANA, '?sort=total:desc')
    expect(again).toEqual(first)
    expect(ran).toHaveLength(1)
  })

  test('is read again once a write moved its table’s generation', async () => {
    const { ask, ran, write } = serveRecords()
    await ask(ANA, '?sort=total:desc')
    write()
    const after = await ask(ANA, '?sort=total:desc')
    expect(after.run).toBe(2)
    expect(ran).toHaveLength(2)
  })

  test('is kept per question: another sort, filter or window is read on its own', async () => {
    const { ask, ran } = serveRecords()
    await ask(ANA, '?sort=total:desc')
    await ask(ANA, '?sort=total:asc')
    await ask(ANA, '?sort=total:desc&limit=10')
    await ask(ANA, '?sort=total:desc&format=display&timezone=Europe%2FParis')
    await ask(ANA, '?sort=total:desc&timezone=Asia%2FTokyo&format=display')
    expect(ran).toHaveLength(5)
  })

  test('is kept per language: a French reader is never answered the English list', async () => {
    const { ask, ran } = serveRecords()
    const english = await ask({ ...ANA, 'accept-language': 'en' })
    const french = await ask({ ...ANA, 'accept-language': 'fr' })
    const byQuery = await ask(ANA, '?lang=fr')
    expect(english.asked).toEndWith(' en')
    expect(french.asked).toEndWith(' fr')
    expect(byQuery.asked).toEndWith(' fr')
    expect(ran).toHaveLength(2 + 1)
  })

  test('is kept per account: another reader’s same question is read for her', async () => {
    const { ask, ran } = serveRecords()
    await ask(ANA, '?sort=total:desc')
    const ben = await ask({ cookie: SESSION, 'x-test-account': 'u-ben' }, '?sort=total:desc')
    expect(ben.asked).toStartWith('u-ben')
    expect(ran).toHaveLength(2)
  })

  test('a floor no write has reached is read live and replaces nothing kept', async () => {
    const { ask, ran } = serveRecords()
    await ask(ANA)
    await ask({ ...ANA, 'x-sovrium-min-generation': JSON.stringify({ orders: 99 }) })
    await ask(ANA)
    expect(ran).toHaveLength(2)
  })

  test('a read-ahead says nothing the answer depends on: it meets the read it runs ahead of', async () => {
    const { ask, ran } = serveRecords()
    await ask({ ...ANA, 'x-sovrium-prefetch': '1' })
    await ask(ANA)
    expect(ran).toHaveLength(1)
  })
})

describe('keptRead, a records read carried by anything but one session cookie', () => {
  test.each([
    ['an API key', { 'x-api-key': 'key_abc', 'x-test-account': 'u-ana' }],
    ['an API key beside her cookie', { ...ANA, 'x-api-key': 'key_abc' }],
    ['a bearer token', { authorization: 'Bearer tok', 'x-test-account': 'u-ana' }],
    ['a bearer token beside her cookie', { ...ANA, authorization: 'Bearer tok' }],
    [
      'two session cookies',
      { ...ANA, cookie: `${SESSION}; __Secure-better-auth.session_token=other.sig` },
    ],
    ['a visitor', {}],
    ['a visitor’s stray session cookie', { cookie: SESSION }],
  ])('is read on every request: %s', async (_, headers) => {
    const { ask, ran } = serveRecords()
    await ask(headers, '?sort=total:desc')
    await ask(headers, '?sort=total:desc')
    expect(ran).toHaveLength(2)
  })
})
