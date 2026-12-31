/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { createHostStubs } from '@/specs/fixtures/host-actions'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

// Stays on the spawned server: most of its steps assert the instance-action boot gate, which only the spawned CLI runs.

/**
 * E2E Tests for the instance/* operator gate
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-GATE
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * `systemctl` is a stub that records each call (`specs/fixtures/host-actions.ts`):
 * the record file not existing is the proof that nothing was spawned.
 */

const GATE_SENTENCE =
  'instance/* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps'

/** `sovrium validate` on a config literal: its exit code and everything it printed. */
const validateConfig = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** The supervising app, with password sign-in, around `config`. */
const signedInFleet = (config: object) => ({
  name: 'fleet',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  ...config,
})

/** The instance step a supervising template would hold: stop the app `crm`. */
const haltCrm = {
  name: 'halt',
  type: 'instance' as const,
  operator: 'stop' as const,
  props: { slug: 'crm' },
}

/** One webhook automation reading the state of the app `slug` names. */
const readStateOf = (slug: string) => ({
  name: 'read-state',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'state',
      type: 'instance' as const,
      operator: 'status' as const,
      props: { slug },
    },
    respondWithStepOutput('{{steps.state}}'),
  ],
})

/**
 * A record event on a table any member may write starts an automation that
 * reaches an instance step, directly, through a template or through a called
 * automation. No AI-specific rule refuses it (DEC-1741): a person's AI writes
 * the table exactly when that person may, so only the host switch decides.
 */
