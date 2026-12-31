/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminInvitationsListResponseSchema } from '@/domain/models/api/admin/invitations/lifecycle'
import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for an automation that runs as a named account (`runAs`)
 *
 * User Story: US-AUTOMATIONS-AUTOMATION-DEFINITIONS-004
 * Source: src/domain/models/app/automations/automation.ts (`runAs`)
 *
 * A supplier desk files orders from a webhook. Members may file notes; only
 * admins may file orders. Every table records who wrote each row. An
 * automation with `runAs` acts as that account wherever nobody started it by
 * hand; the assertions read the rows written and their authors.
 */

test.use({ serverMode: 'inprocess' })

const MAYA = 'maya@supplier-desk.example'
const BOT = 'ops-bot@supplier-desk.example'

/** A table whose rows record their author; `create` lists who may add one. */
const authoredTable = (id: number, name: string, create: readonly ('admin' | 'member')[]) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'text', type: 'single-line-text' as const },
    { id: 2, name: 'author', type: 'created-by' as const },
  ],
  permissions: { read: ['admin', 'member'] as const, create },
})

/** One record step writing `text` into `table`. */
const writeStep = (name: string, table: string, text: string) => ({
  name,
  type: 'record' as const,
  operator: 'create' as const,
  props: { table, data: { text } },
})

/** A webhook automation running `actions`, as `runAs` when given. */
const onWebhook = (name: string, actions: readonly object[], runAs?: string) => ({
  name,
  ...(runAs === undefined ? {} : { runAs }),
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions,
})

/** The supplier desk: one automation per behaviour the specs drive. */
const supplierDeskApp = {
  name: 'supplier-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [authoredTable(1, 'notes', ['admin', 'member']), authoredTable(2, 'orders', ['admin'])],
  automations: [
    onWebhook(
      'note-as-maya',
      [writeStep('writeNote', 'notes', '{{trigger.data.body.text}}')],
      MAYA
    ),
    onWebhook(
      'order-as-maya',
      [writeStep('writeOrder', 'orders', '{{trigger.data.body.text}}')],
      MAYA
    ),
    onWebhook('order-as-system', [writeStep('writeOrder', 'orders', '{{trigger.data.body.text}}')]),
    {
      name: 'export-as-maya',
      runAs: MAYA,
      trigger: { type: 'manual' as const, label: 'Export', requiredRole: 'admin' },
      actions: [writeStep('writeNote', 'notes', 'exported by hand')],
    },
    onWebhook(
      'note-after-approval',
      [
        {
          name: 'askAdmin',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'File this note?',
            notifyVia: 'webhook' as const,
          },
        },
        writeStep('writeNote', 'notes', 'approved note'),
      ],
      MAYA
    ),
    onWebhook(
      'call-helpers-as-maya',
      [
        {
          name: 'callPlain',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'note-helper' },
        },
        {
          name: 'callBot',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'note-helper-bot' },
        },
      ],
      MAYA
    ),
    {
      name: 'note-helper',
      trigger: { type: 'automation-call' as const },
      actions: [writeStep('writeNote', 'notes', 'helper note')],
    },
    {
      name: 'note-helper-bot',
      runAs: BOT,
      trigger: { type: 'automation-call' as const },
      actions: [writeStep('writeNote', 'notes', 'bot note')],
    },
    onWebhook(
      'script-as-maya',
      [
        {
          name: 'scriptWrites',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { await context.actions.record.create({ table: 'notes', data: { text: 'script note' } }); let refused = false; try { await context.actions.record.create({ table: 'orders', data: { text: 'script order' } }) } catch { refused = true } return { refused } }",
          },
        },
      ],
      MAYA
    ),
  ],
}

/**
 * The accounts of the desk: Maya a member, Ines an admin, the bot a member, each address verified
 * as a real account's is (DEC-1421).
 */
