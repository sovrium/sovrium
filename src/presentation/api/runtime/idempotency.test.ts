/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { publishReach } from '@/infrastructure/logging/request-effect'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import {
  answerOnce,
  IDEMPOTENCY_MAX_ANSWER_BYTES,
  IDEMPOTENCY_WINDOW_MS,
  makeIdempotencyStore,
  type IdempotencyStore,
  type ReplayableAnswer,
} from './idempotency'
import { IDEMPOTENCY_VISITOR_COOKIE } from './idempotency-caller'
import { fingerprintOf, readIdempotencyKey, withoutIdempotencyField } from './idempotency-key'

const KEY = 'contact-0001-render-abcdef'

/** The cookie one anonymous visitor's browser carries. */
const MARGOT_BROWSER = `${IDEMPOTENCY_VISITOR_COOKIE}=${'m'.repeat(43)}`

const answer = (status = 201): ReplayableAnswer => ({
  status,
  headers: [['content-type', 'application/json']],
  body: new TextEncoder().encode('{"submissionId":"s-1"}').buffer,
})

/** A store whose clock the test moves. */
const storeAt = (options: { readonly maxKeys?: number; readonly maxBytes?: number } = {}) => {
  const clock = { now: 1_000_000 }
  const store = makeIdempotencyStore({ now: () => clock.now, ...options })
  return { clock, store }
}

/** Admit and settle one request as a success. */
const succeed = (store: IdempotencyStore, storeKey: string, fingerprint = 'f-1'): void => {
  const admission = store.admit(storeKey, fingerprint)
  if (admission.kind !== 'proceed') throw new Error(`expected proceed, got ${admission.kind}`)
  admission.settle(answer())
}

describe('readIdempotencyKey', () => {
  test('reads the header, which wins over the body field', () => {
    expect(readIdempotencyKey(KEY, 'another-key-from-the-body')).toEqual({ kind: 'key', key: KEY })
  })

  test('falls back to the body field when no header is sent', () => {
    expect(readIdempotencyKey(undefined, KEY)).toEqual({ kind: 'key', key: KEY })
  })

  test('is absent when neither carries one', () => {
    expect(readIdempotencyKey(undefined, undefined)).toEqual({ kind: 'absent' })
  })

  test.each([
    ['too short', 'short'],
    ['too long', 'k'.repeat(129)],
    ['spaces', 'contact key with spaces 0001'],
    ['a dot', 'contact.key.0001.render'],
    ['empty', ''],
  ])('refuses a key with %s', (_label, key) => {
    expect(readIdempotencyKey(key, undefined)).toEqual({ kind: 'invalid' })
  })

  test('accepts the bounds: 16 and 128 characters', () => {
    expect(readIdempotencyKey('a'.repeat(16), undefined).kind).toBe('key')
    expect(readIdempotencyKey('a'.repeat(128), undefined).kind).toBe('key')
  })

  test('refuses a body field that is not a string', () => {
    expect(readIdempotencyKey(undefined, ['a'.repeat(20)])).toEqual({ kind: 'invalid' })
  })
})

describe('fingerprintOf', () => {
  test('is the same whatever the order of the values', () => {
    expect(fingerprintOf({ name: 'Margot', email: 'm@fr.example' })).toBe(
      fingerprintOf({ email: 'm@fr.example', name: 'Margot' })
    )
  })

  test('differs when a value differs', () => {
    expect(fingerprintOf({ name: 'Margot' })).not.toBe(fingerprintOf({ name: 'Hugo' }))
  })

  test('compares files by name, type and size only', () => {
    const a = new File(['abcd'], 'cv.pdf', { type: 'application/pdf' })
    const b = new File(['wxyz'], 'cv.pdf', { type: 'application/pdf' })
    const c = new File(['abcde'], 'cv.pdf', { type: 'application/pdf' })
    expect(fingerprintOf({ cv: a })).toBe(fingerprintOf({ cv: b }))
    expect(fingerprintOf({ cv: a })).not.toBe(fingerprintOf({ cv: c }))
  })
})

describe('withoutIdempotencyField', () => {
  test('drops the key field and keeps every value', () => {
    expect(withoutIdempotencyField({ name: 'Margot', _idempotency: KEY })).toEqual({
      name: 'Margot',
    })
  })
})

