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
 * E2E Tests for Auth Add To Group Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-ADD-TO-GROUP
 *
 * The fixture is a workshop business whose `facilitation` group is the one hat a member can wear
 * on top of their role. Membership is runtime, so the only way to prove an automation granted it
 * is to read what membership OPENS — a table whose read is `group:facilitation` — before and
 * after the step. A membership row nobody's permissions consult would prove the write, never the
 * meaning.
 */

const FACILITATOR = {
  email: 'camille.facilitator@example.com',
  password: 'CamillePass123!',
  name: 'Camille Durand',
}
const OWNER = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Workshop Owner' }

/** The notes only the facilitation group (and admins) may read. */
const workshopNotesTable = {
  id: 1,
  name: 'workshop_notes',
  fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
  permissions: { read: ['admin', 'group:facilitation'], create: ['admin'] },
} as const

/**
 * The workshop app, with one automation adding the account a webhook names to
 * `facilitation`. `group` is written literally — the common case, and the one
 * `sovrium validate` can check.
 */
const facilitationApp = {
  name: 'workshop-groups-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [{ name: 'facilitation', description: 'Runs the workshops' }],
  },
  tables: [workshopNotesTable],
  automations: [
    {
      name: 'join-facilitation',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'join',
          type: 'auth',
          operator: 'addToGroup',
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

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-ADD-TO-GROUP: Add To Group Action', () => {
  test(
    'APP-AUTO-AUTH-ADDTOGROUP-001: addToGroup adds the account to a declared group, and what the group may read opens to it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the workshop app, a note only facilitation may read, and a member
      // who is not (yet) a facilitator
      await startServerWithSchema(facilitationApp)
      await createAuthenticatedAdmin(OWNER)
      const created = await request.post('/api/tables/workshop_notes/records', {
        data: { fields: { title: 'Room plan for the March retreat' } },
      })
      expect(created.status()).toBe(201)
      const { user } = await signUp(FACILITATOR)

      // AND (control): before the step, the table answers 404 to the member —
      // without this the read below passes on a table that is simply open
      await signIn({ email: FACILITATOR.email, password: FACILITATOR.password })
      const before = await request.get('/api/tables/workshop_notes/records')
      expect(before.status()).toBe(404)

      // WHEN: the automation adds the member to facilitation
      const run = await request.post('/api/automations/join-facilitation/webhook', {
        data: { userId: user.id },
      })
      expect(run.status()).toBe(200)

      // THEN: on the member's next request the group's grant counts — they read
      // the note
      const after = await request.get('/api/tables/workshop_notes/records')
      expect(after.status()).toBe(200)
      expect(JSON.stringify(await after.json())).toContain('Room plan for the March retreat')
    }
  )

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-002: adding an account that is already a member succeeds, changes nothing, and says so in its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the workshop app and a member the automation has already added once
      await startServerWithSchema(facilitationApp)
      await createAuthenticatedAdmin(OWNER)
      const { user } = await signUp(FACILITATOR)
      const first = await request.post('/api/automations/join-facilitation/webhook', {
        data: { userId: user.id },
      })
      expect(first.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'join-facilitation')).toMatchObject({
        userId: user.id,
        group: 'facilitation',
        changed: true,
      })

      // WHEN: the same payload arrives again — a mirror automation runs on every
      // change of the field it mirrors, so a repeat is the normal case
      const again = await request.post('/api/automations/join-facilitation/webhook', {
        data: { userId: user.id },
      })

      // THEN: the step succeeds rather than failing on "already a member"…
      expect(again.status()).toBe(200)
      // …reports that nothing moved…
      expect(await firstStepOutput(executeQuery, 'join-facilitation')).toMatchObject({
        userId: user.id,
        group: 'facilitation',
        changed: false,
      })
      // …and the group holds the member exactly once
      await signIn({ email: OWNER.email, password: OWNER.password })
      expect(await membersOf(request, 'facilitation')).toEqual([user.id])
    }
  )

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-003: a group name arriving through a template that the config does not declare fails the step and grants nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a mirror automation whose group comes from the payload — the shape
      // `sovrium validate` cannot check, so the step is the only guard
      await startServerWithSchema({
        ...facilitationApp,
        automations: [
          {
            name: 'join-named-group',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'join',
                type: 'auth',
                operator: 'addToGroup',
                props: { userId: '{{trigger.data.userId}}', group: '{{trigger.data.group}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      const { user } = await signUp(FACILITATOR)

      // AND (positive control): the same automation does add to a declared group,
      // so the refusal below is about the name and nothing else
      const declared = await request.post('/api/automations/join-named-group/webhook', {
        data: { userId: user.id, group: 'facilitation' },
      })
      expect(declared.status()).toBe(200)

      // WHEN: the payload names a group the app never declared
      const undeclared = await request.post('/api/automations/join-named-group/webhook', {
        data: { userId: user.id, group: 'board-of-directors' },
      })

      // THEN: the step fails, so the run fails and the caller is told
      expect(undeclared.status()).toBe(500)

      // AND: no team was created for the name — an undeclared group is not
      // conjured into existence by being named in a payload
      await signIn({ email: OWNER.email, password: OWNER.password })
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: Array<{ name: string }>
      }
      expect(teams.teams.map((team) => team.name)).not.toContain('board-of-directors')
    }
  )

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-004: a code step adds an account to a group through context.actions.auth.addToGroup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: an automation whose code decides the membership and calls the same
      // operator a step would, with the same props
      await startServerWithSchema({
        ...facilitationApp,
        automations: [
          {
            name: 'onboard-facilitator',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'decide',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { if (context.inputData.track !== 'facilitation') return { joined: false }; const result = await context.actions.auth.addToGroup({ userId: context.inputData.userId, group: 'facilitation' }); return { joined: true, result } }",
                  inputData: {
                    userId: '{{trigger.data.userId}}',
                    track: '{{trigger.data.track}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      const { user } = await signUp(FACILITATOR)

      // WHEN: the code is handed a member on the facilitation track
      const run = await request.post('/api/automations/onboard-facilitator/webhook', {
        data: { userId: user.id, track: 'facilitation' },
      })

      // THEN: the run succeeds and the member holds the membership
      expect(run.status()).toBe(200)
      await signIn({ email: OWNER.email, password: OWNER.password })
      const teamId = await teamIdOf(request, 'facilitation')
      const members = await request.get(`/api/auth/organization/list-team-members?teamId=${teamId}`)
      expect(
        ((await members.json()) as { members: Array<{ userId: string }> }).members.map(
          (member) => member.userId
        )
      ).toEqual([user.id])
    }
  )

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-005: a membership an automation adds is recorded in the audit log as user.groups.changed, attributed to the automation; a repeat records nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the workshop app, its owner and a member
      await startServerWithSchema(facilitationApp)
      await createAuthenticatedAdmin(OWNER)
      const { user } = await signUp(FACILITATOR)

      // WHEN: the automation adds the member, then runs again on the same payload
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const run = await request.post('/api/automations/join-facilitation/webhook', {
          data: { userId: user.id },
        })
        expect(run.status()).toBe(200)
      }

      // THEN: the owner reads ONE entry — the add — naming the automation as the
      // actor and the group by its name; the repeat changed nothing and
      // recorded nothing
      await signIn({ email: OWNER.email, password: OWNER.password })
      const read = await page.request.get('/api/admin/audit-log?action=user.groups.changed')
      expect(read.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.groups.changed',
        actor: { id: null, type: 'automation', role: 'system' },
        resource: { type: 'user', id: user.id },
        result: 'success',
        metadata: { added: ['facilitation'], removed: [], automation: 'join-facilitation' },
      })
    }
  )

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-006: a run someone started by hand answers an account that does not exist with Resource not found, and a run nobody started keeps naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the workshop app, whose owner adds a facilitator by hand, and the
      // webhook nobody signs in to that does the same
      const join = {
        name: 'join',
        type: 'auth',
        operator: 'addToGroup',
        props: { userId: '{{trigger.data.userId}}', group: 'facilitation' },
      }
      await startServerWithSchema({
        ...facilitationApp,
        automations: [
          ...facilitationApp.automations,
          {
            name: 'add-facilitator',
            trigger: { type: 'manual', label: 'Add facilitator' },
            actions: [join],
          },
        ],
      } as never)
      await createAuthenticatedAdmin(OWNER)

      // WHEN: the owner adds, by hand, an account id nobody holds
      const response = await request.post('/api/automations/add-facilitator/trigger', {
        data: { userId: 'usr_9Kd4NotAnAccount' },
      })
      expect(response.status()).toBe(200)
      const run = (await response.json()) as { status: string; error?: string }

      // THEN: the run fails with Resource not found, and does not repeat the id
      expect({ status: run.status, error: run.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(JSON.stringify(run)).not.toContain('no user found')

      // WHEN (control): the webhook nobody starts names the same unknown id
      await request.post('/api/automations/join-facilitation/webhook', {
        data: { userId: 'usr_9Kd4NotAnAccount' },
      })

      // THEN (control): the run nobody started keeps its own message
      const nightly = await getLatestRunByName(executeQuery, 'join-facilitation')
      expect(String(nightly.error)).toContain("no user found with id 'usr_9Kd4NotAnAccount'")
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTO-AUTH-ADDTOGROUP-REGRESSION: an automation grants a group membership, idempotently, from a step and from code, refuses an undeclared group, and leaves an audit trail',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      page,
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
            name: 'join-named-group',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'join',
                type: 'auth',
                operator: 'addToGroup',
                props: { userId: '{{trigger.data.userId}}', group: '{{trigger.data.group}}' },
              },
            ],
          },
          {
            name: 'add-facilitator',
            trigger: { type: 'manual', label: 'Add facilitator' },
            actions: [
              {
                name: 'join',
                type: 'auth',
                operator: 'addToGroup',
                props: { userId: '{{trigger.data.userId}}', group: 'facilitation' },
              },
            ],
          },
          {
            name: 'onboard-facilitator',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'decide',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const result = await context.actions.auth.addToGroup({ userId: context.inputData.userId, group: 'facilitation' }); return { result } }",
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

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-001: addToGroup adds the account to a declared group, and what the group may read opens to it', async () => {
        await signIn({ email: FACILITATOR.email, password: FACILITATOR.password })
        expect((await request.get('/api/tables/workshop_notes/records')).status()).toBe(404)
        const run = await request.post('/api/automations/join-facilitation/webhook', {
          data: { userId: user.id },
        })
        expect(run.status()).toBe(200)
        const after = await request.get('/api/tables/workshop_notes/records')
        expect(after.status()).toBe(200)
        expect(JSON.stringify(await after.json())).toContain('Room plan for the March retreat')
      })

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-002: adding an account that is already a member succeeds, changes nothing, and says so in its output', async () => {
        const again = await request.post('/api/automations/join-facilitation/webhook', {
          data: { userId: user.id },
        })
        expect(again.status()).toBe(200)
        expect(await firstStepOutput(executeQuery, 'join-facilitation')).toMatchObject({
          group: 'facilitation',
          changed: false,
        })
      })

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-003: a group name arriving through a template that the config does not declare fails the step and grants nothing', async () => {
        const undeclared = await request.post('/api/automations/join-named-group/webhook', {
          data: { userId: user.id, group: 'board-of-directors' },
        })
        expect(undeclared.status()).toBe(500)
      })

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-004: a code step adds an account to a group through context.actions.auth.addToGroup', async () => {
        const run = await request.post('/api/automations/onboard-facilitator/webhook', {
          data: { userId: coach.user.id },
        })
        expect(run.status()).toBe(200)
        await signIn({ email: OWNER.email, password: OWNER.password })
        expect((await membersOf(request, 'facilitation')).sort()).toEqual(
          [user.id, coach.user.id].sort()
        )
      })

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-005: a membership an automation adds is recorded in the audit log as user.groups.changed, attributed to the automation; a repeat records nothing', async () => {
        const read = await page.request.get('/api/admin/audit-log?action=user.groups.changed')
        const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
        const forFacilitator = entries.filter((entry) => entry.resource?.id === user.id)
        expect(forFacilitator).toHaveLength(1)
        expect(forFacilitator[0]).toMatchObject({
          actor: { id: null, type: 'automation' },
          metadata: { added: ['facilitation'], removed: [], automation: 'join-facilitation' },
        })
      })

      await test.step('APP-AUTO-AUTH-ADDTOGROUP-006: a run started by hand answers an unknown account with Resource not found, and one nobody started names it', async () => {
        const run = (await (
          await request.post('/api/automations/add-facilitator/trigger', {
            data: { userId: 'usr_9Kd4NotAnAccount' },
          })
        ).json()) as { status: string; error?: string }
        expect({ status: run.status, error: run.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        await request.post('/api/automations/join-facilitation/webhook', {
          data: { userId: 'usr_9Kd4NotAnAccount' },
        })
        const nightly = await getLatestRunByName(executeQuery, 'join-facilitation')
        expect(String(nightly.error)).toContain("no user found with id 'usr_9Kd4NotAnAccount'")
      })
    }
  )
})
