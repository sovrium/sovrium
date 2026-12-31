/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineLibraryEntry, type LibraryOperations } from '@/library/manifest/define'

/** Lists answer `{ data, has_after }`, read on from the id of the last item. */
const AFTER_LAST_ID = {
  style: 'lastItem',
  afterParam: 'starting_after_id',
  idField: 'id',
  hasMorePath: 'has_after',
  itemsPath: 'data',
} as const

/**
 * The invoice lifecycle of the Super PDP API: write an invoice as XML, check
 * it, send it, follow its statuses, read what suppliers sent, and look a
 * company up in the French directory.
 *
 * A call reads an answer as text, so `get-invoice` offers no PDF format.
 */
const OPERATIONS: LibraryOperations = [
  {
    name: 'convert-invoice',
    method: 'POST',
    path: '/invoices/convert',
    summary: 'Turn an invoice written as an object into CII or UBL XML',
    params: {
      from: { in: 'query', type: 'string', required: true, enum: ['en16931'] },
      to: { in: 'query', type: 'string', required: true, enum: ['cii', 'ubl'] },
      invoice: {
        in: 'body',
        type: 'object',
        required: true,
        description: 'The invoice: number, dates, seller, buyer, totals, VAT and lines',
      },
    },
    body: { kind: 'raw', contentType: 'application/json', content: '{{params.invoice}}' },
  },
  {
    name: 'validate-invoice',
    method: 'POST',
    path: '/validation_reports',
    summary: 'Check an invoice file against the rules of its format, without sending it',
    params: {
      file_name: {
        in: 'body',
        type: 'file',
        required: true,
        description: 'The invoice file, XML or PDF',
      },
    },
    body: 'multipart',
  },
  {
    name: 'send-invoice',
    method: 'POST',
    path: '/invoices',
    summary: 'Hand over an invoice file to be sent to its buyer',
    params: {
      file_name: {
        in: 'body',
        type: 'file',
        required: true,
        description: 'The invoice file, XML or PDF',
      },
      external_id: {
        in: 'query',
        type: 'string',
        description: 'Your own reference for the invoice, 64 characters at most',
      },
    },
    body: 'multipart',
  },
  {
    name: 'list-invoices',
    method: 'GET',
    path: '/invoices',
    summary: 'List the invoices sent, received or both',
    params: {
      direction: {
        in: 'query',
        type: 'string',
        enum: ['in', 'out'],
        description: 'in for received invoices, out for sent ones; both when absent',
      },
      order: { in: 'query', type: 'string', enum: ['asc', 'desc'] },
      starting_after_id: { in: 'query', type: 'integer' },
      limit: { in: 'query', type: 'integer', description: 'Invoices per page, 1000 at most' },
      'expand[]': {
        in: 'query',
        type: 'array',
        items: { type: 'string' },
        description: 'Parts to include, such as en_invoice and en_invoice.seller',
      },
    },
    pagination: AFTER_LAST_ID,
  },
  {
    name: 'get-invoice',
    method: 'GET',
    path: '/invoices/{id}',
    summary: 'Read one invoice, as an object or as XML',
    params: {
      id: { in: 'path', type: 'integer', required: true },
      format: { in: 'query', type: 'string', enum: ['en16931', 'original', 'cii', 'ubl'] },
    },
  },
  {
    name: 'list-invoice-events',
    method: 'GET',
    path: '/invoice_events',
    summary: 'List the statuses of one invoice or of all, oldest first',
    params: {
      invoice_id: { in: 'query', type: 'integer' },
      starting_after_id: { in: 'query', type: 'integer' },
      limit: { in: 'query', type: 'integer', description: 'Statuses per page, 1000 at most' },
    },
    pagination: AFTER_LAST_ID,
  },
  {
    name: 'create-invoice-event',
    method: 'POST',
    path: '/invoice_events',
    summary: 'Add a status to an invoice, such as accepted, refused or paid',
    params: {
      invoice_id: { in: 'body', type: 'integer', required: true },
      status_code: {
        in: 'body',
        type: 'string',
        required: true,
        enum: [
          'fr:204',
          'fr:205',
          'fr:206',
          'fr:207',
          'fr:208',
          'fr:209',
          'fr:210',
          'fr:211',
          'fr:212',
          'fr:220',
        ],
      },
      details: {
        in: 'body',
        type: 'array',
        description:
          'Objects such as { reason: NON_CONFORME }; each status accepts its own reason codes',
      },
    },
  },
  {
    name: 'search-french-companies',
    method: 'GET',
    path: '/french_directory/companies',
    summary: 'Find companies in the French directory by name, postal code or SIREN',
    params: {
      formal_name_starts_with: { in: 'query', type: 'string' },
      post_code_starts_with: { in: 'query', type: 'string' },
      number: { in: 'query', type: 'string', description: 'The SIREN' },
      limit: { in: 'query', type: 'integer' },
    },
  },
  {
    name: 'list-french-directory-entries',
    method: 'GET',
    path: '/french_directory/entries',
    summary: 'List the addresses at which a French company receives its invoices',
    params: {
      number: { in: 'query', type: 'string', required: true, description: 'The SIREN' },
    },
  },
  {
    name: 'get-current-company',
    method: 'GET',
    path: '/companies/me',
    summary: 'Read the company the credentials belong to, and its environment',
  },
]

/** Super PDP, a French e-invoicing platform, with an application's client credentials. */
export const entry = defineLibraryEntry({
  kind: 'connection',
  slug: 'super-pdp',
  title: 'French e-invoicing with Super PDP (OAuth client credentials)',
  category: 'finance',
  tags: ['super-pdp', 'invoice', 'e-invoicing', 'facture', 'france', 'finance'],
  description:
    'Authenticated calls to the Super PDP API to convert, check, send and receive French electronic invoices, follow their statuses and look companies up in the French directory.',
  notes: [
    'Create an application in Super PDP for your company and set its client id and secret as `SUPER_PDP_CLIENT_ID` and `SUPER_PDP_CLIENT_SECRET`. The credentials decide the environment: a sandbox company and a production company call the same address, and `get-current-company` answers which one in `env`.',
    '`convert-invoice` turns an invoice written as an object into CII or UBL XML; `send-invoice` and `validate-invoice` take the file: an XML or PDF kept in a table or bucket, or the converted text as `data:application/xml;base64,{{base64Encode steps.convert.data}}`. An accepted file is only received: read `list-invoice-events` for what happened next.',
    "Super PDP is the approved platform, under your own contract with it. The connection does not create a Factur-X PDF and does not download an invoice's PDF.",
  ],
  params: [],
  env: ['SUPER_PDP_CLIENT_ID', 'SUPER_PDP_CLIENT_SECRET'],
  requires: [],
  provider: {
    name: 'Super PDP',
    docsUrl: 'https://www.superpdp.tech/documentation/3',
    verifiedOn: '2026-12-24',
  },
  build: ({ name }) => ({
    name,
    type: 'oauth2',
    label: 'Super PDP',
    description: 'Super PDP e-invoicing API, authenticated with the application credentials',
    props: {
      clientId: '$env.SUPER_PDP_CLIENT_ID',
      clientSecret: '$env.SUPER_PDP_CLIENT_SECRET',
      tokenUrl: 'https://api.superpdp.tech/oauth2/token',
      grantType: 'clientCredentials',
      authenticationMethod: 'body',
    },
    baseUrl: 'https://api.superpdp.tech/v1.beta',
    operations: OPERATIONS,
  }),
})