describe('makeIdempotencyStore', () => {
  test('replays a success within the window', () => {
    const { store } = storeAt()
    succeed(store, 'forms:contact:anonymous:k')
    expect(store.admit('forms:contact:anonymous:k', 'f-1').kind).toBe('replay')
  })

  test('forgets a success once the window has passed', () => {
    const { clock, store } = storeAt()
    succeed(store, 'forms:contact:anonymous:k')
    clock.now += IDEMPOTENCY_WINDOW_MS - 1
    expect(store.admit('forms:contact:anonymous:k', 'f-1').kind).toBe('replay')
    clock.now += 1
    expect(store.admit('forms:contact:anonymous:k', 'f-1').kind).toBe('proceed')
  })

  test('refuses the same key with another body', () => {
    const { store } = storeAt()
    succeed(store, 'forms:contact:anonymous:k')
    expect(store.admit('forms:contact:anonymous:k', 'f-2').kind).toBe('mismatch')
  })

  test('a refused request frees its key', () => {
    const { store } = storeAt()
    const first = store.admit('forms:contact:anonymous:k', 'f-1')
    if (first.kind !== 'proceed') throw new Error('expected proceed')
    first.settle(undefined)
    expect(store.admit('forms:contact:anonymous:k', 'f-2').kind).toBe('proceed')
  })

  test('a duplicate in flight waits for the first answer', async () => {
    const { store } = storeAt()
    const first = store.admit('forms:contact:anonymous:k', 'f-1')
    const second = store.admit('forms:contact:anonymous:k', 'f-1')
    if (first.kind !== 'proceed' || second.kind !== 'wait') throw new Error('expected proceed/wait')
    first.settle(answer())
    expect((await second.done)?.status).toBe(201)
  })

  test('a different body in flight is refused at once', () => {
    const { store } = storeAt()
    store.admit('forms:contact:anonymous:k', 'f-1')
    expect(store.admit('forms:contact:anonymous:k', 'f-2').kind).toBe('mismatch')
  })

  test('keys are scoped: another caller is processed as new', () => {
    const { store } = storeAt()
    succeed(store, 'forms:contact:anonymous:k')
    expect(store.admit('forms:contact:user-42:k', 'f-1').kind).toBe('proceed')
  })

  test('holds at most maxKeys, the oldest dropped first', () => {
    const { store } = storeAt({ maxKeys: 2 })
    succeed(store, 'a')
    succeed(store, 'b')
    succeed(store, 'c')
    expect(store.size()).toBe(2)
    expect(store.admit('a', 'f-1').kind).toBe('proceed')
  })

  test('holds at most maxBytes of answers, the oldest dropped first', () => {
    const size = answer().body.byteLength
    const { store } = storeAt({ maxBytes: size * 2 })
    succeed(store, 'a')
    succeed(store, 'b')
    succeed(store, 'c')
    expect(store.size()).toBe(2)
    expect(store.admit('a', 'f-1').kind).toBe('proceed')
    expect(store.admit('c', 'f-1').kind).toBe('replay')
  })

  test('a request still in flight after the window no longer holds its key', () => {
    const { clock, store } = storeAt()
    const stuck = store.admit('a', 'f-1')
    clock.now += IDEMPOTENCY_WINDOW_MS
    expect(store.admit('a', 'f-1').kind).toBe('proceed')
    // The stuck request answering late does not overwrite the newer one's entry.
    if (stuck.kind === 'proceed') stuck.settle(answer())
    expect(store.admit('a', 'f-1').kind).toBe('wait')
  })

  test('evicts expired entries on each write', () => {
    const { clock, store } = storeAt()
    succeed(store, 'a')
    succeed(store, 'b')
    clock.now += IDEMPOTENCY_WINDOW_MS
    succeed(store, 'c')
    expect(store.size()).toBe(1)
  })
})

/** A route's program, run. */
const answered = (program: Effect.Effect<Response>) => Effect.runPromise(program)

/** A route counting its runs, answering 201 — or 400 when the body says so. */
const routeWith = (store: IdempotencyStore) => {
  const runs = { count: 0 }
  const app = new Hono().post('/submit', async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>
    return answered(
      answerOnce(
        c,
        { scope: { app: {}, kind: 'forms', name: 'contact', userId: undefined }, body },
        (values) =>
          Effect.sync((): Response => {
            runs.count += 1
            if (values['refuse'] === true) return c.json({ error: 'refused' }, 400)
            return c.json({ run: runs.count, values }, 201)
          }),
        store
      )
    )
  })
  const post = (body: Record<string, unknown>, key?: string, cookie = MARGOT_BROWSER) =>
    app.request('/submit', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie,
        ...(key === undefined ? {} : { 'idempotency-key': key }),
      },
      body: JSON.stringify(body),
    })
  return { runs, post }
}

