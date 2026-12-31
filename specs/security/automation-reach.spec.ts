/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for the operator's limits on what an app's automations reach:
 * disabled action kinds (`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`) and the
 * API-key switch (`SOVRIUM_API_KEYS`)
 *
 * User Story: US-SECURITY-AUTOMATION-REACH
 * Source: docs/user-stories/as-developer/security/automation-reach.md
 * Schema: src/domain/models/process-env/automation-disabled-actions.ts,
 *         src/domain/models/process-env/api-keys-switch.ts
 *
 * Every boot reads its environment at start, so every boot is spawned; the
 * file stays in the default spawn mode for that reason.
 */

/** A dispatch desk whose automations do the steps `steps` lists. */
const dispatchApp = (steps: readonly Record<string, unknown>[]) =>
  ({
    name: 'atelier-dispatch',
    auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
    tables: [
      {
        name: 'shipments',
        fields: [{ name: 'reference', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    automations: [
      {
        name: 'prepare-shipment',
        trigger: { type: 'manual' },
        actions: steps,
      },
    ],
  }) as unknown as AppEncoded

/** The step every desk keeps: writing the shipment down. */
const RECORD_STEP = {
  name: 'noteShipment',
  type: 'record',
  operator: 'create',
  props: { table: 'shipments', data: { reference: 'SHP-2026-0042' } },
} as const

/** A code step working out the parcel weight. */
const CODE_STEP = {
  name: 'weighParcel',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { kilograms: 2.4 } }' },
} as const

/** A step posting the shipment to the carrier. */
const POST_STEP = {
  name: 'bookCarrier',
  type: 'http',
  operator: 'post',
  props: { url: 'https://carrier.example/api/bookings', body: { reference: 'SHP-2026-0042' } },
} as const

/** A step reading the carrier's rates. */
const GET_STEP = {
  name: 'readRates',
  type: 'http',
  operator: 'get',
  props: { url: 'https://carrier.example/api/rates' },
} as const

/** `step` wrapped in a branch inside a loop. */
const nested = (step: Record<string, unknown>) =>
  ({
    name: 'eachParcel',
    type: 'loop',
    operator: 'each',
    props: {
      items: '{{trigger.data.parcels}}',
      actions: [
        {
          name: 'routeParcel',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'abroad',
                condition: {
                  conditions: [
                    { field: '{{loop.item.country}}', operator: 'notEquals', value: 'FR' },
                  ],
                },
                actions: [step],
              },
              { name: 'home', actions: [{ ...RECORD_STEP, name: 'noteDomesticParcel' }] },
            ],
          },
        },
      ],
    },
  }) as const

const DISABLED = 'SOVRIUM_AUTOMATION_DISABLED_ACTIONS'

/** The dispatch desk with an assistant allowed the agent actions `actions` lists. */
const withAssistant = (actions: readonly string[]) =>
  ({
    ...dispatchApp([RECORD_STEP]),
    agents: [
      {
        name: 'shipping-assistant',
        role: 'member',
        systemPrompt: 'Help the dispatch desk note shipments and tell carriers about them.',
        tools: { tables: ['shipments'], actions },
      },
    ],
  }) as unknown as AppEncoded

/** The ways a script may book the carrier: straight, or in a loop or a branch it builds. */
const BOOKING_ROADS = [
  'direct',
  'loop',
  'branch',
  'loop in a branch',
  'branch in a loop',
  'loop in a loop',
] as const

/** The dispatch desk with a script that does one step, by the road the request names. */
const withScriptedSteps = (carrier: string) =>
  ({
    ...dispatchApp([RECORD_STEP]),
    automations: [
      {
        name: 'scripted-shipment',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'script',
            type: 'code',
            operator: 'runTypescript',
            props: {
              inputData: { carrier, road: '{{trigger.data.road}}', step: '{{trigger.data.step}}' },
              code: `async function execute(context: CodeContext) {
                const { carrier, road, step }: any = context.inputData
                const actions: any = context.actions
                const steps: any = {
                  book: {
                    name: 'bookCarrier', type: 'http', operator: 'post',
                    props: { url: carrier, body: { road } },
                  },
                  note: {
                    name: 'noteShipment', type: 'record', operator: 'create',
                    props: { table: 'shipments', data: { reference: road } },
                  },
                }
                const loop = (nested: any) => ({
                  name: 'each', type: 'loop', operator: 'each', props: { items: ['one'], actions: [nested] },
                })
                const branch = (nested: any) => ({
                  name: 'choice', type: 'path', operator: 'branch',
                  props: { mode: 'all-matching', paths: [{ name: 'always', actions: [nested] }] },
                })
                const roads: any = {
                  'direct': (one: any) => one,
                  'loop': (one: any) => loop(one),
                  'branch': (one: any) => branch(one),
                  'loop in a branch': (one: any) => branch(loop(one)),
                  'branch in a loop': (one: any) => loop(branch(one)),
                  'loop in a loop': (one: any) => loop(loop(one)),
                }
                const outer = roads[road](steps[step])
                try {
                  await actions[outer.type][outer.operator](outer.props)
                  return { told: 'done' }
                } catch (error) {
                  return { told: String((error as Error).message) }
                }
              }`,
            },
          },
          respondWithStepOutput('{{steps.script.told}}'),
        ],
      },
    ],
  }) as unknown as AppEncoded

