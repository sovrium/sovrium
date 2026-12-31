/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn, StartedServer } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for flood protection: a burst of runs held for review
 *
 * User Story: US-AUTOMATIONS-AUTOMATION-DEFINITIONS-005
 * Source: src/domain/models/app/automations/automation.ts (`concurrency.floodProtection`)
 *
 * A lead desk files every lead a partner's webhook posts. The partner's
 * system sometimes replays its whole queue; the desk holds any run past the
 * third in a minute, then an operator releases or discards the held ones from
 * the shell. The assertions read the leads written, the runs recorded and
 * what the CLI printed.
 */

test.use({ serverMode: 'inprocess' })

const AUTH_SECRET = 'spec-auth-secret-flood-protection-000000'

/** The lead desk: `file-lead` holds past three starts a minute; `refile-lead` calls it. */
const leadDeskApp = (automation = 'file-lead') => ({
  name: 'lead-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] as const, create: ['admin'] as const },
    },
  ],
  automations: [
    {
      name: automation,
      concurrency: { floodProtection: { runs: 3, withinSeconds: 60 } },
      triggers: [
        { type: 'webhook' as const, method: 'POST' as const },
        { type: 'manual' as const, requiredRole: 'admin' as const },
        { type: 'automation-call' as const },
      ],
      actions: [
        {
          name: 'fileLead',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'leads',
            data: {
              // A webhook body and a manual trigger's input read at the top of the
              // trigger data; a call's input data reads under `input`.
              company: '{{default trigger.data.company trigger.data.input.company}}',
            },
          },
        },
      ],
    },
    {
      name: `re${automation}`,
      trigger: { type: 'manual' as const, requiredRole: 'admin' as const },
      actions: [
        {
          name: 'callDesk',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: automation, inputData: { company: 'Called Corp' } },
        },
      ],
    },
  ],
})

/** The partner's replayed queue, in the order it arrives. */
const BURST = ['Acme', 'Borealis', 'Cobalt', 'Dunmore', 'Everly'] as const

/** Post the burst one call after the other; answer each call's status and body. */
async function postBurst(
  request: APIRequestContext,
  automation = 'file-lead'
): Promise<readonly { status: number; body: { id?: string; status?: string } }[]> {
  const answers: { status: number; body: { id?: string; status?: string } }[] = []
  for (const company of BURST) {
    const response = await request.post(`/api/automations/${automation}/webhook`, {
      data: { company },
    })
    answers.push({ status: response.status(), body: (await response.json()) as never })
  }
  return answers
}

/** Post one lead; answer the run id the call was given. */
async function postOne(
  request: APIRequestContext,
  automation: string,
  company: string
): Promise<string> {
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data: { company },
  })
  return String(((await response.json()) as { id?: string }).id)
}

/** Every company filed, oldest first. */
async function filedCompanies(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery('SELECT company FROM leads ORDER BY id')
  return result.rows.map((row: { company: string }) => row.company)
}

/** The statuses of an automation's runs, oldest first. */
async function runStatuses(
  executeQuery: ExecuteQueryFn,
  automation = 'file-lead'
): Promise<readonly string[]> {
  const runs = await findAutomationRunsByName(executeQuery, automation)
  return [...runs].reverse().map((run) => String(run.status))
}

/** Run `sovrium automations held <automation> <config> ...` against the server's install. */
async function heldCommand(
  server: StartedServer,
  configPath: string,
  args: readonly string[],
  automation = 'file-lead'
) {
  return captureCliCommand('automations', ['held', automation, configPath, ...args], {
    env: {
      DATABASE_URL: server.databaseUrl!,
      SOVRIUM_DATA_DIR: server.dataDir!,
      AUTH_SECRET,
    },
    timeout: 90_000,
  })
}