describe('answerOnce', () => {
  test('replays the first answer, marked as a replay, without running again', async () => {
    const { runs, post } = routeWith(storeAt().store)
    const first = await post({ name: 'Margot' }, KEY)
    const second = await post({ name: 'Margot' }, KEY)
    expect(second.status).toBe(201)
    expect(await second.json()).toEqual(await first.json())
    expect(first.headers.get('idempotency-replayed')).toBeNull()
    expect(second.headers.get('idempotency-replayed')).toBe('true')
    expect(runs.count).toBe(1)
  })

  test('never hands the key field to the run', async () => {
    const { post } = routeWith(storeAt().store)
    const response = await post({ name: 'Margot', _idempotency: KEY })
    expect(((await response.json()) as { values: unknown }).values).toEqual({ name: 'Margot' })
  })

  test('refuses a reused key with another body with 422 IDEMPOTENCY_MISMATCH', async () => {
    const { runs, post } = routeWith(storeAt().store)
    await post({ name: 'Margot' }, KEY)
    const reused = await post({ name: 'Hugo' }, KEY)
    expect(reused.status).toBe(422)
    expect(((await reused.json()) as { code: string }).code).toBe('IDEMPOTENCY_MISMATCH')
    expect(runs.count).toBe(1)
  })

  test('refuses a malformed key with 400 and runs nothing', async () => {
    const { runs, post } = routeWith(storeAt().store)
    expect((await post({ name: 'Margot' }, 'short')).status).toBe(400)
    expect(runs.count).toBe(0)
  })

  test('runs every request that carries no key', async () => {
    const { runs, post } = routeWith(storeAt().store)
    await post({ name: 'Margot' })
    await post({ name: 'Margot' })
    expect(runs.count).toBe(2)
  })

  test('a refused request does not hold its key', async () => {
    const { runs, post } = routeWith(storeAt().store)
    expect((await post({ refuse: true }, KEY)).status).toBe(400)
    const corrected = await post({ name: 'Margot' }, KEY)
    expect(corrected.status).toBe(201)
    expect(corrected.headers.get('idempotency-replayed')).toBeNull()
    expect(runs.count).toBe(2)
  })

  test('an answer too large to keep holds no key', async () => {
    const runs = { count: 0 }
    const { store } = storeAt()
    const app = new Hono().post('/submit', (c) =>
      answered(
        answerOnce(
          c,
          { scope: { app: {}, kind: 'automations', name: 'export', userId: undefined }, body: {} },
          () =>
            Effect.sync(() => {
              runs.count += 1
              return c.text('x'.repeat(IDEMPOTENCY_MAX_ANSWER_BYTES + 1), 200)
            }),
          store
        )
      )
    )
    const post = () =>
      app.request('/submit', {
        method: 'POST',
        headers: { 'idempotency-key': KEY, cookie: MARGOT_BROWSER },
      })
    expect((await post()).status).toBe(200)
    expect((await post()).headers.get('idempotency-replayed')).toBeNull()
    expect(runs.count).toBe(2)
  })

  test('a replay keeps the success notice cookie and drops every other cookie', async () => {
    const { store } = storeAt()
    const app = new Hono().post('/submit', (c) =>
      answered(
        answerOnce(
          c,
          { scope: { app: {}, kind: 'forms', name: 'contact', userId: undefined }, body: {} },
          () =>
            Effect.sync(() => {
              const response = c.redirect('/thanks', 303)
              response.headers.append('set-cookie', 'sovrium_form_flash=thanks; Path=/')
              response.headers.append('set-cookie', 'other=first-caller; Path=/')
              return response
            }),
          store
        )
      )
    )
    const post = () =>
      app.request('/submit', {
        method: 'POST',
        headers: { 'idempotency-key': KEY, cookie: MARGOT_BROWSER },
      })
    await post()
    const replay = await post()
    expect(replay.status).toBe(303)
    expect(replay.headers.get('idempotency-replayed')).toBe('true')
    expect(replay.headers.getSetCookie()).toEqual(['sovrium_form_flash=thanks; Path=/'])
  })

  test('two concurrent duplicates run once and share the answer', async () => {
    const { runs, post } = routeWith(storeAt().store)
    const [left, right] = await Promise.all([
      post({ name: 'Margot' }, KEY),
      post({ name: 'Margot' }, KEY),
    ])
    expect(await left.json()).toEqual(await right.json())
    expect(runs.count).toBe(1)
  })
})