async function expectMemberWritableTableEventReachingInstanceAccepted() {
  // GIVEN: the apps table of a supervising app, which any signed-in member may
  // add a row to, and an automation that stops the app a new row names
  const appsTable = {
    id: 1,
    name: 'apps',
    fields: [{ id: 1, name: 'slug', type: 'single-line-text' as const }],
    permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
  }
  const haltNamed = { ...haltCrm, props: { slug: '{{trigger.data.record.slug}}' } }
  const onNewApp = (step: Record<string, unknown>) => ({
    name: 'stop-new-app',
    trigger: { type: 'record' as const, table: 'apps', events: ['create'] },
    actions: [step],
  })
  const roads = [
    { through: 'its own step', config: { automations: [onNewApp(haltNamed)] } },
    {
      through: 'the halt-named template',
      config: {
        actions: [{ name: 'halt-named', action: haltNamed }],
        automations: [onNewApp({ name: 'haltIt', $ref: 'halt-named' })],
      },
    },
    {
      through: 'the stop-by-hand automation it calls',
      config: {
        automations: [
          onNewApp({
            name: 'handOver',
            type: 'automation',
            operator: 'call',
            props: {
              name: 'stop-by-hand',
              mode: 'sync',
              inputData: { slug: '{{trigger.data.record.slug}}' },
            },
          }),
          {
            name: 'stop-by-hand',
            trigger: { type: 'manual' as const, requiredRole: 'admin' },
            actions: [{ ...haltCrm, props: { slug: '{{trigger.data.slug}}' } }],
          },
        ],
      },
    },
  ]

  for (const { through, config } of roads) {
    // WHEN: the app is validated
    const result = await validateConfig(signedInFleet({ tables: [appsTable], ...config }))

    // THEN: it is accepted, with no refusal naming an AI client
    expect(result.exitCode, `${through}\n${result.output}`).toBe(0)
    expect(result.output, through).not.toMatch(/AI client/)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-GATE: Operator gate', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-001: with the host switch off, an instance action called from code is refused with the gate sentence, nothing spawned',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an app with no instance step at all — so the boot has nothing to
        // refuse — whose code step reaches the family through context.actions,
        // the one path that skips the config decoder; the host switch is off
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'probe-from-code',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'reachHost',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: `async function execute(context: CodeContext) {
                        try {
                          await context.actions.instance.status({ slug: 'crm' })
                          return { refused: false, error: '' }
                        } catch (error) {
                          return { refused: true, error: String((error as Error).message) }
                        }
                      }`,
                    },
                  },
                  respondWithStepOutput('{{steps.reachHost}}'),
                ],
              },
            ],
          },
          { env: host.env({ hostActions: false }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the code step calls instance/status
        const response = await request.post('/api/automations/probe-from-code/webhook', {
          data: {},
        })

        // THEN: the call is refused with the sentence that tells the operator what to do
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.refused).toBe(true)
        expect(body.output?.error).toContain(GATE_SENTENCE)

        // AND: systemctl was never run
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-002: an app declaring an instance action does not boot without SOVRIUM_HOST_ACTIONS',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an app whose path branch suspends a supervised app — the instance
        // step is nested, not at the top of the list — on a host with the switch off
        // WHEN: the server starts
        // THEN: it refuses, with the same sentence a handler would answer
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            {
              name: 'test-app',
              automations: [
                {
                  name: 'suspend-on-request',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'route',
                      type: 'path',
                      operator: 'branch',
                      props: {
                        mode: 'first-match',
                        paths: [
                          {
                            name: 'suspend',
                            condition: {
                              conditions: [
                                {
                                  field: '{{trigger.data.request}}',
                                  operator: 'equals',
                                  value: 'suspend',
                                },
                              ],
                            },
                            actions: [
                              {
                                name: 'suspendCrm',
                                type: 'instance',
                                operator: 'stop',
                                props: { slug: 'crm' },
                              },
                            ],
                          },
                          {
                            name: 'otherwise',
                            actions: [
                              {
                                name: 'nothingToDo',
                                type: 'flow',
                                operator: 'stop',
                                props: { status: 'success', message: 'no request' },
                              },
                            ],
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
            { env: host.env({ hostActions: false }) }
          )
        ).rejects.toThrow(GATE_SENTENCE)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-003: an app declaring an instance action and a code step does not boot, even with the switch on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host (switch on) and an app that both supervises
        // and runs custom TypeScript — the sandbox would be the only thing
        // between a config and the host's process supervisor
        // WHEN: the server starts
        // THEN: it refuses, naming the code action
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            {
              name: 'test-app',
              automations: [
                {
                  name: 'restart-crm',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'restartCrm',
                      type: 'instance',
                      operator: 'restart',
                      props: { slug: 'crm' },
                    },
                  ],
                },
                {
                  name: 'compute-report',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'summarise',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute() { return { apps: 3 } }',
                      },
                    },
                  ],
                },
              ],
            },
            { env: host.env() }
          )
        ).rejects.toThrow(/code\/runTypescript/)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-004: with the switch on, an app declaring a code step does not boot, even with no instance action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host (switch on) and an app with a code step and no
        // instance step — its code could still reach the instance handlers through
        // context.actions, which is why the switch itself excludes code
        // WHEN: the server starts
        // THEN: it refuses, naming both the switch and the code action
        // Startup rejection IS the readback
        const boot = startServerWithSchema(
          {
            name: 'test-app',
            automations: [
              {
                name: 'compute-report',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'summarise',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute() { return { apps: 3 } }',
                    },
                  },
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await expect(boot).rejects.toThrow(/SOVRIUM_HOST_ACTIONS/)
        await expect(boot).rejects.toThrow(/code\/runTypescript/)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-005: a literal slug that could leave the instances directory or name another unit is refused when the config is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host, and three slugs that are not unit-safe — a
        // path climbing out of the instances directory, an uppercase name, an
        // underscore systemd would read as a different instance
        for (const slug of ['../etc', 'UPPER', 'a_b']) {
          // WHEN: an app naming that slug starts
          // THEN: the config is refused on the slug rule, before any handler exists to run
          // Startup rejection IS the readback
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                automations: [
                  {
                    name: 'read-state',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'state',
                        type: 'instance',
                        operator: 'status',
                        props: { slug },
                      },
                    ],
                  },
                ],
              },
              { env: host.env() }
            ),
            slug
          ).rejects.toThrow(/slug of 2 to 28 lowercase letters/)
        }

        // AND: nothing ever reached systemctl
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-006: a templated slug resolving outside the rule fails the step before anything is spawned',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host and an automation whose slug comes from the
        // request — the shape a fleet agent has, reading slugs from desired state
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'read-state',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'state',
                    type: 'instance',
                    operator: 'status',
                    props: { slug: '{{trigger.data.slug}}' },
                  },
                  respondWithStepOutput('{{steps.state}}'),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the request carries a slug that climbs out of the instances directory
        const hostile = await request.post('/api/automations/read-state/webhook', {
          data: { slug: '../etc' },
        })

        // THEN: the run fails on the slug rule
        expect(hostile.status()).toBe(500)
        const failed = await hostile.json()
        expect(failed.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${failed.id}`)).json()
        expect(run.error).toContain('../etc')
        expect(run.error).toMatch(/slug/)

        // AND: systemctl was never run
        expect(await host.systemctlCalls()).toBeUndefined()

        // CONTROL: the same automation with a valid slug does reach systemctl, so
        // the absence above is the refusal and not a step that never spawns
        const valid = await request.post('/api/automations/read-state/webhook', {
          data: { slug: 'crm' },
        })
        expect(valid.status()).toBe(200)
        expect(await host.systemctlCalls()).toEqual([
          'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-007: a slug longer than 28 characters is refused, written literally or resolved from a template, so its system user fits the 31-character limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      // 29 characters: one more than `sa-<slug>` can carry under systemd's
      // 31-character user-name limit. 28 is the longest slug a host can run.
      const tooLong = 'atelier-ceramique-lyon-bourse'
      const longest = 'atelier-ceramique-lyon-bours'
      expect(tooLong).toHaveLength(29)
      expect(longest).toHaveLength(28)
      try {
        // GIVEN: a supervising host and an app naming a 29-character slug literally
        // WHEN: the app starts
        // THEN: the config is refused on the slug rule, naming the 28 limit
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 'test-app', automations: [readStateOf(tooLong)] },
            { env: host.env() }
          )
        ).rejects.toThrow(/slug of 2 to 28 lowercase letters/)

        // GIVEN: the same step with its slug read from the request
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [readStateOf('{{trigger.data.slug}}')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the request carries the 29-character slug
        const hostile = await request.post('/api/automations/read-state/webhook', {
          data: { slug: tooLong },
        })

        // THEN: the run fails on the slug rule, and systemctl was never run
        expect(hostile.status()).toBe(500)
        const failed = await hostile.json()
        const run = await (await request.get(`/api/automations/runs/${failed.id}`)).json()
        expect(run.error).toContain(tooLong)
        expect(run.error).toMatch(/2 to 28/)
        expect(await host.systemctlCalls()).toBeUndefined()

        // CONTROL: 28 characters reaches systemctl, so the refusal is the length
        const accepted = await request.post('/api/automations/read-state/webhook', {
          data: { slug: longest },
        })
        expect(accepted.status()).toBe(200)
        expect(await host.systemctlCalls()).toEqual([
          `show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@${longest}.service`,
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-010: sovrium validate accepts a manual automation that holds an instance step, directly or through a template, with no AI-specific refusal',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a manual automation whose own step restarts an app
      const direct = {
        name: 'restart-crm',
        trigger: { type: 'manual' as const, requiredRole: 'admin' },
        actions: [{ ...haltCrm, operator: 'restart' as const }],
      }
      // AND: one whose loop calls, by `$ref`, a template holding the instance step
      const throughTemplate = {
        name: 'stop-listed-apps',
        trigger: { type: 'manual' as const, requiredRole: 'admin' },
        actions: [
          {
            name: 'eachApp',
            type: 'loop' as const,
            operator: 'each' as const,
            props: {
              items: '{{trigger.data.apps}}',
              actions: [{ name: 'stopOne', $ref: 'halt-crm' }],
            },
          },
        ],
      }
      const innerTemplate = { name: 'halt-crm', action: haltCrm }

      // WHEN: each config is validated
      const viaStep = await validateConfig(signedInFleet({ automations: [direct] }))
      const viaTemplate = await validateConfig(
        signedInFleet({ automations: [throughTemplate], actions: [innerTemplate] })
      )

      // THEN: both are accepted, and nothing in the report speaks of AI clients
      expect(viaStep.exitCode, viaStep.output).toBe(0)
      expect(viaTemplate.exitCode, viaTemplate.output).toBe(0)
      expect(`${viaStep.output}\n${viaTemplate.output}`).not.toMatch(/AI client|aiAccess/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-011: a supervising host with the MCP server on starts an app whose manual automation reaches an instance step; an admin AI client is offered it and starts it, a member is not offered it and her call answers Tool not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      mcpClient,
    }) => {
      const host = await createHostStubs()
      const env = { ...host.env(), MCP_ENABLED: 'true' }
      try {
        // GIVEN: a supervising host (SOVRIUM_HOST_ACTIONS=1) serving MCP to
        // API-key clients, and an app whose admin-only manual automation reads
        // the state of the crm app through a template
        // WHEN: the server starts
        // THEN: it starts (the boot resolving is the readback)
        await startServerWithSchema(
          {
            name: 'fleet',
            auth: MCP_AUTH,
            actions: [
              {
                name: 'read-crm',
                action: {
                  name: 'state',
                  type: 'instance',
                  operator: 'status',
                  props: { slug: 'crm' },
                },
              },
            ],
            automations: [
              {
                name: 'check-crm',
                trigger: { type: 'manual', requiredRole: 'admin' },
                actions: [{ name: 'checkCrm', $ref: 'read-crm' }],
              },
            ],
          },
          { env }
        )

        // AND: Marc, a member, is not offered the automation, and his call is
        // answered as a tool the server does not have, reaching no host
        await createAuthenticatedMember({ email: 'marc@fleet.example' })
        const memberKey = await createApiKey({ name: 'mcp-marc' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const memberTools = (await mcpClient.listTools()).tools
        expect(mcpClient.findTool(memberTools, 'fleet_automation_check-crm')).toBeUndefined()
        const refused = await mcpClient.callToolRaw('fleet_automation_check-crm', {})
        expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
          'Tool not found: fleet_automation_check-crm'
        )
        expect(await host.systemctlCalls()).toBeUndefined()

        // AND: Ines, an admin, is offered it, and her AI client starts it,
        // reaching systemctl
        await createAuthenticatedAdmin({ email: 'ines@fleet.example' })
        const adminKey = await createApiKey({ name: 'mcp-ines' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const adminTools = (await mcpClient.listTools()).tools
        expect(mcpClient.findTool(adminTools, 'fleet_automation_check-crm')).toBeDefined()
        const started = await mcpClient.callTool('fleet_automation_check-crm', {})
        expect(started.isError).not.toBe(true)
        expect(await host.systemctlCalls()).toEqual([
          'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-012: sovrium validate accepts an automation started by a record event on a table any member may write when it reaches an instance step, directly, through a template or through a called automation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the apps table any member may add a row to, and an automation that stops the app a new row names, directly, through a template or through a called automation
      // WHEN: the app is validated
      // THEN: each road is accepted, with no refusal naming an AI client
      await expectMemberWritableTableEventReachingInstanceAccepted()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying components work together
  // efficiently Generated from 10 @spec tests - covers: handler gate, three boot refusals,
  // literal and templated slug checks, and no AI-specific refusal of an instance step.
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-GATE-REGRESSION: operator can rely on every layer of the instance gate',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      createApiKey,
      createAuthenticatedMember,
      mcpClient,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
    }) => {
      const host = await createHostStubs()
      const statusOf = (slug: string) => ({
        name: 'read-state',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'state',
            type: 'instance' as const,
            operator: 'status' as const,
            props: { slug },
          },
          respondWithStepOutput('{{steps.state}}'),
        ],
      })
      const codeStep = {
        name: 'compute-report',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'summarise',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: { code: 'async function execute() { return { apps: 3 } }' },
          },
        ],
      }
      try {
        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-010: Accept a manual automation reaching one', async () => {
          const direct = await validateConfig(
            signedInFleet({
              automations: [
                {
                  name: 'restart-crm',
                  trigger: { type: 'manual', requiredRole: 'admin' },
                  actions: [{ ...haltCrm, operator: 'restart' }],
                },
              ],
            })
          )
          expect(direct.exitCode, direct.output).toBe(0)
          const throughTemplate = await validateConfig(
            signedInFleet({
              automations: [
                {
                  name: 'stop-listed-apps',
                  trigger: { type: 'manual', requiredRole: 'admin' },
                  actions: [{ name: 'stopOne', $ref: 'halt-crm' }],
                },
              ],
              actions: [{ name: 'halt-crm', action: haltCrm }],
            })
          )
          expect(throughTemplate.exitCode, throughTemplate.output).toBe(0)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-012: Accept a record event a member-writable table starts', async () => {
          await expectMemberWritableTableEventReachingInstanceAccepted()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-005: Refuse a literal slug outside the rule', async () => {
          await expect(
            startServerWithSchema(
              { name: 'test-app', automations: [statusOf('../etc')] },
              { env: host.env() }
            )
          ).rejects.toThrow(/slug of 2 to 28 lowercase letters/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-002: Refuse to boot an instance action without the switch', async () => {
          await expect(
            startServerWithSchema(
              { name: 'test-app', automations: [statusOf('crm')] },
              { env: host.env({ hostActions: false }) }
            )
          ).rejects.toThrow(GATE_SENTENCE)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-003: Refuse instance actions beside a code step', async () => {
          await expect(
            startServerWithSchema(
              { name: 'test-app', automations: [statusOf('crm'), codeStep] },
              { env: host.env() }
            )
          ).rejects.toThrow(/code\/runTypescript/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-004: Refuse a code step on a supervising host', async () => {
          await expect(
            startServerWithSchema(
              { name: 'test-app', automations: [codeStep] },
              { env: host.env() }
            )
          ).rejects.toThrow(/SOVRIUM_HOST_ACTIONS/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-001: Refuse a code call with the switch off', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'probe-from-code',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'reachHost',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: `async function execute(context: CodeContext) {
                          try {
                            await context.actions.instance.status({ slug: 'crm' })
                            return { refused: false, error: '' }
                          } catch (error) {
                            return { refused: true, error: String((error as Error).message) }
                          }
                        }`,
                      },
                    },
                    respondWithStepOutput('{{steps.reachHost}}'),
                  ],
                },
              ],
            },
            { env: host.env({ hostActions: false }) }
          )
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/probe-from-code/webhook', {
            data: {},
          })
          const body = await response.json()
          expect(body.output?.refused).toBe(true)
          expect(body.output?.error).toContain(GATE_SENTENCE)
          expect(await host.systemctlCalls()).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-006: Refuse a templated slug before spawning', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [statusOf('{{trigger.data.slug}}')],
            },
            { env: host.env(), freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const hostile = await request.post('/api/automations/read-state/webhook', {
            data: { slug: '../etc' },
          })
          expect(hostile.status()).toBe(500)
          expect(await host.systemctlCalls()).toBeUndefined()
          const valid = await request.post('/api/automations/read-state/webhook', {
            data: { slug: 'crm' },
          })
          expect(valid.status()).toBe(200)
          expect(await host.systemctlCalls()).toEqual([
            'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-007: Refuse a slug longer than 28 characters', async () => {
          const tooLong = await request.post('/api/automations/read-state/webhook', {
            data: { slug: 'atelier-ceramique-lyon-bourse' },
          })
          expect(tooLong.status()).toBe(500)
          const run = await (
            await request.get(`/api/automations/runs/${(await tooLong.json()).id}`)
          ).json()
          expect(run.error).toMatch(/2 to 28/)
          await expect(
            startServerWithSchema(
              { name: 'test-app', automations: [statusOf('atelier-ceramique-lyon-bourse')] },
              { env: host.env() }
            )
          ).rejects.toThrow(/slug of 2 to 28 lowercase letters/)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-GATE-011: an admin AI client starts a manual automation reaching an instance step; a member is not offered it', async () => {
          const fleet = await createHostStubs()
          try {
            await startServerWithSchema(
              {
                name: 'fleet',
                auth: MCP_AUTH,
                actions: [
                  {
                    name: 'read-crm',
                    action: {
                      name: 'state',
                      type: 'instance',
                      operator: 'status',
                      props: { slug: 'crm' },
                    },
                  },
                ],
                automations: [
                  {
                    name: 'check-crm',
                    trigger: { type: 'manual', requiredRole: 'admin' },
                    actions: [{ name: 'checkCrm', $ref: 'read-crm' }],
                  },
                ],
              },
              { env: { ...fleet.env(), MCP_ENABLED: 'true' }, freshDatabase: true }
            )
            await createAuthenticatedMember({ email: 'marc@fleet.example' })
            const memberKey = await createApiKey({ name: 'mcp-marc' })
            await mcpClient.connect('http', asApiKey(memberKey.key))
            expect(
              mcpClient.findTool((await mcpClient.listTools()).tools, 'fleet_automation_check-crm')
            ).toBeUndefined()
            const refused = await mcpClient.callToolRaw('fleet_automation_check-crm', {})
            expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
              'Tool not found: fleet_automation_check-crm'
            )
            expect(await fleet.systemctlCalls()).toBeUndefined()
            await createAuthenticatedAdmin({ email: 'ines@fleet.example' })
            const adminKey = await createApiKey({ name: 'mcp-ines' })
            await mcpClient.connect('http', asApiKey(adminKey.key))
            expect((await mcpClient.callTool('fleet_automation_check-crm', {})).isError).not.toBe(
              true
            )
            expect(await fleet.systemctlCalls()).toEqual([
              'show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@crm.service',
            ])
          } finally {
            await fleet.cleanup()
          }
        })
      } finally {
        await host.cleanup()
      }
    }
  )
})