async function openAccounts(fixtures: {
  executeQuery: ExecuteQueryFn
  createAuthenticatedMember: (data?: {
    email?: string
    name?: string
  }) => Promise<{ user: { id: string } }>
  createAuthenticatedAdmin: (data?: {
    email?: string
    name?: string
  }) => Promise<{ user: { id: string } }>
  signOut: () => Promise<unknown>
}) {
  const { user: maya } = await fixtures.createAuthenticatedMember({
    email: MAYA,
    name: 'Maya Laurent',
  })
  const { user: bot } = await fixtures.createAuthenticatedMember({
    email: BOT,
    name: 'Order robot',
  })
  const { user: ines } = await fixtures.createAuthenticatedAdmin({
    email: 'ines@supplier-desk.example',
    name: 'Ines Moreau',
  })
  await fixtures.signOut()
  await fixtures.executeQuery('UPDATE auth.user SET email_verified = true WHERE id = ANY($1)', [
    [maya.id, bot.id, ines.id],
  ])
  return { mayaId: maya.id, botId: bot.id, inesId: ines.id }
}

/** Every row of `table` as `text:author`, oldest first. */
async function rowsOf(executeQuery: ExecuteQueryFn, table: 'notes' | 'orders') {
  const result = await executeQuery(`SELECT text, author FROM ${table} ORDER BY id`)
  return result.rows.map((row: { text: string; author: string }) => `${row.text}:${row.author}`)
}

/** Post `text` to a webhook automation; answers its latest run. */
async function fire(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: string,
  text = 'PO-7781'
) {
  await request.post(`/api/automations/${automation}/webhook`, { data: { text } })
  return getLatestRunByName(executeQuery, automation)
}