/** What a script is told of a request on an instance that sends none. */
const HTTP_POST_OFF = `http.post is turned off on this instance (${DISABLED}).`

/**
 * Where the operator turned `http` off, a script's request is refused with one
 * sentence by every road, the carrier hears nothing, and a script writing
 * shipments down in the same loops and branches runs.
 */
const expectScriptToBookByNoRoad = async ({
  request,
  executeQuery,
  mockServer,
}: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly mockServer: Pick<MockServer, 'getApiRequests'>
}): Promise<void> => {
  const tellOf = async (step: 'book' | 'note', road: string): Promise<string> => {
    const response = await request.post('/api/automations/scripted-shipment/webhook', {
      data: { step, road },
    })
    expect(response.status(), `${step}, ${road}`).toBe(200)
    return String((await response.json()).output)
  }

  // WHEN: the script books the carrier by each road
  const told: (readonly [string, string])[] = []
  for (const road of BOOKING_ROADS) {
    const answer = await tellOf('book', road)
    told.push([road, answer.includes(HTTP_POST_OFF) ? HTTP_POST_OFF : answer])
  }

  // THEN: each is refused with the sentence of a direct call, and the carrier heard nothing
  expect(Object.fromEntries(told)).toEqual(
    Object.fromEntries(BOOKING_ROADS.map((road) => [road, HTTP_POST_OFF]))
  )
  expect(await mockServer.getApiRequests()).toHaveLength(0)

  // WHEN: the script writes the shipment down by the same roads
  for (const road of BOOKING_ROADS) {
    expect(await tellOf('note', road), road).toBe('done')
  }

  // THEN: every shipment is written
  const rows = await executeQuery('SELECT reference FROM shipments ORDER BY id')
  expect(rows.rows.map((row) => row['reference'])).toEqual([...BOOKING_ROADS])
}

const DISPATCHER = {
  name: 'Lou Dispatch',
  email: 'lou@atelier-dispatch.example',
  password: 'Lou-Dispatch-2026!',
} as const

