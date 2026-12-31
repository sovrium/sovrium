/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect, findRunSteps, getLatestRunByName } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auth Remove From Group Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-REMOVE-FROM-GROUP
 *
 * The inverse of `addToGroup`, proven the same way: by what the group's grant stops opening. A
 * member is put in `facilitation` through the native team endpoint (a door of its own), so each
 * spec measures ONLY the operator under test.
 */

const FACILITATOR = {
  email: 'camille.facilitator@example.com',
  password: 'CamillePass123!',
  name: 'Camille Durand',
}
const OWNER = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Workshop Owner' }

/** The workshop app, with one automation taking the named account out of `facilitation`. */
const facilitationApp = {
  name: 'workshop-groups-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [{ name: 'facilitation', description: 'Runs the workshops' }],
  },
  tables: [
    {
      id: 1,
      name: 'workshop_notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'group:facilitation'], create: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'leave-facilitation',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'leave',
          type: 'auth',
          operator: 'removeFromGroup',
          props: { userId: '{{trigger.data.userId}}', group: 'facilitation' },
        },
      ],
    },
  ],
} as const

/** Resolve the team that stores a group, by the group's name. */
async function teamIdOf(request: APIRequestContext, group: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = (await res.json()) as { teams: Array<{ id: string; name: string }> }
  const team = teams.find((candidate) => candidate.name === group)
  if (team === undefined) throw new Error(`no team stores the group '${group}'`)
  return team.id
}

/** Put an account in a group through the native team endpoint, as the owner. */
async function enrol(request: APIRequestContext, group: string, userId: string): Promise<void> {
  const teamId = await teamIdOf(request, group)
  const res = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId, userId },
  })
  expect(res.ok()).toBe(true)
}

/** The user ids holding a membership of a group, read as an admin. */
async function membersOf(request: APIRequestContext, group: string): Promise<string[]> {
  const teamId = await teamIdOf(request, group)
  const res = await request.get(`/api/auth/organization/list-team-members?teamId=${teamId}`)
  const { members } = (await res.json()) as { members: Array<{ userId: string }> }
  return members.map((member) => member.userId)
}

