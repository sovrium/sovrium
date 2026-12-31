/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { rememberedForCaller, type CallerFacts } from '@/application/ports/services/identity-stamp'
import { domainContextMiddleware, runDomainPromise } from '@/infrastructure/server/request-services'
import {
  adoptBatchedReadSession,
  batchedReadCallerEnv,
  batchedReadCallerOf,
} from './batched-read-caller'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const session = (userId: string) => ({ userId, token: 't' }) as unknown as UserSession

const failing = async (): Promise<string> => {
  throw new Error('blip')
}

const callerOf = () =>
  batchedReadCallerOf(batchedReadCallerEnv(session('u-1'), undefined, undefined))!

describe('batchedReadCallerOf', () => {
  test('finds the caller only on an env the batch made', () => {
    const env = batchedReadCallerEnv(session('u-1'), undefined, undefined)
    expect(batchedReadCallerOf(env)?.session?.userId).toBe('u-1')
    expect(batchedReadCallerOf({ server: {} })).toBeUndefined()
    expect(batchedReadCallerOf(undefined)).toBeUndefined()
    expect(batchedReadCallerOf({ 'sovrium.batched-read-caller': { session: {} } })).toBeUndefined()
  })

  test('never hands the synthetic visitor principal on', () => {
    expect(
      batchedReadCallerOf(batchedReadCallerEnv(session('guest'), undefined, undefined))?.session
    ).toBeUndefined()
    expect(
      batchedReadCallerOf(batchedReadCallerEnv(undefined, undefined, undefined))?.session
    ).toBeUndefined()
  })
})

/** What a request answers for `env`: whether it adopted, and the session it then holds. */
const adoptedOn = async (env: unknown) => {
  const hono = new Hono<{ Variables: { session?: UserSession } }>().get('/', (c) =>
    c.json({ adopted: adoptBatchedReadSession(c), userId: c.get('session')?.userId ?? null })
  )
  return (await hono.fetch(new Request('http://x/'), env)).json()
}

describe('adoptBatchedReadSession', () => {
  test("sets the batch's session on a read the batch dispatched", async () => {
    expect(await adoptedOn(batchedReadCallerEnv(session('u-1'), undefined, undefined))).toEqual({
      adopted: true,
      userId: 'u-1',
    })
  })

  test('adopts nothing for any other request, a visitor batch, or a batch with no session', async () => {
    const none = { adopted: false, userId: null }
    expect(await adoptedOn({ server: {} })).toEqual(none)
    expect(await adoptedOn(undefined)).toEqual(none)
    expect(await adoptedOn(batchedReadCallerEnv(session('guest'), undefined, undefined))).toEqual(
      none
    )
    expect(await adoptedOn(batchedReadCallerEnv(undefined, undefined, undefined))).toEqual(none)
  })
})

/** A batch's caller memory that answers every fact as `remembered`. */
const batchMemory: CallerFacts = {
  remember: <A, E, R>(_fact: unknown, _userId: string, _read: Effect.Effect<A, E, R>) =>
    Effect.succeed('remembered' as A),
}

/** The role a read dispatched with `env` reads for `u-1`: from its batch's memory, or `live`. */
const roleReadOn = async (env: unknown) => {
  const hono = new Hono()
    .use('*', domainContextMiddleware(Context.empty() as unknown as DomainContext))
    .get('/', async (c) => {
      adoptBatchedReadSession(c)
      return c.json({
        role: await runDomainPromise(
          c,
          rememberedForCaller({ kind: 'role' }, 'u-1', Effect.succeed('live'))
        ),
      })
    })
  return (await hono.fetch(new Request('http://x/'), env)).json()
}

describe("a read's caller memory", () => {
  test("a read that adopts its batch's session reads its caller from the batch's memory", async () => {
    expect(await roleReadOn(batchedReadCallerEnv(session('u-1'), batchMemory, undefined))).toEqual({
      role: 'remembered',
    })
  })

  test('a batch without a memory, a visitor batch, or any other request reads live', async () => {
    const live = { role: 'live' }
    expect(await roleReadOn(batchedReadCallerEnv(session('u-1'), undefined, undefined))).toEqual(
      live
    )
    expect(
      await roleReadOn(batchedReadCallerEnv(session('guest'), batchMemory, undefined))
    ).toEqual(live)
    expect(await roleReadOn(batchedReadCallerEnv(undefined, batchMemory, undefined))).toEqual(live)
    expect(await roleReadOn({ server: {} })).toEqual(live)
  })
})

describe('once', () => {
  test('reads a fact once per scope and key, and shares it', async () => {
    const caller = callerOf()
    const scope = {}
    let reads = 0
    const read = async () => {
      reads += 1
      return 'admin'
    }
    const answers = await Promise.all([
      caller.once(scope, 'role', read),
      caller.once(scope, 'role', read),
      caller.once(scope, 'role', read),
    ])
    expect(answers).toEqual(['admin', 'admin', 'admin'])
    expect(reads).toBe(1)
  })

  test('keeps scopes, keys and batches apart', async () => {
    let reads = 0
    const read = async () => ++reads
    const caller = callerOf()
    const scope = {}
    await caller.once(scope, 'role', read)
    await caller.once(scope, 'groups', read)
    await caller.once({}, 'role', read)
    await callerOf().once(scope, 'role', read)
    expect(reads).toBe(4)
  })

  test('never shares a failed reading: the next read asks again', async () => {
    const caller = callerOf()
    const scope = {}
    await expect(caller.once(scope, 'role', failing)).rejects.toThrow('blip')
    expect(await caller.once(scope, 'role', async () => 'member')).toBe('member')
  })

  test('a reader waiting on a reading that fails reads for itself', async () => {
    const caller = callerOf()
    const scope = {}
    const first = caller.once(scope, 'role', failing)
    const second = caller.once(scope, 'role', async () => 'member')
    await expect(first).rejects.toThrow('blip')
    expect(await second).toBe('member')
  })
})
