/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for polling new items (`state` / `filterNew`)
 *
 * Source: docs/user-stories/as-developer/automations/actions/polling-new-items.md
 * User Story: US-AUTOMATIONS-ACTIONS-POLLING-NEW-ITEMS
 * Decision: DEC-158
 *
 * In production these steps sit behind a `cron` trigger. Here they sit behind
 * a `webhook` trigger so each "run" happens exactly when the spec asks, and
 * a final `webhook/response` step returns the filter's output. The API is
 * the mock, seeded with successive pages the way a transactions endpoint
 * answers over time: each page repeats what the previous one had and adds the
 * newest items at the end.
 */

const TRANSACTIONS_PATH = 'v2/transactions'

interface Transaction {
  readonly transaction_id: string
  readonly label: string
  readonly amount: number
  readonly settled_at: string
}

const rent: Transaction = {
  transaction_id: 'txn-0917-loyer',
  label: 'Loyer atelier septembre',
  amount: -1450,
  settled_at: '2026-09-17T08:00:00Z',
}
const supplier: Transaction = {
  transaction_id: 'txn-0920-bois',
  label: 'Scierie Moreau — chêne',
  amount: -2310.4,
  settled_at: '2026-09-20T10:00:00Z',
}
const customer: Transaction = {
  transaction_id: 'txn-0922-client',
  label: 'Virement Dupont & Fils',
  amount: 4800,
  settled_at: '2026-09-22T14:30:00Z',
}

type FilterNewProps = Readonly<{
  initial?: 'skip' | 'emit'
  cursor?: { readonly field: string; readonly stateKey: string }
}>

/** A poll: read the stored cursor, fetch the page, keep what is new. */
const pollingSteps = (url: string, props: FilterNewProps) =>
  [
    {
      name: 'lastSettled',
      type: 'state',
      operator: 'get',
      props: { key: 'qonto-last-settled', namespace: 'qonto' },
    },
    {
      name: 'fetch',
      type: 'http',
      operator: 'get',
      props: { url: `${url}?settled_at_from={{steps.lastSettled.value}}` },
    },
    {
      name: 'newTransactions',
      type: 'state',
      operator: 'filterNew',
      props: {
        input: '{{steps.fetch.body.transactions}}',
        key: 'transaction_id',
        namespace: 'qonto',
        ...props,
      },
    },
  ] as const

const pollingApp = (
  mock: { getApiUrl: (path: string) => string },
  props: FilterNewProps = {},
  automations: readonly string[] = ['file-transactions']
): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: automations.map((name) => ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      ...pollingSteps(mock.getApiUrl(TRANSACTIONS_PATH), props),
      respondWithStepOutput('{{steps.newTransactions}}'),
    ],
  })),
})

/** Run one poll and return the ids of the transactions it kept. */
async function poll(
  request: APIRequestContext,
  automation = 'file-transactions'
): Promise<readonly string[]> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data: {} })
  expect(response.status()).toBe(200)
  const { output } = (await response.json()) as {
    readonly output?: { readonly items?: readonly Transaction[]; readonly count?: number }
  }
  expect(output?.count).toBe(output?.items?.length)
  return (output?.items ?? []).map((item) => item.transaction_id)
}

