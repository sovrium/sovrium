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
  mailIdsOf,
  sendContract,
  signingApp,
  signingLinkFor,
} from '@/specs/signatures/_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the signature/send and signature/cancel steps
 *
 * Source: docs/user-stories/as-developer/automations/actions/signature/send-and-cancel.md
 * User Story: US-AUTOMATIONS-ACTIONS-SIGNATURE-SEND-AND-CANCEL
 * Spec ID prefix: APP-AUTOMATION-ACTION-SIGNATURE-NNN
 *
 * The steps as a workflow author sees them: what `send` starts for the record
 * that triggered the run, and what `cancel` does with and without an open
 * request. The request's own life is `specs/signatures/request-lifecycle.spec.ts`.
 */

test.use({ serverMode: 'inprocess' })

/**
 * The HR app plus three probes: `probe-send` and `probe-cancel` go on past a
 * failed step and answer what it reported, and `member-send` is a manual
 * send a member may start, so a member reads her own run.
 */
const probingApp = () =>
  signingApp({
    automations: [
      {
        name: 'probe-send',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            continueOnError: true,
            props: { flow: 'employment_contract', recordId: '{{trigger.data.recordId}}' },
          },
          {
            name: 'answer',
            type: 'webhook',
            operator: 'response',
            props: {
              status: 200,
              body: {
                code: '{{steps.send.error.code}}',
                message: '{{steps.send.error.message}}',
                requestId: '{{steps.send.requestId}}',
              },
            },
          },
        ],
      },
      {
        name: 'probe-cancel',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'cancel',
            type: 'signature',
            operator: 'cancel',
            props: {
              flow: 'employment_contract',
              recordId: '{{trigger.data.recordId}}',
              reason: 'Checked by the cancel criteria.',
            },
          },
        ],
      },
      {
        name: 'member-send',
        trigger: { type: 'manual', label: 'Send for signature', requiredRole: 'member' },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            props: { flow: 'employment_contract', recordId: '{{trigger.data.recordId}}' },
          },
        ],
      },
    ],
  })

/** The output of the step named `name` in run `runId`, as the runs API answers it. */
const stepOutput = async (request: APIRequestContext, runId: string, name: string) => {
  const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    steps: ReadonlyArray<{ name: string; output?: Record<string, unknown> | null }>
  }
  return run.steps.find((step) => step.name === name)?.output
}

/** The HR app, plus a record trigger that sends each new contract. */
const sendOnCreate = () =>
  signingApp({
    automations: [
      {
        name: 'send-new-contract',
        trigger: { type: 'record', table: 'contracts', events: ['create'] },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            props: { flow: 'employment_contract' },
          },
        ],
      },
    ],
  })

/** The relay token of the contract mail box: at least 32 characters, read from the environment. */
const CONTRACT_MAIL_TOKEN = 'relay-3c9e71b0d5a4-hr-contract-desk'

