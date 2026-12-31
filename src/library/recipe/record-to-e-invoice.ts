/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineLibraryEntry, type LibraryBuildInput } from '@/library/manifest/define'

/**
 * Send, then follow, in one automation: an invoice marked `ready` is marked
 * `sending`, converted to XML and handed over; every run then reads the
 * statuses of the invoices still open and writes the latest on their record.
 *
 * Two orders matter. `sending` is written BEFORE anything leaves, so a run cut
 * short never sends an invoice twice. And the conversion is judged by its
 * status code, not by its `data`: a refusal answers a body too, which would
 * otherwise be sent as the invoice.
 */
type Step = Readonly<Record<string, unknown>>
type Params = LibraryBuildInput['params']
type Place = readonly [line: string, postCode: string, city: string]

/** Statuses after which nothing more is expected: the invoice is no longer read. */
const FINAL_STATUSES = ['api:invalid', 'api:rejected', 'fr:210', 'fr:212', 'fr:213', 'fr:501']

/** The VAT in euros: net cents times the rate, rounded to the cent. */
const VAT =
  '(divide (round (divide (multiply (round (multiply loop.item.amount_excl_vat 100)) loop.item.vat_rate) 100)) 100)'

/** The computed amounts, as the two-decimal text the invoice carries. */
const NET = '{{amounts.result.net}}'
const RATE = '{{amounts.result.rate}}'
const VAT_AMOUNT = '{{amounts.result.vat}}'
const TOTAL = '{{amounts.result.total}}'

/** A step calling one operation of the connection. */
const callStep = (name: string, operation: string, rest: Step = {}): Step => ({
  name,
  type: 'connection',
  operator: 'call',
  props: { connection: 'super-pdp', operation, ...rest },
})

/** A `record/update` of the current loop item's row. */
const updateStep = (name: string, table: string, data: Step): Step => ({
  name,
  type: 'record',
  operator: 'update',
  props: { table, id: '{{loop.item.id}}', data },
})

/** A `data/set` keeping computed values under `<name>.result`. */
const setStep = (name: string, fields: Step): Step => ({
  name,
  type: 'data',
  operator: 'set',
  props: { fields },
})

/** A `loop/each` over `items`, each item failing alone. */
const loopStep = (name: string, items: string, actions: readonly Step[]): Step => ({
  name,
  type: 'loop',
  operator: 'each',
  props: { items, continueOnItemError: true, actions },
})

/** A first-match branch: `actions` under `condition`, otherwise the fallback path. */
const branchStep = (
  name: string,
  match: { readonly name: string; readonly condition: Step; readonly actions: readonly Step[] },
  otherwise: { readonly name: string; readonly actions: readonly Step[] }
): Step => ({
  name,
  type: 'path',
  operator: 'branch',
  props: {
    mode: 'first-match',
    paths: [{ ...match, condition: { logic: 'and', conditions: [match.condition] } }, otherwise],
  },
})

/** How a French company is identified (its SIREN), reached and located. */
const frenchParty = (siren: string, address: string, [line, code, city]: Place): Step => ({
  legal_registration_identifier: { scheme: '0002', value: siren },
  electronic_address: { scheme: '0225', value: address },
  postal_address: { address_line1: line, post_code: code, city, country_code: 'FR' },
})

/** The seller: the company the credentials belong to, and its VAT number. */
const seller = (params: Params): Step => ({
  name: '{{company.data.formal_name}}',
  vat_identifier: String(params['sellerVatNumber'] ?? ''),
  ...frenchParty(
    '{{company.data.number}}',
    String(params['sellerEinvoiceAddress'] ?? '{{company.data.number}}'),
    ['{{company.data.address}}', '{{company.data.postcode}}', '{{company.data.city}}']
  ),
})

/** The buyer, read from the invoice's row. */
const BUYER: Step = {
  name: '{{loop.item.buyer_name}}',
  ...frenchParty(
    '{{loop.item.buyer_siren}}',
    '{{coalesce loop.item.buyer_einvoice_address loop.item.buyer_siren}}',
    ['{{loop.item.buyer_address}}', '{{loop.item.buyer_postal_code}}', '{{loop.item.buyer_city}}']
  ),
}

/** The three mentions a French invoice states: recovery fee, penalties, early payment. */
const notes = (params: Params): readonly Step[] => [
  {
    subject_code: 'PMT',
    note: 'Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 €',
  },
  { subject_code: 'PMD', note: String(params['latePaymentTerms'] ?? '') },
  { subject_code: 'AAB', note: String(params['earlyPaymentTerms'] ?? '') },
]

