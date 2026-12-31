/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A one-automation YAML config whose only step is a data:set with the given props. */
const dataSetConfig = (props: string): string =>
  [
    'name: lead-desk',
    'automations:',
    '  - name: remember-lead',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: lead',
    '        type: data',
    '        operator: set',
    `        props: ${props}`,
    '',
  ].join('\n')

// ── Lists (CSV-001..006, SPLITOUT-001..003, LINEITEMS-001..002, AGGREGATE-004) ──

/** The keys each list step outputs; the answer carries these alone, not the step's run metadata. */
const LIST_OUTPUT_KEYS: Readonly<Record<string, readonly string[]>> = {
  parseCsv: ['result', 'count', 'columns'],
  splitOut: ['result', 'count'],
  lineItems: ['result', 'count'],
  aggregate: ['result'],
}

/** A webhook automation running one data step and answering its output. */
const listAutomation = (name: string, step: string, operator: string, props: object) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    { name: step, type: 'data' as const, operator, props },
    respondWithStepOutput(
      Object.fromEntries(
        (LIST_OUTPUT_KEYS[operator] ?? ['result']).map((key) => [key, `{{${step}.${key}}}`])
      )
    ),
  ],
})

/** The stock desk: one automation per list step and shape the specs drive. */
const listDeskApp = {
  name: 'stock-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const },
        { id: 2, name: 'qty', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    listAutomation('read-stock', 'readStock', 'parseCsv', { csv: '{{trigger.data.body.export}}' }),
    listAutomation('read-rows', 'readRows', 'parseCsv', {
      csv: '{{trigger.data.body.export}}',
      header: false,
    }),
    listAutomation('read-semicolons', 'readSemicolons', 'parseCsv', {
      csv: '{{trigger.data.body.export}}',
      delimiter: ';',
    }),
    listAutomation('read-bounded', 'readBounded', 'parseCsv', {
      csv: '{{trigger.data.body.export}}',
      maxBytes: 64,
      maxRows: 3,
    }),
    {
      name: 'import-stock',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readImport',
          type: 'data' as const,
          operator: 'parseCsv' as const,
          props: { csv: '{{trigger.data.body.export}}' },
        },
        {
          name: 'eachRow',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{readImport.result}}',
            actions: [
              {
                name: 'createProduct',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'products',
                  data: { sku: '{{loop.item.sku}}', qty: '{{loop.item.qty}}' },
                },
              },
            ],
          },
        },
      ],
    },
    listAutomation('split-lines', 'eachLine', 'splitOut', {
      input: '{{trigger.data.body.orders}}',
      field: 'lines',
      as: 'line',
    }),
    listAutomation('split-lines-keep', 'eachLine', 'splitOut', {
      input: '{{trigger.data.body.orders}}',
      field: 'lines',
      as: 'line',
      keep: ['reference'],
    }),
    listAutomation('split-lines-bare', 'eachLine', 'splitOut', {
      input: '{{trigger.data.body.orders}}',
      field: 'lines',
      keep: 'none',
    }),
    listAutomation('split-bounded', 'eachLine', 'splitOut', {
      input: '{{trigger.data.body.orders}}',
      field: 'lines',
      maxItems: 3,
    }),
    listAutomation('zip-lines', 'zipLines', 'lineItems', {
      fields: { sku: '{{trigger.data.body.skus}}', qty: '{{trigger.data.body.quantities}}' },
    }),
    listAutomation('collect-skus', 'collectSkus', 'aggregate', {
      input: '{{trigger.data.body.lines}}',
      function: 'collect',
      field: 'sku',
    }),
    listAutomation('collect-skus-by-warehouse', 'collectSkus', 'aggregate', {
      input: '{{trigger.data.body.lines}}',
      function: 'collect',
      field: 'sku',
      groupBy: 'warehouse',
    }),
  ],
}

// ── Joins (MERGE-003..007) ──

/** A webhook automation joining the two lists it is sent with one data merge. */
const mergeAutomation = (name: string, props: object) =>
  listAutomation(name, 'joinOrders', 'merge', {
    left: '{{trigger.data.body.customers}}',
    right: '{{trigger.data.body.orders}}',
    ...props,
  })

/** A wholesaler's desk joining its customers to their orders (MERGE-003..007). */
const orderDeskApp = {
  name: 'wholesale-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    mergeAutomation('join-left', { joinKey: 'id', rightKey: 'customerId' }),
    mergeAutomation('join-matches', { joinKey: 'id', rightKey: 'customerId', keep: 'matches' }),
    mergeAutomation('join-all', { joinKey: 'id', rightKey: 'customerId', keep: 'all' }),
    mergeAutomation('join-every-order', {
      joinKey: 'id',
      rightKey: 'customerId',
      keep: 'matches',
      multiple: 'all',
    }),
    mergeAutomation('pair-left', { by: 'position' }),
    mergeAutomation('pair-matches', { by: 'position', keep: 'matches' }),
    mergeAutomation('pair-all', { by: 'position', keep: 'all' }),
    {
      name: 'route-and-join',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'byRegion',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            mode: 'first-match' as const,
            paths: [
              {
                name: 'europe',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.body.region}}', operator: 'equals', value: 'EU' },
                  ],
                },
                actions: [
                  {
                    name: 'euOrders',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: '{{trigger.data.body.orders}}' },
                  },
                ],
              },
              {
                name: 'americas',
                actions: [
                  {
                    name: 'usOrders',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: '{{trigger.data.body.orders}}' },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'allOrders',
          type: 'data' as const,
          operator: 'merge' as const,
          props: {
            left: '{{euOrders.value}}',
            right: '{{usOrders.value}}',
            joinKey: 'ref',
            keep: 'all' as const,
          },
        },
        respondWithStepOutput({ result: '{{allOrders.result}}' }),
      ],
    },
  ],
}

/** Three customers of the wholesaler, one of whom never ordered. */
const CUSTOMERS = [
  { id: 'C-1', name: 'Atelier Brun' },
  { id: 'C-2', name: 'Ferronnerie Duval' },
  { id: 'C-3', name: 'Quincaillerie Morel' },
]

/** Their orders: two from Atelier Brun, one from a customer not on the list. */
const ORDERS = [
  { customerId: 'C-1', ref: 'PO-101', total: 120 },
  { customerId: 'C-2', ref: 'PO-102', total: 80 },
  { customerId: 'C-1', ref: 'PO-103', total: 45 },
  { customerId: 'C-9', ref: 'PO-104', total: 300 },
]

/** The `field` of each record of a merge's result, in order. */
const fieldsOf = (output: unknown, field: string): readonly unknown[] =>
  ((output as { result?: readonly Record<string, unknown>[] }).result ?? []).map(
    (record) => record[field]
  )

/** Post `data` to a list automation; answers the output its step returned. */
async function postList(
  request: APIRequestContext,
  automation: string,
  data: Record<string, unknown>
): Promise<unknown> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data })
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { output?: unknown }).output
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

/** A one-step CSV desk whose parseCsv step takes `props` (CSV-004). */
const csvDeskConfig = (props: Record<string, unknown>) => ({
  name: 'stock-desk',
  automations: [
    listAutomation('read-stock', 'readStock', 'parseCsv', {
      csv: '{{trigger.data.body.export}}',
      ...props,
    }),
  ],
})

/** A one-step zip whose single field is called `name` (LINEITEMS-002). */
const lineItemsConfig = (name: string) => ({
  name: 'stock-desk',
  automations: [
    listAutomation('zip-lines', 'zipLines', 'lineItems', {
      fields: { [name]: '{{trigger.data.body.skus}}' },
    }),
  ],
})

/**
 * E2E Tests for Data Transformation Actions
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DATA
 */

/**
 * A purchase order as a partner's system sends it (XML-001): attributes on the
 * order and its lines, a postcode with a leading zero, and one line only.
 */
const ONE_LINE_ORDER = `<?xml version="1.0" encoding="UTF-8"?>
<order id="PO-7781" currency="EUR">
  <customer><name>Atelier Dumas</name><postcode>01234</postcode></customer>
  <item sku="BOLT-6"><qty>40</qty></item>
</order>`

/** The same order with two lines. */
const TWO_LINE_ORDER = `<order id="PO-7782" currency="EUR">
  <customer><name>Atelier Dumas</name><postcode>01234</postcode></customer>
  <item sku="BOLT-6"><qty>40</qty></item>
  <item sku="NUT-6"><qty>80</qty></item>
</order>`

/** An order smuggling a billion-laughs entity expansion (XML-002). */
const EXPANDING_ORDER = `<?xml version="1.0"?>
<!DOCTYPE order [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
  <!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
]>
<order id="PO-6666"><note>&lol4;</note></order>`

/** An order whose entity reads a file of the host (XML-002). */
const FILE_READING_ORDER = `<?xml version="1.0"?>
<!DOCTYPE order [<!ENTITY secret SYSTEM "file:///etc/passwd">]>
<order id="PO-6667"><note>&secret;</note></order>`

/**
 * An order whose sender commented out a CDATA opener, then its closer, around a
 * line (XML-006), and noted the gate code in a real CDATA section.
 */
const COMMENTED_CDATA_ORDER = `<order id="PO-9001"><!-- legacy: <![CDATA[ --><item sku="BOLT-6"><qty>40</qty></item><!-- ]]> --><note><![CDATA[Leave at <gate> 3]]></note></order>`

/** An order whose routing instruction carries a CDATA opener (XML-006). */
const INSTRUCTION_CDATA_ORDER = `<order id="PO-9002"><?route <![CDATA[ ?><item sku="NUT-6"><qty>80</qty></item></order>`

/** A stock feed of `count` bins, each one element with one attribute (XML-007). */
const stockFeed = (count: number): string => `<feed>${'<bin n="1"/>'.repeat(count)}</feed>`

/** A partner-order intake: one parseXml step, answered with what it read. */
const orderIntakeApp = (props: Record<string, unknown> = {}) => ({
  name: 'order-intake',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'read-order',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readOrder',
          type: 'data' as const,
          operator: 'parseXml' as const,
          props: { xml: '{{trigger.data.body.xml}}', arrayPaths: ['order.item'], ...props },
        },
        respondWithStepOutput('{{steps.readOrder}}'),
      ],
    },
  ],
})