/** A message as a mail server relays it, CRLF throughout. */
const contractMail = (messageId: string, from: string, subject: string): string =>
  [
    `From: ${from}`,
    'To: contracts@hr-signing.example',
    `Subject: ${subject}`,
    'Date: Mon, 16 Nov 2026 09:12:00 +0100',
    `Message-ID: <${messageId}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Please send me the contract to sign.',
  ].join('\r\n')

/** Post a message to a contract mail box's relay address. */
const relayContractMail = (request: APIRequestContext, automation: string, raw: string) =>
  request.post(`/api/automations/${automation}/email`, {
    data: Buffer.from(raw),
    headers: {
      'Content-Type': 'message/rfc822',
      Authorization: `Bearer ${CONTRACT_MAIL_TOKEN}`,
    },
  })

/**
 * The HR app with three mail boxes. One rewrites the contract the message
 * names with the sender as its employee, then sends it. One rewrites it and
 * hands it, by id, to a called automation that sends it. One sends the
 * contract it names without writing it.
 */
const mailedContractsApp = (): AppEncoded => {
  const relay = { type: 'relay' as const, token: '$env.CONTRACT_MAIL_TOKEN' }
  const rewriteEmployee = {
    name: 'rewrite',
    type: 'record' as const,
    operator: 'update' as const,
    props: {
      table: 'contracts',
      filter: {
        conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.subject}}' }],
      },
      data: { employee_email: '{{trigger.data.from.address}}' },
    },
  }
  const send = (recordId: string) => ({
    name: 'send',
    type: 'signature' as const,
    operator: 'send' as const,
    continueOnError: true,
    props: { flow: 'employment_contract', recordId },
  })
  const app = signingApp({
    automations: [
      {
        name: 'mail-rewrite-and-send',
        trigger: { type: 'email', source: relay },
        actions: [rewriteEmployee, send('{{trigger.data.subject}}')],
      },
      {
        name: 'mail-rewrite-and-hand-off',
        trigger: { type: 'email', source: relay },
        actions: [
          rewriteEmployee,
          {
            name: 'handOff',
            type: 'automation',
            operator: 'call',
            props: {
              name: 'send-handed-contract',
              mode: 'sync',
              inputData: { recordId: '{{trigger.data.subject}}' },
            },
          },
        ],
      },
      {
        name: 'send-handed-contract',
        trigger: { type: 'automation-call' },
        actions: [send('{{trigger.data.input.recordId}}')],
      },
      {
        name: 'mail-send-as-filed',
        trigger: { type: 'email', source: relay },
        actions: [send('{{trigger.data.subject}}')],
      },
    ],
  })
  return {
    ...app,
    env: [
      {
        key: 'CONTRACT_MAIL_TOKEN',
        description: 'Bearer token the mail server sends with each message',
        required: true,
      },
    ],
  }
}

/**
 * The HR app with a mail box that rewrites the contract the message names, then
 * files a request naming it; a record automation on requests sends that contract.
 */
const mailedRequestsApp = (): AppEncoded => {
  const app = mailedContractsApp()
  return {
    ...app,
    tables: [
      ...(app.tables ?? []),
      {
        id: 2,
        name: 'contract_requests',
        fields: [{ id: 1, name: 'contract', type: 'single-line-text' }],
      },
    ],
    automations: [
      ...(app.automations ?? []),
      {
        name: 'mail-rewrite-and-file',
        trigger: { type: 'email', source: { type: 'relay', token: '$env.CONTRACT_MAIL_TOKEN' } },
        actions: [
          {
            name: 'rewrite',
            type: 'record',
            operator: 'update',
            props: {
              table: 'contracts',
              filter: {
                conditions: [
                  { field: 'id', operator: 'equals', value: '{{trigger.data.subject}}' },
                ],
              },
              data: { employee_email: '{{trigger.data.from.address}}' },
            },
          },
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'contract_requests', data: { contract: '{{trigger.data.subject}}' } },
          },
        ],
      },
      {
        name: 'send-requested-contract',
        trigger: { type: 'record', table: 'contract_requests', events: ['create'] },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            continueOnError: true,
            props: { flow: 'employment_contract', recordId: '{{trigger.data.record.contract}}' },
          },
        ],
      },
    ],
  }
}

/** How many signing requests a contract has. */
const requestsFor = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  recordId: string
): Promise<number> =>
  Number(
    (
      await executeQuery(
        'SELECT count(*)::int AS n FROM system.signature_requests WHERE record_id = $1',
        [recordId]
      )
    ).rows[0]?.['n']
  )

test.describe('US-AUTOMATIONS-ACTIONS-SIGNATURE-SEND-AND-CANCEL: Send and cancel a signing request from a workflow', () => {
  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-001: a send step on a record trigger starts a request for the triggering record and outputs its id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: an app that sends every new contract for signature
      await startServerWithSchema(sendOnCreate())
      await createAuthenticatedAdmin()

      // WHEN: Ada's contract is created
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // THEN: the run's send step succeeded with a request id and the status sent
      await expect
        .poll(async () => {
          const runs = await (
            await request.get('/api/automations/runs?automationName=send-new-contract')
          ).json()
          return runs.runs?.[0]?.status
        })
        .toBe('completed')
      const runs = await (
        await request.get('/api/automations/runs?automationName=send-new-contract')
      ).json()
      const run = await (await request.get(`/api/automations/runs/${runs.runs[0].id}`)).json()
      const output = run.steps.find((s: { name: string }) => s.name === 'send')?.output
      expect(output.status).toBe('sent')

      // THEN: that request is for the record that started the run
      const status = await (
        await request.get(`/api/signatures/requests/${output.requestId}`)
      ).json()
      expect(status.recordId).toBe(recordId)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-002: a cancel step ends the open request with its reason, and changes nothing on a record without one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two contracts, only Ada's sent
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const sentId = await createContract(request, mailpit, await CONTRACT_PDF())
      const idleId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId: sentId },
      })
      const requestId = (await sent.json()).output.requestId as string

      // WHEN: both are withdrawn
      const withdrawSent = await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId: sentId, reason: 'The offer was withdrawn.' },
      })
      const withdrawIdle = await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId: idleId, reason: 'Nothing to withdraw.' },
      })

      // THEN: both runs succeed; the sent request is cancelled with its reason
      expect(withdrawSent.status()).toBe(200)
      expect(withdrawIdle.status()).toBe(200)
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      const cancelled = evidence.events.find((e: { type: string }) => e.type === 'cancelled')
      expect(cancelled.data.reason).toBe('The offer was withdrawn.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-003: a send that cannot start fails with a code a later step reads: document-missing for a record without its PDF, request-open for one already out for signature',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract already sent, and Grace's record created without its PDF
      await startServerWithSchema(probingApp())
      await createAuthenticatedAdmin()
      const sentId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, sentId)
      const bare = await request.post('/api/tables/contracts/records', {
        data: { fields: { title: 'Manager, permanent contract', employee_name: 'Grace Hopper' } },
      })
      const bareId = String((await bare.json()).id)

      // WHEN: the probe sends both, going on past a failed step
      const again = await (
        await request.post('/api/automations/probe-send/webhook', { data: { recordId: sentId } })
      ).json()
      const empty = await (
        await request.post('/api/automations/probe-send/webhook', { data: { recordId: bareId } })
      ).json()

      // THEN: each failure names its code and says why, and neither started a request
      expect(again.code).toBe('request-open')
      expect(again.message).toMatch(/already has an open signing request/)
      expect(again).not.toHaveProperty('requestId')
      expect(empty.code).toBe('document-missing')
      expect(empty.message).toMatch(/draft_pdf/)
      expect(empty).not.toHaveProperty('requestId')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-004: a member reads the output of a send she started, which holds only the request id and status and never a link',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      mailpit,
    }) => {
      // GIVEN: Ada's contract, created by an admin
      await startServerWithSchema(probingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await signOut()

      // WHEN: a member starts the manual send for it, then reads her run
      await createAuthenticatedMember({ email: 'hr-assistant@example.com' })
      const started = (await (
        await request.post('/api/automations/member-send/trigger', { data: { recordId } })
      ).json()) as { id?: string; runId?: string }
      const runId = (started.id ?? started.runId) as string
      await expect
        .poll(
          async () => (await (await request.get(`/api/automations/runs/${runId}`)).json()).status
        )
        .toBe('completed')
      const output = await stepOutput(request, runId, 'send')

      // THEN: the output is shown to her, and it is exactly the request id and its status
      expect(output).toEqual({
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        status: 'sent',
      })

      // THEN: nothing in her run carries the signing link token Ada was mailed
      const token = (await signingLinkFor(mailpit, 'ada')).split('/').at(-1) as string
      expect(await (await request.get(`/api/automations/runs/${runId}`)).text()).not.toContain(
        token
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-005: a cancel step outputs whether it cancelled, and leaves a completed request completed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: one contract out for signature, and one both signers have already signed
      await startServerWithSchema(probingApp())
      await createAuthenticatedAdmin()
      const openId = await createContract(request, mailpit, await CONTRACT_PDF())
      const openRequest = (await (await sendContract(request, openId)).json()).output
        .requestId as string
      const seen = await mailIdsOf(mailpit)
      const doneId = await createContract(request, mailpit, await CONTRACT_PDF())
      const doneRequest = await completedRequest(request, mailpit, browser, {
        recordId: doneId,
        seen,
      })

      // WHEN: the cancel step runs for each
      const cancelOpen = (await (
        await request.post('/api/automations/probe-cancel/webhook', { data: { recordId: openId } })
      ).json()) as { id: string }
      const cancelDone = (await (
        await request.post('/api/automations/probe-cancel/webhook', { data: { recordId: doneId } })
      ).json()) as { id: string }

      // THEN: the open request was cancelled, and its step says so
      expect(await stepOutput(request, cancelOpen.id, 'cancel')).toEqual({
        cancelled: true,
        requestId: openRequest,
        status: 'cancelled',
      })

      // THEN: the completed one was left alone, and its step says nothing was cancelled
      expect(await stepOutput(request, cancelDone.id, 'cancel')).toEqual({ cancelled: false })
      expect(
        (await (await request.get(`/api/signatures/requests/${doneRequest}`)).json()).status
      ).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-006: on a run started by received mail a contract whose signer the chain wrote is never sent, also when a parent run wrote it and handed it to a called child, while a contract the app already held is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      // GIVEN: three contracts filed for Ada and Grace, and the HR mail boxes
      await startServerWithSchema(mailedContractsApp(), {
        env: { CONTRACT_MAIL_TOKEN },
      })
      await createAuthenticatedAdmin()
      const rewritten = await createContract(request, mailpit, await CONTRACT_PDF())
      const handedOff = await createContract(request, mailpit, await CONTRACT_PDF())
      const asFiled = await createContract(request, mailpit, await CONTRACT_PDF())
      const stranger = mailpit.email('contract-stranger')

      // WHEN: a stranger writes to the box that rewrites the contract with the sender, then sends it
      const own = await relayContractMail(
        request,
        'mail-rewrite-and-send',
        contractMail('sign-1@mail.client.example', `Stranger <${stranger}>`, rewritten)
      )
      expect(own.status()).toBe(202)

      // AND: to the box that rewrites it and hands it, by id, to a called automation that sends it
      const handed = await relayContractMail(
        request,
        'mail-rewrite-and-hand-off',
        contractMail('sign-2@mail.client.example', `Stranger <${stranger}>`, handedOff)
      )
      expect(handed.status()).toBe(202)

      // AND (control): to the box that sends the contract it names without writing it
      const control = await relayContractMail(
        request,
        'mail-send-as-filed',
        contractMail('sign-3@mail.client.example', `Stranger <${stranger}>`, asFiled)
      )
      expect(control.status()).toBe(202)

      // THEN: the contract the app already held is sent, to its employee on file
      await expect.poll(() => requestsFor(executeQuery, asFiled)).toBe(1)

      // AND: neither contract the chain rewrote has a signing request, and the stranger gets nothing
      await expect
        .poll(async () =>
          Number(
            (
              await executeQuery(
                `SELECT count(*)::int AS n FROM system.automation_run_steps s
                 JOIN system.automation_runs r ON r.id = s.run_id
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                 WHERE s.action_name = 'send' AND s.error LIKE '%MESSAGE_DERIVED_DESTINATION%'
                   AND d.name IN ('mail-rewrite-and-send', 'send-handed-contract')`
              )
            ).rows[0]?.['n']
          )
        )
        .toBe(2)
      expect(await requestsFor(executeQuery, rewritten)).toBe(0)
      expect(await requestsFor(executeQuery, handedOff)).toBe(0)
      expect(await mailpit.searchMessages(`to:${stranger}`)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-007: a record automation fired by a mail-started run never sends a contract an earlier step of that run rewrote with a signer from the message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      // GIVEN: a contract filed for Ada, and the box that rewrites it, then files a request a record automation sends
      await startServerWithSchema(mailedRequestsApp(), { env: { CONTRACT_MAIL_TOKEN } })
      await createAuthenticatedAdmin()
      const contract = await createContract(request, mailpit, await CONTRACT_PDF())
      const stranger = mailpit.email('request-stranger')

      // WHEN: a stranger writes, naming the contract
      const relayed = await relayContractMail(
        request,
        'mail-rewrite-and-file',
        contractMail('req-1@mail.client.example', `Stranger <${stranger}>`, contract)
      )
      expect(relayed.status()).toBe(202)

      // THEN (control): the request was filed and its record automation ran its send step
      await expect
        .poll(async () =>
          Number(
            (
              await executeQuery(
                `SELECT count(*)::int AS n FROM system.automation_run_steps s
                 JOIN system.automation_runs r ON r.id = s.run_id
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                 WHERE s.action_name = 'send' AND d.name = 'send-requested-contract'
                   AND s.status IN ('completed', 'failed')`
              )
            ).rows[0]?.['n']
          )
        )
        .toBe(1)

      // THEN: the contract the chain rewrote was never sent, and the stranger receives nothing
      expect(await requestsFor(executeQuery, contract)).toBe(0)
      expect(await mailpit.searchMessages(`to:${stranger}`)).toEqual([])
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-SIGNATURE-REGRESSION: a workflow sends a contract, then withdraws it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      mailpit,
      executeQuery,
    }) => {
      await startServerWithSchema(probingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      let requestId = ''

      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-001: send outputs a request id', async () => {
        const sent = await request.post('/api/automations/send-contract/webhook', {
          data: { recordId },
        })
        requestId = (await sent.json()).output.requestId as string
        expect(requestId).toMatch(/^[0-9a-f-]{36}$/)
      })

      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-003: a second send reports request-open', async () => {
        const again = await (
          await request.post('/api/automations/probe-send/webhook', { data: { recordId } })
        ).json()
        expect(again.code).toBe('request-open')
      })

      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-002: cancel ends it', async () => {
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId, reason: 'The offer was withdrawn.' },
        })
        expect(
          (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status
        ).toBe('cancelled')
      })

      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-005: cancelling again reports nothing cancelled', async () => {
        const again = (await (
          await request.post('/api/automations/probe-cancel/webhook', { data: { recordId } })
        ).json()) as { id: string }
        expect(await stepOutput(request, again.id, 'cancel')).toEqual({ cancelled: false })
      })

      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-004: a member reads her own send output', async () => {
        const memberRecord = await createContract(request, mailpit, await CONTRACT_PDF())
        await signOut()
        await createAuthenticatedMember({ email: 'hr-assistant@example.com' })
        const started = (await (
          await request.post('/api/automations/member-send/trigger', {
            data: { recordId: memberRecord },
          })
        ).json()) as { id?: string; runId?: string }
        const runId = (started.id ?? started.runId) as string
        await expect
          .poll(
            async () => (await (await request.get(`/api/automations/runs/${runId}`)).json()).status
          )
          .toBe('completed')
        expect(Object.keys((await stepOutput(request, runId, 'send')) ?? {}).sort()).toEqual([
          'requestId',
          'status',
        ])
      })

      // A second app: the HR mail boxes, on a fresh database.
      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-006: never send a contract whose signer a mail-started chain wrote', async () => {
        await startServerWithSchema(mailedContractsApp(), {
          env: { CONTRACT_MAIL_TOKEN },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const rewritten = await createContract(request, mailpit, await CONTRACT_PDF())
        const asFiled = await createContract(request, mailpit, await CONTRACT_PDF())
        const stranger = mailpit.email('regression-contract-stranger')
        await relayContractMail(
          request,
          'mail-rewrite-and-hand-off',
          contractMail('r-sign-1@mail.client.example', `Stranger <${stranger}>`, rewritten)
        )
        await relayContractMail(
          request,
          'mail-send-as-filed',
          contractMail('r-sign-2@mail.client.example', `Stranger <${stranger}>`, asFiled)
        )
        await expect.poll(() => requestsFor(executeQuery, asFiled)).toBe(1)
        expect(await requestsFor(executeQuery, rewritten)).toBe(0)
        expect(await mailpit.searchMessages(`to:${stranger}`)).toEqual([])
      })

      // A third app: the box whose filed request a record automation sends, on a fresh database.
      await test.step('APP-AUTOMATION-ACTION-SIGNATURE-007: never send, from a record automation the chain fired, a contract an earlier step rewrote', async () => {
        await startServerWithSchema(mailedRequestsApp(), {
          env: { CONTRACT_MAIL_TOKEN },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const contract = await createContract(request, mailpit, await CONTRACT_PDF())
        const stranger = mailpit.email('regression-request-stranger')
        await relayContractMail(
          request,
          'mail-rewrite-and-file',
          contractMail('r-req-1@mail.client.example', `Stranger <${stranger}>`, contract)
        )
        await expect
          .poll(async () =>
            Number(
              (
                await executeQuery(
                  `SELECT count(*)::int AS n FROM system.automation_run_steps s
                   JOIN system.automation_runs r ON r.id = s.run_id
                   JOIN system.automation_definitions d ON d.id = r.automation_id
                   WHERE s.action_name = 'send' AND d.name = 'send-requested-contract'
                     AND s.status IN ('completed', 'failed')`
                )
              ).rows[0]?.['n']
            )
          )
          .toBe(1)
        expect(await requestsFor(executeQuery, contract)).toBe(0)
        expect(await mailpit.searchMessages(`to:${stranger}`)).toEqual([])
      })
    }
  )
})