/** The persisted output of the latest run's first step, parsed when stored as text. */
async function firstStepOutput(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<Record<string, unknown>> {
  const run = await getLatestRunByName(executeQuery, automationName)
  const [step] = await findRunSteps(executeQuery, run.id)
  const output = step?.output
  return (typeof output === 'string' ? JSON.parse(output) : output) as Record<string, unknown>
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-REMOVE-FROM-GROUP: Remove From Group Action', () => {
  test(
    'APP-AUTO-AUTH-REMOVEFROMGROUP-001: removeFromGroup takes the account out of the group, and what the group may read closes to it on its next request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a facilitator who reads the facilitation-only notes
      await startServerWithSchema(facilitationApp)
      await createAuthenticatedAdmin(OWNER)
      await request.post('/api/tables/workshop_notes/records', {
        data: { fields: { title: 'Room plan for the March retreat' } },
      })
      const { user } = await signUp(FACILITATOR)
      await signIn({ email: OWNER.email, password: OWNER.password })
      await enrol(request, 'facilitation', user.id)
      await signIn({ email: FACILITATOR.email, password: FACILITATOR.password })
      expect((await request.get('/api/tables/workshop_notes/records')).status()).toBe(200)

      // WHEN: the automation takes them out of facilitation
      const run = await request.post('/api/automations/leave-facilitation/webhook', {
        data: { userId: user.id },
      })
      expect(run.status()).toBe(200)

      // THEN: the same session, unchanged, is refused on its next request — the
      // grant is read per request, not cached at sign-in
      expect((await request.get('/api/tables/workshop_notes/records')).status()).toBe(404)

      // AND: the membership is gone, not merely hidden
      await signIn({ email: OWNER.email, password: OWNER.password })
      expect(await membersOf(request, 'facilitation')).toEqual([])
    }
  )

  test(
    'APP-AUTO-AUTH-REMOVEFROMGROUP-002: removing an account that is not a member succeeds and changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: two accounts, only one of them in facilitation
      await startServerWithSchema(facilitationApp)
      await createAuthenticatedAdmin(OWNER)
      const member = await signUp(FACILITATOR)
      const outsider = await signUp({
        email: 'noor.coach@example.com',
        password: 'NoorPass123!',
        name: 'Noor Haddad',
      })
      await signIn({ email: OWNER.email, password: OWNER.password })
      await enrol(request, 'facilitation', member.user.id)

      // WHEN: the automation is asked to remove the account that never joined
      const run = await request.post('/api/automations/leave-facilitation/webhook', {
        data: { userId: outsider.user.id },
      })

      // THEN: the step succeeds and reports that nothing moved
      expect(run.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'leave-facilitation')).toMatchObject({
        userId: outsider.user.id,
        group: 'facilitation',
        changed: false,
      })

      // AND: the real member is untouched, and nothing reached the audit log
      expect(await membersOf(request, 'facilitation')).toEqual([member.user.id])
      const read = await page.request.get('/api/admin/audit-log?action=user.groups.changed')
      expect(decodeOrThrow(auditLogListResponseSchema)(await read.json()).items).toHaveLength(0)
    }
  )

  test(
    'APP-AUTO-AUTH-REMOVEFROMGROUP-003: a code step removes an account from a group through context.actions.auth.removeFromGroup, and the change is on the audit trail',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: an off-boarding automation whose code calls the operator a step
      // would, with the same props
      await startServerWithSchema({
        ...facilitationApp,
        automations: [
          {
            name: 'offboard-facilitator',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'offboard',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const result = await context.actions.auth.removeFromGroup({ userId: context.inputData.userId, group: 'facilitation' }); return { result } }",
                  inputData: { userId: '{{trigger.data.userId}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      const { user } = await signUp(FACILITATOR)
      await signIn({ email: OWNER.email, password: OWNER.password })
      await enrol(request, 'facilitation', user.id)

      // WHEN: the code removes the member
      const run = await request.post('/api/automations/offboard-facilitator/webhook', {
        data: { userId: user.id },
      })

      // THEN: the run succeeds and the group no longer holds them
      expect(run.status()).toBe(200)
      expect(await membersOf(request, 'facilitation')).toEqual([])

      // AND: the removal is recorded as for a step, attributed to the automation
      const read = await page.request.get('/api/admin/audit-log?action=user.groups.changed')
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        actor: { id: null, type: 'automation' },
        resource: { type: 'user', id: user.id },
        metadata: { added: [], removed: ['facilitation'], automation: 'offboard-facilitator' },
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTO-AUTH-REMOVEFROMGROUP-REGRESSION: an automation withdraws a group membership from a step and from code, and a removal of a non-member changes nothing',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      await startServerWithSchema({
        ...facilitationApp,
        automations: [
          ...facilitationApp.automations,
          {
            name: 'offboard-facilitator',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'offboard',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const result = await context.actions.auth.removeFromGroup({ userId: context.inputData.userId, group: 'facilitation' }); return { result } }",
                  inputData: { userId: '{{trigger.data.userId}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      await request.post('/api/tables/workshop_notes/records', {
        data: { fields: { title: 'Room plan for the March retreat' } },
      })
      const { user } = await signUp(FACILITATOR)
      const coach = await signUp({
        email: 'noor.coach@example.com',
        password: 'NoorPass123!',
        name: 'Noor Haddad',
      })
      await signIn({ email: OWNER.email, password: OWNER.password })
      await enrol(request, 'facilitation', user.id)
      await enrol(request, 'facilitation', coach.user.id)

      await test.step('APP-AUTO-AUTH-REMOVEFROMGROUP-001: removeFromGroup takes the account out of the group, and what the group may read closes to it on its next request', async () => {
        await signIn({ email: FACILITATOR.email, password: FACILITATOR.password })
        expect((await request.get('/api/tables/workshop_notes/records')).status()).toBe(200)
        const run = await request.post('/api/automations/leave-facilitation/webhook', {
          data: { userId: user.id },
        })
        expect(run.status()).toBe(200)
        expect((await request.get('/api/tables/workshop_notes/records')).status()).toBe(404)
      })

      await test.step('APP-AUTO-AUTH-REMOVEFROMGROUP-002: removing an account that is not a member succeeds and changes nothing', async () => {
        const run = await request.post('/api/automations/leave-facilitation/webhook', {
          data: { userId: user.id },
        })
        expect(run.status()).toBe(200)
        expect(await firstStepOutput(executeQuery, 'leave-facilitation')).toMatchObject({
          changed: false,
        })
      })

      await test.step('APP-AUTO-AUTH-REMOVEFROMGROUP-003: a code step removes an account from a group through context.actions.auth.removeFromGroup, and the change is on the audit trail', async () => {
        const run = await request.post('/api/automations/offboard-facilitator/webhook', {
          data: { userId: coach.user.id },
        })
        expect(run.status()).toBe(200)
        await signIn({ email: OWNER.email, password: OWNER.password })
        expect(await membersOf(request, 'facilitation')).toEqual([])
      })
    }
  )
})