/** Validate a JSON config through the CLI; answers the exit code and everything printed. */
async function validateConfig(config: unknown): Promise<{ exitCode: number | null; out: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** A personal (`scope: user`) OAuth connection the desk could name in a step (-037). */
const personalDrive = {
  name: 'personal-drive',
  type: 'oauth2' as const,
  baseUrl: 'https://drive.supplier-desk.example',
  props: {
    clientId: 'personal-drive-client',
    clientSecret: 'personal-drive-secret',
    authorizationUrl: 'https://accounts.supplier-desk.example/authorize',
    tokenUrl: 'https://accounts.supplier-desk.example/token',
    scopes: ['drive.file'],
    redirectUri: 'http://localhost:3000/api/connections/personal-drive/callback',
    scope: 'user' as const,
  },
}

/** A webhook automation running as the bot that uploads through `connection` (-037). */
const uploadAsBot = (connection: string) =>
  onWebhook(
    'upload-as-bot',
    [
      {
        name: 'upload',
        type: 'http' as const,
        operator: 'request' as const,
        props: { url: 'https://drive.supplier-desk.example/files', method: 'POST', connection },
      },
    ],
    BOT
  )

/** The desk with a webhook inviting a supplier contact, as the bot (-037). */
const invitingDeskApp = {
  ...supplierDeskApp,
  automations: [
    ...supplierDeskApp.automations,
    onWebhook(
      'invite-as-bot',
      [
        {
          name: 'invite',
          type: 'auth' as const,
          operator: 'inviteUser' as const,
          props: { email: '{{trigger.data.body.email}}', name: 'Supplier contact', role: 'member' },
        },
      ],
      BOT
    ),
  ],
}

/** The desk once members must enrol a second factor, with the page they enrol on (-038). */
const enrollingDeskApp = {
  ...supplierDeskApp,
  auth: {
    ...supplierDeskApp.auth,
    twoFactor: { issuer: 'Supplier Desk', required: { enrolPage: '/security', roles: ['member'] } },
  },
  pages: [
    {
      name: 'security',
      path: '/security',
      meta: { lang: 'en-GB', title: 'Security', description: 'Turn on two-step verification' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Security' }],
    },
  ],
}

/** The desk with a helper filing an order, called by an automation running as Maya (-040). */
const replayingDeskApp = {
  ...supplierDeskApp,
  automations: [
    ...supplierDeskApp.automations,
    onWebhook(
      'call-order-helper-as-maya',
      [
        {
          name: 'callOrders',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'order-helper' },
        },
      ],
      MAYA
    ),
    {
      name: 'order-helper',
      trigger: { type: 'automation-call' as const },
      actions: [writeStep('writeOrder', 'orders', 'helper order')],
    },
  ],
}

test.describe('US-AUTOMATIONS-AUTOMATION-DEFINITIONS-004: Runs as a named account', () => {
  test(
    'APP-AUTOMATION-DEFINITION-030: A webhook run of an automation with `runAs` a member writes a row attributed to her, while the same write into a table only admins may create in fails `Resource not found` and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the supplier desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      const { mayaId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: a webhook files a note through the automation running as Maya
      const note = await fire(request, executeQuery, 'note-as-maya', 'Call Atelier Dumas')

      // THEN: the note is written and attributed to Maya
      expect(note.status).toBe('completed')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([`Call Atelier Dumas:${mayaId}`])

      // WHEN: a webhook files an order, which members may not create, as Maya
      const order = await fire(request, executeQuery, 'order-as-maya')

      // THEN: the step is refused as the records API refuses her, and no order exists
      expect(order.status).toBe('failed')
      expect(order.error).toContain('Resource not found')
      expect(await rowsOf(executeQuery, 'orders')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-031: Without `runAs` the same webhook writes into the admin-only table as the system, and a run started by hand of an automation with `runAs` writes as the person who started it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      // GIVEN: the supplier desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      const { mayaId, inesId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: the automation without runAs files an order
      const asSystem = await fire(request, executeQuery, 'order-as-system')

      // THEN: it writes, attributed to neither person
      expect(asSystem.status).toBe('completed')
      const [order] = await rowsOf(executeQuery, 'orders')
      expect(order).toMatch(/^PO-7781:/)
      expect(order).not.toContain(mayaId)
      expect(order).not.toContain(inesId)

      // WHEN: Ines, an admin, starts the runAs-Maya export by hand
      await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
      const started = await request.post('/api/automations/export-as-maya/trigger', { data: {} })
      expect(started.status(), await started.text()).toBeLessThan(300)

      // THEN: the export is written as Ines, who started it, not as Maya
      await expect
        .poll(async () =>
          (await rowsOf(executeQuery, 'notes')).find((row) => row.startsWith('exported'))
        )
        .toBe(`exported by hand:${inesId}`)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-032: A run whose `runAs` names no account, or a banned one, fails before its first step naming runAs and the address, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the desk before Maya has an account
      await startServerWithSchema(supplierDeskApp)

      // WHEN: a note is filed as Maya
      const missing = await fire(request, executeQuery, 'note-as-maya', 'Order oak')

      // THEN: the run is refused naming the key and the address, and nothing is written
      expect(missing.status).toBe('failed')
      expect(missing.error).toContain('runAs')
      expect(missing.error).toContain(MAYA)
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])

      // GIVEN: Maya's account now exists, and is banned
      const { mayaId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
      await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [mayaId])

      // WHEN: a note is filed as Maya again
      const banned = await fire(request, executeQuery, 'note-as-maya', 'Order walnut')

      // THEN: the same refusal, and still nothing written
      expect(banned.status).toBe('failed')
      expect(banned.error).toContain('runAs')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])

      // AND: once she is reinstated, the same note is written as her (control)
      await executeQuery('UPDATE auth.user SET banned = false WHERE id = $1', [mayaId])
      expect((await fire(request, executeQuery, 'note-as-maya', 'Order ash')).status).toBe(
        'completed'
      )
      expect(await rowsOf(executeQuery, 'notes')).toEqual([`Order ash:${mayaId}`])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-033: A run paused on an approval whose `runAs` account is banned while it waits fails on resuming, before the step after the approval, and writes nothing more',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      // GIVEN: the desk, and a note waiting on an admin's approval, filed as Maya
      await startServerWithSchema(supplierDeskApp)
      const { mayaId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
      await request.post('/api/automations/note-after-approval/webhook', { data: {} })
      let pending: { id: string; runId: string } | undefined
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT id, run_id AS "runId" FROM system.automation_approval_requests WHERE status = 'pending'`
          )
          pending = result.rows[0] as typeof pending
          return pending !== undefined
        })
        .toBe(true)

      // AND: Maya is banned while it waits
      await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [mayaId])

      // WHEN: Ines approves it
      await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
      const approved = await request.post(
        `/api/automations/runs/${pending!.runId}/approvals/${pending!.id}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the resumed run fails naming runAs, and the note after the approval is never written
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'note-after-approval')).status)
        .toBe('failed')
      expect((await getLatestRunByName(executeQuery, 'note-after-approval')).error).toContain(
        'runAs'
      )
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-034: A called automation without `runAs` writes as the account its caller runs as, and one with its own `runAs` writes as that account',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      const { mayaId, botId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: an automation running as Maya calls a helper without runAs, then one running as the bot
      const run = await fire(request, executeQuery, 'call-helpers-as-maya')

      // THEN: the plain helper's note is Maya's, the bot helper's note the bot's
      expect(run.status).toBe('completed')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([
        `helper note:${mayaId}`,
        `bot note:${botId}`,
      ])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-035: A record write a code step makes through `context.actions` in a `runAs` run is judged and attributed as that account',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      const { mayaId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: a script running as Maya writes a note, then tries an order
      const run = await fire(request, executeQuery, 'script-as-maya')

      // THEN: the note is hers, the order was refused to the script, and no order exists
      expect(run.status).toBe('completed')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([`script note:${mayaId}`])
      expect(await rowsOf(executeQuery, 'orders')).toEqual([])
      const steps = await executeQuery(
        `SELECT output FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'scriptWrites'`,
        [run.id]
      )
      expect(JSON.stringify(steps.rows[0]?.output)).toContain('"refused":true')
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-036: Validate refuses a `runAs` that is a template or not an email address, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the supplier desk with one automation's runAs varied
      // WHEN: a template and a bare name are validated
      // THEN: each is refused, naming runAs
      for (const runAs of ['{{trigger.data.body.email}}', 'ops-bot']) {
        const refused = await validateConfig({
          ...supplierDeskApp,
          automations: [
            onWebhook('note-as-someone', [writeStep('writeNote', 'notes', 'x')], runAs),
          ],
        })
        expect(refused.exitCode, runAs).not.toBe(0)
        expect(refused.out, runAs).toContain('runAs')
      }

      // AND: the desk as written validates (control)
      expect((await validateConfig(supplierDeskApp)).exitCode).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-037: Validate refuses a `runAs` automation whose step names a `scope: user` connection, naming runAs and the connection, and an invitation a `runAs` run sends names no sender',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      // GIVEN: the desk with a personal connection, and an automation running as the bot through it
      const refused = await validateConfig({
        ...supplierDeskApp,
        connections: [personalDrive],
        automations: [uploadAsBot('personal-drive')],
      })

      // THEN: validate refuses it, naming the key and the connection
      expect(refused.exitCode).not.toBe(0)
      expect(refused.out).toContain('runAs')
      expect(refused.out).toContain('personal-drive')

      // AND: the same automation without runAs validates (control)
      const plain = await validateConfig({
        ...supplierDeskApp,
        connections: [personalDrive],
        automations: [{ ...uploadAsBot('personal-drive'), runAs: undefined }],
      })
      expect(plain.exitCode, plain.out).toBe(0)

      // GIVEN: the desk inviting supplier contacts from a webhook, as the bot
      await startServerWithSchema(invitingDeskApp)
      await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: a webhook asks for an invitation
      const contact = 'clara@atelier-dumas.example'
      await request.post('/api/automations/invite-as-bot/webhook', { data: { email: contact } })

      // THEN: the invitation is issued, and names no sender, as without runAs
      expect((await getLatestRunByName(executeQuery, 'invite-as-bot')).status).toBe('completed')
      await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
      const listed = await request.get('/api/admin/invitations')
      expect(listed.status()).toBe(200)
      const { items } = decodeOrThrow(adminInvitationsListResponseSchema)(await listed.json())
      const invitation = items.find((item) => item.email === contact)
      expect(invitation).toBeDefined()
      expect(invitation!.invitedBy).toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-038: A run whose `runAs` account has no verified address, holds no role, or is held for compulsory two-factor enrolment is refused naming runAs and the address, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      const { mayaId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
      // WHEN: Maya's address is no longer verified, and a note is filed as her
      await executeQuery('UPDATE auth.user SET email_verified = false WHERE id = $1', [mayaId])
      const unverified = await fire(request, executeQuery, 'note-as-maya', 'Order oak')

      // THEN: the run is refused naming the key and the address, and nothing is written
      expect(unverified.status).toBe('failed')
      expect(unverified.error).toContain('runAs')
      expect(unverified.error).toContain(MAYA)
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])

      // WHEN: her address is verified again but she holds no role
      await executeQuery('UPDATE auth.user SET email_verified = true, role = NULL WHERE id = $1', [
        mayaId,
      ])
      const roleless = await fire(request, executeQuery, 'note-as-maya', 'Order walnut')

      // THEN: the same refusal
      expect(roleless.status).toBe('failed')
      expect(roleless.error).toContain('runAs')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])

      // WHEN: she is a member again, and the desk now requires members to enrol a second factor
      await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [mayaId])
      await startServerWithSchema(enrollingDeskApp)
      const held = await fire(request, executeQuery, 'note-as-maya', 'Order elm')

      // THEN: the run is refused while she has not enrolled
      expect(held.status).toBe('failed')
      expect(held.error).toContain('runAs')
      expect(await rowsOf(executeQuery, 'notes')).toEqual([])

      // AND: on the desk without the requirement, the same note is written as her (control)
      await startServerWithSchema(supplierDeskApp)
      expect((await fire(request, executeQuery, 'note-as-maya', 'Order ash')).status).toBe(
        'completed'
      )
      expect(await rowsOf(executeQuery, 'notes')).toEqual([`Order ash:${mayaId}`])
    }
  )

  test(
    "APP-AUTOMATION-DEFINITION-039: The console's run read names the account a `runAs` run acted as, and names none for a run acting as the system",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      // GIVEN: the desk and its accounts
      await startServerWithSchema(supplierDeskApp)
      await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      // WHEN: a note is filed as Maya, and an order as the system
      const asMaya = await fire(request, executeQuery, 'note-as-maya', 'Call Atelier Dumas')
      const asSystem = await fire(request, executeQuery, 'order-as-system')

      // THEN: an admin reading each run in the console sees whom it acted as
      await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
      const read = async (id: string) => {
        const response = await request.get(`/api/admin/automations/runs/${id}`)
        expect(response.status()).toBe(200)
        return ((await response.json()) as { actedAs?: unknown }).actedAs
      }
      expect(await read(asMaya.id)).toEqual({ email: MAYA, name: 'Maya Laurent' })
      expect(await read(asSystem.id)).toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-040: A replay of a called run whose caller acted as a `runAs` account writes as that account',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      // GIVEN: the desk, and an automation running as Maya that calls a helper filing an
      // order, which members may not create: the helper's run is refused as Maya's
      await startServerWithSchema(replayingDeskApp)
      await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
      await fire(request, executeQuery, 'call-order-helper-as-maya')
      const helper = await getLatestRunByName(executeQuery, 'order-helper')
      expect(helper.status).toBe('failed')
      expect(await rowsOf(executeQuery, 'orders')).toEqual([])

      // WHEN: an admin replays the helper's run
      await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
      const replayed = await request.post(`/api/automations/runs/${helper.id}/replay`, {
        data: {},
      })
      expect(replayed.status(), await replayed.text()).toBeLessThan(300)
      const { id } = (await replayed.json()) as { id: string }

      // THEN: the replay acts as Maya, as the run it replays did: refused, and no order exists
      await expect
        .poll(async () => {
          const result = await executeQuery(
            'SELECT status FROM system.automation_runs WHERE id = $1',
            [id]
          )
          return (result.rows[0] as { status?: string } | undefined)?.status
        })
        .toBe('failed')
      expect(await rowsOf(executeQuery, 'orders')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-RUNS-AS-REGRESSION: the supplier desk writes as its named accounts, never past them',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      signIn,
    }) => {
      await test.step('APP-AUTOMATION-DEFINITION-036: validate refuses a runAs that is not an address', async () => {
        const refused = await validateConfig({
          ...supplierDeskApp,
          automations: [
            onWebhook(
              'note-as-someone',
              [writeStep('writeNote', 'notes', 'x')],
              '{{trigger.data.body.email}}'
            ),
          ],
        })
        expect(refused.out).toContain('runAs')
      })

      await test.step('APP-AUTOMATION-DEFINITION-037: validate refuses a runAs automation using a per-user connection', async () => {
        const refused = await validateConfig({
          ...supplierDeskApp,
          connections: [personalDrive],
          automations: [uploadAsBot('personal-drive')],
        })
        expect(refused.exitCode).not.toBe(0)
        expect(refused.out).toContain('runAs')
        expect(refused.out).toContain('personal-drive')
        const plain = await validateConfig({
          ...supplierDeskApp,
          connections: [personalDrive],
          automations: [{ ...uploadAsBot('personal-drive'), runAs: undefined }],
        })
        expect(plain.exitCode, plain.out).toBe(0)
      })

      // One boot serves every step up to -032; -040, -037 and -038 boot desks of their own.
      await startServerWithSchema(supplierDeskApp)
      const { mayaId, botId, inesId } = await openAccounts({
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })

      await test.step('APP-AUTOMATION-DEFINITION-030: a runAs run writes as its account, never past it', async () => {
        expect(
          (await fire(request, executeQuery, 'note-as-maya', 'Call Atelier Dumas')).status
        ).toBe('completed')
        expect(await rowsOf(executeQuery, 'notes')).toEqual([`Call Atelier Dumas:${mayaId}`])
        expect((await fire(request, executeQuery, 'order-as-maya')).status).toBe('failed')
        expect(await rowsOf(executeQuery, 'orders')).toEqual([])
      })

      await test.step('APP-AUTOMATION-DEFINITION-034: a callee writes as its caller or as its own account', async () => {
        await fire(request, executeQuery, 'call-helpers-as-maya')
        expect((await rowsOf(executeQuery, 'notes')).slice(-2)).toEqual([
          `helper note:${mayaId}`,
          `bot note:${botId}`,
        ])
      })

      await test.step('APP-AUTOMATION-DEFINITION-035: a script writes as the run does', async () => {
        await fire(request, executeQuery, 'script-as-maya')
        expect((await rowsOf(executeQuery, 'notes')).at(-1)).toBe(`script note:${mayaId}`)
        expect(await rowsOf(executeQuery, 'orders')).toEqual([])
      })

      await test.step('APP-AUTOMATION-DEFINITION-031: without runAs a run writes as the system, and a hand start as its starter', async () => {
        const asSystem = await fire(request, executeQuery, 'order-as-system', 'PO-SYS')
        expect(asSystem.status).toBe('completed')
        await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
        const started = await request.post('/api/automations/export-as-maya/trigger', { data: {} })
        expect(started.status(), await started.text()).toBeLessThan(300)
        await expect
          .poll(async () =>
            (await rowsOf(executeQuery, 'notes')).find((row) => row.startsWith('exported'))
          )
          .toBe(`exported by hand:${inesId}`)
        await signOut()
      })

      await test.step("APP-AUTOMATION-DEFINITION-039: the console's run read names the account a run acted as, and none for the system", async () => {
        const asMaya = await fire(request, executeQuery, 'note-as-maya', 'Call Atelier Garnier')
        const asSystem = await fire(request, executeQuery, 'order-as-system')
        await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
        const read = async (id: string) => {
          const response = await request.get(`/api/admin/automations/runs/${id}`)
          expect(response.status()).toBe(200)
          return ((await response.json()) as { actedAs?: unknown }).actedAs
        }
        expect(await read(asMaya.id)).toEqual({ email: MAYA, name: 'Maya Laurent' })
        expect(await read(asSystem.id)).toBeNull()
        await signOut()
      })

      await test.step('APP-AUTOMATION-DEFINITION-033: an account banned while its run waits stops it on resuming', async () => {
        await request.post('/api/automations/note-after-approval/webhook', { data: {} })
        let pending: { id: string; runId: string } | undefined
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT id, run_id AS "runId" FROM system.automation_approval_requests WHERE status = 'pending'`
            )
            pending = result.rows[0] as typeof pending
            return pending !== undefined
          })
          .toBe(true)
        const before = (await rowsOf(executeQuery, 'notes')).length
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [mayaId])
        await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
        const approved = await request.post(
          `/api/automations/runs/${pending!.runId}/approvals/${pending!.id}/approve`
        )
        expect(approved.status()).toBe(200)
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'note-after-approval')).status)
          .toBe('failed')
        expect((await getLatestRunByName(executeQuery, 'note-after-approval')).error).toContain(
          'runAs'
        )
        expect(await rowsOf(executeQuery, 'notes')).toHaveLength(before)
        await signOut()
      })

      await test.step('APP-AUTOMATION-DEFINITION-032: a banned account stops the run before it writes', async () => {
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [mayaId])
        const before = (await rowsOf(executeQuery, 'notes')).length
        const run = await fire(request, executeQuery, 'note-as-maya', 'Order walnut')
        expect(run.error).toContain('runAs')
        expect(await rowsOf(executeQuery, 'notes')).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-DEFINITION-040: a replay of a called run acts as the account its caller acted as', async () => {
        await startServerWithSchema(replayingDeskApp, { freshDatabase: true })
        await openAccounts({
          executeQuery,
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          signOut,
        })
        await fire(request, executeQuery, 'call-order-helper-as-maya')
        const helper = await getLatestRunByName(executeQuery, 'order-helper')
        expect(helper.status).toBe('failed')
        await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
        const replayed = await request.post(`/api/automations/runs/${helper.id}/replay`, {
          data: {},
        })
        expect(replayed.status(), await replayed.text()).toBeLessThan(300)
        const { id } = (await replayed.json()) as { id: string }
        await expect
          .poll(async () => {
            const result = await executeQuery(
              'SELECT status FROM system.automation_runs WHERE id = $1',
              [id]
            )
            return (result.rows[0] as { status?: string } | undefined)?.status
          })
          .toBe('failed')
        expect(await rowsOf(executeQuery, 'orders')).toEqual([])
        await signOut()
      })

      await test.step('APP-AUTOMATION-DEFINITION-037: an invitation a runAs run sends names no sender', async () => {
        await startServerWithSchema(invitingDeskApp, { freshDatabase: true })
        await openAccounts({
          executeQuery,
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          signOut,
        })
        const contact = 'clara@atelier-dumas.example'
        await request.post('/api/automations/invite-as-bot/webhook', { data: { email: contact } })
        expect((await getLatestRunByName(executeQuery, 'invite-as-bot')).status).toBe('completed')
        await signIn({ email: 'ines@supplier-desk.example', password: 'TestPassword123!' })
        const listed = await request.get('/api/admin/invitations')
        expect(listed.status()).toBe(200)
        const { items } = decodeOrThrow(adminInvitationsListResponseSchema)(await listed.json())
        expect(items.find((item) => item.email === contact)?.invitedBy).toBeNull()
        await signOut()
      })

      await test.step('APP-AUTOMATION-DEFINITION-038: an unverified, roleless or enrolment-held account is refused', async () => {
        await startServerWithSchema(supplierDeskApp, { freshDatabase: true })
        const accounts = await openAccounts({
          executeQuery,
          createAuthenticatedMember,
          createAuthenticatedAdmin,
          signOut,
        })
        await executeQuery('UPDATE auth.user SET email_verified = false WHERE id = $1', [
          accounts.mayaId,
        ])
        const unverified = await fire(request, executeQuery, 'note-as-maya', 'Order oak')
        expect(unverified.error).toContain('runAs')
        expect(unverified.error).toContain(MAYA)
        await executeQuery(
          'UPDATE auth.user SET email_verified = true, role = NULL WHERE id = $1',
          [accounts.mayaId]
        )
        expect((await fire(request, executeQuery, 'note-as-maya', 'Order walnut')).error).toContain(
          'runAs'
        )
        await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [accounts.mayaId])
        await startServerWithSchema(enrollingDeskApp)
        expect((await fire(request, executeQuery, 'note-as-maya', 'Order elm')).error).toContain(
          'runAs'
        )
        expect(await rowsOf(executeQuery, 'notes')).toEqual([])
        await startServerWithSchema(supplierDeskApp)
        expect((await fire(request, executeQuery, 'note-as-maya', 'Order ash')).status).toBe(
          'completed'
        )
        expect(await rowsOf(executeQuery, 'notes')).toEqual([`Order ash:${accounts.mayaId}`])
      })
    }
  )
})
