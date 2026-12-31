/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  CONTRACT_PDF,
  completedRequest,
  createContract,
  declineThroughLink,
  mailIdsOf,
  sendContract,
  signingApp,
  signingLinkFor,
} from '@/specs/signatures/_signing-app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the signature trigger
 *
 * Source: docs/user-stories/as-developer/automations/triggers/signature-trigger.md
 * User Story: US-AUTOMATIONS-TRIGGERS-SIGNATURE-TRIGGER
 * Spec ID prefix: APP-AUTOMATION-TRIGGER-SIGNATURE-NNN
 *
 * Two automations watch the contract flow; the criteria read what each run received from its
 * trigger.
 */

test.use({ serverMode: 'inprocess' })

/** The HR app, with one automation per watched event writing what it saw to state. */
const watchingApp = () =>
  signingApp({
    automations: [
      {
        name: 'on-signed',
        trigger: { type: 'signature', flow: 'employment_contract', event: 'signed' },
        actions: [
          {
            name: 'note',
            type: 'state',
            operator: 'set',
            props: { key: 'last-signer', value: '{{trigger.signature.signer}}' },
          },
        ],
      },
      {
        name: 'on-completed',
        trigger: { type: 'signature', flow: 'employment_contract', event: 'completed' },
        actions: [
          {
            name: 'note',
            type: 'state',
            operator: 'set',
            props: { key: 'last-completed', value: '{{trigger.signature.requestId}}' },
          },
        ],
      },
    ],
  })

/** The request events 003 onwards watch, one automation each. */
const WATCHED_EVENTS = ['sent', 'declined', 'cancelled', 'expired'] as const

/** The HR app in `order`, with an `on-<event>` automation for each of {@link WATCHED_EVENTS}. */
const everyEventApp = (order: 'sequential' | 'parallel' = 'sequential') =>
  signingApp({
    order,
    automations: WATCHED_EVENTS.map((event) => ({
      name: `on-${event}`,
      trigger: { type: 'signature' as const, flow: 'employment_contract', event },
      actions: [
        {
          name: 'note',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: `last-${event}`, value: '{{trigger.signature.requestId}}' },
        },
      ],
    })),
  })

interface SignatureRun {
  readonly id: string
  readonly triggerData: { readonly signature: Record<string, unknown> }
}

/** Every run of `automation`, each read in full. */
const runsOf = async (
  request: APIRequestContext,
  automation: string
): Promise<readonly SignatureRun[]> => {
  const list = (await (
    await request.get(`/api/automations/runs?automationName=${automation}`)
  ).json()) as { runs: ReadonlyArray<{ id: string }> }
  return Promise.all(
    list.runs.map(
      async ({ id }) =>
        (await (await request.get(`/api/automations/runs/${id}`)).json()) as SignatureRun
    )
  )
}

