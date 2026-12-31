/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator app the prototype's Design system boards describe.
 *
 * Live, those boards read the OPERATOR's config through the design-system reads
 * (`/api/admin/design-system/*`): its tokens, its reusable components and the
 * pages that embed them. The console's own config declares almost none of the
 * second — so the prototype answers those reads over the console app with a
 * sample organisation's components added: twelve templates across the five
 * kinds the Components page groups (the counts its page record draws,
 * `samples.ts`), each with its guidance, and three pages embedding them so a
 * component says where it is used.
 *
 * Everything else the reads answer (tokens, contrast, coverage) is the real
 * answer over the console's config: the platform defaults an app that declares
 * no colours of its own draws in.
 */

import type { Loose } from './board-parts'

const text = (element: string, content: string, className: string): Loose => ({
  type: 'text',
  element,
  props: { className },
  content,
})

const guidance = (usage: string, when: string, dont: string): Loose => ({ usage, when, dont })

/** The sample organisation's reusable components, by kind. */
export const SAMPLE_COMPONENTS: readonly Loose[] = [
  // page sections
  {
    name: 'section-header',
    type: 'container',
    props: { className: 'flex flex-col gap-1' },
    children: [
      text('h2', 'Invoices', 'text-foreground text-xl font-semibold tracking-tight'),
      text('p', 'Every invoice sent this year.', 'text-muted-foreground text-sm'),
    ],
    guidance: guidance(
      'The title and one-line summary that open a section.',
      'At the top of every page section, above its first card or table.',
      'Do not stack two headers: a section has one title.'
    ),
  },
  {
    name: 'invoice-hero',
    type: 'container',
    props: { className: 'flex flex-col gap-2 rounded-xl bg-muted p-6' },
    children: [
      text('h1', 'Get paid on time', 'text-foreground text-3xl font-semibold tracking-tight'),
      text('p', 'Send an invoice in a minute and see when it is opened.', 'text-muted-foreground'),
    ],
    guidance: guidance(
      'The opening band of the public invoice pages.',
      'Once per public page, before anything else.',
      'Do not use it inside the signed-in app.'
    ),
  },
  // cards
  {
    name: 'stat-card',
    type: 'card',
    children: [
      text('p', '$label', 'text-muted-foreground text-sm'),
      text('p', '$value', 'text-foreground text-2xl font-semibold tabular-nums'),
    ],
    guidance: guidance(
      'One number and what it counts.',
      'In a row of three or four, at the top of a dashboard.',
      'Do not put a chart or a list in it: that is a different card.'
    ),
  },
  {
    name: 'customer-card',
    type: 'card',
    children: [
      text('p', 'Acme Corp', 'text-foreground font-medium'),
      text('p', 'billing@acme.example', 'text-muted-foreground text-sm'),
    ],
    guidance: guidance(
      'A customer at a glance: their name and how to reach them.',
      'In a grid of customers, or beside an invoice.',
      'Do not show amounts on it: the invoice summary does.'
    ),
  },
  {
    name: 'invoice-summary',
    type: 'card',
    children: [
      text('p', 'INV-0128', 'text-foreground font-medium'),
      text('p', '€1,840 · due 12 Mar', 'text-muted-foreground text-sm'),
    ],
    guidance: guidance(
      'One invoice: its number, amount and due date.',
      'In lists of invoices and on a customer’s page.',
      'Do not use it for a draft: drafts have no number yet.'
    ),
  },
  // forms
  {
    name: 'contact-fields',
    type: 'input',
    props: { name: 'email', placeholder: 'you@company.example' },
    guidance: guidance(
      'The email field every contact form starts with.',
      'In the contact and quote forms.',
      'Do not ask for a phone number here.'
    ),
  },
  {
    name: 'invoice-request-fields',
    type: 'textarea',
    props: { name: 'details', placeholder: 'What should the invoice cover?' },
    guidance: guidance(
      'The free-text part of an invoice request.',
      'On the public request page.',
      'Do not make it required: a short request is fine.'
    ),
  },
  // navigation
  {
    name: 'public-nav',
    type: 'breadcrumb',
    guidance: guidance(
      'Where the visitor is.',
      'On public pages.',
      'Do not use it inside dialogs.'
    ),
  },
  {
    name: 'public-footer',
    type: 'pagination',
    guidance: guidance(
      'Moves through long public lists.',
      'Under a public list.',
      'Do not use it for fewer than ten items.'
    ),
  },
  {
    name: 'account-menu',
    type: 'dropdown-menu',
    guidance: guidance(
      'The signed-in person’s menu.',
      'At the end of the top bar.',
      'Do not add page actions to it.'
    ),
  },
  // data views
  {
    name: 'invoice-table',
    type: 'list',
    guidance: guidance(
      'Invoices as rows.',
      'Where invoices are compared.',
      'Do not use it on a phone-first page.'
    ),
  },
  {
    name: 'customer-board',
    type: 'kpi',
    label: 'Customers',
    guidance: guidance(
      'How many customers, at a glance.',
      'On the dashboard.',
      'Do not put two side by side.'
    ),
  },
]

const page = (name: string, path: string, components: readonly string[]): Loose => ({
  name,
  path,
  components: components.map((component) =>
    component === 'stat-card'
      ? { component, vars: { label: 'Overdue', value: '€4,820' } }
      : { component }
  ),
})

/** Three pages of the sample app, so each component says where it is used. */
const SAMPLE_PAGES: readonly Loose[] = [
  page('acme-dashboard', '/dashboard', ['section-header', 'stat-card', 'invoice-summary']),
  page('acme-invoices', '/invoices', [
    'section-header',
    'stat-card',
    'invoice-table',
    'account-menu',
  ]),
  page('acme-quote', '/quote', [
    'invoice-hero',
    'contact-fields',
    'invoice-request-fields',
    'public-nav',
    'public-footer',
  ]),
]

/**
 * The console app, as the operator app the Design system boards describe: the
 * console's own furniture (its transparent templates, which no design-system
 * read lists) and the sample components in place of the console's named ones.
 */
export const designSampleApp = (app: Loose): Loose => ({
  ...app,
  components: [
    ...((app?.components ?? []) as Loose[]).filter((c) => c?.render === 'transparent'),
    ...SAMPLE_COMPONENTS,
  ],
  pages: [...((app?.pages ?? []) as Loose[]), ...SAMPLE_PAGES],
})