describe('answerOnce across visitors', () => {
  test('a second browser sending the same key gets an answer of its own', async () => {
    const { runs, post } = routeWith(storeAt().store)
    await post({ name: 'Margot' }, KEY)
    const hugo = await post(
      { name: 'Hugo' },
      KEY,
      `${IDEMPOTENCY_VISITOR_COOKIE}=${'h'.repeat(43)}`
    )
    expect(hugo.status).toBe(201)
    expect(hugo.headers.get('idempotency-replayed')).toBeNull()
    expect(runs.count).toBe(2)
  })

  test('a browser with no id is handed one with its answer, and its repeat under it is replayed', async () => {
    const { runs, post } = routeWith(storeAt().store)
    const first = await post({ name: 'Margot' }, KEY, '')
    const minted = first.headers.getSetCookie()[0]?.split(';')[0] ?? ''
    expect(minted).toStartWith(`${IDEMPOTENCY_VISITOR_COOKIE}=`)
    const again = await post({ name: 'Margot' }, KEY, minted)
    expect(again.headers.get('idempotency-replayed')).toBe('true')
    expect(again.headers.getSetCookie()).toEqual([])
    expect(runs.count).toBe(1)
  })

  test('two duplicates fired at once from a browser with no id run once', async () => {
    const { runs, post } = routeWith(storeAt().store)
    const [left, right] = await Promise.all([
      post({ name: 'Margot' }, KEY, ''),
      post({ name: 'Margot' }, KEY, ''),
    ])
    expect(await left.json()).toEqual(await right.json())
    expect(runs.count).toBe(1)
  })

  test('a browser with no id is not answered from another such browser once that answer settled', async () => {
    const { runs, post } = routeWith(storeAt().store)
    await post({ name: 'Margot' }, KEY, '')
    const hugo = await post({ name: 'Hugo' }, KEY, '')
    expect(hugo.status).toBe(201)
    expect(hugo.headers.get('idempotency-replayed')).toBeNull()
    expect(runs.count).toBe(2)
  })
})

const ORGANIZED = { name: 'printer', auth: { strategies: [], organizations: {} }, tables: [] }
const inOrganization = (id: string) =>
  reachOfOrganization(ORGANIZED as never, { id, holder: { userId: 'u-1', role: 'member' } })

/** The keys one request is admitted under, sent by `userId` while the request reaches `reach`. */
const keysOf = async (userId: string | undefined, reach: OrganizationReach) => {
  const asked: Array<readonly [string, string | undefined]> = []
  const { store } = storeAt()
  const watched: IdempotencyStore = {
    ...store,
    admit: (storeKey, fingerprint, joinKey) => {
      asked.push([storeKey, joinKey])
      return store.admit(storeKey, fingerprint, joinKey)
    },
  }
  const app = new Hono()
    .use('*', domainContextMiddleware(Context.empty() as never))
    .post('/submit', (c) => {
      publishReach(c, reach)
      const scope = { kind: 'forms', name: 'contact', userId, app: ORGANIZED as never } as const
      return answered(
        answerOnce(c, { scope, body: {} }, () => Effect.sync(() => c.json({}, 201)), watched)
      )
    })
  await app.request('/submit', { method: 'POST', headers: { 'idempotency-key': KEY } })
  return asked[0]!
}

describe('answerOnce across the organisations of one person', () => {
  test('each organisation she works in holds the key on its own', async () => {
    const [inA] = await keysOf('u-1', inOrganization('org-a'))
    const [inB] = await keysOf('u-1', inOrganization('org-b'))
    expect(inA).toBe(`forms:contact:u-1:org-a:${KEY}`)
    expect(inB).toBe(`forms:contact:u-1:org-b:${KEY}`)
  })

  test('two requests still running meet within one organisation alone', async () => {
    const [, joinedInA] = await keysOf(undefined, inOrganization('org-a'))
    expect(joinedInA).toEndWith(`:org-a:${KEY}`)
  })

  test('an app serving no organisation keeps the keys it had, to the byte', async () => {
    expect(await keysOf('u-1', NEUTRAL_REACH)).toEqual([`forms:contact:u-1:${KEY}`, undefined])
    const [storeKey, joinKey] = await keysOf(undefined, NEUTRAL_REACH)
    expect(storeKey).toMatch(new RegExp(`^forms:contact:anonymous:[A-Za-z0-9_-]{43}:${KEY}$`))
    expect(joinKey).toMatch(new RegExp(`^forms:contact:unidentified@[^:]*(:[^:]*)*:${KEY}$`))
    expect(joinKey).not.toContain('org-')
  })
})

describe('IdempotencyStore join key', () => {
  test('a request joins an in-flight duplicate at its join key, with the same values only', () => {
    const { store } = storeAt()
    const first = store.admit('anonymous:a:k', 'f-1', 'unidentified@ip:k')
    expect(first.kind).toBe('proceed')
    expect(store.admit('anonymous:b:k', 'f-1', 'unidentified@ip:k').kind).toBe('wait')
    expect(store.admit('anonymous:c:k', 'f-2', 'unidentified@ip:k').kind).toBe('proceed')
  })

  test('a settled answer is held under its own key, not its join key', () => {
    const { store } = storeAt()
    const first = store.admit('anonymous:a:k', 'f-1', 'unidentified@ip:k')
    if (first.kind !== 'proceed') throw new Error('expected proceed')
    first.settle(answer())
    expect(store.admit('anonymous:b:k', 'f-1', 'unidentified@ip:k').kind).toBe('proceed')
    expect(store.admit('anonymous:a:k', 'f-1').kind).toBe('replay')
  })
})
