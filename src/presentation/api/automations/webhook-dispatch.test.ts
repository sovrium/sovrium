/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { reachOfNobody } from '@/domain/models/app/auth/organization-reach-service'
import { beganByOperator } from '@/domain/models/app/auth/organization-start-service'
import { answerOnceQueued, dispatchSync } from './webhook-dispatch'
import type {
  RunAutomationError,
  RunAutomationResult,
} from '@/application/use-cases/automations/run-automation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The members the webhook answers read off a Hono context: dependency injection, no mock. */
const fakeContext = (): Context => {
  const store = new Map<string, unknown>([['requestId', 'test-request-id']])
  return {
    get: (key: string) => store.get(key),
    env: {},
    req: {
      method: 'POST',
      path: '/api/automations/sync-orders/webhook',
      raw: new Request('http://localhost/'),
      header: () => undefined,
    },
    body: (body: string, status?: number, headers?: Record<string, string>) =>
      new Response(body, { status: status ?? 200, ...(headers === undefined ? {} : { headers }) }),
    json: (body: unknown, status?: number) =>
      new Response(JSON.stringify(body), {
        status: status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  } as unknown as Context
}

type Settled = Result.Result<RunAutomationResult, RunAutomationError>

const seedFailed: Settled = Result.fail({
  _tag: 'AutomationRegistrySeedError',
  name: 'sync-orders',
  cause: new Error('connection refused'),
})

/** A run that never ends while the test reads its answer. */
const neverEnds = new Promise<Settled>(() => undefined)

describe('answerOnceQueued', () => {
  test('a run that failed before it queued is a start failure, never a 202 naming a made-up run', async () => {
    const response = await answerOnceQueued(fakeContext(), () => Promise.resolve(seedFailed))
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('runId')
  })

  test('an automation gone before its run queued answers as an unknown one', async () => {
    const response = await answerOnceQueued(fakeContext(), () =>
      Promise.resolve(Result.fail({ _tag: 'AutomationNotFound', name: 'sync-orders' }))
    )
    expect(response.status).toBe(404)
  })

  test('a recorded run is answered 202 as its row lands, before the run ends', async () => {
    const response = await answerOnceQueued(fakeContext(), (signals) => {
      signals.onPersisted('run-12')
      return neverEnds
    })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ id: 'run-12', runId: 'run-12' })
  })

  test('a run whose row could not be recorded is a start failure', async () => {
    const response = await answerOnceQueued(fakeContext(), (signals) => {
      signals.onUnrecorded()
      return neverEnds
    })
    expect(response.status).toBe(500)
  })
})

/** Whether the run of a call is begun by the operator, as the run itself reads it. */
const began = (provesSecret: boolean): Promise<boolean> => {
  const seen = { byOperator: false }
  const answered = dispatchSync(
    fakeContext(),
    {
      name: 'sync-orders',
      app: { name: 'shop' } as unknown as App,
      triggerData: {},
      actsAsSystem: true,
      provesSecret,
      trigger: { type: 'webhook' } as never,
    },
    (input) =>
      Effect.map(OrganizationBoundary, (reach) => {
        seen.byOperator = beganByOperator(reach)
        input.onUnrecorded?.()
        return { runId: 'run-12', status: 'failure', actions: {} } as RunAutomationResult
      })
  ).pipe(
    Effect.as(seen),
    Effect.provideService(TemplateEngine, {} as never),
    withinReach(reachOfNobody({ auth: { organizations: {} } }))
  )
  return Effect.runPromise(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the injected run needs the boundary alone, given above, and an unrecorded start never renders a template, so the requirement set is genuinely empty here
    answered as Effect.Effect<typeof seen>
  ).then(({ byOperator }) => byOperator)
}

describe('dispatchSync', () => {
  test('a call that proved the secret begins the run as the operator, any other does not', async () => {
    expect(await began(true)).toBe(true)
    expect(await began(false)).toBe(false)
  })

  const automation = {
    name: 'sync-orders',
    triggers: [{ type: 'webhook' }],
    actions: [],
  } as unknown as NonNullable<App['automations']>[number]
  const app = { name: 'shop', automations: [automation] } as unknown as App

  test('a function call whose run could not be recorded starts nothing and answers a start failure', async () => {
    const ran = { value: false }
    const response = await Effect.runPromise(
      // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the injected run needs no service and an unrecorded start never renders a template, so the requirement set is genuinely empty here
      dispatchSync(
        fakeContext(),
        {
          name: automation.name,
          app,
          triggerData: {},
          actsAsSystem: true,
          provesSecret: false,
          trigger: { type: 'webhook' } as never,
        },
        // A start whose row cannot be recorded, as admission makes it.
        (input) =>
          input.onUnrecorded === undefined
            ? Effect.sync(() => {
                ran.value = true
                return { runId: 'made-up', status: 'success', actions: {} } as RunAutomationResult
              })
            : Effect.sync(() => {
                input.onUnrecorded?.()
                return { runId: 'made-up', status: 'failure', actions: {} } as RunAutomationResult
              })
      ).pipe(Effect.provideService(TemplateEngine, {} as never)) as Effect.Effect<Response>
    )
    expect(response.status).toBe(500)
    expect(ran.value).toBe(false)
  })
})
