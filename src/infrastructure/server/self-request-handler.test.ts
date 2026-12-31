/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  automationCallerKey,
  calledByOf,
  SELF_DISPATCH_ENV_KEY,
  selfDispatchDepth,
  selfDispatchMark,
} from '@/application/ports/services/app-self-dispatch'
import {
  hasSelfRequestHandler,
  installSelfRequestHandler,
  makeSelfRequestSlot,
  selfRequestMarkInScope,
  sendToSelf,
  uninstallSelfRequestHandler,
} from './self-request-handler'

/** The slot of the one server these tests stand for. */
const slot = makeSelfRequestSlot()

describe('a request the app makes to its own origin', () => {
  test('reaches the installed handler with the step headers, no forwarding header, and its depth on env', async () => {
    let seen:
      { readonly headers: Headers; readonly env: unknown; readonly body: string } | undefined
    installSelfRequestHandler(slot, {
      fetch: async (request, env) => {
        seen = { headers: request.headers, env, body: await request.text() }
        return new Response('ok')
      },
      maxRequestBodySize: 1024,
    })
    const response = await sendToSelf(
      slot,
      new URL('https://app.invalid/api/automations/store-lead/webhook'),
      {
        method: 'POST',
        headers: {
          'X-Intake-Key': 'k3y',
          'X-Forwarded-For': '203.0.113.9',
          Forwarded: 'for=203.0.113.9',
          'X-Real-IP': '203.0.113.9',
        },
        body: '{"company":"Acme"}',
      },
      { callDepth: 3 }
    )
    expect(response.status).toBe(200)
    expect(seen?.headers.get('x-intake-key')).toBe('k3y')
    expect(seen?.headers.get('x-forwarded-for')).toBeNull()
    expect(seen?.headers.get('forwarded')).toBeNull()
    expect(seen?.headers.get('x-real-ip')).toBeNull()
    expect(seen?.body).toBe('{"company":"Acme"}')
    expect(selfDispatchDepth(seen?.env)).toBe(3)
  })

  test('a body over the listener cap is refused with 413 before the handler', async () => {
    let reached = false
    installSelfRequestHandler(slot, {
      fetch: () => {
        reached = true
        return new Response('ok')
      },
      maxRequestBodySize: 4,
    })
    const response = await sendToSelf(
      slot,
      new URL('https://app.invalid/hook'),
      { method: 'POST', body: 'too long' },
      { callDepth: 1 }
    )
    expect(response.status).toBe(413)
    expect(reached).toBe(false)
  })

  test('the hop signal reaches the handler request, with a body and without', async () => {
    let signals: readonly AbortSignal[] = []
    installSelfRequestHandler(slot, {
      fetch: (request) => {
        signals = [...signals, request.signal]
        return new Response('ok')
      },
      maxRequestBodySize: 1024,
    })
    const withBody = new AbortController()
    const withoutBody = new AbortController()
    await sendToSelf(
      slot,
      new URL('https://app.invalid/hook'),
      { method: 'POST', body: 'payload', signal: withBody.signal },
      { callDepth: 1 }
    )
    await sendToSelf(
      slot,
      new URL('https://app.invalid/hook'),
      { method: 'GET', signal: withoutBody.signal },
      { callDepth: 1 }
    )
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false])
    withBody.abort()
    withoutBody.abort()
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
  })

  test('an outside request carries no depth', () => {
    expect(selfDispatchDepth({ server: {} })).toBeUndefined()
    expect(selfDispatchDepth(undefined)).toBeUndefined()
  })

  test('the mark names the calling run and hands the chain ledger to the handler', async () => {
    let seen: unknown = undefined
    installSelfRequestHandler(slot, {
      fetch: (_request, env) => {
        seen = env
        return new Response('ok')
      },
      maxRequestBodySize: 1024,
    })
    const noted: string[] = []
    const ledger = {
      record: (values: readonly string[]) => noted.push(...values),
      values: () => noted,
      recordPassword: () => undefined,
      passwords: () => [],
    }
    const caller = { automation: 'provision-node', runId: 'run-7', through: 2 }
    await sendToSelf(
      slot,
      new URL('https://app.invalid/api/automations/node-env/webhook'),
      { method: 'GET' },
      { callDepth: 1, caller, ledger }
    )
    const mark = selfDispatchMark(seen)
    expect(mark?.caller).toEqual(caller)
    mark?.ledger?.record(['cs_live_secret'])
    expect(noted).toEqual(['cs_live_secret'])
    expect(calledByOf(mark)).toEqual({ automation: 'provision-node', runId: 'run-7' })
  })

  test('a malformed caller or ledger on env is dropped, the depth kept', () => {
    const mark = selfDispatchMark({
      [SELF_DISPATCH_ENV_KEY]: { callDepth: 2, caller: { automation: '' }, ledger: { record: 1 } },
    })
    expect(mark).toEqual({ callDepth: 2, recordEventDepth: 0 })
    expect(calledByOf(mark)).toBeUndefined()
    // A caller with an empty name would key every budget as `automation:` and
    // stamp an audit entry with no automation: it is dropped as malformed too.
    expect(
      selfDispatchMark({
        [SELF_DISPATCH_ENV_KEY]: {
          callDepth: 1,
          caller: { automation: '', runId: 'run-1', through: 0 },
        },
      })
    ).toEqual({ callDepth: 1, recordEventDepth: 0 })
    expect(
      calledByOf({ callDepth: 1, caller: { automation: 'a', runId: undefined, through: 0 } })
    ).toBeUndefined()
  })

  test('the per-caller key of an in-process request names the automation, never an address', () => {
    expect(automationCallerKey('poll-leads')).toBe('automation:poll-leads')
  })

  test('the mark is in scope while its own call is answered, and only then', async () => {
    let later: Promise<unknown> | undefined = undefined
    installSelfRequestHandler(slot, {
      fetch: async (request) => {
        const depth = Number(new URL(request.url).searchParams.get('depth'))
        // Two calls answered at once: each yields before reading its scope.
        await Bun.sleep(depth === 1 ? 20 : 5)
        // Work that outlives the call (a hook firing after it answered) reads
        // the scope once the call has returned.
        if (depth === 1) later = Bun.sleep(30).then(() => selfRequestMarkInScope())
        return Response.json({ seen: selfRequestMarkInScope()?.callDepth ?? null })
      },
      maxRequestBodySize: 1024,
    })
    const answers = await Promise.all(
      [1, 2].map(async (depth) => {
        const response = await sendToSelf(
          slot,
          new URL(`https://app.invalid/api/auth/sign-up/email?depth=${String(depth)}`),
          { method: 'GET' },
          { callDepth: depth, recordEventDepth: depth + 1 }
        )
        return response.json()
      })
    )
    expect(answers).toEqual([{ seen: 1 }, { seen: 2 }])
    expect(await later).toBeUndefined()
    // Outside any in-process call there is no mark at all.
    expect(selfRequestMarkInScope()).toBeUndefined()
  })
})

describe('two servers in one process', () => {
  test('each answers its own requests to its own origin, and a stopped one answers none', async () => {
    const first = makeSelfRequestSlot()
    const second = makeSelfRequestSlot()
    installSelfRequestHandler(first, {
      fetch: () => new Response('first'),
      maxRequestBodySize: 1024,
    })
    installSelfRequestHandler(second, {
      fetch: () => new Response('second'),
      maxRequestBodySize: 1024,
    })
    const url = new URL('https://app.invalid/hook')
    expect(await (await sendToSelf(first, url, {}, { callDepth: 1 })).text()).toBe('first')
    expect(await (await sendToSelf(second, url, {}, { callDepth: 1 })).text()).toBe('second')
    uninstallSelfRequestHandler(first)
    expect(hasSelfRequestHandler(first)).toBe(false)
    expect(hasSelfRequestHandler(second)).toBe(true)
    await expect(sendToSelf(first, url, {}, { callDepth: 1 })).rejects.toThrow(
      'this server serves no requests'
    )
  })
})