test.describe('US-AUTOMATIONS-ACTIONS-POLLING-NEW-ITEMS: Act Only on What Appeared Since the Last Run', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-001: should return nothing on the first run and only the item that appeared since on the next',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: An account with two past transactions, then a customer payment
      // arriving before the next poll
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent, supplier] }, 200, {
        once: true,
      })
      await mockServer.seedResponse(TRANSACTIONS_PATH, {
        transactions: [rent, supplier, customer],
      })
      await startServerWithSchema(pollingApp(mockServer))

      // WHEN: The automation is switched on and polls twice
      const first = await poll(request)
      const second = await poll(request)

      // THEN: The history is not replayed, and the second poll keeps exactly
      // the payment that arrived in between
      expect(first).toEqual([])
      expect(second).toEqual(['txn-0922-client'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-002: should return every item on the first run with initial emit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: An import that must file the whole history once
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent, supplier] })
      await startServerWithSchema(pollingApp(mockServer, { initial: 'emit' }))

      // WHEN: The automation polls for the first time
      const first = await poll(request)

      // THEN: Every existing transaction is returned, in the order it came
      expect(first).toEqual(['txn-0917-loyer', 'txn-0920-bois'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-003: should not return an item twice when it comes back with changed fields under the same key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A supplier payment already filed, which the bank then returns
      // again with its label enriched
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [supplier] }, 200, {
        once: true,
      })
      await mockServer.seedResponse(TRANSACTIONS_PATH, {
        transactions: [{ ...supplier, label: 'Scierie Moreau — chêne, facture F-2291' }],
      })
      await startServerWithSchema(pollingApp(mockServer, { initial: 'emit' }))
      expect(await poll(request)).toEqual(['txn-0920-bois'])

      // WHEN: The next poll sees the same transaction id with a new label
      const second = await poll(request)

      // THEN: It is not filed a second time
      expect(second).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-004: should store the cursor for the next request and drop items at or below it even under an unseen key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A poll ordered by settlement date, whose first run files the
      // supplier payment of 20 September
      const cursor = { field: 'settled_at', stateKey: 'qonto-last-settled' }
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [supplier] }, 200, {
        once: true,
      })
      const lateBooking: Transaction = {
        transaction_id: 'txn-0919-frais',
        label: 'Frais bancaires (écriture tardive)',
        amount: -12,
        settled_at: '2026-09-19T00:00:00Z',
      }
      await mockServer.seedResponse(TRANSACTIONS_PATH, {
        transactions: [lateBooking, customer],
      })
      await startServerWithSchema(pollingApp(mockServer, { initial: 'emit', cursor }))
      expect(await poll(request)).toEqual(['txn-0920-bois'])

      // WHEN: The next poll runs, and the API answers with a fee booked late —
      // an id never seen, dated before the cursor — beside a new payment
      const second = await poll(request)

      // THEN: The request asked the API only for what followed the stored
      // cursor, the late booking was dropped, and the new payment kept
      const requests = await mockServer.getApiRequests()
      const secondRequest = new URLSearchParams(requests[1]?.search ?? '')
      expect(secondRequest.get('settled_at_from')).toBe('2026-09-20T10:00:00Z')
      expect(second).toEqual(['txn-0922-client'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-005: should let two automations polling the same list each see every new item once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: Two automations reading the same account — one files the
      // payments, the other notifies the team — with the same step names
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent, customer] })
      await startServerWithSchema(
        pollingApp(mockServer, { initial: 'emit' }, ['file-transactions', 'notify-team'])
      )

      // WHEN: Both poll
      const filed = await poll(request, 'file-transactions')
      const notified = await poll(request, 'notify-team')

      // THEN: Neither took the other's items: each saw both transactions
      expect(filed).toEqual(['txn-0917-loyer', 'txn-0922-client'])
      expect(notified).toEqual(['txn-0917-loyer', 'txn-0922-client'])
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-REGRESSION: a scheduled poll acts only on what appeared since its last run',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      const cursor = { field: 'settled_at', stateKey: 'qonto-last-settled' }
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent] }, 200, {
        once: true,
      })
      await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent, supplier] }, 200, {
        once: true,
      })
      await mockServer.seedResponse(TRANSACTIONS_PATH, {
        transactions: [{ ...supplier, label: 'Scierie Moreau — chêne, facture F-2291' }, customer],
      })
      await startServerWithSchema(
        pollingApp(mockServer, { cursor }, ['file-transactions', 'notify-team'])
      )

      await test.step('APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-001: Skip the history, then keep what appeared', async () => {
        expect(await poll(request)).toEqual([])
        expect(await poll(request)).toEqual(['txn-0920-bois'])
      })

      await test.step('APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-003: Ignore a known key with changed fields', async () => {
        expect(await poll(request)).toEqual(['txn-0922-client'])
      })

      await test.step('APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-004: Ask the API from the stored cursor', async () => {
        const requests = await mockServer.getApiRequests()
        const lastRequest = new URLSearchParams(requests.at(-1)?.search ?? '')
        expect(lastRequest.get('settled_at_from')).toBe('2026-09-20T10:00:00Z')
      })

      await test.step('APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-005: Keep each automation separate', async () => {
        expect(await poll(request, 'notify-team')).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-002: Emit the history when asked', async () => {
        await mockServer.clear()
        await mockServer.seedResponse(TRANSACTIONS_PATH, { transactions: [rent, supplier] })
        await startServerWithSchema(pollingApp(mockServer, { initial: 'emit' }, ['import-history']))
        expect(await poll(request, 'import-history')).toEqual(['txn-0917-loyer', 'txn-0920-bois'])
      })
    }
  )
})