/** The amounts of an invoice of one line and one VAT rate; every amount is text. */
const AMOUNTS: Step = {
  totals: {
    sum_invoice_lines_amount: NET,
    total_without_vat: NET,
    total_vat_amount: { value: VAT_AMOUNT, currency_code: 'EUR' },
    total_with_vat: TOTAL,
    amount_due_for_payment: TOTAL,
  },
  vat_break_down: [
    {
      vat_category_code: 'S',
      vat_category_rate: RATE,
      vat_category_taxable_amount: NET,
      vat_category_tax_amount: VAT_AMOUNT,
    },
  ],
  lines: [
    {
      identifier: '1',
      invoiced_quantity: '1',
      invoiced_quantity_code: 'C62',
      net_amount: NET,
      item_information: { name: '{{loop.item.description}}' },
      price_details: { item_net_price: NET },
      vat_information: { invoiced_item_vat_category_code: 'S', invoiced_item_vat_rate: RATE },
    },
  ],
}

/** The invoice of the current row, in the European semantic model. */
const invoice = (params: Params): Step => ({
  number: '{{loop.item.number}}',
  issue_date: '{{formatDate loop.item.issued_on "yyyy-MM-dd"}}',
  payment_due_date: '{{formatDate loop.item.due_on "yyyy-MM-dd"}}',
  type_code: 380,
  currency_code: 'EUR',
  process_control: {
    business_process_type: String(params['operationType'] ?? 'S1'),
    specification_identifier: 'urn:cen.eu:en16931:2017',
  },
  notes: notes(params),
  seller: seller(params),
  buyer: BUYER,
  deliver_to_address: { country_code: 'FR' },
  ...AMOUNTS,
})

/** Hand the converted file over, only when the conversion answered 200. */
const SEND_CONVERTED: Step = branchStep(
  'sendConverted',
  {
    name: 'converted',
    condition: { field: '{{convert.response.status}}', operator: 'equals', value: 200 },
    actions: [
      {
        ...callStep('send', 'send-invoice', {
          params: {
            file_name: 'data:application/xml;base64,{{base64Encode convert.data}}',
            external_id: '{{loop.item.id}}',
          },
        }),
        continueOnError: true,
      },
    ],
  },
  { name: 'refused', actions: [] }
)

/** Write `sent` with the platform's id, or `failed` with the reason. */
const recordOutcomeStep = (table: string): Step =>
  branchStep(
    'recordOutcome',
    {
      name: 'sent',
      condition: { field: '{{send.data.id}}', operator: 'isNotEmpty' },
      actions: [
        updateStep('markSent', table, {
          einvoice_status: 'sent',
          super_pdp_id: '{{send.data.id}}',
        }),
      ],
    },
    {
      name: 'failed',
      actions: [
        updateStep('markFailed', table, {
          einvoice_status: 'failed',
          einvoice_detail:
            '{{coalesce send.data.message convert.data.message send.error.message convert.error.message "No answer from Super PDP"}}',
        }),
      ],
    }
  )

/** Each ready invoice: mark it, compute it, convert it, send it, write the outcome. */
const sendEachStep = (table: string, params: Params): Step =>
  loopStep('sendEach', '{{ready.records}}', [
    // An earlier attempt's id goes too, or the follow-up would write its old status.
    updateStep('markSending', table, {
      einvoice_status: 'sending',
      einvoice_detail: '',
      super_pdp_id: '',
    }),
    setStep('amounts', {
      net: '{{toFixed loop.item.amount_excl_vat 2}}',
      rate: '{{toFixed loop.item.vat_rate 2}}',
      vat: `{{toFixed ${VAT} 2}}`,
      total: `{{toFixed (add (toFixed loop.item.amount_excl_vat 2) ${VAT}) 2}}`,
    }),
    {
      ...callStep('convert', 'convert-invoice', {
        params: { from: 'en16931', to: 'cii', invoice: invoice(params) },
      }),
      continueOnError: true,
    },
    SEND_CONVERTED,
    recordOutcomeStep(table),
  ])

// The latest status but the `ppf:` ones: the platform's exchanges with the tax administration
// follow a refusal, a rejection or a payment, and would hide it. Position -1 holds nothing.
const LATEST = '(at events.data (default (last (split (trim kept.result.positions) " ")) -1))'

/** Each open invoice: read its statuses, and write the latest when it changed. */
const followEachStep = (table: string): Step =>
  loopStep('followEach', '{{inFlight.records}}', [
    callStep('events', 'list-invoice-events', {
      params: { invoice_id: '{{loop.item.super_pdp_id}}' },
      paginate: 'all',
    }),
    setStep('kept', {
      positions:
        '{{#each events.data}}{{#unless (startsWith this.status_code "ppf:")}}{{@index}} {{/unless}}{{/each}}',
    }),
    setStep('latest', {
      code: `{{default (get ${LATEST} "status_code") loop.item.einvoice_status}}`,
      text: `{{get ${LATEST} "status_text"}}`,
      reason: `{{coalesce (get ${LATEST} "details.0.reason") (get ${LATEST} "data.reason")}}`,
    }),
    branchStep(
      'recordStatus',
      {
        name: 'changed',
        condition: {
          field: '{{latest.result.code}}',
          operator: 'notEquals',
          value: '{{loop.item.einvoice_status}}',
        },
        actions: [
          updateStep('writeStatus', table, {
            einvoice_status: '{{latest.result.code}}',
            einvoice_detail:
              '{{latest.result.text}}{{#if latest.result.reason}}: {{latest.result.reason}}{{/if}}',
          }),
        ],
      },
      { name: 'unchanged', actions: [] }
    ),
  ])