/** The flood entries of the audit trail, read as the signed-in admin. */
async function floodEntries(
  request: APIRequestContext
): Promise<readonly { action: string; metadata?: Readonly<Record<string, unknown>> }[]> {
  const response = await request.get('/api/admin/audit-log?resourceType=automation')
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as {
    items: readonly { action: string; metadata?: Readonly<Record<string, unknown>> }[]
  }
  return items.filter((item) => item.action.startsWith('automation.flood.'))
}

test.describe('US-AUTOMATIONS-AUTOMATION-DEFINITIONS-005: Flood Protection Holds a Burst of Runs', () => {
  test(
    'APP-AUTOMATION-DEFINITION-041: With floodProtection.runs 3, five webhook calls in a burst start three runs that write their rows and two runs recorded held that write nothing, each held call answered 202 with its run id and the status held',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the lead desk, holding past three starts a minute
      await startServerWithSchema(leadDeskApp('file-lead-041'))

      // WHEN: the partner replays five leads, one call after the other
      const answers = await postBurst(request, 'file-lead-041')

      // THEN: the first three calls ran, the last two were held with their run id
      expect(answers.slice(0, 3).map((answer) => answer.status)).toEqual([200, 200, 200])
      expect(answers.slice(3).map((answer) => answer.status)).toEqual([202, 202])
      for (const held of answers.slice(3)) {
        expect(held.body.status).toBe('held')
        expect(typeof held.body.id).toBe('string')
      }

      // AND: only the first three leads were filed, and the runs say why
      expect(await filedCompanies(executeQuery)).toEqual(['Acme', 'Borealis', 'Cobalt'])
      expect(await runStatuses(executeQuery, 'file-lead-041')).toEqual([
        'completed',
        'completed',
        'completed',
        'held',
        'held',
      ])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-042: During a held burst, a run an admin starts by hand runs and writes its row, and a run called by another automation runs too',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a burst the desk is already holding
      await startServerWithSchema(leadDeskApp('file-lead-042'))
      await postBurst(request, 'file-lead-042')
      expect(await filedCompanies(executeQuery)).toHaveLength(3)

      // WHEN: an admin files a lead by hand, then through the automation that calls the desk
      await createAuthenticatedAdmin()
      const byHand = await request.post('/api/automations/file-lead-042/trigger', {
        data: { company: 'Hand Filed Ltd' },
      })
      expect(byHand.status()).toBe(200)
      const called = await request.post('/api/automations/refile-lead-042/trigger', { data: {} })
      expect(called.status()).toBe(200)

      // THEN: both ran while the burst stayed held
      await expect
        .poll(() => filedCompanies(executeQuery))
        .toEqual(['Acme', 'Borealis', 'Cobalt', 'Hand Filed Ltd', 'Called Corp'])
      const statuses = await runStatuses(executeQuery, 'file-lead-042')
      expect(statuses.filter((status) => status === 'held')).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-043: sovrium automations held lists the held runs oldest first; --release runs them in arrival order, as the system, each once, so the table holds every row in the order the calls came, and a second release finds none',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a held burst, and the desk's config on disk for the CLI
      const app = leadDeskApp('file-lead-043')
      const server = await startServerWithSchema(app)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
      try {
        const answers = await postBurst(request, 'file-lead-043')
        const heldIds = answers.slice(3).map((answer) => String(answer.body.id))

        // WHEN: the operator lists the held runs
        const listed = await heldCommand(server, configPath, [], 'file-lead-043')

        // THEN: both are listed, oldest first, with their ids
        expect(listed.exitCode, `${listed.stdout}\n${listed.stderr}`).toBe(0)
        expect(listed.stdout.indexOf(heldIds[0]!)).toBeGreaterThanOrEqual(0)
        expect(listed.stdout.indexOf(heldIds[0]!)).toBeLessThan(listed.stdout.indexOf(heldIds[1]!))
        expect(await filedCompanies(executeQuery)).toEqual(['Acme', 'Borealis', 'Cobalt'])

        // WHEN: the operator releases them
        const released = await heldCommand(server, configPath, ['--release'], 'file-lead-043')

        // THEN: they ran in the order the calls came, once each
        expect(released.exitCode, `${released.stdout}\n${released.stderr}`).toBe(0)
        expect(await filedCompanies(executeQuery)).toEqual([...BURST])
        expect(await runStatuses(executeQuery, 'file-lead-043')).toEqual([
          'completed',
          'completed',
          'completed',
          'completed',
          'completed',
        ])

        // AND: a second release finds nothing to run and files nothing more
        const again = await heldCommand(server, configPath, ['--release'], 'file-lead-043')
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain('No held runs')
        expect(await filedCompanies(executeQuery)).toHaveLength(5)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-044: --discard records the held runs cancelled, writes nothing and clears the trigger data they kept, and --run releases only the run it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a held burst
      const app = leadDeskApp('file-lead-044')
      const server = await startServerWithSchema(app)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
      try {
        const answers = await postBurst(request, 'file-lead-044')
        const [dunmore, everly] = answers.slice(3).map((answer) => String(answer.body.id))

        // WHEN: the operator releases Dunmore's run alone
        const one = await heldCommand(
          server,
          configPath,
          ['--release', '--run', dunmore!],
          'file-lead-044'
        )
        expect(one.exitCode, `${one.stdout}\n${one.stderr}`).toBe(0)

        // THEN: only Dunmore was filed; Everly is still held
        expect(await filedCompanies(executeQuery)).toEqual([
          'Acme',
          'Borealis',
          'Cobalt',
          'Dunmore',
        ])

        // WHEN: the operator discards what is left
        const discarded = await heldCommand(server, configPath, ['--discard'], 'file-lead-044')
        expect(discarded.exitCode, `${discarded.stdout}\n${discarded.stderr}`).toBe(0)

        // THEN: Everly's run is cancelled, wrote nothing, and kept no trigger data
        expect(await filedCompanies(executeQuery)).toHaveLength(4)
        const kept = await executeQuery(
          'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
          [everly]
        )
        expect(kept.rows[0]?.status).toBe('cancelled')
        expect(kept.rows[0]?.trigger_data ?? null).toBeNull()
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-045: Validate refuses floodProtection on a confidential automation, naming both keys',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the desk made confidential, beside the same desk without the flag
      const app = leadDeskApp('file-lead-045')
      const confidentialApp = {
        ...app,
        automations: [{ ...app.automations[0]!, confidential: true }, app.automations[1]!],
      }
      const plainPath = await createTempConfigFile(JSON.stringify(app), 'json')
      const confidentialPath = await createTempConfigFile(JSON.stringify(confidentialApp), 'json')
      try {
        // WHEN: both are validated
        const plain = await captureCliCommand('validate', [plainPath])
        const refused = await captureCliCommand('validate', [confidentialPath])

        // THEN: the plain desk validates; the confidential one is refused naming both keys
        expect(plain.exitCode, `${plain.stdout}\n${plain.stderr}`).toBe(0)
        expect(refused.exitCode).toBe(1)
        const said = `${refused.stdout}\n${refused.stderr}`
        expect(said).toContain('floodProtection')
        expect(said).toContain('confidential')
      } finally {
        await cleanupTempConfigFile(plainPath)
        await cleanupTempConfigFile(confidentialPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-046: The audit trail holds one automation.flood.held entry for a burst, naming the automation and no trigger data, and one entry per release or discard naming how many runs it took',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a held burst, released from the shell
      const app = leadDeskApp('file-lead-046')
      const server = await startServerWithSchema(app)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
      try {
        await postBurst(request, 'file-lead-046')
        const released = await heldCommand(server, configPath, ['--release'], 'file-lead-046')
        expect(released.exitCode).toBe(0)

        // WHEN: an admin reads the audit trail
        await createAuthenticatedAdmin()
        const entries = await floodEntries(request)

        // THEN: one entry for the burst and one for the release of its two runs
        expect(entries.map((entry) => entry.action).sort()).toEqual([
          'automation.flood.held',
          'automation.flood.released',
        ])
        const releaseEntry = entries.find((entry) => entry.action === 'automation.flood.released')
        expect(releaseEntry?.metadata?.['runs']).toBe(2)

        // AND: no entry carries the trigger data the burst held
        const said = JSON.stringify(entries)
        expect(said).toContain('file-lead-046')
        expect(said).not.toContain('Dunmore')
        expect(said).not.toContain('Everly')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-047: Once the window has passed, the next webhook call runs normally',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a desk whose window is ten seconds, holding a burst
      const app = leadDeskApp('file-lead-047')
      await startServerWithSchema({
        ...app,
        automations: [
          {
            ...app.automations[0]!,
            concurrency: { floodProtection: { runs: 3, withinSeconds: 10 } },
          },
          app.automations[1]!,
        ],
      })
      await postBurst(request, 'file-lead-047')
      expect(await filedCompanies(executeQuery)).toHaveLength(3)

      // WHEN: the next lead arrives once the window has passed
      await new Promise((resolve) => setTimeout(resolve, 11_000))
      const later = await request.post('/api/automations/file-lead-047/webhook', {
        data: { company: 'Fairview' },
      })

      // THEN: it runs and is filed; the burst stays held
      expect(later.status()).toBe(200)
      expect(await filedCompanies(executeQuery)).toEqual(['Acme', 'Borealis', 'Cobalt', 'Fairview'])
      const statuses = await runStatuses(executeQuery, 'file-lead-047')
      expect(statuses.filter((status) => status === 'held')).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-048: With floodProtection.approvers all-admins, a burst opens one approval request on its first held run; an admin approving it releases every run the burst held, in arrival order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the desk asking the admins to release a burst
      const app = leadDeskApp('file-lead-048')
      await startServerWithSchema({
        ...app,
        automations: [
          {
            ...app.automations[0]!,
            concurrency: {
              floodProtection: { runs: 3, withinSeconds: 60, approvers: 'all-admins' as const },
            },
          },
          app.automations[1]!,
        ],
      })
      const answers = await postBurst(request, 'file-lead-048')
      const firstHeld = String(answers[3]?.body.id)

      // THEN: one request is open, on the first held run
      const opened = await executeQuery(
        `SELECT id, run_id, message FROM system.automation_approval_requests WHERE status = 'pending'`
      )
      expect(opened.rows).toHaveLength(1)
      expect(opened.rows[0]?.run_id).toBe(firstHeld)
      expect(String(opened.rows[0]?.message)).toContain('file-lead-048')

      // WHEN: an admin approves it
      await createAuthenticatedAdmin()
      const approved = await request.post(
        `/api/automations/runs/${firstHeld}/approvals/${String(opened.rows[0]?.id)}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: both held runs ran, in the order the calls came
      await expect.poll(() => filedCompanies(executeQuery)).toEqual([...BURST])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-049: A run held after a record event belongs to the account that wrote the record: erasing that account leaves no held run holding her record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: a desk filing every note a member writes, holding past two a minute
      await startServerWithSchema({
        name: 'note-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'body', type: 'long-text' as const }],
            permissions: { read: ['member'] as const, create: ['member'] as const },
          },
        ],
        automations: [
          {
            name: 'file-note',
            concurrency: { floodProtection: { runs: 2, withinSeconds: 60 } },
            trigger: { type: 'record' as const, table: 'notes', events: ['create' as const] },
            actions: [
              {
                name: 'done',
                type: 'flow' as const,
                operator: 'stop' as const,
                props: { status: 'success' as const },
              },
            ],
          },
        ],
      })
      const mia = await createAuthenticatedMember({
        email: 'mia.ops@note-desk.example',
        password: 'TestPassword123!',
      })

      // WHEN: Mia writes three notes, the third held, then her account is erased
      for (const body of ['Boiler serviced', 'Gate code changed', 'Mia private landline 0612']) {
        const written = await request.post('/api/tables/notes/records', { data: { body } })
        expect(written.status()).toBe(201)
      }
      await expect.poll(async () => runStatuses(executeQuery, 'file-note')).toContain('held')
      await signIn({ email: 'mia.ops@note-desk.example', password: 'TestPassword123!' })
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [mia.user.id]
      )
      const swept = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status()).toBe(200)

      // THEN: no run of the desk keeps her third note, the held one included
      const kept = await executeQuery(
        `SELECT r.status FROM system.automation_runs r
           JOIN system.automation_definitions d ON d.id = r.automation_id
          WHERE d.name = 'file-note' AND r.trigger_data::text LIKE '%private landline%'`
      )
      expect(kept.rows).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-DEFINITION-FLOOD-REGRESSION: a burst is held, released from the shell and audited',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      test.setTimeout(240_000)
      const app = leadDeskApp('file-lead-reg')
      const server = await startServerWithSchema(app)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
      try {
        let heldIds: readonly string[] = []

        await test.step('APP-AUTOMATION-DEFINITION-041: a burst past three starts is held', async () => {
          const answers = await postBurst(request, 'file-lead-reg')
          expect(answers.slice(3).map((answer) => answer.body.status)).toEqual(['held', 'held'])
          heldIds = answers.slice(3).map((answer) => String(answer.body.id))
          expect(await filedCompanies(executeQuery)).toEqual(['Acme', 'Borealis', 'Cobalt'])
        })

        await test.step('APP-AUTOMATION-DEFINITION-042: a start by hand runs during the burst', async () => {
          await createAuthenticatedAdmin()
          const byHand = await request.post('/api/automations/file-lead-reg/trigger', {
            data: { company: 'Hand Filed Ltd' },
          })
          expect(byHand.status()).toBe(200)
          await expect.poll(() => filedCompanies(executeQuery)).toHaveLength(4)
        })

        await test.step('APP-AUTOMATION-DEFINITION-043: the shell lists and releases the held runs in order', async () => {
          const listed = await heldCommand(server, configPath, [], 'file-lead-reg')
          expect(listed.stdout).toContain(heldIds[0]!)
          const released = await heldCommand(server, configPath, ['--release'], 'file-lead-reg')
          expect(released.exitCode).toBe(0)
          expect((await filedCompanies(executeQuery)).slice(-2)).toEqual(['Dunmore', 'Everly'])
        })

        await test.step('APP-AUTOMATION-DEFINITION-046: the burst and its release are audited', async () => {
          const actions = (await floodEntries(request)).map((entry) => entry.action).sort()
          expect(actions).toEqual(['automation.flood.held', 'automation.flood.released'])
        })

        await test.step('APP-AUTOMATION-DEFINITION-044: --run releases one run, --discard cancels the rest', async () => {
          const fairview = await postOne(request, 'file-lead-reg', 'Fairview')
          const glenmore = await postOne(request, 'file-lead-reg', 'Glenmore')
          const one = await heldCommand(
            server,
            configPath,
            ['--release', '--run', fairview],
            'file-lead-reg'
          )
          expect(one.exitCode).toBe(0)
          expect((await filedCompanies(executeQuery)).at(-1)).toBe('Fairview')
          const discarded = await heldCommand(server, configPath, ['--discard'], 'file-lead-reg')
          expect(discarded.exitCode).toBe(0)
          const kept = await executeQuery(
            'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
            [glenmore]
          )
          expect(kept.rows[0]?.status).toBe('cancelled')
          expect(kept.rows[0]?.trigger_data ?? null).toBeNull()
        })

        await test.step('APP-AUTOMATION-DEFINITION-045: a confidential automation may not hold runs', async () => {
          const confidentialPath = await createTempConfigFile(
            JSON.stringify({
              ...app,
              automations: [{ ...app.automations[0]!, confidential: true }, app.automations[1]!],
            }),
            'json'
          )
          try {
            const refused = await captureCliCommand('validate', [confidentialPath])
            expect(refused.exitCode).toBe(1)
            expect(`${refused.stdout}\n${refused.stderr}`).toContain('floodProtection')
          } finally {
            await cleanupTempConfigFile(confidentialPath)
          }
        })

        await test.step('APP-AUTOMATION-DEFINITION-048: approving the burst request releases it', async () => {
          const desk = leadDeskApp('file-lead-reg-048')
          await startServerWithSchema(
            {
              ...desk,
              automations: [
                {
                  ...desk.automations[0]!,
                  concurrency: {
                    floodProtection: {
                      runs: 3,
                      withinSeconds: 60,
                      approvers: 'all-admins' as const,
                    },
                  },
                },
                desk.automations[1]!,
              ],
            },
            { freshDatabase: true }
          )
          const answers = await postBurst(request, 'file-lead-reg-048')
          const firstHeld = String(answers[3]?.body.id)
          const opened = await executeQuery(
            `SELECT id FROM system.automation_approval_requests WHERE status = 'pending'`
          )
          await createAuthenticatedAdmin()
          const approved = await request.post(
            `/api/automations/runs/${firstHeld}/approvals/${String(opened.rows[0]?.id)}/approve`
          )
          expect(approved.status()).toBe(200)
          await expect.poll(() => filedCompanies(executeQuery)).toEqual([...BURST])
        })

        await test.step('APP-AUTOMATION-DEFINITION-049: erasing a writer discards the run held for her note', async () => {
          await startServerWithSchema(
            {
              name: 'note-desk',
              auth: { strategies: [{ type: 'emailAndPassword' as const }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [{ id: 1, name: 'body', type: 'long-text' as const }],
                  permissions: { read: ['member'] as const, create: ['member'] as const },
                },
              ],
              automations: [
                {
                  name: 'file-note',
                  concurrency: { floodProtection: { runs: 2, withinSeconds: 60 } },
                  trigger: { type: 'record' as const, table: 'notes', events: ['create' as const] },
                  actions: [
                    {
                      name: 'done',
                      type: 'flow' as const,
                      operator: 'stop' as const,
                      props: { status: 'success' as const },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          const mia = await createAuthenticatedMember({
            email: 'mia.ops@note-desk.example',
            password: 'TestPassword123!',
          })
          for (const body of [
            'Boiler serviced',
            'Gate code changed',
            'Mia private landline 0612',
          ]) {
            const written = await request.post('/api/tables/notes/records', { data: { body } })
            expect(written.status()).toBe(201)
          }
          await expect.poll(async () => runStatuses(executeQuery, 'file-note')).toContain('held')
          await signIn({ email: 'mia.ops@note-desk.example', password: 'TestPassword123!' })
          const scheduled = await request.post('/api/account/delete', {
            headers: { 'Content-Type': 'application/json' },
            data: { confirm: true },
          })
          expect(scheduled.status()).toBe(202)
          await executeQuery(
            `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
            [mia.user.id]
          )
          const swept = await request.post('/api/account/purge-due', {
            headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
          })
          expect(swept.status()).toBe(200)
          const kept = await executeQuery(
            `SELECT r.status FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'file-note' AND r.trigger_data::text LIKE '%private landline%'`
          )
          expect(kept.rows).toEqual([])
        })

        await test.step('APP-AUTOMATION-DEFINITION-047: once the window passes the next call runs', async () => {
          const desk = leadDeskApp('file-lead-reg-047')
          await startServerWithSchema(
            {
              ...desk,
              automations: [
                {
                  ...desk.automations[0]!,
                  concurrency: { floodProtection: { runs: 3, withinSeconds: 10 } },
                },
                desk.automations[1]!,
              ],
            },
            { freshDatabase: true }
          )
          await postBurst(request, 'file-lead-reg-047')
          await new Promise((resolve) => setTimeout(resolve, 11_000))
          const later = await request.post('/api/automations/file-lead-reg-047/webhook', {
            data: { company: 'Fairview' },
          })
          expect(later.status()).toBe(200)
          expect((await filedCompanies(executeQuery)).at(-1)).toBe('Fairview')
        })
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