test.describe('US-AUTOMATIONS-TRIGGERS-SIGNATURE-TRIGGER: Signature Trigger', () => {
  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-001: a trigger on signed runs once per signer, with her name and the request status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the HR app watching signatures, and Ada's contract
      await startServerWithSchema(watchingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: Ada then Grace sign
      await completedRequest(request, mailpit, browser, recordId)

      // THEN: on-signed ran twice, once per signer, each seeing her name and the status after it
      const runs = (await (
        await request.get('/api/automations/runs?automationName=on-signed')
      ).json()) as { runs: ReadonlyArray<{ id: string }> }
      expect(runs.runs).toHaveLength(2)
      const seen = await Promise.all(
        runs.runs.map(async ({ id }) => {
          const run = await (await request.get(`/api/automations/runs/${id}`)).json()
          return `${run.triggerData.signature.signer}:${run.triggerData.signature.status}`
        })
      )
      expect([...seen].sort()).toEqual(['employee:in-progress', 'manager:sealing'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-002: a trigger on completed runs once, after the proof file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the HR app watching signatures, and Ada's contract
      await startServerWithSchema(watchingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: both signers sign
      await completedRequest(request, mailpit, browser, recordId)

      // THEN: on-completed ran once, and the record it saw already held the proof file
      const runs = (await (
        await request.get('/api/automations/runs?automationName=on-completed')
      ).json()) as { runs: ReadonlyArray<{ id: string }> }
      expect(runs.runs).toHaveLength(1)
      const run = await (await request.get(`/api/automations/runs/${runs.runs[0]!.id}`)).json()
      expect(run.triggerData.record.proof_pdf).toEqual(expect.any(String))
      expect(run.triggerData.signature.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-003: a trigger on sent runs once per request, with its id, event and status and no contact detail of a signer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the HR app watching every request event, and Ada's contract
      await startServerWithSchema(everyEventApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: the contract is sent
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string

      // THEN: on-sent ran once, seeing the request it was started for
      await expect.poll(async () => (await runsOf(request, 'on-sent')).length).toBe(1)
      const [run] = await runsOf(request, 'on-sent')
      expect(run?.triggerData.signature).toEqual({ requestId, event: 'sent', status: 'sent' })

      // THEN: the signature part names no signer's address or display name
      const seen = JSON.stringify(run?.triggerData.signature)
      for (const personal of [mailpit.email('ada'), mailpit.email('grace'), 'Ada Lovelace']) {
        expect(seen).not.toContain(personal)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-004: a trigger on declined runs once, with the signer who declined and her reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the HR app in parallel order, watching every request event, and Ada's contract sent
      await startServerWithSchema(everyEventApp('parallel'))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string

      // WHEN: Grace declines, saying why
      await declineThroughLink(
        browser,
        await signingLinkFor(mailpit, 'grace'),
        'The probation period is not the one we agreed.'
      )

      // THEN: on-declined ran once, naming the manager, her reason and the declined status
      await expect.poll(async () => (await runsOf(request, 'on-declined')).length).toBe(1)
      const [run] = await runsOf(request, 'on-declined')
      expect(run?.triggerData.signature).toEqual({
        requestId,
        event: 'declined',
        status: 'declined',
        signer: 'manager',
        reason: 'The probation period is not the one we agreed.',
      })
      expect(await runsOf(request, 'on-cancelled')).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-005: a trigger on cancelled runs once, with the reason the cancel step gave',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the HR app watching every request event, and Ada's contract sent
      await startServerWithSchema(everyEventApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string

      // WHEN: HR withdraws it, then withdraws it again
      for (const reason of ['The position was filled internally.', 'Again, by mistake.']) {
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId, reason },
        })
      }

      // THEN: on-cancelled ran once, for the withdrawal that ended the request
      await expect.poll(async () => (await runsOf(request, 'on-cancelled')).length).toBe(1)
      const [run] = await runsOf(request, 'on-cancelled')
      expect(run?.triggerData.signature).toEqual({
        requestId,
        event: 'cancelled',
        status: 'cancelled',
        reason: 'The position was filled internally.',
      })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-006: a trigger on expired runs once when the sweep expires the request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: the HR app watching every request event, and Ada's contract sent
      await startServerWithSchema(everyEventApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string

      // WHEN: its expiry is moved into the past, as if the time had passed
      await executeQuery(
        "UPDATE system.signature_requests SET expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1",
        [requestId]
      )

      // THEN: within the sweep's minute on-expired runs, once
      await expect
        .poll(async () => (await runsOf(request, 'on-expired')).length, {
          timeout: 90_000,
          intervals: [2000],
        })
        .toBe(1)
      const [run] = await runsOf(request, 'on-expired')
      expect(run?.triggerData.signature).toEqual({ requestId, event: 'expired', status: 'expired' })

      // THEN: a cancel after the expiry ends nothing, so on-cancelled never runs
      await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId, reason: 'Too late.' },
      })
      expect(await runsOf(request, 'on-cancelled')).toHaveLength(0)
      expect(await runsOf(request, 'on-expired')).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-007: no run a request starts carries a signing link token, in the runs API or in the stored run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: the HR app in parallel order watching every request event, and Ada's contract sent
      await startServerWithSchema(everyEventApp('parallel'))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const links = [await signingLinkFor(mailpit, 'ada'), await signingLinkFor(mailpit, 'grace')]

      // WHEN: Grace declines, which ends the request
      await declineThroughLink(browser, links[1] as string, 'Not agreed.')
      await expect.poll(async () => (await runsOf(request, 'on-declined')).length).toBe(1)

      // THEN: neither token appears in any run the runs API answers
      const answered = JSON.stringify([
        ...(await runsOf(request, 'on-sent')),
        ...(await runsOf(request, 'on-declined')),
        ...(await runsOf(request, 'send-contract')),
      ])
      // THEN: nor in any run row as stored
      const stored = JSON.stringify(
        (await executeQuery('SELECT * FROM system.automation_runs')).rows
      )
      for (const link of links) {
        const token = link.split('/').at(-1) as string
        expect(answered).not.toContain(token)
        expect(stored).not.toContain(token)
      }
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-SIGNATURE-REGRESSION: HR automations follow a contract to completion',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // Boot 1 of 2: the HR app watching signed and completed
      await startServerWithSchema(watchingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-001: signed fires per signer', async () => {
        expect(
          (await (await request.get('/api/automations/runs?automationName=on-signed')).json()).runs
        ).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-002: completed fires once', async () => {
        expect(
          (await (await request.get('/api/automations/runs?automationName=on-completed')).json())
            .runs
        ).toHaveLength(1)
      })

      // Boot 2 of 2: the HR app in parallel order, watching sent, declined, cancelled and expired.
      // The mail ids read before the declined contract is sent: 004 and 007 read its links.
      const beforeDeclined: { ids: readonly string[] } = { ids: [] }

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-003: sent fires once without contact details', async () => {
        await startServerWithSchema(everyEventApp('parallel'), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const sentId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, sentId)
        await expect.poll(async () => (await runsOf(request, 'on-sent')).length).toBe(1)
        const [run] = await runsOf(request, 'on-sent')
        expect(JSON.stringify(run?.triggerData.signature)).not.toContain(mailpit.email('ada'))
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId: sentId, reason: 'Withdrawn.' },
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-005: cancelled fires once with its reason', async () => {
        await expect.poll(async () => (await runsOf(request, 'on-cancelled')).length).toBe(1)
        const [run] = await runsOf(request, 'on-cancelled')
        expect(run?.triggerData.signature.reason).toBe('Withdrawn.')
      })

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-004: declined fires once with the signer and her reason', async () => {
        beforeDeclined.ids = await mailIdsOf(mailpit)
        const declinedId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, declinedId)
        await declineThroughLink(
          browser,
          await signingLinkFor(mailpit, 'grace', beforeDeclined.ids),
          'Not agreed.'
        )
        await expect.poll(async () => (await runsOf(request, 'on-declined')).length).toBe(1)
        const [run] = await runsOf(request, 'on-declined')
        expect(run?.triggerData.signature).toMatchObject({
          signer: 'manager',
          reason: 'Not agreed.',
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-007: no run carries a link token', async () => {
        const token = (await signingLinkFor(mailpit, 'ada', beforeDeclined.ids))
          .split('/')
          .at(-1) as string
        const stored = JSON.stringify(
          (await executeQuery('SELECT * FROM system.automation_runs')).rows
        )
        expect(stored).not.toContain(token)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SIGNATURE-006: expired fires once from the sweep', async () => {
        const lapsedId = await createContract(request, mailpit, await CONTRACT_PDF())
        const lapsed = (await (await sendContract(request, lapsedId)).json()).output
          .requestId as string
        await executeQuery(
          "UPDATE system.signature_requests SET expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1",
          [lapsed]
        )
        await expect
          .poll(async () => (await runsOf(request, 'on-expired')).length, {
            timeout: 90_000,
            intervals: [2000],
          })
          .toBe(1)
      })
    }
  )
})