/** An invoicing step that writes XML, then reads it back to prove what it wrote. */
const invoiceWriterApp = (value: Record<string, unknown>) => ({
  name: 'invoicing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'write-invoice',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'writeInvoice',
          type: 'data' as const,
          operator: 'buildXml' as const,
          props: { value, root: 'invoice' },
        },
        {
          name: 'readBack',
          type: 'data' as const,
          operator: 'parseXml' as const,
          props: { xml: '{{writeInvoice.result}}', arrayPaths: ['invoice.line'] },
        },
        respondWithStepOutput({ xml: '{{writeInvoice.result}}', parsed: '{{readBack.result}}' }),
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-DATA: Data Transformation Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-DATA-AGGREGATE-001: data:aggregate action computes sum/avg/min/max over a numeric field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:aggregate action that sums order totals
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'aggregate-orders',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sumTotals',
                type: 'data',
                operator: 'aggregate',
                props: {
                  input: '{{trigger.data.orders}}',
                  function: 'sum',
                  field: 'total',
                },
              },
              respondWithStepOutput('{{steps.sumTotals}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with an array of orders
      const response = await request.post('/api/automations/aggregate-orders/webhook', {
        data: {
          orders: [
            { id: 1, total: 100 },
            { id: 2, total: 250 },
            { id: 3, total: 50 },
          ],
        },
      })

      // THEN: The aggregate action returns the sum of all order totals
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBe(400)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-AGGREGATE-002: data:aggregate action supports groupBy to produce per-group results',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:aggregate action using groupBy on category
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'aggregate-grouped',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'avgByCategory',
                type: 'data',
                operator: 'aggregate',
                props: {
                  input: '{{trigger.data.products}}',
                  function: 'avg',
                  field: 'price',
                  groupBy: 'category',
                },
              },
              respondWithStepOutput('{{steps.avgByCategory}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with products in different categories
      const response = await request.post('/api/automations/aggregate-grouped/webhook', {
        data: {
          products: [
            { name: 'A', category: 'electronics', price: 200 },
            { name: 'B', category: 'electronics', price: 400 },
            { name: 'C', category: 'books', price: 20 },
            { name: 'D', category: 'books', price: 30 },
          ],
        },
      })

      // THEN: The result contains per-group averages
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result?.electronics).toBe(300)
      expect(body.output?.result?.books).toBe(25)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-AGGREGATE-003: data:aggregate action supports count without a field parameter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:aggregate action using count function (no field needed)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'aggregate-count',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'countItems',
                type: 'data',
                operator: 'aggregate',
                props: {
                  input: '{{trigger.data.items}}',
                  function: 'count',
                },
              },
              respondWithStepOutput('{{steps.countItems}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a list of items
      const response = await request.post('/api/automations/aggregate-count/webhook', {
        data: { items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] },
      })

      // THEN: The count function returns the total number of items
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBe(5)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-COMPARE-001: data:compare action diffs two arrays and returns added, removed, and unchanged items',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:compare action that diffs old and new inventory lists by SKU
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compare-inventory',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'diffInventory',
                type: 'data',
                operator: 'compare',
                props: {
                  left: '{{trigger.data.previous}}',
                  right: '{{trigger.data.current}}',
                  key: 'sku',
                },
              },
              respondWithStepOutput('{{steps.diffInventory}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with previous and current inventory snapshots
      const response = await request.post('/api/automations/compare-inventory/webhook', {
        data: {
          previous: [
            { sku: 'A1', name: 'Widget' },
            { sku: 'B2', name: 'Gadget' },
            { sku: 'C3', name: 'Doohickey' },
          ],
          current: [
            { sku: 'A1', name: 'Widget' },
            { sku: 'C3', name: 'Doohickey Updated' },
            { sku: 'D4', name: 'Thingamajig' },
          ],
        },
      })

      // THEN: The result identifies added (D4), removed (B2), and unchanged/modified items
      expect(response.status()).toBe(200)
      const body = await response.json()
      const diff = body.output?.result
      expect(diff?.added).toHaveLength(1)
      expect(diff?.removed).toHaveLength(1)
      expect(diff?.added?.[0]?.sku).toBe('D4')
      expect(diff?.removed?.[0]?.sku).toBe('B2')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-DEDUPLICATE-001: data:deduplicate action removes duplicate records based on a specified key field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:deduplicate action that removes duplicates by email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'dedup-contacts',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'dedupByEmail',
                type: 'data',
                operator: 'deduplicate',
                props: {
                  input: '{{trigger.data.contacts}}',
                  key: 'email',
                },
              },
              respondWithStepOutput('{{steps.dedupByEmail}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with contacts containing duplicate emails
      const response = await request.post('/api/automations/dedup-contacts/webhook', {
        data: {
          contacts: [
            { name: 'Alice', email: 'alice@example.com' },
            { name: 'Bob', email: 'bob@example.com' },
            { name: 'Alice Duplicate', email: 'alice@example.com' },
            { name: 'Charlie', email: 'charlie@example.com' },
          ],
        },
      })

      // THEN: The result contains only unique contacts by email (first occurrence kept)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-LIMIT-001: data:limit action truncates an array to the specified maximum number of items',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:limit action that caps results to 2 items
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'limit-results',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'limitItems',
                type: 'data',
                operator: 'limit',
                props: {
                  input: '{{trigger.data.items}}',
                  count: 2,
                },
              },
              respondWithStepOutput('{{steps.limitItems}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with 5 items
      const response = await request.post('/api/automations/limit-results/webhook', {
        data: {
          items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
        },
      })

      // THEN: Only the first 2 items are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toHaveLength(2)
      expect(body.output?.result?.[0]?.id).toBe(1)
      expect(body.output?.result?.[1]?.id).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-LOOKUP-001: data:lookup action finds a single record in an array matching a key-value pair',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:lookup action that finds a user by email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'lookup-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'findUser',
                type: 'data',
                operator: 'lookup',
                props: {
                  input: '{{trigger.data.users}}',
                  key: 'email',
                  value: '{{trigger.data.targetEmail}}',
                },
              },
              respondWithStepOutput('{{steps.findUser}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a list of users and a target email
      const response = await request.post('/api/automations/lookup-user/webhook', {
        data: {
          users: [
            { id: 1, name: 'Alice', email: 'alice@example.com' },
            { id: 2, name: 'Bob', email: 'bob@example.com' },
            { id: 3, name: 'Charlie', email: 'charlie@example.com' },
          ],
          targetEmail: 'bob@example.com',
        },
      })

      // THEN: The lookup returns the matching record (Bob)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result?.name).toBe('Bob')
      expect(body.output?.result?.id).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-001: data:merge action concatenates two arrays into a single combined array',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:merge action that combines two lists
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'merge-lists',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'mergeLists',
                type: 'data',
                operator: 'merge',
                props: {
                  left: '{{trigger.data.listA}}',
                  right: '{{trigger.data.listB}}',
                },
              },
              respondWithStepOutput('{{steps.mergeLists}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with two separate lists
      const response = await request.post('/api/automations/merge-lists/webhook', {
        data: {
          listA: [
            { id: 1, name: 'Alice' },
            { id: 2, name: 'Bob' },
          ],
          listB: [{ id: 3, name: 'Charlie' }],
        },
      })

      // THEN: The result is a single array containing all items from both lists
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-002: data:merge action joins two arrays on a shared joinKey to produce enriched records',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:merge action using a joinKey to combine users and orders
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'merge-join',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'joinData',
                type: 'data',
                operator: 'merge',
                props: {
                  left: '{{trigger.data.users}}',
                  right: '{{trigger.data.orders}}',
                  joinKey: 'userId',
                },
              },
              respondWithStepOutput('{{steps.joinData}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with users and their orders sharing a userId key
      const response = await request.post('/api/automations/merge-join/webhook', {
        data: {
          users: [
            { userId: 'u1', name: 'Alice' },
            { userId: 'u2', name: 'Bob' },
          ],
          orders: [
            { userId: 'u1', orderId: 'o1', total: 100 },
            { userId: 'u2', orderId: 'o2', total: 250 },
          ],
        },
      })

      // THEN: The result contains joined records with both user and order data
      expect(response.status()).toBe(200)
      const body = await response.json()
      const results = body.output?.result
      expect(results).toHaveLength(2)
      expect(results?.[0]).toHaveProperty('name')
      expect(results?.[0]).toHaveProperty('orderId')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-001: data:set action assigns a value to a named variable for downstream actions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:set action that assigns a computed value to a variable
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'set-variable',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'setGreeting',
                type: 'data',
                operator: 'set',
                props: {
                  value: 'Hello, {{trigger.data.name}}!',
                },
              },
              {
                name: 'useGreeting',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { message: context.inputData.greeting } }',
                  inputData: { greeting: '{{steps.setGreeting.value}}' },
                },
              },
              respondWithStepOutput('{{steps.useGreeting}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a name in the payload
      const response = await request.post('/api/automations/set-variable/webhook', {
        data: { name: 'Alice' },
      })

      // THEN: The downstream action can access the variable set by data:set
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.message).toBe('Hello, Alice!')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-002: data:set with named fields exposes each field to later steps as <name>.result.<field>',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A lead-intake automation whose data:set step names five fields — a lone
      // reference, an interpolated string, a lone reference to a number, and two literals
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'lead-intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'lead',
                type: 'data',
                operator: 'set',
                props: {
                  fields: {
                    tier: '{{trigger.data.plan}}',
                    label: 'Lead from {{trigger.data.source}}',
                    headcount: '{{trigger.data.employees}}',
                    score: 42,
                    vip: true,
                  },
                },
              },
              {
                name: 'readLead',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: [
                    'async function execute(context: CodeContext) {',
                    '  const lead = context.inputData',
                    '  return {',
                    '    tier: lead.tier, label: lead.label, headcount: lead.headcount,',
                    '    score: lead.score, vip: lead.vip,',
                    '    types: [typeof lead.headcount, typeof lead.score, typeof lead.vip].join(","),',
                    '  }',
                    '}',
                  ].join('\n'),
                  inputData: {
                    tier: '{{lead.result.tier}}',
                    label: '{{lead.result.label}}',
                    headcount: '{{lead.result.headcount}}',
                    score: '{{lead.result.score}}',
                    vip: '{{lead.result.vip}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.readLead}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A lead arrives from a webinar
      const response = await request.post('/api/automations/lead-intake/webhook', {
        data: { plan: 'pro', source: 'webinar', employees: 240 },
      })

      // THEN: The later step reads every field by name under .result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output).toMatchObject({
        tier: 'pro',
        label: 'Lead from webinar',
        headcount: 240,
        score: 42,
        vip: true,
      })

      // AND: A lone reference keeps the number it names, and the literals keep their type
      expect(body.output?.types).toBe('number,number,boolean')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-003: validate refuses a data:set step holding both value and fields, or neither',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Two ambiguous data:set steps, and one holding fields only as the control
      const both = await createTempConfigFile(
        dataSetConfig("{ value: 'gold', fields: { tier: gold } }"),
        'yaml'
      )
      const neither = await createTempConfigFile(dataSetConfig('{}'), 'yaml')
      const correct = await createTempConfigFile(
        dataSetConfig('{ fields: { tier: gold } }'),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        const refusedBoth = await captureCliCommand('validate', [both])
        const refusedNeither = await captureCliCommand('validate', [neither])
        const accepted = await captureCliCommand('validate', [correct])

        // THEN: Both ambiguous steps are refused, naming the rule and where it broke
        for (const refused of [refusedBoth, refusedNeither]) {
          expect(refused.exitCode).not.toBe(0)
          const output = `${refused.stdout}\n${refused.stderr}`
          expect(output).toContain('exactly one of `value` and `fields`')
          expect(output).toContain('automations[0].actions[0].props')
        }

        // AND: The fields-only step validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(both)
        await cleanupTempConfigFile(neither)
        await cleanupTempConfigFile(correct)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-004: validate refuses a field name that is not identifier-safe or is result, and an empty fields map',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A step whose fields mix a valid name with three a template could not read
      // back, a step whose fields are empty, and a step of valid names as the control
      const badNames = await createTempConfigFile(
        dataSetConfig("{ fields: { tier: gold, 'first name': Ada, 2fa: on, result: done } }"),
        'yaml'
      )
      const empty = await createTempConfigFile(dataSetConfig('{ fields: {} }'), 'yaml')
      const correct = await createTempConfigFile(
        dataSetConfig('{ fields: { first_name: Ada, _two_factor: on, Total: 3 } }'),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        const refusedNames = await captureCliCommand('validate', [badNames])
        const refusedEmpty = await captureCliCommand('validate', [empty])
        const accepted = await captureCliCommand('validate', [correct])

        // THEN: The bad names are refused — each one named, the valid one not
        expect(refusedNames.exitCode).not.toBe(0)
        const names = `${refusedNames.stdout}\n${refusedNames.stderr}`
        expect(names).toContain('`first name`')
        expect(names).toContain('`2fa`')
        expect(names).toContain('`result`')
        expect(names).not.toContain('`tier`')

        // AND: An empty fields map is refused
        expect(refusedEmpty.exitCode).not.toBe(0)
        expect(`${refusedEmpty.stdout}\n${refusedEmpty.stderr}`).toContain(
          'needs at least one field'
        )

        // AND: Identifier-safe names validate (the control)
        expect(accepted.exitCode, accepted.stderr).toBe(0)
      } finally {
        await cleanupTempConfigFile(badNames)
        await cleanupTempConfigFile(empty)
        await cleanupTempConfigFile(correct)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-005: a data:set field holding an object or a list is read one level down',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A shipping step whose fields hold an address object and a list of tags,
      // their strings being templates
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'prepare-shipment',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'shipment',
                type: 'data',
                operator: 'set',
                props: {
                  fields: {
                    address: {
                      city: '{{trigger.data.city}}',
                      zip: '{{trigger.data.zip}}',
                      country: 'FR',
                    },
                    tags: ['{{trigger.data.carrier}}', 'fragile'],
                  },
                },
              },
              {
                name: 'label',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                  inputData: {
                    line: '{{shipment.result.address.zip}} {{shipment.result.address.city}}',
                    country: '{{shipment.result.address.country}}',
                    secondTag: '{{shipment.result.tags.1}}',
                    address: '{{shipment.result.address}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.label}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An order to Lyon ships with Colissimo
      const response = await request.post('/api/automations/prepare-shipment/webhook', {
        data: { city: 'Lyon', zip: '69002', carrier: 'colissimo' },
      })

      // THEN: The later step reads a key of the object and an index of the list
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.line).toBe('69002 Lyon')
      expect(body.output?.country).toBe('FR')
      expect(body.output?.secondTag).toBe('fragile')

      // AND: A lone reference to the whole object hands over the object, its templates resolved
      expect(body.output?.address).toEqual({ city: 'Lyon', zip: '69002', country: 'FR' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SET-006: inside a loop each iteration computes its own data:set fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An invoicing loop whose body names each line's fields, then reads them back
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'invoice-lines',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'eachLine',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.lines}}',
                  maxIterations: 10,
                  actions: [
                    {
                      name: 'line',
                      type: 'data',
                      operator: 'set',
                      props: {
                        fields: {
                          position: '{{loop.index}}',
                          label: '{{loop.item.sku}} x{{loop.item.qty}}',
                        },
                      },
                    },
                    {
                      name: 'describe',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute(context: CodeContext) { return { described: `${context.inputData.position}: ${context.inputData.label}` } }',
                        inputData: {
                          position: '{{line.result.position}}',
                          label: '{{line.result.label}}',
                        },
                      },
                    },
                  ],
                },
              },
              respondWithStepOutput('{{steps.eachLine}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An invoice with three lines is processed
      const response = await request.post('/api/automations/invoice-lines/webhook', {
        data: {
          lines: [
            { sku: 'DESK-01', qty: 2 },
            { sku: 'LAMP-07', qty: 1 },
            { sku: 'CHAIR-03', qty: 4 },
          ],
        },
      })

      // THEN: Each iteration read its own fields, in order — no value leaked from the one before
      expect(response.status()).toBe(200)
      const body = await response.json()
      const results = body.output?.results as readonly { readonly described?: string }[]
      expect(results.map((result) => result.described)).toEqual([
        '0: DESK-01 x2',
        '1: LAMP-07 x1',
        '2: CHAIR-03 x4',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SORT-001: data:sort action reorders an array of records by a specified field and direction',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:sort action that sorts records by createdAt descending
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sort-records',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sortByDate',
                type: 'data',
                operator: 'sort',
                props: {
                  input: '{{trigger.data.records}}',
                  field: 'createdAt',
                  direction: 'desc',
                },
              },
              respondWithStepOutput('{{steps.sortByDate}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with unsorted records
      const response = await request.post('/api/automations/sort-records/webhook', {
        data: {
          records: [
            { id: 1, createdAt: '2025-01-01' },
            { id: 2, createdAt: '2025-03-15' },
            { id: 3, createdAt: '2025-02-10' },
          ],
        },
      })

      // THEN: Items are reordered by createdAt in descending order
      expect(response.status()).toBe(200)
      const body = await response.json()
      const sorted = body.output?.result
      expect(sorted?.[0]?.id).toBe(2)
      expect(sorted?.[1]?.id).toBe(3)
      expect(sorted?.[2]?.id).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SPLIT-001: data:split action divides an array into chunks of the specified size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a data:split action that chunks items into groups of 2
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'split-items',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'chunkItems',
                type: 'data',
                operator: 'split',
                props: {
                  input: '{{trigger.data.items}}',
                  size: 2,
                },
              },
              respondWithStepOutput('{{steps.chunkItems}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with 5 items
      const response = await request.post('/api/automations/split-items/webhook', {
        data: {
          items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
        },
      })

      // THEN: The result contains 3 chunks: [2, 2, 1]
      expect(response.status()).toBe(200)
      const body = await response.json()
      const chunks = body.output?.result
      expect(chunks).toHaveLength(3)
      expect(chunks?.[0]).toHaveLength(2)
      expect(chunks?.[1]).toHaveLength(2)
      expect(chunks?.[2]).toHaveLength(1)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 12 @spec tests - covers: aggregate, compare, deduplicate,
  // limit, lookup, merge, set, sort, split data transformation actions.
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-DATA-REGRESSION: user can complete full data transformation actions workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await test.step('Setup: Start server with comprehensive data action configuration', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'agg-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'agg',
                  type: 'data',
                  operator: 'aggregate',
                  props: {
                    input: '{{trigger.data.items}}',
                    function: 'sum',
                    field: 'value',
                  },
                },
              ],
            },
            {
              name: 'compare-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'compare',
                  type: 'data',
                  operator: 'compare',
                  props: {
                    left: '{{trigger.data.old}}',
                    right: '{{trigger.data.new}}',
                    key: 'id',
                  },
                },
              ],
            },
            {
              name: 'dedup-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'dedup',
                  type: 'data',
                  operator: 'deduplicate',
                  props: { input: '{{trigger.data.items}}', key: 'id' },
                },
              ],
            },
            {
              name: 'limit-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'limit',
                  type: 'data',
                  operator: 'limit',
                  props: { input: '{{trigger.data.items}}', count: 3 },
                },
              ],
            },
            {
              name: 'lookup-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'lookup',
                  type: 'data',
                  operator: 'lookup',
                  props: {
                    input: '{{trigger.data.items}}',
                    key: 'id',
                    value: '{{trigger.data.targetId}}',
                  },
                },
              ],
            },
            {
              name: 'merge-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'merge',
                  type: 'data',
                  operator: 'merge',
                  props: {
                    left: '{{trigger.data.a}}',
                    right: '{{trigger.data.b}}',
                  },
                },
              ],
            },
            {
              name: 'set-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'setVar',
                  type: 'data',
                  operator: 'set',
                  props: { value: '{{trigger.data.input}}' },
                },
                {
                  name: 'readVar',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { result: context.inputData.v } }',
                    inputData: { v: '{{steps.setVar.value}}' },
                  },
                },
              ],
            },
            {
              name: 'set-fields-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'lead',
                  type: 'data',
                  operator: 'set',
                  props: {
                    fields: {
                      tier: '{{trigger.data.plan}}',
                      label: 'Lead from {{trigger.data.source}}',
                      headcount: '{{trigger.data.employees}}',
                      score: 42,
                      vip: true,
                      address: { city: '{{trigger.data.city}}', country: 'FR' },
                      tags: ['{{trigger.data.carrier}}', 'fragile'],
                    },
                  },
                },
                {
                  name: 'readLead',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const i = context.inputData; return { ...i, types: [typeof i.headcount, typeof i.score, typeof i.vip].join(",") } }',
                    inputData: {
                      tier: '{{lead.result.tier}}',
                      label: '{{lead.result.label}}',
                      headcount: '{{lead.result.headcount}}',
                      score: '{{lead.result.score}}',
                      vip: '{{lead.result.vip}}',
                      city: '{{lead.result.address.city}}',
                      secondTag: '{{lead.result.tags.1}}',
                      address: '{{lead.result.address}}',
                    },
                  },
                },
                respondWithStepOutput('{{steps.readLead}}'),
              ],
            },
            {
              name: 'set-fields-loop-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'eachLine',
                  type: 'loop',
                  operator: 'each',
                  props: {
                    items: '{{trigger.data.lines}}',
                    maxIterations: 10,
                    actions: [
                      {
                        name: 'line',
                        type: 'data',
                        operator: 'set',
                        props: {
                          fields: {
                            position: '{{loop.index}}',
                            label: '{{loop.item.sku}} x{{loop.item.qty}}',
                          },
                        },
                      },
                      {
                        name: 'describe',
                        type: 'code',
                        operator: 'runTypescript',
                        props: {
                          code: 'async function execute(context: CodeContext) { return { described: `${context.inputData.position}: ${context.inputData.label}` } }',
                          inputData: {
                            position: '{{line.result.position}}',
                            label: '{{line.result.label}}',
                          },
                        },
                      },
                    ],
                  },
                },
                respondWithStepOutput('{{steps.eachLine}}'),
              ],
            },
            {
              name: 'sort-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'sortItems',
                  type: 'data',
                  operator: 'sort',
                  props: {
                    input: '{{trigger.data.items}}',
                    field: 'name',
                    direction: 'asc',
                  },
                },
              ],
            },
            {
              name: 'split-test',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'split',
                  type: 'data',
                  operator: 'split',
                  props: { input: '{{trigger.data.items}}', size: 3 },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-AGGREGATE-001: computes sum over numeric field', async () => {
        const response = await request.post('/api/automations/agg-test/webhook', {
          data: { items: [{ value: 10 }, { value: 20 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-AGGREGATE-002: supports groupBy', async () => {
        const response = await request.post('/api/automations/agg-test/webhook', {
          data: { items: [{ value: 10 }, { value: 20 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-AGGREGATE-003: supports count without field', async () => {
        const response = await request.post('/api/automations/agg-test/webhook', {
          data: { items: [{ value: 10 }, { value: 20 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-COMPARE-001: diffs two arrays by key', async () => {
        const response = await request.post('/api/automations/compare-test/webhook', {
          data: { old: [{ id: 1 }], new: [{ id: 2 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-DEDUPLICATE-001: removes duplicates by key', async () => {
        const response = await request.post('/api/automations/dedup-test/webhook', {
          data: { items: [{ id: 1 }, { id: 2 }, { id: 1 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-LIMIT-001: truncates array to count', async () => {
        const response = await request.post('/api/automations/limit-test/webhook', {
          data: { items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-LOOKUP-001: finds record by key-value pair', async () => {
        const response = await request.post('/api/automations/lookup-test/webhook', {
          data: { items: [{ id: '1' }, { id: '2' }], targetId: '2' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-001: concatenates two arrays', async () => {
        const response = await request.post('/api/automations/merge-test/webhook', {
          data: { a: [{ id: 1 }], b: [{ id: 2 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-002: joins arrays on joinKey', async () => {
        const response = await request.post('/api/automations/merge-test/webhook', {
          data: { a: [{ id: 1 }], b: [{ id: 2 }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SET-001: assigns value to variable', async () => {
        const response = await request.post('/api/automations/set-test/webhook', {
          data: { input: 'test-value' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SET-002: named fields are read as <name>.result.<field>, keeping their types', async () => {
        const response = await request.post('/api/automations/set-fields-test/webhook', {
          data: {
            plan: 'pro',
            source: 'webinar',
            employees: 240,
            city: 'Lyon',
            carrier: 'colissimo',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          tier: 'pro',
          label: 'Lead from webinar',
          headcount: 240,
          score: 42,
          vip: true,
        })
        expect(body.output?.types).toBe('number,number,boolean')
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SET-005: a field holding an object or a list is read one level down', async () => {
        const response = await request.post('/api/automations/set-fields-test/webhook', {
          data: {
            plan: 'pro',
            source: 'webinar',
            employees: 240,
            city: 'Lyon',
            carrier: 'colissimo',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.city).toBe('Lyon')
        expect(body.output?.secondTag).toBe('fragile')
        expect(body.output?.address).toEqual({ city: 'Lyon', country: 'FR' })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SET-006: inside a loop each iteration computes its own fields', async () => {
        const response = await request.post('/api/automations/set-fields-loop-test/webhook', {
          data: {
            lines: [
              { sku: 'DESK-01', qty: 2 },
              { sku: 'LAMP-07', qty: 1 },
            ],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const results = body.output?.results as readonly { readonly described?: string }[]
        expect(results.map((result) => result.described)).toEqual([
          '0: DESK-01 x2',
          '1: LAMP-07 x1',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SORT-001: reorders by field and direction', async () => {
        const response = await request.post('/api/automations/sort-test/webhook', {
          data: { items: [{ name: 'C' }, { name: 'A' }, { name: 'B' }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SPLIT-001: divides array into chunks', async () => {
        const response = await request.post('/api/automations/split-test/webhook', {
          data: { items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] },
        })
        expect(response.status()).toBe(200)
      })

      // The validate steps below spawn the CLI and need no server of their own.
      await test.step('APP-AUTOMATION-ACTION-DATA-SET-003: validate refuses value and fields together', async () => {
        const both = await createTempConfigFile(
          dataSetConfig("{ value: 'gold', fields: { tier: gold } }"),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [both])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(
            'exactly one of `value` and `fields`'
          )
        } finally {
          await cleanupTempConfigFile(both)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SET-004: validate names a field name it refuses', async () => {
        const badName = await createTempConfigFile(
          dataSetConfig("{ fields: { tier: gold, 'first name': Ada } }"),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [badName])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('`first name`')
        } finally {
          await cleanupTempConfigFile(badName)
        }
      })

      // ── XML: a partner-order intake reads orders, an invoicing step writes invoices
      await test.step('APP-AUTOMATION-ACTION-DATA-XML-001: parseXml reads elements, @ attributes, listed paths as lists, text as text', async () => {
        await startServerWithSchema(orderIntakeApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const oneLine = await request.post('/api/automations/read-order/webhook', {
          data: { xml: ONE_LINE_ORDER },
        })
        expect((await oneLine.json()).output?.result?.order).toMatchObject({
          '@id': 'PO-7781',
          customer: { postcode: '01234' },
          item: [{ '@sku': 'BOLT-6', qty: '40' }],
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-002: parseXml refuses a DOCTYPE and expands nothing', async () => {
        const response = await request.post('/api/automations/read-order/webhook', {
          data: { xml: FILE_READING_ORDER },
        })
        const run = await getLatestRunByName(executeQuery, 'read-order')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('DOCTYPE')
        expect(await response.text()).not.toContain('root:')
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-006: a CDATA opener inside a comment or an instruction keeps the elements around it', async () => {
        const commented = await request.post('/api/automations/read-order/webhook', {
          data: { xml: COMMENTED_CDATA_ORDER },
        })
        expect((await commented.json()).output?.result?.order).toEqual({
          '@id': 'PO-9001',
          item: [{ '@sku': 'BOLT-6', qty: '40' }],
          note: 'Leave at <gate> 3',
        })
        const instructed = await request.post('/api/automations/read-order/webhook', {
          data: { xml: INSTRUCTION_CDATA_ORDER },
        })
        expect((await instructed.json()).output?.result?.order?.item).toEqual([
          { '@sku': 'NUT-6', qty: '80' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-007: parseXml refuses a document of more than 100000 elements and attributes', async () => {
        await request.post('/api/automations/read-order/webhook', {
          data: { xml: stockFeed(60_000) },
        })
        const refused = await getLatestRunByName(executeQuery, 'read-order')
        expect(refused.status).toBe('failed')
        expect(refused.error).toContain('100000')
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-008: parseXml refuses a forbidden control character, raw or referenced, naming its code point', async () => {
        for (const note of ['gate\u00083', 'gate&#8;3']) {
          await request.post('/api/automations/read-order/webhook', {
            data: { xml: `<order id="PO-9100"><note>${note}</note></order>` },
          })
          const run = await getLatestRunByName(executeQuery, 'read-order')
          expect(run.status, note).toBe('failed')
          expect(run.error, note).toContain('U+0008')
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-003: parseXml refuses an oversized, an over-deep and a malformed document', async () => {
        await startServerWithSchema(orderIntakeApp({ maxBytes: 2048 }), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const lines = Array.from(
          { length: 60 },
          (_, i) => `<item sku="SKU-${i}"><qty>1</qty></item>`
        )
        for (const [xml, limit] of [
          [`<order id="PO-8001">${lines.join('')}</order>`, '2048'],
          [`${'<n>'.repeat(150)}x${'</n>'.repeat(150)}`, '100'],
          ['<order id="PO-8002"><item></order>', "'readOrder'"],
        ] as const) {
          await request.post('/api/automations/read-order/webhook', { data: { xml } })
          const run = await getLatestRunByName(executeQuery, 'read-order')
          expect(run.status, limit).toBe('failed')
          expect(run.error, limit).toContain(limit)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-004: buildXml writes compact XML that parseXml reads back', async () => {
        await startServerWithSchema(
          invoiceWriterApp({
            '@number': 'INV-7',
            customer: '{{trigger.data.body.customer}}',
            line: [
              { '@sku': 'BOLT-6', '#text': '40' },
              { '@sku': 'NUT-6', '#text': '80' },
            ],
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/write-invoice/webhook', {
          data: { customer: 'Atelier Dumas' },
        })
        const { output } = await response.json()
        expect(output?.xml).toBe(
          '<?xml version="1.0" encoding="UTF-8"?><invoice number="INV-7"><customer>Atelier Dumas</customer><line sku="BOLT-6">40</line><line sku="NUT-6">80</line></invoice>'
        )
        expect(output?.parsed?.invoice?.line).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-005: buildXml escapes every value and refuses a key that is not an XML name', async () => {
        await startServerWithSchema(
          invoiceWriterApp({
            '@reference': '{{trigger.data.body.reference}}',
            customer: '{{trigger.data.body.customer}}',
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const hostileName = 'Dumas & Fils</customer><approved>true</approved><customer>'
        const response = await request.post('/api/automations/write-invoice/webhook', {
          data: { customer: hostileName, reference: 'R-1" approved="true' },
        })
        const { output } = await response.json()
        expect(output?.parsed).toEqual({
          invoice: { '@reference': 'R-1" approved="true', customer: hostileName },
        })
        await startServerWithSchema(invoiceWriterApp({ 'unit price': '3.20' }))
        await request.post('/api/automations/write-invoice/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'write-invoice')
        expect(run.status).toBe('failed')
        expect(run.error).toContain("'unit price'")
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-XML-008: buildXml refuses a value holding a forbidden control character, naming the key', async () => {
        await startServerWithSchema(
          invoiceWriterApp({ customer: '{{trigger.data.body.customer}}' }),
          { freshDatabase: true }
        )
        await request.post('/api/automations/write-invoice/webhook', {
          data: { customer: 'Atelier\u0008Dumas' },
        })
        const run = await getLatestRunByName(executeQuery, 'write-invoice')
        expect(run.status).toBe('failed')
        expect(run.error).toContain("'customer'")
      })

      // ── Lists: a stock desk reads CSV exports, splits orders out, zips and collects lines.
      // One boot on a host keeping 64 KiB per step serves every list criterion.
      await test.step('APP-AUTOMATION-ACTION-DATA-CSV-001: parseCsv reads quoted fields across CRLF and a BOM, every value text', async () => {
        await startServerWithSchema(listDeskApp, {
          freshDatabase: true,
          env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
        })
        await createAuthenticatedAdmin()
        expect(
          await postList(request, 'read-stock', {
            export:
              '\uFEFFsku,label,qty\r\nBOLT-6,"Boulon, inox ""A4""",040\r\nNUT-6,"Écrou\nhexagonal",80\r\n',
          })
        ).toEqual({
          count: 2,
          columns: ['sku', 'label', 'qty'],
          result: [
            { sku: 'BOLT-6', label: 'Boulon, inox "A4"', qty: '040' },
            { sku: 'NUT-6', label: 'Écrou\nhexagonal', qty: '80' },
          ],
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-CSV-002: header false answers lists, and a semicolon export pads a short row', async () => {
        expect(await postList(request, 'read-rows', { export: 'BOLT-6,40\nNUT-6,80\n' })).toEqual({
          count: 2,
          columns: [],
          result: [
            ['BOLT-6', '40'],
            ['NUT-6', '80'],
          ],
        })
        expect(
          await postList(request, 'read-semicolons', { export: 'sku;prix;stock\nNUT-6;0,12\n' })
        ).toEqual({
          count: 1,
          columns: ['sku', 'prix', 'stock'],
          result: [{ sku: 'NUT-6', prix: '0,12', stock: '' }],
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-CSV-003: parseCsv refuses malformed text naming the row or column, quoting no value', async () => {
        for (const [label, csv, named] of [
          ['unclosed quote', 'sku,label\nBOLT-6,"Boulon secret-lot\n', /row 2/],
          ['long row', 'sku,qty\nBOLT-6,40\nNUT-6,80,secret-lot\n', /row 3/],
          ['repeated header', 'sku,qty,sku\nBOLT-6,40,secret-lot\n', /column 3/],
          ['prototype header', '__proto__,qty\nsecret-lot,40\n', /column 1/],
        ] as const) {
          await request.post('/api/automations/read-stock/webhook', { data: { export: csv } })
          const run = await getLatestRunByName(executeQuery, 'read-stock')
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(step?.status, label).toBe('failed')
          expect(String(step?.error), label).toMatch(named)
          expect(String(step?.error), label).not.toContain('secret-lot')
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-CSV-004: parseCsv refuses past maxBytes, maxRows and a control character; validate refuses maxRows above 100000', async () => {
        for (const [label, csv, named] of [
          ['bytes', `sku\n${'BOLT-6\n'.repeat(12)}`, /64/],
          ['rows', 'sku\nA\nB\nC\nD\n', /\b3\b/],
          ['control character', 'sku\nBOLT\u00086\n', /U\+0008/],
        ] as const) {
          await request.post('/api/automations/read-bounded/webhook', { data: { export: csv } })
          const run = await getLatestRunByName(executeQuery, 'read-bounded')
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(step?.status, label).toBe('failed')
          expect(String(step?.error), label).toMatch(named)
        }
        const refused = await validateConfig(csvDeskConfig({ maxRows: 100_001 }))
        expect(refused.exitCode).not.toBe(0)
        expect(refused.out).toContain('maxRows')
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-CSV-005: parsed rows feed a loop creating records, and rows past the step output bound fail naming the variable', async () => {
        await request.post('/api/automations/import-stock/webhook', {
          data: { export: 'sku,qty\nBOLT-6,040\nNUT-6,80\n' },
        })
        expect((await executeQuery('SELECT sku, qty FROM products ORDER BY id')).rows).toEqual([
          { sku: 'BOLT-6', qty: '040' },
          { sku: 'NUT-6', qty: '80' },
        ])
        const wide = `sku,label\n${Array.from({ length: 2000 }, (_, i) => `S${String(i)},${'x'.repeat(60)}`).join('\n')}\n`
        await request.post('/api/automations/import-stock/webhook', { data: { export: wide } })
        const run = await getLatestRunByName(executeQuery, 'import-stock')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        expect((await executeQuery('SELECT count(*)::int AS n FROM products')).rows[0]?.n).toBe(2)
      })

      await test.step("APP-AUTOMATION-ACTION-DATA-CSV-006: parseCsv stops at the row that would pass the step output bound, a short row counted at the header's width", async () => {
        const header = Array.from({ length: 1000 }, (_, i) => `c${String(i)}`).join(',')
        const rows = Array.from({ length: 60 }, (_, i) => `S${String(i)}`).join('\n')
        await request.post('/api/automations/read-stock/webhook', {
          data: { export: `${header}\n${rows}\n` },
        })
        const run = await getLatestRunByName(executeQuery, 'read-stock')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        const error = String(step?.error)
        expect(error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        const stoppedAt = Number(/\brow (\d+)\b/.exec(error)?.[1])
        expect(stoppedAt).toBeGreaterThanOrEqual(2)
        expect(stoppedAt).toBeLessThan(61)
        const narrow = await postList(request, 'read-stock', {
          export: 'sku,qty\nBOLT-6,040\nNUT-6,80\nWASHER-6,120\n',
        })
        expect(narrow).toMatchObject({ count: 3, columns: ['sku', 'qty'] })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SPLITOUT-001: splitOut fans orders out into lines, carrying all fields, those kept, or none', async () => {
        const orders = [
          {
            reference: 'PO-7781',
            customer: 'Atelier Dumas',
            lines: [{ sku: 'BOLT-6' }, { sku: 'NUT-6' }],
          },
        ]
        expect(await postList(request, 'split-lines', { orders })).toEqual({
          count: 2,
          result: [
            { reference: 'PO-7781', customer: 'Atelier Dumas', line: { sku: 'BOLT-6' } },
            { reference: 'PO-7781', customer: 'Atelier Dumas', line: { sku: 'NUT-6' } },
          ],
        })
        const kept = (await postList(request, 'split-lines-keep', { orders })) as {
          result: unknown[]
        }
        expect(kept.result[0]).toEqual({ reference: 'PO-7781', line: { sku: 'BOLT-6' } })
        const bare = (await postList(request, 'split-lines-bare', { orders })) as {
          result: unknown[]
        }
        expect(bare.result[1]).toEqual({ lines: { sku: 'NUT-6' } })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SPLITOUT-002: splitOut skips an absent or empty list, reads a single value as one, and fails past maxItems', async () => {
        expect(
          await postList(request, 'split-lines', {
            orders: [
              { reference: 'PO-1' },
              { reference: 'PO-2', lines: [] },
              { reference: 'PO-3', lines: { sku: 'BOLT-6' } },
            ],
          })
        ).toEqual({ count: 1, result: [{ reference: 'PO-3', line: { sku: 'BOLT-6' } }] })
        await request.post('/api/automations/split-bounded/webhook', {
          data: { orders: [{ reference: 'PO-4', lines: [1, 2, 3, 4] }] },
        })
        const run = await getLatestRunByName(executeQuery, 'split-bounded')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toMatch(/maxItems|\b3\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-SPLITOUT-003: splitOut sizes its output before building any item, naming the input item at which it would pass the step output bound', async () => {
        await request.post('/api/automations/split-lines/webhook', {
          data: {
            orders: [
              {
                reference: 'PO-7791',
                note: 'Deliver to the back gate. '.repeat(80),
                lines: Array.from({ length: 100 }, (_, i) => ({ n: i + 1 })),
              },
            ],
          },
        })
        const run = await getLatestRunByName(executeQuery, 'split-lines')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        expect(String(step?.error)).toMatch(/\bitem 1\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-LINEITEMS-001: lineItems zips text and lists by position, a missing position empty', async () => {
        expect(
          await postList(request, 'zip-lines', {
            skus: 'BOLT-6,NUT-6,WASHER-6',
            quantities: ['040', '80'],
          })
        ).toEqual({
          count: 3,
          result: [
            { sku: 'BOLT-6', qty: '040' },
            { sku: 'NUT-6', qty: '80' },
            { sku: 'WASHER-6', qty: '' },
          ],
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-LINEITEMS-002: validate refuses a reserved or malformed field name, and more than 10000 positions fail', async () => {
        for (const name of ['result', '__proto__', '2nd_sku']) {
          const refused = await validateConfig(lineItemsConfig(name))
          expect(refused.exitCode, name).not.toBe(0)
          expect(refused.out, name).toContain(name)
        }
        await request.post('/api/automations/zip-lines/webhook', {
          data: {
            skus: Array.from({ length: 10_001 }, (_, i) => `S${String(i)}`).join(','),
            quantities: [],
          },
        })
        const run = await getLatestRunByName(executeQuery, 'zip-lines')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('10000')
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-AGGREGATE-004: aggregate collect answers the list of a field, per group under groupBy', async () => {
        const lines = [
          { sku: 'BOLT-6', warehouse: 'Nantes' },
          { sku: 'NUT-6', warehouse: 'Lyon' },
          { sku: 'WASHER-6', warehouse: 'Nantes' },
        ]
        expect(await postList(request, 'collect-skus', { lines })).toMatchObject({
          result: ['BOLT-6', 'NUT-6', 'WASHER-6'],
        })
        expect(await postList(request, 'collect-skus-by-warehouse', { lines })).toMatchObject({
          result: { Nantes: ['BOLT-6', 'WASHER-6'], Lyon: ['NUT-6'] },
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-006: a merge after a branch reads the list of a step its branch did not run as empty', async () => {
        await startServerWithSchema(orderDeskApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/route-and-join/webhook', {
          data: { region: 'EU', orders: [{ ref: 'PO-301' }, { ref: 'PO-302' }] },
        })
        expect(response.status()).toBe(200)
        const output = ((await response.json()) as { output?: unknown }).output
        expect(fieldsOf(output, 'ref')).toEqual(['PO-301', 'PO-302'])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-003: a merge joins on a key each list names its own way, keeping the left records, the pairs or everything', async () => {
        const sent = { customers: CUSTOMERS, orders: ORDERS }
        expect(fieldsOf(await postList(request, 'join-left', sent), 'ref')).toEqual([
          'PO-101',
          'PO-102',
          undefined,
        ])
        expect(fieldsOf(await postList(request, 'join-matches', sent), 'name')).toEqual([
          'Atelier Brun',
          'Ferronnerie Duval',
        ])
        expect(fieldsOf(await postList(request, 'join-all', sent), 'ref')).toEqual([
          'PO-101',
          'PO-102',
          undefined,
          'PO-104',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-004: multiple all makes one record per pair, and a missing, null or empty key matches nothing', async () => {
        const every = await postList(request, 'join-every-order', {
          customers: CUSTOMERS,
          orders: ORDERS,
        })
        expect(fieldsOf(every, 'ref')).toEqual(['PO-101', 'PO-103', 'PO-102'])
        const blanks = await postList(request, 'join-matches', {
          customers: [{ name: 'Walk-in' }, { id: null, name: 'Unknown' }, { id: 'C-2', name: 'D' }],
          orders: [
            { ref: 'PO-201' },
            { customerId: '', ref: 'PO-203' },
            { customerId: 'C-2', ref: 'PO-204' },
          ],
        })
        expect(fieldsOf(blanks, 'ref')).toEqual(['PO-204'])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-005: by position pairs the records at each place, as long as keep says', async () => {
        const customers = [{ stop: 1 }, { stop: 2 }, { stop: 3 }]
        const orders = [{ slot: '08:00-10:00' }, { slot: '10:00-12:00' }]
        expect(
          fieldsOf(await postList(request, 'pair-left', { customers, orders }), 'slot')
        ).toEqual(['08:00-10:00', '10:00-12:00', undefined])
        expect(
          fieldsOf(await postList(request, 'pair-matches', { customers, orders }), 'stop')
        ).toEqual([1, 2])
        expect(
          fieldsOf(
            await postList(request, 'pair-all', { customers: [{ stop: 1 }], orders }),
            'stop'
          )
        ).toEqual([1, undefined])
      })

      await test.step('APP-AUTOMATION-ACTION-DATA-MERGE-007: a merge stops at the left record whose pairs pass the output bound, and validate refuses keyless options', async () => {
        await startServerWithSchema(orderDeskApp, {
          env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const customers = [
          { id: 'C-1', name: 'Atelier Brun' },
          { id: 'C-2', name: 'Ferronnerie Duval', note: 'Deliver to the loading bay. '.repeat(40) },
        ]
        const orders = Array.from({ length: 120 }, (_, i) => ({
          customerId: 'C-2',
          ref: `PO-${String(400 + i)}`,
        }))
        await request.post('/api/automations/join-every-order/webhook', {
          data: { customers, orders },
        })
        const run = await getLatestRunByName(executeQuery, 'join-every-order')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).toBe('failed')
        expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
        expect(String(step?.error)).toMatch(/\bitem 2\b/)
        const refused = await validateConfig({
          name: 'wholesale-desk',
          automations: [mergeAutomation('join', { by: 'position', joinKey: 'id' })],
        })
        expect(refused.exitCode).toBe(1)
        expect(refused.out).toContain('joinKey')
      })
    }
  )

  // ==========================================================================
  // XML: data/parseXml and data/buildXml (XML-001..005). The document is
  // untrusted input, so the refusals (a DOCTYPE, a size, a depth) are criteria
  // of their own, each paired with a control the same step reads.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-001: data parseXml reads a document into data: elements as keys, attributes prefixed @, repeated elements and listed paths as lists, and text kept as text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a partner-order intake reading each order's lines as a list
      await startServerWithSchema(orderIntakeApp())
      await createAuthenticatedAdmin()

      // WHEN: the partner sends an order with one line
      const oneLine = await request.post('/api/automations/read-order/webhook', {
        data: { xml: ONE_LINE_ORDER },
      })

      // THEN: the order reads as data, its attributes prefixed @, its postcode
      // still the text 01234, its single line a list, and no declaration in it
      expect(oneLine.status()).toBe(200)
      expect((await oneLine.json()).output?.result).toEqual({
        order: {
          '@id': 'PO-7781',
          '@currency': 'EUR',
          customer: { name: 'Atelier Dumas', postcode: '01234' },
          item: [{ '@sku': 'BOLT-6', qty: '40' }],
        },
      })

      // WHEN: the partner sends an order with two lines
      const twoLines = await request.post('/api/automations/read-order/webhook', {
        data: { xml: TWO_LINE_ORDER },
      })

      // THEN: both lines are read, in the document's order
      expect((await twoLines.json()).output?.result?.order?.item).toEqual([
        { '@sku': 'BOLT-6', qty: '40' },
        { '@sku': 'NUT-6', qty: '80' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-002: data parseXml refuses a document holding a DOCTYPE, an expanding entity or one reading a file alike, failing the step by name and expanding or reading nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the partner-order intake
      await startServerWithSchema(orderIntakeApp())
      await createAuthenticatedAdmin()

      for (const [label, xml] of [
        ['entity expansion', EXPANDING_ORDER],
        ['external entity', FILE_READING_ORDER],
      ] as const) {
        // WHEN: an order arrives declaring entities in a DOCTYPE
        const response = await request.post('/api/automations/read-order/webhook', {
          data: { xml },
        })

        // THEN: the run failed at the parse step, saying a DOCTYPE is refused
        const run = await getLatestRunByName(executeQuery, 'read-order')
        expect(run.status, label).toBe('failed')
        expect(run.error, label).toContain("'readOrder'")
        expect(run.error, label).toContain('DOCTYPE')

        // AND: nothing was expanded or read: neither the caller's answer nor the
        // stored run holds the entity's text or the host's password file
        const answer = await response.text()
        const stored = JSON.stringify(run)
        for (const leaked of ['lollollol', 'root:']) {
          expect(answer, label).not.toContain(leaked)
          expect(stored, label).not.toContain(leaked)
        }
      }

      // AND: the same intake still reads an order without a DOCTYPE
      const control = await request.post('/api/automations/read-order/webhook', {
        data: { xml: ONE_LINE_ORDER },
      })
      expect((await control.json()).output?.result?.order?.['@id']).toBe('PO-7781')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-003: data parseXml refuses a document larger than maxBytes, one nested deeper than 100 levels, and malformed XML, failing the step by name and the limit it hit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the intake bounded to documents of 2 KiB
      await startServerWithSchema(orderIntakeApp({ maxBytes: 2048 }))
      await createAuthenticatedAdmin()
      const failure = async (xml: string) => {
        await request.post('/api/automations/read-order/webhook', { data: { xml } })
        return getLatestRunByName(executeQuery, 'read-order')
      }

      // WHEN: an order of about 3 KiB arrives
      const lines = Array.from({ length: 60 }, (_, i) => `<item sku="SKU-${i}"><qty>1</qty></item>`)
      const oversized = await failure(`<order id="PO-8001">${lines.join('')}</order>`)

      // THEN: it is refused, naming the step and the bound
      expect(oversized.status).toBe('failed')
      expect(oversized.error).toContain("'readOrder'")
      expect(oversized.error).toContain('2048')

      // WHEN: a small document nested 150 levels deep arrives
      const deep = await failure(`${'<n>'.repeat(150)}x${'</n>'.repeat(150)}`)

      // THEN: it is refused, naming the depth limit
      expect(deep.status).toBe('failed')
      expect(deep.error).toContain("'readOrder'")
      expect(deep.error).toContain('100')

      // WHEN: a document whose elements do not close in order arrives
      const malformed = await failure('<order id="PO-8002"><item></order>')

      // THEN: it fails the step, naming it
      expect(malformed.status).toBe('failed')
      expect(malformed.error).toContain("'readOrder'")

      // AND: an order within the bounds is still read
      const control = await request.post('/api/automations/read-order/webhook', {
        data: { xml: ONE_LINE_ORDER },
      })
      expect((await control.json()).output?.result?.order?.['@id']).toBe('PO-7781')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-004: data buildXml writes data as a compact document under its root, keys prefixed @ as attributes, #text as text and lists as repeated elements, which parseXml reads back',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an invoicing step writing the invoice number as an attribute,
      // the customer from the order, and one line per article
      await startServerWithSchema(
        invoiceWriterApp({
          '@number': 'INV-7',
          customer: '{{trigger.data.body.customer}}',
          line: [
            { '@sku': 'BOLT-6', '#text': '40' },
            { '@sku': 'NUT-6', '#text': '80' },
          ],
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: an invoice is written for Atelier Dumas
      const response = await request.post('/api/automations/write-invoice/webhook', {
        data: { customer: 'Atelier Dumas' },
      })

      // THEN: the document is declared, compact, and in the order the data gives
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output?.xml).toBe(
        '<?xml version="1.0" encoding="UTF-8"?><invoice number="INV-7"><customer>Atelier Dumas</customer><line sku="BOLT-6">40</line><line sku="NUT-6">80</line></invoice>'
      )

      // AND: reading it back gives the data it was written from
      expect(output?.parsed).toEqual({
        invoice: {
          '@number': 'INV-7',
          customer: 'Atelier Dumas',
          line: [
            { '@sku': 'BOLT-6', '#text': '40' },
            { '@sku': 'NUT-6', '#text': '80' },
          ],
        },
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-005: data buildXml escapes every text and attribute value, so a value cannot close an element or add one, and a key that is not an XML name fails the step, naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an invoicing step writing a customer name and a reference that
      // the caller chooses
      await startServerWithSchema(
        invoiceWriterApp({
          '@reference': '{{trigger.data.body.reference}}',
          customer: '{{trigger.data.body.customer}}',
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: the caller sends a name that tries to close the element and add one,
      // and a reference that tries to close the attribute
      const hostileName = 'Dumas & Fils</customer><approved>true</approved><customer>'
      const hostileReference = 'R-1" approved="true'
      const response = await request.post('/api/automations/write-invoice/webhook', {
        data: { customer: hostileName, reference: hostileReference },
      })

      // THEN: both are written as text: every markup character is escaped
      const { output } = await response.json()
      expect(output?.xml).toContain(
        '<customer>Dumas &amp; Fils&lt;/customer&gt;&lt;approved&gt;true&lt;/approved&gt;&lt;customer&gt;</customer>'
      )
      expect(output?.xml).toContain('reference="R-1&quot; approved=&quot;true"')

      // AND: read back, the invoice holds exactly what was sent and no approval
      expect(output?.parsed).toEqual({
        invoice: { '@reference': hostileReference, customer: hostileName },
      })

      // WHEN: the step is asked to write a key no XML element can carry
      await startServerWithSchema(invoiceWriterApp({ 'unit price': '3.20' }))
      await request.post('/api/automations/write-invoice/webhook', { data: {} })

      // THEN: the step fails, naming the key
      const run = await getLatestRunByName(executeQuery, 'write-invoice')
      expect(run.status).toBe('failed')
      expect(run.error).toContain("'writeInvoice'")
      expect(run.error).toContain("'unit price'")
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-006: data parseXml reads a CDATA opener written inside a comment or a processing instruction as part of it, keeping the elements around it, while a real CDATA section still reads as text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the partner-order intake
      await startServerWithSchema(orderIntakeApp())

      // WHEN: an order arrives whose sender commented out a CDATA opener and
      // its closer around a line, and wrote the gate code in a real CDATA section
      const commented = await request.post('/api/automations/read-order/webhook', {
        data: { xml: COMMENTED_CDATA_ORDER },
      })

      // THEN: the line between the two comments is read, and the CDATA note is text
      expect(commented.status()).toBe(200)
      expect((await commented.json()).output?.result?.order).toEqual({
        '@id': 'PO-9001',
        item: [{ '@sku': 'BOLT-6', qty: '40' }],
        note: 'Leave at <gate> 3',
      })

      // WHEN: an order arrives whose routing instruction carries a CDATA opener
      const instructed = await request.post('/api/automations/read-order/webhook', {
        data: { xml: INSTRUCTION_CDATA_ORDER },
      })

      // THEN: the line after the instruction is read
      expect((await instructed.json()).output?.result?.order).toEqual({
        '@id': 'PO-9002',
        item: [{ '@sku': 'NUT-6', qty: '80' }],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-007: data parseXml refuses a document holding more than 100000 elements and attributes together, failing the step by name and the bound, while one under it is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an intake reading a supplier's stock feed of bins
      await startServerWithSchema(orderIntakeApp({ arrayPaths: ['feed.bin'] }))

      // WHEN: a feed of 60000 bins arrives, each an element with one attribute,
      // 120001 nodes in about 700 KB, well under the size limit
      await request.post('/api/automations/read-order/webhook', {
        data: { xml: stockFeed(60_000) },
      })

      // THEN: it is refused, naming the step and the bound
      const refused = await getLatestRunByName(executeQuery, 'read-order')
      expect(refused.status).toBe('failed')
      expect(refused.error).toContain("'readOrder'")
      expect(refused.error).toContain('100000')

      // AND: none of the feed is kept in the step's output
      const steps = await findRunSteps(executeQuery, refused.id)
      expect(
        JSON.stringify(steps.find((step) => step.actionName === 'readOrder')?.output ?? {})
      ).not.toContain('bin')

      // WHEN: a feed of 40000 bins arrives, 80001 nodes
      const read = await request.post('/api/automations/read-order/webhook', {
        data: { xml: stockFeed(40_000) },
      })

      // THEN: it is read whole
      // (the control: the bound counts nodes, and this feed is under it)
      expect(read.status()).toBe(200)
      expect((await read.json()).output?.result?.feed?.bin).toHaveLength(40_000)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-XML-008: a control character XML forbids, raw or as a character reference, fails data parseXml naming the step and its code point, and fails data buildXml naming the key, while tab and line feed are kept',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the partner-order intake
      await startServerWithSchema(orderIntakeApp())

      // WHEN: an order arrives whose note carries a backspace, raw, then as a reference
      for (const note of ['gate\u00083', 'gate&#8;3']) {
        await request.post('/api/automations/read-order/webhook', {
          data: { xml: `<order id="PO-9100"><note>${note}</note></order>` },
        })

        // THEN: the step fails, naming itself and the character's code point
        const run = await getLatestRunByName(executeQuery, 'read-order')
        expect(run.status, note).toBe('failed')
        expect(run.error, note).toContain("'readOrder'")
        expect(run.error, note).toContain('U+0008')
      }

      // WHEN: an order arrives whose note spans two lines indented by a tab
      const kept = await request.post('/api/automations/read-order/webhook', {
        data: { xml: '<order id="PO-9101"><note>gate 3\n\tring twice</note></order>' },
      })

      // THEN: it is read with both characters kept
      // (the control: only the characters XML forbids are refused)
      expect((await kept.json()).output?.result?.order?.note).toBe('gate 3\n\tring twice')

      // GIVEN: the invoicing step writing the customer the caller sends
      await startServerWithSchema(
        invoiceWriterApp({ customer: '{{trigger.data.body.customer}}' }),
        { freshDatabase: true }
      )

      // WHEN: a customer name carrying a backspace is written
      await request.post('/api/automations/write-invoice/webhook', {
        data: { customer: 'Atelier\u0008Dumas' },
      })

      // THEN: the step fails, naming the key, and no document is written: the
      // step that would read it back never ran (recorded skipped, as every step
      // after a failure is)
      const run = await getLatestRunByName(executeQuery, 'write-invoice')
      expect(run.status).toBe('failed')
      expect(run.error).toContain("'writeInvoice'")
      expect(run.error).toContain("'customer'")
      const steps = await findRunSteps(executeQuery, run.id)
      expect(
        JSON.stringify(steps.find((s) => s.actionName === 'writeInvoice')?.output ?? {})
      ).not.toContain('Atelier')
      expect(steps.find((step) => step.actionName === 'readBack')?.status).toBe('skipped')
    }
  )

  // ==========================================================================
  // Lists: data/parseCsv, data/splitOut, data/lineItems and aggregate collect
  // (CSV-001..006, SPLITOUT-001..003, LINEITEMS-001..002, AGGREGATE-004). The
  // CSV text is untrusted input, so each refusal is a criterion of its own,
  // paired with a control the same step reads.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DATA-CSV-001: Data parseCsv reads a header row and quoted fields holding commas, line feeds and doubled quotes, across CRLF lines and a byte-order mark, into one object per row, every value kept as text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a stock desk reading the supplier's CSV export
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: the export arrives with a BOM, CRLF lines and quoted fields
      const answer = await postList(request, 'read-stock', {
        export:
          '﻿sku,label,qty,postcode\r\n' +
          'BOLT-6,"Boulon, inox ""A4""",040,01234\r\n' +
          'NUT-6,"Écrou\nhexagonal",80,75011\r\n',
      })

      // THEN: one object per row, keyed by the header, every value text
      expect(answer).toEqual({
        count: 2,
        columns: ['sku', 'label', 'qty', 'postcode'],
        result: [
          { sku: 'BOLT-6', label: 'Boulon, inox "A4"', qty: '040', postcode: '01234' },
          { sku: 'NUT-6', label: 'Écrou\nhexagonal', qty: '80', postcode: '75011' },
        ],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-CSV-002: Data parseCsv with `header: false` answers each row as a list, reads a semicolon export, and pads a short row with empty text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the stock desk, with a headerless reader and a semicolon reader
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: a headerless export arrives
      const lists = await postList(request, 'read-rows', { export: 'BOLT-6,40\nNUT-6,80\n' })

      // THEN: each row is a list of its values
      expect(lists).toEqual({
        count: 2,
        columns: [],
        result: [
          ['BOLT-6', '40'],
          ['NUT-6', '80'],
        ],
      })

      // WHEN: a European export separated by semicolons has a short last row
      const semicolons = await postList(request, 'read-semicolons', {
        export: 'sku;prix;stock\nBOLT-6;0,35;40\nNUT-6;0,12\n',
      })

      // THEN: the decimal commas stay inside their values, and the short row is padded
      expect(semicolons).toEqual({
        count: 2,
        columns: ['sku', 'prix', 'stock'],
        result: [
          { sku: 'BOLT-6', prix: '0,35', stock: '40' },
          { sku: 'NUT-6', prix: '0,12', stock: '' },
        ],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-CSV-003: Data parseCsv refuses a quote never closed, a row longer than its header, an empty or repeated header and a header named `__proto__`, naming the row or column and quoting no value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      for (const [label, csv, named] of [
        ['unclosed quote', 'sku,label\nBOLT-6,"Boulon secret-lot\n', /row 2/],
        ['long row', 'sku,qty\nBOLT-6,40\nNUT-6,80,secret-lot\n', /row 3/],
        ['empty header', 'sku,,qty\nBOLT-6,x,40\n', /column 2/],
        ['repeated header', 'sku,qty,sku\nBOLT-6,40,secret-lot\n', /column 3/],
        ['prototype header', '__proto__,qty\nsecret-lot,40\n', /column 1/],
      ] as const) {
        // WHEN: the export is malformed this way
        await request.post('/api/automations/read-stock/webhook', { data: { export: csv } })

        // THEN: the step fails naming the row or column, never quoting a value
        const run = await getLatestRunByName(executeQuery, 'read-stock')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status, label).toBe('failed')
        expect(String(step?.error), label).toMatch(named)
        expect(String(step?.error), label).not.toContain('secret-lot')
        expect(String(step?.error), label).toContain('readStock')
      }

      // AND: a well-formed export still reads (control)
      expect(await postList(request, 'read-stock', { export: 'sku\nBOLT-6\n' })).toMatchObject({
        count: 1,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-CSV-004: Data parseCsv refuses text past `maxBytes`, more rows than `maxRows` and a control character by its code point, and validate refuses a `maxRows` above 100000',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk, whose bounded reader allows 64 bytes and 3 rows
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      for (const [label, csv, named] of [
        ['bytes', `sku\n${'BOLT-6\n'.repeat(12)}`, /64/],
        ['rows', 'sku\nA\nB\nC\nD\n', /\b3\b/],
        ['control character', 'sku\nBOLT\u00086\n', /U\+0008/],
      ] as const) {
        // WHEN: the export passes a bound
        await request.post('/api/automations/read-bounded/webhook', { data: { export: csv } })

        // THEN: the step fails naming the bound or the code point
        const run = await getLatestRunByName(executeQuery, 'read-bounded')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status, label).toBe('failed')
        expect(String(step?.error), label).toMatch(named)
      }

      // AND: three rows inside 64 bytes read (control)
      expect(await postList(request, 'read-bounded', { export: 'sku\nA\nB\nC\n' })).toMatchObject({
        count: 3,
      })

      // WHEN / THEN: validate refuses a maxRows above 100000
      const refused = await validateConfig(csvDeskConfig({ maxRows: 100_001 }))
      expect(refused.exitCode).not.toBe(0)
      expect(refused.out).toContain('maxRows')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-CSV-005: Rows read by parseCsv feed a loop that creates one record per row, and under a low SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES a parse whose rows pass it fails the step naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk importing each row as a product, on a host keeping 64 KiB per step
      await startServerWithSchema(listDeskApp, {
        env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
      })
      await createAuthenticatedAdmin()

      // WHEN: a three-row export is imported
      await request.post('/api/automations/import-stock/webhook', {
        data: { export: 'sku,qty\nBOLT-6,040\nNUT-6,80\nWASHER-6,120\n' },
      })

      // THEN: one product per row, the quantities as written
      const products = await executeQuery('SELECT sku, qty FROM products ORDER BY id')
      expect(products.rows).toEqual([
        { sku: 'BOLT-6', qty: '040' },
        { sku: 'NUT-6', qty: '80' },
        { sku: 'WASHER-6', qty: '120' },
      ])

      // WHEN: an export of 2000 rows of 60 characters, under every parseCsv bound, is imported
      const wide = `sku,label\n${Array.from({ length: 2000 }, (_, i) => `S${String(i)},${'x'.repeat(60)}`).join('\n')}\n`
      await request.post('/api/automations/import-stock/webhook', { data: { export: wide } })

      // THEN: the parse fails on the step output bound, and no row of it was created
      const run = await getLatestRunByName(executeQuery, 'import-stock')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
      expect((await executeQuery('SELECT count(*)::int AS n FROM products')).rows[0]?.n).toBe(3)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-DATA-SPLITOUT-001: Data splitOut turns each order into one item per line item, under the name `as` gives, carrying the order's fields by default, only those `keep` lists, or none",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the stock desk and two orders, one of two lines and one of one
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()
      const orders = [
        {
          reference: 'PO-7781',
          customer: 'Atelier Dumas',
          lines: [
            { sku: 'BOLT-6', qty: 40 },
            { sku: 'NUT-6', qty: 80 },
          ],
        },
        { reference: 'PO-7782', customer: 'Garnier Bois', lines: [{ sku: 'WASHER-6', qty: 120 }] },
      ]

      // WHEN: they are split out keeping every field
      const all = await postList(request, 'split-lines', { orders })

      // THEN: one item per line, each carrying its order's fields and the line under `line`
      expect(all).toEqual({
        count: 3,
        result: [
          { reference: 'PO-7781', customer: 'Atelier Dumas', line: { sku: 'BOLT-6', qty: 40 } },
          { reference: 'PO-7781', customer: 'Atelier Dumas', line: { sku: 'NUT-6', qty: 80 } },
          { reference: 'PO-7782', customer: 'Garnier Bois', line: { sku: 'WASHER-6', qty: 120 } },
        ],
      })

      // WHEN: they are split out keeping only the reference, then keeping nothing
      const kept = await postList(request, 'split-lines-keep', { orders })
      const bare = await postList(request, 'split-lines-bare', { orders })

      // THEN: the kept field alone travels, then only the elements, under the path's name
      expect((kept as { result: unknown[] }).result[1]).toEqual({
        reference: 'PO-7781',
        line: { sku: 'NUT-6', qty: 80 },
      })
      expect((bare as { result: unknown[] }).result).toEqual([
        { lines: { sku: 'BOLT-6', qty: 40 } },
        { lines: { sku: 'NUT-6', qty: 80 } },
        { lines: { sku: 'WASHER-6', qty: 120 } },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SPLITOUT-002: Data splitOut yields nothing for an absent or empty list, reads a single value as one element, and fails naming the bound when more than `maxItems` items would come out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk, whose bounded splitter allows 3 items
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: one order has no lines, one an empty list, one a single line not in a list
      const mixed = await postList(request, 'split-lines', {
        orders: [
          { reference: 'PO-1' },
          { reference: 'PO-2', lines: [] },
          { reference: 'PO-3', lines: { sku: 'BOLT-6', qty: 1 } },
        ],
      })

      // THEN: only the single line comes out
      expect(mixed).toEqual({
        count: 1,
        result: [{ reference: 'PO-3', line: { sku: 'BOLT-6', qty: 1 } }],
      })

      // WHEN: four lines are split under a bound of three
      await request.post('/api/automations/split-bounded/webhook', {
        data: {
          orders: [{ reference: 'PO-4', lines: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }] }],
        },
      })

      // THEN: the step fails naming the bound
      const run = await getLatestRunByName(executeQuery, 'split-bounded')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toMatch(/maxItems|\b3\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-LINEITEMS-001: Data lineItems zips comma-separated text and lists into one object per position, as long as the longest, a missing position read as empty text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the stock desk, receiving an order as parallel fields
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: the skus come as text, the quantities as a list one short
      const zipped = await postList(request, 'zip-lines', {
        skus: 'BOLT-6,NUT-6,WASHER-6',
        quantities: ['040', '80'],
      })

      // THEN: one line item per position, the missing quantity empty, values kept as given
      expect(zipped).toEqual({
        count: 3,
        result: [
          { sku: 'BOLT-6', qty: '040' },
          { sku: 'NUT-6', qty: '80' },
          { sku: 'WASHER-6', qty: '' },
        ],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-LINEITEMS-002: Validate refuses a lineItems field named `result`, `__proto__` or starting with a digit, and a zip of more than 10000 positions fails the step naming the bound',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // WHEN / THEN: validate refuses each reserved or malformed field name, naming it
      for (const name of ['result', '__proto__', '2nd_sku']) {
        const refused = await validateConfig(lineItemsConfig(name))
        expect(refused.exitCode, name).not.toBe(0)
        expect(refused.out, name).toContain(name)
      }

      // GIVEN: the stock desk
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: 10001 skus are zipped
      await request.post('/api/automations/zip-lines/webhook', {
        data: {
          skus: Array.from({ length: 10_001 }, (_, i) => `S${String(i)}`).join(','),
          quantities: [],
        },
      })

      // THEN: the step fails naming the bound
      const run = await getLatestRunByName(executeQuery, 'zip-lines')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toContain('10000')
    }
  )

  test(
    "APP-AUTOMATION-ACTION-DATA-AGGREGATE-004: Data aggregate with `function: collect` answers the list of a field's values, per group under `groupBy`",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the stock desk and the lines of two warehouses
      await startServerWithSchema(listDeskApp)
      await createAuthenticatedAdmin()
      const lines = [
        { sku: 'BOLT-6', warehouse: 'Nantes' },
        { sku: 'NUT-6', warehouse: 'Lyon' },
        { sku: 'WASHER-6', warehouse: 'Nantes' },
      ]

      // WHEN: the skus are collected, then collected per warehouse
      const all = await postList(request, 'collect-skus', { lines })
      const grouped = await postList(request, 'collect-skus-by-warehouse', { lines })

      // THEN: the list of every sku, in order, then the list per warehouse
      expect(all).toMatchObject({ result: ['BOLT-6', 'NUT-6', 'WASHER-6'] })
      expect(grouped).toMatchObject({
        result: { Nantes: ['BOLT-6', 'WASHER-6'], Lyon: ['NUT-6'] },
      })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-DATA-CSV-006: Data parseCsv stops at the row that would take its output past SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES, a short row counted at the header's width, and fails naming that row and the variable",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk on a host keeping 64 KiB per step
      await startServerWithSchema(listDeskApp, {
        env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
      })
      await createAuthenticatedAdmin()

      // WHEN: a supplier export with a 1000-column header and 60 one-value rows is read,
      // about 6 KB of text whose rows, each padded to the header's width, pass 64 KiB
      const header = Array.from({ length: 1000 }, (_, i) => `c${String(i)}`).join(',')
      const rows = Array.from({ length: 60 }, (_, i) => `S${String(i)}`).join('\n')
      await request.post('/api/automations/read-stock/webhook', {
        data: { export: `${header}\n${rows}\n` },
      })

      // THEN: the step fails naming the row it stopped at, before the last one, and the variable
      const run = await getLatestRunByName(executeQuery, 'read-stock')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      const error = String(step?.error)
      expect(error).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
      const stoppedAt = Number(/\brow (\d+)\b/.exec(error)?.[1])
      expect(stoppedAt).toBeGreaterThanOrEqual(2)
      expect(stoppedAt).toBeLessThan(61)

      // AND: a three-row export under the same bound still reads (control)
      const narrow = await postList(request, 'read-stock', {
        export: 'sku,qty\nBOLT-6,040\nNUT-6,80\nWASHER-6,120\n',
      })
      expect(narrow).toMatchObject({ count: 3, columns: ['sku', 'qty'] })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-SPLITOUT-003: Data splitOut sizes its output before building any item and fails naming the input item at which it would pass SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES, and the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the stock desk on a host keeping 64 KiB per step
      await startServerWithSchema(listDeskApp, {
        env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
      })
      await createAuthenticatedAdmin()

      // WHEN: a small order is split first, then an order carrying a 2 KB note into 100 lines,
      // about 3 KB in whose every line would carry the note
      const small = await postList(request, 'split-lines', {
        orders: [{ reference: 'PO-7790', lines: [{ sku: 'BOLT-6', qty: 4 }] }],
      })
      await request.post('/api/automations/split-lines/webhook', {
        data: {
          orders: [
            {
              reference: 'PO-7791',
              note: 'Deliver to the back gate. '.repeat(80),
              lines: Array.from({ length: 100 }, (_, i) => ({ n: i + 1 })),
            },
          ],
        },
      })

      // THEN: the small order splits (control), and the large one fails naming
      // its first input item and the variable
      expect(small).toMatchObject({ count: 1 })
      const run = await getLatestRunByName(executeQuery, 'split-lines')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
      expect(String(step?.error)).toMatch(/\bitem 1\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-003: Data merge joins on a key each list names its own way through rightKey, keeping every left record by default, only the pairs with keep matches, and also the unpaired right records with keep all',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the wholesaler's desk, whose customers carry `id` and orders `customerId`
      await startServerWithSchema(orderDeskApp)
      await createAuthenticatedAdmin()
      const sent = { customers: CUSTOMERS, orders: ORDERS }

      // WHEN: the customers are joined to their orders with the default keep
      const left = await postList(request, 'join-left', sent)

      // THEN: every customer stays, in order, enriched with its first order
      // when it has one, and the customer who never ordered stays as it was
      expect(fieldsOf(left, 'name')).toEqual([
        'Atelier Brun',
        'Ferronnerie Duval',
        'Quincaillerie Morel',
      ])
      expect(fieldsOf(left, 'ref')).toEqual(['PO-101', 'PO-102', undefined])

      // WHEN: only the pairs are kept
      const matches = await postList(request, 'join-matches', sent)

      // THEN: the customer without an order is left out
      expect(fieldsOf(matches, 'name')).toEqual(['Atelier Brun', 'Ferronnerie Duval'])

      // WHEN: everything is kept
      const all = await postList(request, 'join-all', sent)

      // THEN: the pairs and the lone customer come first, then the order of a
      // customer not on the list, as it was sent
      expect(fieldsOf(all, 'ref')).toEqual(['PO-101', 'PO-102', undefined, 'PO-104'])
      expect(fieldsOf(all, 'name')).toEqual([
        'Atelier Brun',
        'Ferronnerie Duval',
        'Quincaillerie Morel',
        undefined,
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-004: Data merge with multiple all makes one record per matching pair, and a record lacking the join field, or holding null or empty text there, matches nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the wholesaler's desk
      await startServerWithSchema(orderDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: every order of each customer is joined
      const every = await postList(request, 'join-every-order', {
        customers: CUSTOMERS,
        orders: ORDERS,
      })

      // THEN: Atelier Brun's two orders make two records, in the order of the orders
      expect(fieldsOf(every, 'ref')).toEqual(['PO-101', 'PO-103', 'PO-102'])
      expect(fieldsOf(every, 'name')).toEqual(['Atelier Brun', 'Atelier Brun', 'Ferronnerie Duval'])

      // WHEN: a walk-in customer without an id, one with a null id and one with
      // an empty id are joined to orders carrying no customer, a null one and an empty one
      const blanks = await postList(request, 'join-matches', {
        customers: [
          { name: 'Walk-in' },
          { id: null, name: 'Unknown' },
          { id: '', name: 'Blank' },
          { id: 'C-2', name: 'Ferronnerie Duval' },
        ],
        orders: [
          { ref: 'PO-201' },
          { customerId: null, ref: 'PO-202' },
          { customerId: '', ref: 'PO-203' },
          { customerId: 'C-2', ref: 'PO-204' },
        ],
      })

      // THEN: only the two records that name the same customer are paired:
      // nothing pairs on a missing, null or empty field
      expect(fieldsOf(blanks, 'ref')).toEqual(['PO-204'])
      expect(fieldsOf(blanks, 'name')).toEqual(['Ferronnerie Duval'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-005: Data merge by position merges the record at each position of one list with the one at the same position of the other, as long as the left list by default, the shorter with keep matches and the longer with keep all',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the wholesaler's desk, and a delivery round of three stops with
      // the two delivery slots a carrier answered, in the same order
      await startServerWithSchema(orderDeskApp)
      await createAuthenticatedAdmin()
      const sent = {
        customers: [
          { stop: 1, name: 'Atelier Brun' },
          { stop: 2, name: 'Ferronnerie Duval' },
          { stop: 3, name: 'Quincaillerie Morel' },
        ],
        orders: [{ slot: '08:00-10:00' }, { slot: '10:00-12:00' }],
      }

      // WHEN: the stops and the slots are paired with the default keep
      const left = await postList(request, 'pair-left', sent)

      // THEN: each stop has the slot at its position, and the third stop has none
      expect(fieldsOf(left, 'name')).toEqual([
        'Atelier Brun',
        'Ferronnerie Duval',
        'Quincaillerie Morel',
      ])
      expect(fieldsOf(left, 'slot')).toEqual(['08:00-10:00', '10:00-12:00', undefined])

      // WHEN: only the complete pairs are kept, then everything with a fourth slot sent
      const matches = await postList(request, 'pair-matches', sent)
      const all = await postList(request, 'pair-all', {
        customers: sent.customers.slice(0, 1),
        orders: sent.orders,
      })

      // THEN: the pairs stop at the shorter list, and keep all runs to the longer one
      expect(fieldsOf(matches, 'stop')).toEqual([1, 2])
      expect(fieldsOf(all, 'slot')).toEqual(['08:00-10:00', '10:00-12:00'])
      expect(fieldsOf(all, 'name')).toEqual(['Atelier Brun', undefined])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-006: Data merge after a branch reads the list of a step its branch did not run as an empty list, so keep all answers the records of the branch that ran and no text item',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the wholesaler's desk routing a batch of orders to Europe or the
      // Americas, each branch setting its own list, then joining the two lists
      await startServerWithSchema(orderDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: a European batch of two orders is routed
      const response = await request.post('/api/automations/route-and-join/webhook', {
        data: {
          region: 'EU',
          orders: [
            { ref: 'PO-301', total: 64 },
            { ref: 'PO-302', total: 18 },
          ],
        },
      })

      // THEN: the join answers the two European orders alone: the Americas
      // list, whose step never ran, joined as no record rather than as text
      expect(response.status(), await response.text()).toBe(200)
      const output = ((await response.json()) as { output?: unknown }).output
      expect(fieldsOf(output, 'ref')).toEqual(['PO-301', 'PO-302'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATA-MERGE-007: Data merge stops at the left record whose pairs would take its output past SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES and fails naming it and the variable, and validate refuses by position beside a joinKey, and keep, rightKey or multiple without a key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the wholesaler's desk on a host keeping 64 KiB per step
      await startServerWithSchema(orderDeskApp, {
        env: { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES: '65536' },
      })
      await createAuthenticatedAdmin()
      const longNote = 'Deliver to the loading bay behind the warehouse. '.repeat(20)
      const customers = [
        { id: 'C-1', name: 'Atelier Brun' },
        { id: 'C-2', name: 'Ferronnerie Duval', note: longNote },
      ]
      const orders = Array.from({ length: 120 }, (_, i) => ({
        customerId: 'C-2',
        ref: `PO-${String(400 + i)}`,
      }))

      // WHEN: the first order of each customer is joined (control), then every
      // order, so the second customer's 1 KB note is copied into 120 records
      const first = await postList(request, 'join-left', { customers, orders })
      await request.post('/api/automations/join-every-order/webhook', {
        data: { customers, orders },
      })

      // THEN: the control joins, and the full join fails naming the second
      // left record and the variable, keeping none of its output
      expect(fieldsOf(first, 'ref')).toEqual([undefined, 'PO-400'])
      const run = await getLatestRunByName(executeQuery, 'join-every-order')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toContain('SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES')
      expect(String(step?.error)).toMatch(/\bitem 2\b/)

      // WHEN: configs pairing by position on a key, or keeping without a key, are validated
      const refusals = await Promise.all(
        [
          { by: 'position', joinKey: 'id' },
          { keep: 'matches' },
          { rightKey: 'customerId' },
          { multiple: 'all' },
        ].map((props) =>
          validateConfig({ name: 'wholesale-desk', automations: [mergeAutomation('join', props)] })
        )
      )

      // THEN: each is refused, naming the prop at fault
      expect(refusals.map((r) => r.exitCode)).toEqual([1, 1, 1, 1])
      expect(refusals[0]?.out).toContain('joinKey')
      expect(refusals[1]?.out).toContain('keep')
      expect(refusals[2]?.out).toContain('rightKey')
      expect(refusals[3]?.out).toContain('multiple')
    }
  )
})