/** A `record/list` of `table` under these conditions, all of which must hold. */
const listStep = (name: string, table: string, conditions: readonly Step[]): Step => ({
  name,
  type: 'record',
  operator: 'list',
  props: { table, filter: { logic: 'and', conditions } },
})

export const entry = defineLibraryEntry({
  kind: 'recipe',
  slug: 'record-to-e-invoice',
  title: 'Send your invoices through Super PDP and follow their status',
  category: 'finance',
  tags: ['super-pdp', 'invoice', 'e-invoicing', 'facture', 'france', 'cron'],
  description:
    'A scheduled automation that sends each invoice you mark ready as a French electronic invoice, then keeps its latest status on the record.',
  notes: [
    "Set `einvoice_status` to `ready` on an invoice to send it. Every 15 minutes the automation marks it `sending`, sends it through the `super-pdp` connection, which is installed with it, and writes the platform's latest status in `einvoice_status` with its text and reason in `einvoice_detail`. Statuses starting with `ppf:`, the platform's exchanges with the tax administration, are left out. It keeps following an invoice until it is paid, refused or rejected, for 90 days after its issue date.",
    '`failed` means the platform did not take the invoice: correct it and set `ready` again. If the reason is a timeout, or an invoice stays `sending`, set `ready` again: Super PDP refuses a number it already has, and the reason then names the id of the first one.',
    'Each invoice carries one line and one VAT rate above zero, in euros, between two French companies. Credit notes, VAT-exempt sales and invoices with several lines need changes to the copied automation. Have your accountant check a sandbox invoice before you send real ones.',
    "The seller's name, SIREN and address come from your Super PDP account. The buyer is reached at `buyer_einvoice_address`, or at its SIREN when that is empty. In the sandbox, addresses carry a suffix: fill the field, and set `sellerEinvoiceAddress`.",
  ],
  params: [
    {
      name: 'sellerVatNumber',
      description: "Your company's VAT number, such as FR16000000001.",
      type: 'string',
      required: true,
    },
    {
      name: 'latePaymentTerms',
      description: 'The late payment penalties your invoices state, in French.',
      type: 'string',
      required: true,
    },
    {
      name: 'earlyPaymentTerms',
      description: 'The early payment discount your invoices state, in French.',
      type: 'string',
      default: "Pas d'escompte pour paiement anticipé",
    },
    {
      name: 'operationType',
      description: 'What you invoice: S1 for services, B1 for goods, M1 for both.',
      type: 'string',
      default: 'S1',
    },
    {
      name: 'sellerEinvoiceAddress',
      description: "Your company's e-invoicing address, when it is not its SIREN.",
      type: 'string',
    },
    { name: 'table', description: 'The invoices table.', type: 'string', default: 'invoices' },
    {
      name: 'schedule',
      description: 'When to run, as a cron expression.',
      type: 'string',
      default: '*/15 * * * *',
    },
  ],
  tables: [
    {
      param: 'table',
      fields: [
        { name: 'number', type: 'single-line-text' },
        { name: 'issued_on', type: 'date' },
        { name: 'due_on', type: 'date' },
        { name: 'description', type: 'single-line-text' },
        { name: 'amount_excl_vat', type: 'decimal' },
        { name: 'vat_rate', type: 'decimal' },
        { name: 'buyer_name', type: 'single-line-text' },
        { name: 'buyer_siren', type: 'single-line-text' },
        { name: 'buyer_einvoice_address', type: 'single-line-text' },
        { name: 'buyer_address', type: 'single-line-text' },
        { name: 'buyer_postal_code', type: 'single-line-text' },
        { name: 'buyer_city', type: 'single-line-text' },
        { name: 'einvoice_status', type: 'single-line-text' },
        { name: 'einvoice_detail', type: 'long-text' },
        { name: 'super_pdp_id', type: 'single-line-text' },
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
  build: ({ name, params }) => {
    const table = String(params['table'] ?? 'invoices')
    return {
      name,
      // One run at a time: two overlapping runs would both read an invoice as ready.
      concurrency: { limit: 1 },
      trigger: { type: 'cron', expression: String(params['schedule'] ?? '*/15 * * * *') },
      actions: [
        listStep('ready', table, [
          { field: 'einvoice_status', operator: 'equals', value: 'ready' },
        ]),
        callStep('company', 'get-current-company'),
        sendEachStep(table, params),
        listStep('inFlight', table, [
          { field: 'super_pdp_id', operator: 'isNotEmpty' },
          { field: 'einvoice_status', operator: 'notIn', value: FINAL_STATUSES },
          {
            field: 'issued_on',
            operator: 'greaterThanOrEqual',
            value: '{{formatDate (subtractDays (now) 90) "yyyy-MM-dd"}}',
          },
        ]),
        followEachStep(table),
      ],
    }
  },
})