test.describe('US-SECURITY-AUTOMATION-REACH: Operator limits on what automations reach', () => {
  test(
    'API-SECURITY-AUTOMATION-REACH-001: an app declaring a disabled action kind refuses to start and names the automation, the step, the action and the variable, while the same app starts without the variable and an app using no disabled action starts and runs under it',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the dispatch desk, booted on machines that disable some action kinds
      const refusalOf = (app: ReturnType<typeof dispatchApp>, env: Record<string, string>) =>
        startServerWithSchema(app, { mode: 'spawn', env, freshDatabase: true }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: the desk weighs parcels with a code step on a machine that runs no code
      const refusal = await refusalOf(dispatchApp([CODE_STEP, RECORD_STEP]), { [DISABLED]: 'code' })

      // THEN: it refuses to start, naming the automation, the step, the action and the variable
      expect(refusal).toBeDefined()
      expect(refusal).toContain('prepare-shipment')
      expect(refusal).toContain('weighParcel')
      expect(refusal).toContain('code')
      expect(refusal).toContain(DISABLED)

      // CONTROL: the same desk starts where the variable is not set
      expect(await refusalOf(dispatchApp([CODE_STEP, RECORD_STEP]), {})).toBeUndefined()

      // CONTROL: a desk without the code step starts under the variable and its automation runs
      await startServerWithSchema(dispatchApp([RECORD_STEP]), {
        mode: 'spawn',
        env: { [DISABLED]: 'code' },
        freshDatabase: true,
      })
      await createAuthenticatedAdmin()
      expect(
        (await request.post('/api/automations/prepare-shipment/trigger', { data: {} })).ok()
      ).toBe(true)
      await expect
        .poll(async () => {
          const rows = await executeQuery('SELECT reference FROM shipments')
          return rows.rows.length === 0 ? undefined : rows.rows
        })
        .toEqual([{ reference: 'SHP-2026-0042' }])
    }
  )

  test(
    'API-SECURITY-AUTOMATION-REACH-002: a disabled type.operator is refused wherever the step sits, a disabled type covers each of its operators, and an entry naming no known action kind refuses to start and names the entry',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the dispatch desk, booted with the steps and the variable each case names
      const refusalOf = (steps: readonly Record<string, unknown>[], value: string) =>
        startServerWithSchema(dispatchApp(steps), {
          mode: 'spawn',
          env: { [DISABLED]: value },
          freshDatabase: true,
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: outbound posts are disabled, and the post sits in a branch inside a loop
      const nestedPost = await refusalOf([nested(POST_STEP), RECORD_STEP], 'http.post')
      // THEN: it refuses to start, naming the nested step
      expect(nestedPost).toContain('bookCarrier')
      expect(nestedPost).toContain('http.post')

      // WHEN / THEN: a read of the rates is not a post, so the desk starts
      expect(await refusalOf([GET_STEP, RECORD_STEP], 'http.post')).toBeUndefined()

      // WHEN / THEN: the whole http type disabled refuses the read as well
      expect(await refusalOf([GET_STEP, RECORD_STEP], 'http')).toContain('readRates')

      // WHEN / THEN: an entry naming no action kind refuses to start, naming the entry
      for (const entry of ['htpp', 'http.send']) {
        const refusal = await refusalOf([RECORD_STEP], `code,${entry}`)
        expect(refusal, entry).toContain(DISABLED)
        expect(refusal, entry).toContain(`"${entry}"`)
      }
    }
  )

  test(
    'API-SECURITY-AUTOMATION-REACH-003: with SOVRIUM_API_KEYS=off, a key made earlier is answered as the same request carrying no key, the key endpoints answer as when keys are not enabled, a session keeps working, the key works again once the variable is unset, and a value other than on or off refuses to start',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, playwright, startServerWithSchema, signUp, signIn, executeQuery }) => {
      const bareOn = async (target: Page) => {
        await target.goto('/')
        return playwright.request.newContext({ baseURL: new URL(target.url()).origin })
      }

      // GIVEN: Lou creates a key for the warehouse scanner on a machine that takes keys
      await startServerWithSchema(dispatchApp([RECORD_STEP]), { mode: 'spawn' })
      await executeQuery(`INSERT INTO shipments (reference) VALUES ('SHP-2026-0042')`)
      await signUp(DISPATCHER)
      await signIn({ email: DISPATCHER.email, password: DISPATCHER.password })
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Warehouse scanner' },
      })
      expect(created.status()).toBe(200)
      const key = { 'x-api-key': ((await created.json()) as { readonly key: string }).key }

      // AND: the operator turns keys off (same database)
      await startServerWithSchema(dispatchApp([RECORD_STEP]), {
        mode: 'spawn',
        env: { SOVRIUM_API_KEYS: 'off' },
      })
      const bare = await bareOn(page)
      const anonymous = await bare.get('/api/tables/shipments/records')

      // WHEN: the scanner reads the shipments with its key
      const byKey = await bare.get('/api/tables/shipments/records', { headers: key })

      // THEN: it is answered as the same request with no key
      expect(byKey.status()).toBe(anonymous.status())
      expect(await byKey.text()).toBe(await anonymous.text())

      // AND: the key endpoints answer 404, as when an app enables no keys
      await signIn({ email: DISPATCHER.email, password: DISPATCHER.password })
      expect(
        (
          await page.request.post('/api/auth/api-key/create', { data: { name: 'Second scanner' } })
        ).status()
      ).toBe(404)
      expect((await page.request.get('/api/auth/api-key/list')).status()).toBe(404)

      // AND: Lou's session still reads the shipments
      const bySession = await page.request.get('/api/tables/shipments/records')
      expect(bySession.status()).toBe(200)
      expect(await bySession.text()).toContain('SHP-2026-0042')

      // WHEN / THEN: a value other than on or off refuses to start
      const refusal = await startServerWithSchema(dispatchApp([RECORD_STEP]), {
        mode: 'spawn',
        env: { SOVRIUM_API_KEYS: 'disabled' },
      }).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )
      expect(refusal).toContain('SOVRIUM_API_KEYS')

      // CONTROL: with the variable unset, the key made earlier works again
      await startServerWithSchema(dispatchApp([RECORD_STEP]), { mode: 'spawn' })
      const again = await bareOn(page)
      const restored = await again.get('/api/tables/shipments/records', { headers: key })
      expect(restored.status()).toBe(200)
      expect(await restored.text()).toContain('SHP-2026-0042')
      await bare.dispose()
      await again.dispose()
    }
  )

  test(
    'API-SECURITY-AUTOMATION-REACH-004: an agent whose tools name a disabled action kind refuses to start and names the agent, the action and the variable, while the same agent without that action starts',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the dispatch desk with an assistant that notes shipments and,
      // in one variant, emails the carrier
      const refusalOf = (app: AppEncoded, env: Record<string, string>) =>
        startServerWithSchema(app, { mode: 'spawn', env, freshDatabase: true }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: the machine sends no email, and the assistant may send one
      const refusal = await refusalOf(withAssistant(['record.create', 'email.send']), {
        [DISABLED]: 'email',
      })

      // THEN: it refuses to start, naming the agent, the action and the variable
      expect(refusal).toBeDefined()
      expect(refusal).toContain('shipping-assistant')
      expect(refusal).toContain('email.send')
      expect(refusal).toContain(DISABLED)

      // CONTROL: the same assistant noting shipments only starts on that machine,
      // and the emailing one starts on a machine that allows email
      expect(
        await refusalOf(withAssistant(['record.create']), { [DISABLED]: 'email' })
      ).toBeUndefined()
      expect(await refusalOf(withAssistant(['record.create', 'email.send']), {})).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-AUTOMATION-REACH-005: a request a script makes on an instance where http is disabled is refused with the same sentence, made straight or inside a loop or a branch the script builds at any depth, and nothing is sent, while the same loops and branches holding only allowed actions run',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      test.setTimeout(60_000)
      // CONTROL: where the variable is not set, the script's request reaches the carrier
      const app = withScriptedSteps(mockServer.getApiUrl('bookings'))
      await startServerWithSchema(app, { mode: 'spawn' })
      const allowed = await request.post('/api/automations/scripted-shipment/webhook', {
        data: { step: 'book', road: 'direct' },
      })
      expect((await allowed.json()).output).toBe('done')
      expect(await mockServer.getApiRequests()).toHaveLength(1)
      await mockServer.clear()

      // GIVEN: the same desk on a machine whose operator lets no request out
      await startServerWithSchema(app, {
        mode: 'spawn',
        env: { [DISABLED]: 'http' },
        freshDatabase: true,
      })

      // WHEN: the script books the carrier, then writes shipments down, by each road
      // THEN: no booking leaves and each shipment is written
      await expectScriptToBookByNoRoad({ request, executeQuery, mockServer })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-REACH-REGRESSION: an operator keeps code and keys off a machine, and an app within those limits runs',
    { tag: '@regression' },
    async ({ startServerWithSchema, request, executeQuery, mockServer }) => {
      const refusalOf = (steps: readonly Record<string, unknown>[], env: Record<string, string>) =>
        startServerWithSchema(dispatchApp(steps), { mode: 'spawn', env, freshDatabase: true }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      await test.step('API-SECURITY-AUTOMATION-REACH-001: a disabled code step refuses to start', async () => {
        expect(await refusalOf([CODE_STEP], { [DISABLED]: 'code' })).toContain('weighParcel')
      })

      await test.step('API-SECURITY-AUTOMATION-REACH-002: a nested disabled post refuses to start', async () => {
        expect(await refusalOf([nested(POST_STEP)], { [DISABLED]: 'http.post' })).toContain(
          'bookCarrier'
        )
      })

      await test.step('API-SECURITY-AUTOMATION-REACH-003: a malformed key switch refuses to start', async () => {
        expect(await refusalOf([RECORD_STEP], { SOVRIUM_API_KEYS: 'disabled' })).toContain(
          'SOVRIUM_API_KEYS'
        )
      })

      await test.step('API-SECURITY-AUTOMATION-REACH-004: an agent naming a disabled action refuses to start', async () => {
        const refusal = await startServerWithSchema(
          withAssistant(['record.create', 'email.send']),
          {
            mode: 'spawn',
            env: { [DISABLED]: 'email' },
            freshDatabase: true,
          }
        ).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('shipping-assistant')
        expect(refusal).toContain('email.send')
      })

      await test.step('API-SECURITY-AUTOMATION-REACH-005: a disabled request a script asks for is refused by every road, and allowed actions run', async () => {
        await startServerWithSchema(withScriptedSteps(mockServer.getApiUrl('bookings')), {
          mode: 'spawn',
          env: { [DISABLED]: 'http' },
          freshDatabase: true,
        })
        await expectScriptToBookByNoRoad({ request, executeQuery, mockServer })
      })
    }
  )
})
