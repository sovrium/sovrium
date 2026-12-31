/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineLibraryEntry } from '@/library/manifest/define'

/** Where the automation keeps the id of the last invoice it filed. */
const CURSOR = { key: 'last-received-id', namespace: 'super-pdp' }

/** One row per received invoice, the cursor saved after each. */
const fileEachStep = (table: string): Readonly<Record<string, unknown>> => ({
  name: 'fileEach',
  type: 'loop',
  operator: 'each',
  props: {
    items: '{{received.data}}',
    actions: [
      {
        name: 'fileInvoice',
        type: 'record',
        operator: 'create',
        props: {
          table,
          data: {
            super_pdp_id: '{{loop.item.id}}',
            invoice_number: '{{loop.item.en_invoice.number}}',
            seller_name: '{{loop.item.en_invoice.seller.name}}',
            issued_on: '{{loop.item.en_invoice.issue_date}}',
            due_on: '{{loop.item.en_invoice.payment_due_date}}',
            total_with_vat: '{{loop.item.en_invoice.totals.total_with_vat}}',
            currency: '{{loop.item.en_invoice.currency_code}}',
          },
        },
      },
      {
        name: 'remember',
        type: 'state',
        operator: 'set',
        props: { ...CURSOR, value: '{{loop.item.id}}' },
      },
    ],
  },
})

/**
 * Every hour, the supplier invoices received on Super PDP since the last one
 * filed become rows of one of the operator's tables, oldest first.
 *
 * The cursor moves INSIDE the loop, after each row, and the loop stops on the
 * first failure: an invoice whose row was refused is read again by the next
 * run. A "seen before" list would count it as filed and lose it.
 */
export const entry = defineLibraryEntry({
  kind: 'recipe',
  slug: 'received-invoices-to-table',
  title: 'File the invoices received through Super PDP into a table',
  category: 'finance',
  tags: ['super-pdp', 'invoice', 'e-invoicing', 'facture', 'france', 'suppliers', 'cron'],
  description:
    'A scheduled automation that adds each supplier invoice received on Super PDP as a row of your table, once.',
  notes: [
    'The automation runs every hour, reads the invoices received since the last one filed through the `super-pdp` connection, which is installed with it, and creates one row per invoice. Its first run starts with the oldest invoice already received. A run files 1,000 invoices at most, and the next one goes on from there.',
    "If a row cannot be written, the run stops there and the next one starts again from that invoice, so none is skipped. The row holds the invoice's figures, not its file: open the invoice in Super PDP for the document.",
  ],
  params: [
    {
      name: 'table',
      description: 'The table each received invoice is added to.',
      type: 'string',
      default: 'received_invoices',
    },
    {
      name: 'schedule',
      description: 'When to run, as a cron expression.',
      type: 'string',
      default: '0 * * * *',
    },
  ],
  tables: [
    {
      param: 'table',
      fields: [
        { name: 'super_pdp_id', type: 'single-line-text' },
        { name: 'invoice_number', type: 'single-line-text' },
        { name: 'seller_name', type: 'single-line-text' },
        { name: 'issued_on', type: 'date' },
        { name: 'due_on', type: 'date' },
        { name: 'total_with_vat', type: 'decimal' },
        { name: 'currency', type: 'single-line-text' },
      ],
    },
  ],
  env: [],
  requires: ['connection/super-pdp'],
  provider: {
    name: 'Super PDP',
    docsUrl: 'https://www.superpdp.tech/documentation/14',
    verifiedOn: '2026-12-24',
  },
  build: ({ name, params }) => ({
    name,
    // One run at a time: two overlapping runs would file the same invoices twice.
    concurrency: { limit: 1 },
    trigger: { type: 'cron', expression: String(params['schedule'] ?? '0 * * * *') },
    actions: [
      { name: 'cursor', type: 'state', operator: 'get', props: CURSOR },
      {
        name: 'received',
        type: 'connection',
        operator: 'call',
        props: {
          connection: 'super-pdp',
          operation: 'list-invoices',
          params: {
            direction: 'in',
            starting_after_id: '{{default cursor.value 0}}',
            limit: 100,
            'expand[]': ['en_invoice', 'en_invoice.seller'],
          },
          paginate: 'all',
        },
      },
      fileEachStep(String(params['table'] ?? 'received_invoices')),
    ],
  }),
})
