/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for `visibility.record` on a page bound to ONE record.
 *
 * Source: src/presentation/render/resolve/page-system-record-binding.ts
 * Source: src/presentation/render/resolve/page-collection-resolver.ts
 * Source: src/presentation/render/resolve/record-visibility.ts
 * Source: src/presentation/render/resolve/component-slot-walk.ts
 * Source: src/domain/models/app/pages/components/visibility.ts (`VisibilitySchema.record`)
 *
 * ─── WHAT THE GATE READS ───────────────────────────────────────────────────
 *
 * A page-level `dataSource` binds the PAGE to one record and distributes it as `$record.*` to every
 * component on it — the shape every slug-routed detail page uses. `visibility.record` on such a
 * page is answered at every level, the top one included: a section whose predicate the record fails
 * is left out of the document, and so is a gated child of a section that is drawn. A detail page
 * can therefore omit a SECTION for a record that has nothing to put in it.
 *
 * ─── EVERY CRITERION CONTRASTS TWO RECORDS AGAINST ONE CONFIG ──────────────
 *
 * A single-record assertion passes identically against a page that simply never
 * declared the other section. Each test below loads two rows through the same
 * page and asserts the difference, so "the gate fired" cannot be confused with
 * "the config was different".
 */

/** The two sections, and the rail entry that must follow one of them. */
const RICH_SECTION = 'variants-section'
const BARE_SECTION = 'empty-section'
const RICH_RAIL = 'rail-variants'
const ALWAYS_RAIL = 'rail-props'

/**
 * A type-page shape in miniature: one page, one record per route, and a section
 * that exists only for a record whose count is non-zero.
 *
 * `gt: 0` and not `eq: true`, deliberately — the real consumer gates a section
 * on `variantCount`, and a boolean fixture would leave the numeric half of the
 * shared operator vocabulary uncovered on this path.
 */
const detailApp = () => ({
  name: 'page-record-gate-app',
  tables: [
    {
      name: 'types',
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'label', type: 'single-line-text' as const },
        { name: 'variant_count', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'type-detail',
      path: '/types/:slug',
      meta: { lang: 'en-US', title: 'Type', description: 'One component type' },
      dataSource: { table: 'types', mode: 'single' as const, param: 'slug' },
      components: [
        {
          type: 'container' as const,
          element: 'nav' as const,
          props: { 'data-testid': 'rail' },
          children: [
            // An UNGATED entry beside the gated one, and it is load-bearing: a
            // rail holding only the gated entry collapses to a zero-height
            // `nav` on the record that drops it, and `toBeVisible()` would then
            // fail for a layout reason rather than a gating one. The real rail
            // has the same shape — Props draws for every type.
            { type: 'text' as const, props: { 'data-testid': ALWAYS_RAIL }, content: 'Props' },
            {
              type: 'text' as const,
              props: { 'data-testid': RICH_RAIL },
              visibility: { record: { field: 'variant_count', gt: 0 } },
              content: 'Variants',
            },
          ],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': RICH_SECTION },
          visibility: { record: { field: 'variant_count', gt: 0 } },
          children: [{ type: 'text' as const, content: 'Variants of $record.label' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': BARE_SECTION },
          visibility: { record: { field: 'variant_count', eq: 0 } },
          children: [{ type: 'text' as const, content: 'No variants' }],
        },
      ],
    },
  ],
})

/** One record with variants, one without — the contrast every criterion turns on. */
const SEED = [
  "INSERT INTO types (slug, label, variant_count) VALUES ('button', 'button', 7)",
  "INSERT INTO types (slug, label, variant_count) VALUES ('text', 'text', 0)",
]

/**
 * A contact card in miniature (`-005`): a "Call" section drawn only for a
 * contact whose phone has a value, and a "No phone on file" section for the
 * others. The phone column is text, so "no value" arrives in two spellings —
 * NULL for a phone never set, `''` for one cleared — and the presence flags must
 * treat both as empty.
 */
const contactCardApp = () => ({
  name: 'page-record-presence-app',
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'full_name', type: 'single-line-text' as const },
        { name: 'phone', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'contact-detail',
      path: '/contacts/:slug',
      meta: { lang: 'en-US', title: 'Contact', description: 'One contact' },
      dataSource: { table: 'contacts', mode: 'single' as const, param: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.full_name' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'call-section' },
          visibility: { record: { field: 'phone', isNotEmpty: true as const } },
          children: [
            {
              type: 'link' as const,
              content: 'Call $record.full_name',
              props: { href: 'tel:$record.phone' },
            },
          ],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'no-phone-section' },
          visibility: { record: { field: 'phone', isEmpty: true as const } },
          children: [{ type: 'text' as const, content: 'No phone on file' }],
        },
      ],
    },
  ],
})

/** A number, a NULL and an empty text — inserted raw so each spelling is exact. */
const CONTACT_SEED = [
  "INSERT INTO contacts (slug, full_name, phone) VALUES ('ada', 'Ada Lovelace', '+33639985678')",
  "INSERT INTO contacts (slug, full_name, phone) VALUES ('grace', 'Grace Hopper', NULL)",
  "INSERT INTO contacts (slug, full_name, phone) VALUES ('alan', 'Alan Turing', '')",
]

/**
 * A support ticket page (`-006`): a "Needs triage" section drawn only for a
 * ticket with no labels (a multi-select) and a "No form data" section drawn only
 * for a ticket with no payload (a JSON field). The rule is the one every surface
 * shares: missing, NULL, `''`, `[]` and `{}` are empty, nothing else is.
 */
const ticketPageApp = () => ({
  name: 'page-record-empty-rule-app',
  tables: [
    {
      name: 'tickets',
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'subject', type: 'single-line-text' as const },
        {
          name: 'labels',
          type: 'multi-select' as const,
          options: ['billing', 'bug', 'urgent'],
        },
        { name: 'payload', type: 'json' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'ticket-detail',
      path: '/tickets/:slug',
      meta: { lang: 'en-US', title: 'Ticket', description: 'One support ticket' },
      dataSource: { table: 'tickets', mode: 'single' as const, param: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.subject' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'needs-triage-section' },
          visibility: { record: { field: 'labels', isEmpty: true as const } },
          children: [{ type: 'text' as const, content: 'Needs triage' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'no-form-data-section' },
          visibility: { record: { field: 'payload', isEmpty: true as const } },
          children: [{ type: 'text' as const, content: 'No form data' }],
        },
      ],
    },
  ],
})

/**
 * One ticket per boundary, inserted raw so each spelling is exact. The two
 * engines store a multi-select differently — a PostgreSQL array literal
 * (`'{}'`, `'{bug}'`) against the JSON text SQLite keeps (`'[]'`, `'["bug"]'`)
 * — so the seed is spelled per dialect; the JSON column reads the same text on
 * both.
 */
const ticketSeed = (dialect: 'postgres' | 'sqlite') => {
  const [none, bug] = dialect === 'postgres' ? ["'{}'", "'{bug}'"] : ["'[]'", `'["bug"]'`]
  return [
    `INSERT INTO tickets (slug, subject, labels, payload) VALUES ('invoice', 'Invoice twice', ${none}, '{}')`,
    `INSERT INTO tickets (slug, subject, labels, payload) VALUES ('login', 'Login loop', ${bug}, '[]')`,
    `INSERT INTO tickets (slug, subject, labels, payload) VALUES ('export', 'Export times out', ${bug}, '{"browser": null}')`,
    `INSERT INTO tickets (slug, subject, labels, payload) VALUES ('blank', 'Blank attachment', ${bug}, '[null]')`,
  ]
}

/**
 * A hosting console's app settings page (`-007` .. `-009`): one record per app,
 * owned by whoever created it and shared with a list of collaborators. The
 * owner alone gets the destructive controls, everyone else a "request a
 * transfer" section, and a collaborator a "shared with you" badge — three gates
 * whose operand is the READER, written `$currentUser.id`.
 */
const appSettingsApp = () => ({
  name: 'page-record-reader-gate-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'hosted_apps',
      permissions: {
        read: 'all' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'title', type: 'single-line-text' as const },
        { name: 'owner', type: 'created-by' as const },
        { name: 'collaborators', type: 'user' as const, allowMultiple: true },
      ],
    },
  ],
  pages: [
    {
      name: 'app-settings',
      path: '/apps/:slug/settings',
      meta: { lang: 'en-US', title: 'App settings', description: 'One hosted app' },
      dataSource: { table: 'hosted_apps', mode: 'single' as const, param: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'owner-controls' },
          visibility: { record: { field: 'owner', eq: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Stop, restart or delete this app' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'request-transfer' },
          visibility: { record: { field: 'owner', neq: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Ask the owner to transfer this app' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'shared-badge' },
          visibility: { record: { field: 'collaborators', contains: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Shared with you' }],
        },
      ],
    },
  ],
})

const READER_PASSWORD = 'Harbor-Console-Pass-2026'
const INES = { email: 'ines.moreau@harbor.example', name: 'Inès Moreau' }
const MALO = { email: 'malo.garnier@harbor.example', name: 'Malo Garnier' }
const ZOE = { email: 'zoe.lambert@harbor.example', name: 'Zoé Lambert' }

type ReaderGateFixtures = { readonly page: Page } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'signUp' | 'signIn'
>

/**
 * Boot the settings page, create Inès, Malo and Zoé, and let Inès create one
 * app ("Atlas storefront") that she shares with Malo. Leaves the page signed
 * out, so each test signs in the reader it needs.
 */
const seedSharedApp = async (
  { page, startServerWithSchema, signUp, signIn }: ReaderGateFixtures,
  boot: { readonly freshDatabase?: boolean } = {}
): Promise<void> => {
  await startServerWithSchema(appSettingsApp(), boot)
  const malo = await signUp({ ...MALO, password: READER_PASSWORD })
  await signUp({ ...ZOE, password: READER_PASSWORD })
  await page.context().clearCookies()
  await signUp({ ...INES, password: READER_PASSWORD })
  const created = await page.request.post('/api/tables/hosted_apps/records', {
    data: {
      fields: { slug: 'atlas', title: 'Atlas storefront', collaborators: [malo.user.id] },
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  await page.context().clearCookies()
  await signIn({ email: INES.email, password: READER_PASSWORD })
  await page.context().clearCookies()
}

/** Sign `reader` in, alone, and open the Atlas settings page. */
const openAtlasAs = async (
  { page, signIn }: Pick<ReaderGateFixtures, 'page' | 'signIn'>,
  reader: { readonly email: string }
): Promise<void> => {
  await page.context().clearCookies()
  await signIn({ email: reader.email, password: READER_PASSWORD })
  await page.goto('/apps/atlas/settings')
  // The positive control every absence below leans on: the page drew.
  await expect(page.getByRole('heading', { name: 'Atlas storefront' })).toBeVisible()
}

/**
 * A second-hand listing page (`-010` .. `-013`), routed one record per slug by
 * `collection` rather than by a page-level `dataSource`. Both shapes bind the
 * page to one record, and the rule is the same on both: a top-level component
 * failing its `visibility.record` is left out of the document.
 *
 * Three listings' worth of contrast in one config: a section per offer state
 * (a number), the seller's controls and a buyer's question (the reader), a
 * nested badge and a row template (the gates that already held), and a first
 * offer button whose dialog must wait closed when the button is left out.
 *
 * `price` sits on BOTH tables, deliberately: if the page record leaked into the
 * row pass, `-012`'s kept offer would be dropped with the other.
 */
const listingApp = () => ({
  name: 'collection-record-gate-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'listings',
      permissions: {
        read: 'all' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'title', type: 'single-line-text' as const },
        { name: 'offer_count', type: 'integer' as const },
        { name: 'price', type: 'integer' as const },
        { name: 'seller', type: 'created-by' as const },
      ],
    },
    {
      name: 'offers',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'listing', type: 'single-line-text' as const },
        { name: 'bidder', type: 'single-line-text' as const },
        { name: 'price', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'listing',
      path: '/listings/:slug',
      meta: { lang: 'en-US', title: 'Listing', description: 'One second-hand listing' },
      collection: { table: 'listings', slugField: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'offers-section' },
          visibility: { record: { field: 'offer_count', gt: 0 } },
          children: [{ type: 'text' as const, content: 'Offers received: $record.offer_count' }],
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'no-offers-note' },
          visibility: { record: { field: 'offer_count', eq: 0 } },
          content: 'Nobody has made an offer yet',
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'seller-controls' },
          visibility: { record: { field: 'seller', eq: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Withdraw or relist this listing' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'ask-the-seller' },
          visibility: { record: { field: 'seller', neq: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Ask the seller a question' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'listing-facts' },
          children: [
            { type: 'text' as const, content: 'Asking price: $record.price' },
            {
              type: 'text' as const,
              props: { 'data-testid': 'popular-badge' },
              visibility: { record: { field: 'offer_count', gt: 5 } },
              content: 'Popular listing',
            },
          ],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'offer-rows' },
          dataSource: {
            table: 'offers',
            filter: [{ field: 'listing', operator: 'eq' as const, value: '$record.slug' }],
          },
          children: [
            {
              type: 'text' as const,
              props: { 'data-testid': 'serious-offer' },
              visibility: { record: { field: 'price', gt: 100 } },
              content: '$record.bidder',
            },
          ],
        },
        {
          type: 'button' as const,
          visibility: { record: { field: 'offer_count', eq: 0 } },
          content: 'Make the first offer',
          props: {
            id: 'first-offer-btn',
            interactions: { click: { modal: 'first-offer-dialog' } },
          },
        },
        {
          type: 'dialog' as const,
          props: { id: 'first-offer-dialog', title: 'Make the first offer' },
          children: [{ type: 'text' as const, content: 'Name your price below the asking one.' }],
        },
      ],
    },
  ],
})

const SELLER = { email: 'iris.fontaine@atelier.example', name: 'Iris Fontaine' }
const BUYER = { email: 'noah.perrin@atelier.example', name: 'Noah Perrin' }

/** Wait until every island on the page has mounted, so an open dialog would be open by now. */
const settleIslands = (page: Page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll('[data-island]')].every((host) =>
      host.hasAttribute('data-island-ready')
    )
  )

/**
 * Boot the listing page, create Iris and Noah, and let Iris list a sought-after
 * lamp and a chair nobody has bid on; the lamp holds two offers, one under the
 * price the row gate asks and one over it. Leaves the page signed out.
 */
const seedListings = async (
  {
    page,
    startServerWithSchema,
    signUp,
    executeQuery,
  }: ReaderGateFixtures & {
    readonly executeQuery: ServerFixtures['executeQuery']
  },
  boot: { readonly freshDatabase?: boolean } = {}
): Promise<void> => {
  await startServerWithSchema(listingApp(), boot)
  await signUp({ ...BUYER, password: READER_PASSWORD })
  await page.context().clearCookies()
  await signUp({ ...SELLER, password: READER_PASSWORD })
  const list = async (fields: Readonly<Record<string, unknown>>): Promise<void> => {
    const created = await page.request.post('/api/tables/listings/records', { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
  }
  await list({ slug: 'lamp', title: 'Brass desk lamp', offer_count: 8, price: 50 })
  await list({ slug: 'chair', title: 'Oak dining chair', offer_count: 0, price: 80 })
  await executeQuery([
    "INSERT INTO offers (listing, bidder, price) VALUES ('lamp', 'Camille Roy', 150)",
    "INSERT INTO offers (listing, bidder, price) VALUES ('lamp', 'Sacha Blanc', 20)",
  ])
  await page.context().clearCookies()
}

/**
 * A blog's tag pages (`-014`), the taxonomy shape of a collection page: the
 * record is the tag, and a list of posts names it through `$record.name`. A
 * retired tag keeps its page and loses its post list, whose gate reads the PAGE
 * record even though the list carries a `dataSource` of its own: a gate is
 * bound by a proper ancestor, never by the node itself.
 */
const tagPageApp = () => ({
  name: 'tag-page-record-gate-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'tags',
      permissions: { read: 'all' as const, create: 'authenticated' as const },
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'name', type: 'single-line-text' as const },
        { name: 'state', type: 'single-line-text' as const },
        { name: 'curator', type: 'created-by' as const },
      ],
    },
    {
      name: 'posts',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'tag', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'blog-tag',
      path: '/blog/tag/:slug',
      meta: { lang: 'en-US', title: 'Tag', description: 'Posts under one tag' },
      collection: { table: 'tags', slugField: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Tag: $record.name' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'tag-posts' },
          visibility: { record: { field: 'state', eq: 'open' } },
          dataSource: {
            table: 'posts',
            filter: [{ field: 'tag', operator: 'eq' as const, value: '$record.name' }],
          },
          children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.title' }],
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'retired-note' },
          visibility: { record: { field: 'state', eq: 'retired' } },
          content: 'This tag is no longer used',
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'curator-tools' },
          visibility: { record: { field: 'curator', eq: '$currentUser.id' } },
          children: [{ type: 'text' as const, content: 'Merge or rename this tag' }],
        },
      ],
    },
  ],
})

/**
 * Boot the tag pages, create Iris and Noah, and let Iris curate an open tag and
 * a retired one, each with a post filed under it. Leaves the page signed out.
 */
const seedTags = async (
  {
    page,
    startServerWithSchema,
    signUp,
    executeQuery,
  }: ReaderGateFixtures & {
    readonly executeQuery: ServerFixtures['executeQuery']
  },
  boot: { readonly freshDatabase?: boolean } = {}
): Promise<void> => {
  await startServerWithSchema(tagPageApp(), boot)
  await signUp({ ...BUYER, password: READER_PASSWORD })
  await page.context().clearCookies()
  await signUp({ ...SELLER, password: READER_PASSWORD })
  const curate = async (fields: Readonly<Record<string, unknown>>): Promise<void> => {
    const created = await page.request.post('/api/tables/tags/records', { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
  }
  await curate({ slug: 'lighting', name: 'Lighting', state: 'open' })
  await curate({ slug: 'seating', name: 'Seating', state: 'retired' })
  await executeQuery([
    "INSERT INTO posts (title, tag) VALUES ('Restoring brass lamps', 'Lighting')",
    "INSERT INTO posts (title, tag) VALUES ('Reglueing a loose chair', 'Seating')",
  ])
  await page.context().clearCookies()
}

/**
 * An operations runbook page (`-015`): a collection page whose gated nodes read
 * a system endpoint, through the two shapes a top-level node can hold one: on
 * the gated node itself, and on a child of a gated container. `/api/admin/roles`
 * needs no seeding, and it answers the admin who reads this page, so what the
 * spec watches is the gate alone and never the endpoint's own refusal.
 */
const ON_CALL_ONLY = { record: { field: 'audience', eq: 'on-call' } }

/**
 * A breakpoint's own children (`-016` .. `-020`): one kept title, one gate, one
 * gate a level down, and one gate on the reader. `responsive.<breakpoint>.children`
 * replaces the node's children at that width, and the server draws them, so a
 * gate there holds as a gate in `children` does.
 */
const responsiveFrame = () => ({
  type: 'container' as const,
  props: { 'data-testid': 'responsive-frame' },
  responsive: {
    md: {
      children: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'responsive-title' },
          content: 'On file: $record.title',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'responsive-pager' },
          visibility: ON_CALL_ONLY,
          content: 'Pager rota for this runbook',
        },
        {
          type: 'container' as const,
          children: [
            {
              type: 'text' as const,
              props: { 'data-testid': 'responsive-tree' },
              visibility: ON_CALL_ONLY,
              content: 'Escalation tree for this runbook',
            },
          ],
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'responsive-author' },
          visibility: { record: { field: 'author', eq: '$currentUser.id' } },
          content: 'Retire or reassign this runbook',
        },
      ],
    },
  },
  children: [{ type: 'text' as const, content: 'Summary for a narrow screen' }],
})

/**
 * One copy per element of the runbook's `legs` (`-026`), with a child kept only
 * in the copy whose element `failed`.
 */
const drillRepeat = (label: string) => ({
  type: 'container' as const,
  repeat: { record: 'legs', as: 'leg' },
  children: [
    { type: 'text' as const, content: `${label} step: $leg.name` },
    {
      type: 'text' as const,
      visibility: { item: { field: 'status', eq: 'failed' } },
      content: `${label} needs attention: $leg.name`,
    },
  ],
})

/** A component bound to the runbook by its own `dataSource`, on a page bound to nothing. */
const boundToRunbook = (children: readonly object[]) => ({
  type: 'container' as const,
  dataSource: { table: 'runbooks', mode: 'single' as const, param: 'slug' },
  children,
})

const TAB_LABELS = ['Overview', 'Internal notes', 'Audit trail', 'History']

/**
 * A tab set and a wizard (`-027`, `-028`) whose labels sit in an array alongside
 * `children`: `panels[i]` names `children[i]`, as `steps[i]` does. The second
 * body is gated on the record and the third on the reader's role, so a reader
 * can lose either or both, and every remaining label must still name its body.
 */
const runbookTabs = {
  name: 'runbook-tabs',
  type: 'tabs' as const,
  panels: TAB_LABELS.map((label) => ({ label })),
  children: [
    { type: 'text' as const, content: 'Overview body' },
    { type: 'text' as const, visibility: ON_CALL_ONLY, content: 'Internal notes body' },
    { type: 'text' as const, visibility: { roles: ['admin'] }, content: 'Audit trail body' },
    { type: 'text' as const, content: 'History body' },
  ],
}

const WIZARD_STEPS = [
  'Check the alarm',
  'Notify the duty lead',
  'Review the audit',
  'Close the incident',
]

const runbookWizard = {
  name: 'runbook-wizard',
  type: 'stepper' as const,
  props: { 'aria-label': 'Run this procedure' },
  steps: WIZARD_STEPS.map((label, index) => ({ id: `step-${index}`, label })),
  linear: false,
  children: [
    { type: 'text' as const, element: 'p' as const, content: 'Alarm step body' },
    {
      type: 'text' as const,
      element: 'p' as const,
      visibility: ON_CALL_ONLY,
      content: 'Escalation step body',
    },
    {
      type: 'text' as const,
      element: 'p' as const,
      visibility: { roles: ['admin'] },
      content: 'Audit step body',
    },
    { type: 'text' as const, element: 'p' as const, content: 'Closing step body' },
  ],
}

/** Where the guides live, below the project folder. */
const GUIDES_DIRECTORY = 'guides'

/**
 * The operations app every remaining gate is read on, one page per way of
 * reaching a component: a `collection` page, a page bound with `mode: 'single'`,
 * a page bound to a system detail endpoint, a row template, and the four kinds
 * of page that hand a component no record at all (`-022` .. `-025`).
 *
 * One config, deliberately: the file's regression shares this boot.
 *
 * `pager-note` is a named template whose ROOT holds the gate, so the same
 * declaration is drawn on a page with a record and left out on a page without.
 */
const runbookApp = (options?: { readonly guides: boolean }) => ({
  name: 'collection-system-gate-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  components: [
    runbookTabs,
    runbookWizard,
    {
      name: 'pager-note',
      type: 'text' as const,
      visibility: ON_CALL_ONLY,
      content: 'Page the duty engineer first',
    },
  ],
  tables: [
    {
      name: 'runbooks',
      permissions: { read: 'all' as const, create: 'authenticated' as const },
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'title', type: 'single-line-text' as const },
        { name: 'audience', type: 'single-line-text' as const },
        { name: 'author', type: 'user' as const },
        { name: 'legs', type: 'json' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'runbook',
      path: '/runbooks/:slug',
      meta: { lang: 'en-US', title: 'Runbook', description: 'One operations runbook' },
      collection: { table: 'runbooks', slugField: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'container' as const,
          props: { 'data-testid': 'on-call-roles' },
          visibility: ON_CALL_ONLY,
          dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' } },
          children: [{ type: 'text' as const, content: 'Paged role: $record.name' }],
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { 'data-testid': 'escalation-section' },
          visibility: ON_CALL_ONLY,
          children: [
            {
              type: 'container' as const,
              dataSource: {
                system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' },
              },
              children: [{ type: 'text' as const, content: 'Escalate to: $record.name' }],
            },
          ],
        },
        responsiveFrame(),
        { component: 'pager-note' },
        { component: 'runbook-tabs' },
        { component: 'runbook-wizard' },
      ],
    },
    {
      name: 'runbook-card',
      path: '/runbook-cards/:slug',
      meta: { lang: 'en-US', title: 'Card', description: 'Components bound to one runbook' },
      components: [
        boundToRunbook([
          {
            type: 'container' as const,
            responsive: { md: { children: [drillRepeat('Drill')] } },
            children: [{ type: 'text' as const, content: 'Narrow drill summary' }],
          },
          {
            type: 'card' as const,
            children: [{ type: 'text' as const, content: 'Card body' }],
            footer: [drillRepeat('Footer')],
          },
          { component: 'runbook-tabs' },
        ]),
        boundToRunbook([{ component: 'runbook-tabs' }]),
      ],
    },
    {
      name: 'on-call-card',
      path: '/on-call/:slug',
      meta: { lang: 'en-US', title: 'On call', description: 'One runbook, by its slug' },
      dataSource: { table: 'runbooks', mode: 'single' as const, param: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        responsiveFrame(),
      ],
    },
    {
      name: 'runbook-record',
      path: '/runbook-records/:id',
      meta: { lang: 'en-US', title: 'Record', description: 'One runbook, by its id' },
      dataSource: {
        system: { endpoint: '/api/tables/runbooks/records/:id', param: 'id', recordKey: 'fields' },
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        responsiveFrame(),
      ],
    },
    {
      name: 'runbook-index',
      path: '/runbook-index',
      meta: { lang: 'en-US', title: 'Index', description: 'Every runbook' },
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'runbooks' },
          children: [
            {
              type: 'container' as const,
              responsive: {
                md: {
                  children: [
                    { type: 'text' as const, content: 'Entry for $record.slug' },
                    {
                      type: 'text' as const,
                      visibility: ON_CALL_ONLY,
                      content: 'Pager entry for $record.slug',
                    },
                  ],
                },
              },
              children: [{ type: 'text' as const, content: 'Narrow entry' }],
            },
            {
              type: 'tabs' as const,
              panels: [
                { label: 'Row summary $record.slug' },
                { label: 'Row notes $record.slug' },
                { label: 'Row history $record.slug' },
              ],
              children: [
                { type: 'text' as const, content: 'Summary of $record.slug' },
                {
                  type: 'text' as const,
                  visibility: ON_CALL_ONLY,
                  content: 'Notes on $record.slug',
                },
                { type: 'text' as const, content: 'History of $record.slug' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'handbook',
      path: '/handbook',
      meta: { lang: 'en-US', title: 'Handbook', description: 'A page bound to nothing' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Operations handbook' },
        { component: 'pager-note' },
        { component: 'runbook-tabs' },
        { component: 'runbook-wizard' },
      ],
    },
    {
      name: 'directory',
      path: '/directory',
      meta: { lang: 'en-US', title: 'Directory', description: 'A page bound to a list' },
      dataSource: { table: 'runbooks', mode: 'list' as const },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Runbook directory' },
        {
          type: 'text' as const,
          visibility: ON_CALL_ONLY,
          content: 'Directory pager note',
        },
      ],
    },
    {
      name: 'not-found',
      path: '/404',
      meta: { lang: 'en-US', title: 'Not found', description: 'No runbook here' },
      dataSource: { system: { endpoint: '/api/admin/instance' } },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'No runbook at this address' },
        {
          type: 'text' as const,
          visibility: ON_CALL_ONLY,
          content: 'Escalation contacts for a lost page',
        },
        {
          type: 'container' as const,
          children: [
            {
              type: 'text' as const,
              visibility: ON_CALL_ONLY,
              content: 'Nested duty contacts for a lost page',
            },
          ],
        },
      ],
    },
    ...(options?.guides !== true
      ? []
      : [
          {
            name: 'guide',
            path: '/guides/:slug',
            meta: { lang: 'en-US', title: 'Guide', description: 'One written guide' },
            contentDir: { directory: GUIDES_DIRECTORY, slugFrom: 'filename' as const },
            components: [
              { component: 'pager-note' },
              {
                type: 'container' as const,
                props: { 'data-testid': 'guide-runbooks' },
                dataSource: { table: 'runbooks' },
                children: [
                  {
                    type: 'text' as const,
                    visibility: ON_CALL_ONLY,
                    content: 'Related runbook: $record.title',
                  },
                ],
              },
            ],
          },
        ]),
  ],
})

const RUNBOOK_SEED = [
  `INSERT INTO runbooks (slug, title, audience, legs) VALUES ('outage', 'Database outage', 'on-call', '[{"name":"Primary database","status":"ok"},{"name":"Read replica","status":"failed"}]')`,
  `INSERT INTO runbooks (slug, title, audience, legs) VALUES ('onboarding', 'Laptop setup', 'everyone', '[{"name":"Primary database","status":"ok"},{"name":"Read replica","status":"failed"}]')`,
]

/** The two runbook ids, for the page addressed by its record's id. */
const runbookIds = async (
  executeQuery: ServerFixtures['executeQuery']
): Promise<{ readonly outage: string; readonly onboarding: string }> => {
  const { rows } = await executeQuery('SELECT id, slug FROM runbooks')
  const idOf = (slug: string): string =>
    String((rows as { id: unknown; slug: string }[]).find((row) => row.slug === slug)?.id)
  return { outage: idOf('outage'), onboarding: idOf('onboarding') }
}

/**
 * A breakpoint's children answer the record's gates: the record satisfying them
 * draws all three, the record failing them has neither gated node in its bytes,
 * and the kept title prints the record on both, so the walk is proven to have
 * reached this list and not merely to have lost it.
 */
const expectResponsiveGate = async (
  page: Page,
  addresses: { readonly passing: string; readonly failing: string }
): Promise<void> => {
  await page.goto(addresses.failing)
  await expect(page.getByRole('heading', { name: 'Laptop setup' })).toBeVisible()
  await expect(page.getByTestId('responsive-pager')).toHaveCount(0)
  await expect(page.getByTestId('responsive-tree')).toHaveCount(0)
  await expect(page.getByTestId('responsive-title')).toContainText('On file: Laptop setup')
  const failing = await (await page.request.get(addresses.failing)).text()
  expect(failing).not.toContain('Pager rota for this runbook')
  expect(failing).not.toContain('Escalation tree for this runbook')

  await page.goto(addresses.passing)
  await expect(page.getByTestId('responsive-title')).toContainText('On file: Database outage')
  await expect(page.getByTestId('responsive-pager')).toContainText('Pager rota for this runbook')
  await expect(page.getByTestId('responsive-tree')).toContainText(
    'Escalation tree for this runbook'
  )
}

/** Every copy of a repeat is in the bytes, its gated child only in the `failed` one. */
const expectDrawnCopies = (html: string, label: string): void => {
  expect.soft(html).toContain(`${label} step: Primary database`)
  expect.soft(html).toContain(`${label} step: Read replica`)
  expect.soft(html).toContain(`${label} needs attention: Read replica`)
  expect.soft(html).not.toContain(`${label} needs attention: Primary database`)
}

/** The tab strip reads exactly `labels`, and each tab opens the body it names. */
const expectTabsNamingTheirBodies = async (
  page: Page,
  labels: readonly string[]
): Promise<void> => {
  await settleIslands(page)
  await expect(page.getByRole('tab')).toHaveText([...labels])
  for (const label of labels) {
    await page.getByRole('tab', { name: label, exact: true }).click()
    await expect(page.getByRole('tabpanel', { name: label })).toContainText(`${label} body`)
  }
}

/** The wizard's rail reads exactly `steps`, and Continue walks `bodies` in the same order. */
const expectStepsNamingTheirBodies = async (
  page: Page,
  steps: readonly string[],
  bodies: readonly string[]
): Promise<void> => {
  const rail = page.getByRole('list', { name: 'Run this procedure' })
  await expect(rail.getByRole('listitem')).toHaveCount(steps.length)
  for (const [index, step] of steps.entries()) {
    await expect(rail.getByRole('listitem').nth(index)).toContainText(step)
    await expect(rail.getByRole('listitem').nth(index)).toHaveAttribute('aria-current', 'step')
    await expect(page.getByText(bodies[index]!, { exact: true })).toBeVisible()
    if (index < steps.length - 1) await page.getByRole('button', { name: 'Continue' }).click()
  }
}

/** The project folder the server reads its content from, for the apps below. */
const contentFrom = (projectDir: string) => ({ env: { SOVRIUM_CONTENT_DIR: projectDir } })

/** A project folder holding one written guide, for a page routed by `contentDir`. */
const guidesFolder = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'sovrium-runbook-guides-'))
  await mkdir(join(directory, GUIDES_DIRECTORY))
  await writeFile(
    join(directory, GUIDES_DIRECTORY, 'backups.md'),
    '---\ntitle: Backups\n---\n\nCheck the last backup before anything else.\n',
    'utf-8'
  )
  return directory
}

test.describe('US-PAGES-ACCESS-PAGE-RECORD-VISIBILITY: Page record visibility', () => {
  test(
    'APP-PAGES-PAGE-RECORD-GATE-001: should render a top-level section only for a record that satisfies its predicate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A detail page whose two sections carry opposite predicates
      await startServerWithSchema(detailApp())
      await executeQuery(SEED)

      // WHEN: The record WITH variants is opened
      await page.goto('/types/button')

      // THEN: The page rendered at all — the positive control, without which
      // every absence below would hold against a blank page
      await expect(page.getByTestId(RICH_SECTION)).toBeVisible()
      await expect(page.getByTestId(RICH_SECTION)).toContainText('Variants of button')

      // AND: The section for the OTHER record is not drawn
      await expect(page.getByTestId(BARE_SECTION)).toHaveCount(0)

      // WHEN: The record WITHOUT variants is opened, through the same config
      await page.goto('/types/text')

      // THEN: The two answers are exchanged. One config, two records, two
      // bodies — which is what separates a gate that fired from a page that
      // simply never declared the other section.
      await expect(page.getByTestId(BARE_SECTION)).toBeVisible()
      await expect(page.getByTestId(RICH_SECTION)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-002: should OMIT the gated-out section from the page source, never hide it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same page
      await startServerWithSchema(detailApp())
      await executeQuery(SEED)

      // WHEN: The SSR bytes for the record with no variants are read directly,
      // without a browser — `toHaveCount(0)` alone would pass against a section
      // that shipped and was painted out of view, and a reader's find-in-page
      // would still turn it up.
      //
      // Narrowed to the page BODY, and it has to be: every page ships the
      // command-palette script, whose lazily-built overlay carries two literal
      // `display: none` assignments of its own. Over the whole document the last assertion below
      // would be about that script rather than about the gate.
      const document = await (await page.request.get('/types/text')).text()
      const html = document.slice(document.indexOf('<main'), document.indexOf('</main>'))

      // THEN: The drawn section is in the bytes — the positive control that
      // makes the absence below mean "omitted" rather than "nothing rendered"
      expect(html).toContain(BARE_SECTION)
      expect(html).toContain('No variants')

      // AND: The gated-out one is not in the document at all
      expect(html).not.toContain(RICH_SECTION)
      expect(html).not.toContain('Variants of')

      // AND: it is not merely hidden — no display rule was shipped for it
      expect(html).not.toContain('display: none')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-003: should let a rail entry follow the section it indexes, by restating the same predicate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // A rail whose entries track "the sections that drew" is the shape a
      // detail page wants, and there is no join primitive that could derive it.
      // What there is, once a page-level record gates, is the same predicate
      // restated on the rail entry — verbose, and exact, because both read the
      // one record the page is bound to.
      //
      // GIVEN: A rail entry carrying the section's own predicate
      await startServerWithSchema(detailApp())
      await executeQuery(SEED)

      // WHEN: The record with variants is opened
      await page.goto('/types/button')

      // THEN: The rail is drawn and indexes the section that drew
      await expect(page.getByTestId('rail')).toBeVisible()
      await expect(page.getByTestId(RICH_RAIL)).toBeVisible()

      // WHEN: The record without them is opened
      await page.goto('/types/text')

      // THEN: The rail survives and its entry does not — the entry and the
      // section it points at agree, on both records, without either knowing
      // about the other
      await expect(page.getByTestId(ALWAYS_RAIL)).toBeVisible()
      await expect(page.getByTestId(RICH_RAIL)).toHaveCount(0)
      await expect(page.getByTestId(RICH_SECTION)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-004: should let a row template’s own record shadow the page record inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // The page record and a nested rows binding are two `$record` NAMESPACES,
      // and the page-level pass already leaves a bound node's CHILDREN alone for
      // exactly that reason. Gating the top-level array must not change it: a
      // predicate inside a row template has to be matched against the ROW.
      //
      // GIVEN: A page bound to one record, holding a list bound to another table
      await startServerWithSchema({
        name: 'page-record-shadow-app',
        tables: [
          {
            name: 'types',
            fields: [
              { name: 'slug', type: 'single-line-text' as const },
              { name: 'variant_count', type: 'number' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'variants',
            fields: [
              { name: 'label', type: 'single-line-text' as const },
              { name: 'variant_count', type: 'number' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'type-detail',
            path: '/types/:slug',
            meta: { lang: 'en-US', title: 'Type', description: 'One type' },
            dataSource: { table: 'types', mode: 'single' as const, param: 'slug' },
            components: [
              {
                type: 'container' as const,
                element: 'section' as const,
                props: { 'data-testid': 'variant-list' },
                dataSource: { table: 'variants' },
                children: [
                  {
                    type: 'text' as const,
                    props: { 'data-testid': 'kept-row' },
                    visibility: { record: { field: 'variant_count', gt: 0 } },
                    content: '$record.label',
                  },
                ],
              },
            ],
          },
        ],
      })

      // AND: The PAGE record fails the predicate the ROW template carries, while
      // one of the two rows satisfies it. Same field name on both tables,
      // deliberately: if the page record leaked into the row pass, the gate
      // would drop every row and the count below would be 0.
      await executeQuery([
        "INSERT INTO types (slug, variant_count) VALUES ('button', 0)",
        "INSERT INTO variants (label, variant_count) VALUES ('kept', 3)",
        "INSERT INTO variants (label, variant_count) VALUES ('dropped', 0)",
      ])

      // WHEN: The page is opened
      await page.goto('/types/button')

      // THEN: The list drew, and the gate inside it was matched against each ROW
      await expect(page.getByTestId('variant-list')).toBeVisible()
      await expect(page.getByTestId('kept-row')).toHaveCount(1)
      await expect(page.getByTestId('kept-row')).toContainText('kept')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-005: should draw a section only for a record whose field has a value, treating a missing value and an empty text alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact page whose "Call" section is gated on
      // `isNotEmpty: true` and whose "No phone on file" section is gated on
      // `isEmpty: true`, and three contacts: one with a number, one whose phone
      // is NULL, one whose phone is ''
      await startServerWithSchema(contactCardApp())
      await executeQuery(CONTACT_SEED)

      // WHEN: the contact WITH a number is opened
      await page.goto('/contacts/ada')

      // THEN: the page rendered (positive control) and the Call section is
      // drawn, dialling the number
      await expect(page.getByRole('heading', { name: 'Ada Lovelace' })).toBeVisible()
      await expect(page.getByTestId('call-section')).toBeVisible()
      await expect(
        page.getByTestId('call-section').getByRole('link', { name: 'Call Ada Lovelace' })
      ).toHaveAttribute('href', 'tel:+33639985678')
      await expect(page.getByTestId('no-phone-section')).toHaveCount(0)

      // WHEN / THEN: the contact whose phone was never set (NULL) gets the
      // "No phone on file" section and no Call section — `neq: ''` would have
      // drawn a Call section here, dialling nothing
      await page.goto('/contacts/grace')
      await expect(page.getByRole('heading', { name: 'Grace Hopper' })).toBeVisible()
      await expect(page.getByTestId('no-phone-section')).toBeVisible()
      await expect(page.getByTestId('call-section')).toHaveCount(0)

      // AND: the contact whose phone was cleared ('') is answered the same way
      // as the NULL one — the two spellings of "empty" are one
      await page.goto('/contacts/alan')
      await expect(page.getByRole('heading', { name: 'Alan Turing' })).toBeVisible()
      await expect(page.getByTestId('no-phone-section')).toBeVisible()
      await expect(page.getByTestId('call-section')).toHaveCount(0)

      // AND: the gated-out section is absent from the bytes, not hidden
      const html = await (await page.request.get('/contacts/grace')).text()
      expect(html).not.toContain('call-section')
      expect(html).not.toContain('href="tel:"')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-REGRESSION: a detail page draws one body per record, omits the other, and keeps its row templates on their own records',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema(detailApp())
      await executeQuery(SEED)

      await test.step('APP-PAGES-PAGE-RECORD-GATE-001: one config, two records, two bodies', async () => {
        await page.goto('/types/button')
        await expect(page.getByTestId(RICH_SECTION)).toBeVisible()
        await expect(page.getByTestId(BARE_SECTION)).toHaveCount(0)
        await page.goto('/types/text')
        await expect(page.getByTestId(BARE_SECTION)).toBeVisible()
        await expect(page.getByTestId(RICH_SECTION)).toHaveCount(0)
      })

      await test.step('APP-PAGES-PAGE-RECORD-GATE-002: the gated-out section is absent from the bytes', async () => {
        const html = await (await page.request.get('/types/text')).text()
        expect(html).toContain(BARE_SECTION)
        expect(html).not.toContain(RICH_SECTION)
      })

      await test.step('APP-PAGES-PAGE-RECORD-GATE-003: a rail entry restating the predicate tracks its section', async () => {
        await page.goto('/types/button')
        await expect(page.getByTestId(RICH_RAIL)).toBeVisible()
        await page.goto('/types/text')
        await expect(page.getByTestId(ALWAYS_RAIL)).toBeVisible()
        await expect(page.getByTestId(RICH_RAIL)).toHaveCount(0)
      })

      await test.step('APP-PAGES-PAGE-RECORD-GATE-004: a row template keeps its own record', async () => {
        await startServerWithSchema({
          name: 'page-record-shadow-regression-app',
          tables: [
            {
              // `label` is unused by this step and declared anyway: a table's
              // identity is its NAME, so this second boot evolves the `types`
              // table the earlier steps created rather than making a new one,
              // and omitting the column is a destructive drop the migrator
              // refuses. The criterion is about the row template below.
              name: 'types',
              fields: [
                { name: 'slug', type: 'single-line-text' as const },
                { name: 'label', type: 'single-line-text' as const },
                { name: 'variant_count', type: 'number' as const },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              name: 'variants',
              fields: [
                { name: 'label', type: 'single-line-text' as const },
                { name: 'variant_count', type: 'number' as const },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'type-detail',
              path: '/types/:slug',
              meta: { lang: 'en-US', title: 'Type', description: 'One type' },
              dataSource: { table: 'types', mode: 'single' as const, param: 'slug' },
              components: [
                {
                  type: 'container' as const,
                  element: 'section' as const,
                  props: { 'data-testid': 'variant-list' },
                  dataSource: { table: 'variants' },
                  children: [
                    {
                      type: 'text' as const,
                      props: { 'data-testid': 'kept-row' },
                      visibility: { record: { field: 'variant_count', gt: 0 } },
                      content: '$record.label',
                    },
                  ],
                },
              ],
            },
          ],
        })
        await executeQuery([
          "INSERT INTO types (slug, variant_count) VALUES ('button', 0)",
          "INSERT INTO variants (label, variant_count) VALUES ('kept', 3)",
          "INSERT INTO variants (label, variant_count) VALUES ('dropped', 0)",
        ])
        await page.goto('/types/button')
        await expect(page.getByTestId('kept-row')).toHaveCount(1)
      })

      {
        await test.step('APP-PAGES-PAGE-RECORD-GATE-REGRESSION-2: a contact page offers a Call section only to a contact whose phone has a value', async () => {
          await startServerWithSchema(contactCardApp(), { freshDatabase: true })
          await executeQuery(CONTACT_SEED)
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-005: NULL and an empty text are both empty', async () => {
          await page.goto('/contacts/ada')
          await expect(page.getByTestId('call-section')).toBeVisible()
          await expect(page.getByTestId('no-phone-section')).toHaveCount(0)
          for (const slug of ['grace', 'alan']) {
            await page.goto(`/contacts/${slug}`)
            await expect(page.getByTestId('no-phone-section')).toBeVisible()
            await expect(page.getByTestId('call-section')).toHaveCount(0)
          }
        })
      }

      {
        await test.step('APP-PAGES-PAGE-RECORD-GATE-REGRESSION-3: a ticket page asks for triage only when the ticket has no labels, and for form data only when it has none — APP-PAGES-PAGE-RECORD-GATE-006: [] and {} are empty, {"browser": null} and [null] are not', async () => {
          for (const dialect of ['postgres', 'sqlite'] as const) {
            await startServerWithSchema(ticketPageApp(), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(ticketSeed(dialect))
            await page.goto('/tickets/invoice')
            await expect(
              page.getByRole('heading', { name: 'Invoice twice' }),
              dialect
            ).toBeVisible()
            await expect(page.getByTestId('needs-triage-section'), dialect).toBeVisible()
            await expect(page.getByTestId('no-form-data-section'), dialect).toBeVisible()
            await page.goto('/tickets/login')
            await expect(page.getByRole('heading', { name: 'Login loop' }), dialect).toBeVisible()
            await expect(page.getByTestId('needs-triage-section'), dialect).toHaveCount(0)
            await expect(page.getByTestId('no-form-data-section'), dialect).toBeVisible()
            for (const slug of ['export', 'blank']) {
              await page.goto(`/tickets/${slug}`)
              await expect(
                page.getByRole('heading', { level: 1 }),
                `${dialect} ${slug}`
              ).toBeVisible()
              await expect(
                page.getByTestId('no-form-data-section'),
                `${dialect} ${slug}`
              ).toHaveCount(0)
            }
          }
        })
      }

      {
        await test.step('APP-PAGES-PAGE-RECORD-GATE-REGRESSION-4: an app settings page gates its sections on the reader', async () => {
          await seedSharedApp(
            { page, startServerWithSchema, signUp, signIn },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-007: an eq $currentUser.id gate draws for the owner, its neq twin for everyone else', async () => {
          await openAtlasAs({ page, signIn }, INES)
          await expect(page.getByTestId('owner-controls')).toBeVisible()
          await expect(page.getByTestId('request-transfer')).toHaveCount(0)
          await openAtlasAs({ page, signIn }, MALO)
          await expect(page.getByTestId('request-transfer')).toBeVisible()
          await expect(page.getByTestId('owner-controls')).toHaveCount(0)
          const html = await (await page.request.get('/apps/atlas/settings')).text()
          expect(html).not.toContain('owner-controls')
          expect(html).not.toContain('$currentUser')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-008: contains $currentUser.id draws only for a listed collaborator', async () => {
          await expect(page.getByTestId('shared-badge')).toContainText('Shared with you')
          await openAtlasAs({ page, signIn }, ZOE)
          await expect(page.getByTestId('request-transfer')).toBeVisible()
          await expect(page.getByTestId('shared-badge')).toHaveCount(0)
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-009: an anonymous reader never passes an eq $currentUser.id gate', async () => {
          await page.context().clearCookies()
          const response = await page.goto('/apps/atlas/settings')
          expect(response?.status()).toBe(200)
          await expect(page.getByRole('heading', { name: 'Atlas storefront' })).toBeVisible()
          await expect(page.getByTestId('owner-controls')).toHaveCount(0)
          await expect(page.getByTestId('shared-badge')).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-PAGE-RECORD-GATE-REGRESSION-5: a collection page binds its nested gates as a detail page does', async () => {
          await page.context().clearCookies()
          await seedListings(
            { page, startServerWithSchema, signUp, signIn, executeQuery },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-012: a nested gate reads the page record, and a row template gate its row', async () => {
          await page.goto('/listings/lamp')
          await expect(page.getByTestId('listing-facts')).toContainText('Asking price: 50')
          await expect(page.getByTestId('popular-badge')).toBeVisible()
          await expect(page.getByTestId('serious-offer')).toHaveCount(1)
          await expect(page.getByTestId('serious-offer')).toContainText('Camille Roy')
          await page.goto('/listings/chair')
          await expect(page.getByTestId('listing-facts')).toContainText('Asking price: 80')
          await expect(page.getByTestId('popular-badge')).toHaveCount(0)
          const html = await (await page.request.get('/listings/chair')).text()
          expect(html).not.toContain('Popular listing')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-010: a top-level gate leaves its component out of the source of a collection page', async () => {
          await page.goto('/listings/chair')
          await expect(page.getByTestId('no-offers-note')).toBeVisible()
          await expect(page.getByTestId('offers-section')).toHaveCount(0)
          const chairHtml = await (await page.request.get('/listings/chair')).text()
          expect(chairHtml).toContain('Nobody has made an offer yet')
          expect(chairHtml).not.toContain('offers-section')
          expect(chairHtml).not.toContain('Offers received')
          await page.goto('/listings/lamp')
          await expect(page.getByTestId('offers-section')).toContainText('Offers received: 8')
          await expect(page.getByTestId('no-offers-note')).toHaveCount(0)
          const lampHtml = await (await page.request.get('/listings/lamp')).text()
          expect(lampHtml).not.toContain('Nobody has made an offer yet')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-011: a top-level owner gate draws for the record owner alone', async () => {
          await page.goto('/listings/lamp')
          await expect(page.getByTestId('seller-controls')).toHaveCount(0)
          await expect(page.getByTestId('ask-the-seller')).toHaveCount(0)
          const anonymousHtml = await (await page.request.get('/listings/lamp')).text()
          expect(anonymousHtml).not.toContain('Withdraw or relist this listing')
          expect(anonymousHtml).not.toContain('$currentUser')
          await signIn({ email: BUYER.email, password: READER_PASSWORD })
          await page.goto('/listings/lamp')
          await expect(page.getByTestId('ask-the-seller')).toBeVisible()
          await expect(page.getByTestId('seller-controls')).toHaveCount(0)
          const buyerHtml = await (await page.request.get('/listings/lamp')).text()
          expect(buyerHtml).not.toContain('Withdraw or relist this listing')
          await page.context().clearCookies()
          await signIn({ email: SELLER.email, password: READER_PASSWORD })
          await page.goto('/listings/lamp')
          await expect(page.getByTestId('seller-controls')).toContainText(
            'Withdraw or relist this listing'
          )
          await expect(page.getByTestId('ask-the-seller')).toHaveCount(0)
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-013: a dialog stays closed when a record rule leaves out its only trigger, and opens from it where the rule shows it', async () => {
          await page.goto('/listings/lamp')
          await expect(page.getByRole('heading', { name: 'Brass desk lamp' })).toBeVisible()
          await settleIslands(page)
          await expect(page.getByRole('button', { name: 'Make the first offer' })).toHaveCount(0)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.goto('/listings/chair')
          await expect(page.getByRole('heading', { name: 'Oak dining chair' })).toBeVisible()
          await settleIslands(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await page.getByRole('button', { name: 'Make the first offer' }).click()
          await expect(page.getByRole('dialog', { name: 'Make the first offer' })).toBeVisible()
        })
      }

      await test.step('APP-PAGES-PAGE-RECORD-GATE-014: a tag page leaves out a gated post list with its rows, and gated curator tools for all but the curator', async () => {
        await page.context().clearCookies()
        await seedTags(
          { page, startServerWithSchema, signUp, signIn, executeQuery },
          { freshDatabase: true }
        )
        await page.goto('/blog/tag/lighting')
        await expect(page.getByRole('heading', { name: 'Restoring brass lamps' })).toBeVisible()
        await expect(page.getByTestId('retired-note')).toHaveCount(0)
        await page.goto('/blog/tag/seating')
        await expect(page.getByTestId('retired-note')).toBeVisible()
        await expect(page.getByTestId('tag-posts')).toHaveCount(0)
        const retiredHtml = await (await page.request.get('/blog/tag/seating')).text()
        expect(retiredHtml).not.toContain('Reglueing a loose chair')
        expect(retiredHtml).not.toContain('Merge or rename this tag')
        await signIn({ email: BUYER.email, password: READER_PASSWORD })
        await page.goto('/blog/tag/lighting')
        await expect(page.getByTestId('curator-tools')).toHaveCount(0)
        await page.context().clearCookies()
        await signIn({ email: SELLER.email, password: READER_PASSWORD })
        await page.goto('/blog/tag/lighting')
        await expect(page.getByTestId('curator-tools')).toContainText('Merge or rename this tag')
      })

      await test.step('APP-PAGES-PAGE-RECORD-GATE-021: a gate written on a contentDir page is refused when the config loads', async () => {
        const refusedDirectory = await guidesFolder()
        try {
          await expect(
            startServerWithSchema({
              name: 'content-dir-record-gate-app',
              pages: [
                {
                  name: 'guide',
                  path: '/guides/:slug',
                  meta: { lang: 'en-US', title: 'Guide', description: 'One written guide' },
                  contentDir: { directory: GUIDES_DIRECTORY, slugFrom: 'filename' as const },
                  components: [
                    {
                      type: 'text' as const,
                      visibility: { record: { field: 'audience', eq: 'on-call' } },
                      content: 'For the duty engineer',
                    },
                  ],
                },
              ],
            })
          ).rejects.toThrow(/visibility\.record.*no record-binding ancestor/s)
        } finally {
          await rm(refusedDirectory, { recursive: true, force: true })
        }
      })

      const guidesDirectory = await guidesFolder()
      try {
        await test.step('APP-PAGES-PAGE-RECORD-GATE-015: a gated-out top-level node puts no system row in the source, on the node or on a child of it', async () => {
          await page.context().clearCookies()
          await startServerWithSchema(runbookApp({ guides: true }), {
            ...contentFrom(guidesDirectory),
            freshDatabase: true,
          })
          await executeQuery(RUNBOOK_SEED)
          await createAuthenticatedAdmin()
          await page.goto('/runbooks/outage')
          await expect(page.getByTestId('on-call-roles')).toContainText('Paged role: admin')
          await expect(page.getByTestId('escalation-section')).toContainText('Escalate to: admin')
          await page.goto('/runbooks/onboarding')
          await expect(page.getByTestId('on-call-roles')).toHaveCount(0)
          await expect(page.getByTestId('escalation-section')).toHaveCount(0)
          const html = await (await page.request.get('/runbooks/onboarding')).text()
          expect(html).toContain('Laptop setup')
          expect(html).not.toContain('Paged role')
          expect(html).not.toContain('Escalate to')
          await page.context().clearCookies()
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-016: a gate inside a breakpoint children list holds on a collection page, and the record prints there', async () => {
          await expectResponsiveGate(page, {
            passing: '/runbooks/outage',
            failing: '/runbooks/onboarding',
          })
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-017: a gate inside a breakpoint children list holds on a page bound with mode single', async () => {
          await expectResponsiveGate(page, {
            passing: '/on-call/outage',
            failing: '/on-call/onboarding',
          })
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-018: a gate inside a breakpoint children list holds on a page bound to a system detail endpoint', async () => {
          const { outage, onboarding } = await runbookIds(executeQuery)
          await expectResponsiveGate(page, {
            passing: `/runbook-records/${outage}`,
            failing: `/runbook-records/${onboarding}`,
          })
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-019: a gate inside a breakpoint children list of a row template reads each row', async () => {
          const html = await (await page.request.get('/runbook-index')).text()
          expect(html).toContain('Entry for onboarding')
          expect(html).toContain('Pager entry for outage')
          expect(html).not.toContain('Pager entry for onboarding')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-022: a template gated at its root is left out on a contentDir page, and a row template there reads its row', async () => {
          const bound = await (await page.request.get('/runbooks/outage')).text()
          expect(bound).toContain('Page the duty engineer first')
          const guide = await (await page.request.get('/guides/backups')).text()
          expect(guide).toContain('Check the last backup before anything else.')
          expect(guide).not.toContain('Page the duty engineer first')
          expect(guide).toContain('Related runbook: Database outage')
          expect(guide).not.toContain('Related runbook: Laptop setup')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-023: a template gated at its root is left out on a page bound to nothing', async () => {
          const html = await (await page.request.get('/handbook')).text()
          expect(html).toContain('Operations handbook')
          expect(html).not.toContain('Page the duty engineer first')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-024: a top-level gate is left out on a page bound to a list', async () => {
          const html = await (await page.request.get('/directory')).text()
          expect(html).toContain('Runbook directory')
          expect(html).not.toContain('Directory pager note')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-025: a custom 404 page bound to a system endpoint leaves out every gated node and keeps its status', async () => {
          const response = await page.request.get('/no-such-runbook')
          const html = await response.text()
          expect(response.status()).toBe(404)
          expect(html).toContain('No runbook at this address')
          expect(html).not.toContain('Escalation contacts for a lost page')
          expect(html).not.toContain('Nested duty contacts for a lost page')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-026: a repeat in a breakpoint children list or a slot draws its copies under a component bound with mode single', async () => {
          const response = await page.request.get('/runbook-cards/outage')
          const html = await response.text()
          expect(response.status()).toBe(200)
          expectDrawnCopies(html, 'Drill')
          expectDrawnCopies(html, 'Footer')
          expect(html).not.toContain('$leg.')
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-027: a tab label leaves with a body a record gate drops, on every way of reaching it, and stays aligned beside a role gate', async () => {
          await page.context().clearCookies()
          await page.goto('/runbooks/onboarding')
          const failing = await (await page.request.get('/runbooks/onboarding')).text()
          expect(failing).not.toContain('Internal notes')
          expect(failing).not.toContain('Audit trail')
          await expectTabsNamingTheirBodies(page, ['Overview', 'History'])
          await page.goto('/runbooks/outage')
          await expectTabsNamingTheirBodies(page, ['Overview', 'Internal notes', 'History'])
          const boundFailing = await (await page.request.get('/runbook-cards/onboarding')).text()
          const boundPassing = await (await page.request.get('/runbook-cards/outage')).text()
          expect(boundFailing).toContain('History body')
          expect(boundFailing).not.toContain('Internal notes')
          expect(boundPassing).toContain('Internal notes')
          const rows = await (await page.request.get('/runbook-index')).text()
          expect(rows).toContain('Row notes outage')
          expect(rows).not.toContain('Row notes onboarding')
          expect(rows).toContain('Row history onboarding')
          await page.goto('/handbook')
          await expectTabsNamingTheirBodies(page, ['Overview', 'History'])
          const recordless = await (await page.request.get('/handbook')).text()
          expect(recordless).not.toContain('Internal notes')
          await createAuthenticatedAdmin()
          await page.goto('/runbooks/onboarding')
          await expectTabsNamingTheirBodies(page, ['Overview', 'Audit trail', 'History'])
          await page.goto('/runbooks/outage')
          await expectTabsNamingTheirBodies(page, TAB_LABELS)
          await page.context().clearCookies()
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-028: a step label leaves with a body a record or role gate drops, and the rail walks what remains', async () => {
          await page.goto('/runbooks/onboarding')
          const failing = await (await page.request.get('/runbooks/onboarding')).text()
          expect(failing).not.toContain('Notify the duty lead')
          expect(failing).not.toContain('Review the audit')
          await expectStepsNamingTheirBodies(
            page,
            ['Check the alarm', 'Close the incident'],
            ['Alarm step body', 'Closing step body']
          )
          const recordless = await (await page.request.get('/handbook')).text()
          expect(recordless).not.toContain('Notify the duty lead')
          expect(recordless).not.toContain('Review the audit')
          await createAuthenticatedAdmin()
          await page.goto('/runbooks/outage')
          await expectStepsNamingTheirBodies(page, WIZARD_STEPS, [
            'Alarm step body',
            'Escalation step body',
            'Audit step body',
            'Closing step body',
          ])
          await page.context().clearCookies()
        })

        await test.step('APP-PAGES-PAGE-RECORD-GATE-020: an owner gate inside a breakpoint children list draws for the record owner alone', async () => {
          await signUp({ ...BUYER, password: READER_PASSWORD })
          await page.context().clearCookies()
          const author = await signUp({ ...SELLER, password: READER_PASSWORD })
          const created = await page.request.post('/api/tables/runbooks/records', {
            data: {
              fields: {
                slug: 'failover',
                title: 'Region failover',
                audience: 'on-call',
                author: author.user.id,
              },
            },
          })
          expect(created.status(), await created.text()).toBe(201)
          await page.context().clearCookies()
          const anonymous = await (await page.request.get('/runbooks/failover')).text()
          expect(anonymous).toContain('Region failover')
          expect(anonymous).not.toContain('Retire or reassign this runbook')
          expect(anonymous).not.toContain('$currentUser')
          await signIn({ email: BUYER.email, password: READER_PASSWORD })
          const reader = await (await page.request.get('/runbooks/failover')).text()
          expect(reader).toContain('Region failover')
          expect(reader).not.toContain('Retire or reassign this runbook')
          await page.context().clearCookies()
          await signIn({ email: SELLER.email, password: READER_PASSWORD })
          await page.goto('/runbooks/failover')
          await expect(page.getByTestId('responsive-author')).toContainText(
            'Retire or reassign this runbook'
          )
        })
      } finally {
        await rm(guidesDirectory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-006: should count an empty multi-select and an empty JSON object or list as empty, and a list or object holding anything as a value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a ticket page whose "Needs triage" section is gated on
      // `labels isEmpty` and whose "No form data" section is gated on
      // `payload isEmpty`, and four tickets, one per boundary
      await startServerWithSchema(ticketPageApp())
      await executeQuery(ticketSeed('postgres'))

      // WHEN: the ticket with no labels and an empty payload object is opened
      await page.goto('/tickets/invoice')

      // THEN: the page rendered (positive control), and both sections are
      // drawn: an empty list and an empty object are empty, as NULL is
      await expect(page.getByRole('heading', { name: 'Invoice twice' })).toBeVisible()
      await expect(page.getByTestId('needs-triage-section')).toBeVisible()
      await expect(page.getByTestId('no-form-data-section')).toBeVisible()

      // WHEN / THEN: a labelled ticket whose payload is an empty list has no
      // triage section, and does have the "No form data" one
      await page.goto('/tickets/login')
      await expect(page.getByRole('heading', { name: 'Login loop' })).toBeVisible()
      await expect(page.getByTestId('needs-triage-section')).toHaveCount(0)
      await expect(page.getByTestId('no-form-data-section')).toBeVisible()

      // AND: an object whose one key holds null is a value, not an absence
      await page.goto('/tickets/export')
      await expect(page.getByRole('heading', { name: 'Export times out' })).toBeVisible()
      await expect(page.getByTestId('no-form-data-section')).toHaveCount(0)

      // AND: so is a list holding a null
      await page.goto('/tickets/blank')
      await expect(page.getByRole('heading', { name: 'Blank attachment' })).toBeVisible()
      await expect(page.getByTestId('no-form-data-section')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-007: should match a $currentUser.id operand against the reader, so an eq gate draws for the owner alone and its neq twin for everyone else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Inès's app, shared with Malo, behind a settings page whose owner
      // controls are gated `owner eq $currentUser.id` and whose transfer request
      // is gated `owner neq $currentUser.id`
      await seedSharedApp({ page, startServerWithSchema, signUp, signIn })

      // WHEN: Inès, the owner, opens the settings page
      await openAtlasAs({ page, signIn }, INES)

      // THEN: she gets the owner controls and not the transfer request
      await expect(page.getByTestId('owner-controls')).toBeVisible()
      await expect(page.getByTestId('request-transfer')).toHaveCount(0)

      // WHEN: Malo, who is not the owner, opens the same page
      await openAtlasAs({ page, signIn }, MALO)

      // THEN: the two answers are exchanged — one config, one record, two readers
      await expect(page.getByTestId('request-transfer')).toBeVisible()
      await expect(page.getByTestId('owner-controls')).toHaveCount(0)

      // AND: the controls are omitted from his bytes, not hidden, and the
      // reference itself never reaches the document
      const html = await (await page.request.get('/apps/atlas/settings')).text()
      expect(html).not.toContain('owner-controls')
      expect(html).not.toContain('$currentUser')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-008: should match contains $currentUser.id against a multi-value user field, drawing only for a listed reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Inès's app, whose collaborators list holds Malo and not Zoé,
      // and a "Shared with you" badge gated `collaborators contains $currentUser.id`
      await seedSharedApp({ page, startServerWithSchema, signUp, signIn })

      // WHEN: Malo, a listed collaborator, opens the settings page
      await openAtlasAs({ page, signIn }, MALO)

      // THEN: the badge is drawn for him
      await expect(page.getByTestId('shared-badge')).toBeVisible()
      await expect(page.getByTestId('shared-badge')).toContainText('Shared with you')

      // WHEN: Zoé, who is not on the list, opens the same page
      await openAtlasAs({ page, signIn }, ZOE)

      // THEN: the badge is not drawn for her, while the page itself is
      await expect(page.getByTestId('request-transfer')).toBeVisible()
      await expect(page.getByTestId('shared-badge')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-009: should never draw an eq $currentUser.id gate for an anonymous reader, and still answer the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: Inès's app, on a settings page any visitor may read
      await seedSharedApp({ page, startServerWithSchema, signUp, signIn })

      // WHEN: a visitor who is signed in as nobody opens it
      await page.context().clearCookies()
      const response = await page.goto('/apps/atlas/settings')

      // THEN: the page answers as any page does, and draws the record
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Atlas storefront' })).toBeVisible()

      // AND: no reader means no owner — the owner controls and the
      // collaborator badge are not in the document at all
      await expect(page.getByTestId('owner-controls')).toHaveCount(0)
      await expect(page.getByTestId('shared-badge')).toHaveCount(0)
      const html = await (await page.request.get('/apps/atlas/settings')).text()
      expect(html).not.toContain('owner-controls')
      expect(html).not.toContain('$currentUser')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-010: should leave a top-level component out of the source of a collection page when the record fails its predicate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a collection page holding a section and a note, each gated on the
      // listing's offer count, and two listings on either side of the predicate
      await seedListings({ page, startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: an anonymous visitor opens the listing with no offers
      const response = await page.goto('/listings/chair')

      // THEN: the page answered (positive control), and it drew the note the
      // record satisfies rather than the section it fails
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Oak dining chair' })).toBeVisible()
      await expect(page.getByTestId('no-offers-note')).toBeVisible()
      await expect(page.getByTestId('offers-section')).toHaveCount(0)

      // AND: the section is absent from the served bytes, not merely hidden
      const chairHtml = await (await page.request.get('/listings/chair')).text()
      expect(chairHtml).toContain('Nobody has made an offer yet')
      expect(chairHtml).not.toContain('offers-section')
      expect(chairHtml).not.toContain('Offers received')

      // WHEN: the same visitor opens the listing holding offers
      await page.goto('/listings/lamp')

      // THEN: one config, the other body
      await expect(page.getByTestId('offers-section')).toContainText('Offers received: 8')
      await expect(page.getByTestId('no-offers-note')).toHaveCount(0)
      const lampHtml = await (await page.request.get('/listings/lamp')).text()
      expect(lampHtml).not.toContain('no-offers-note')
      expect(lampHtml).not.toContain('Nobody has made an offer yet')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-011: should draw a top-level owner gate of a collection page for the record owner alone, for neither an anonymous visitor nor another reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a listing Iris put up, whose seller controls are gated
      // `seller eq $currentUser.id` and whose question form is gated `neq`
      await seedListings({ page, startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: an anonymous visitor opens the listing
      await page.goto('/listings/lamp')
      await expect(page.getByRole('heading', { name: 'Brass desk lamp' })).toBeVisible()

      // THEN: no reader matches no reader gate, whatever its operator, and the
      // controls are absent from the bytes
      await expect(page.getByTestId('seller-controls')).toHaveCount(0)
      await expect(page.getByTestId('ask-the-seller')).toHaveCount(0)
      const anonymousHtml = await (await page.request.get('/listings/lamp')).text()
      expect(anonymousHtml).not.toContain('seller-controls')
      expect(anonymousHtml).not.toContain('Withdraw or relist this listing')
      expect(anonymousHtml).not.toContain('$currentUser')

      // WHEN: Noah, signed in and not the seller, opens it
      await signIn({ email: BUYER.email, password: READER_PASSWORD })
      await page.goto('/listings/lamp')
      await expect(page.getByRole('heading', { name: 'Brass desk lamp' })).toBeVisible()

      // THEN: he gets the question form, and the controls are absent from his bytes
      await expect(page.getByTestId('ask-the-seller')).toBeVisible()
      await expect(page.getByTestId('seller-controls')).toHaveCount(0)
      const buyerHtml = await (await page.request.get('/listings/lamp')).text()
      expect(buyerHtml).not.toContain('seller-controls')
      expect(buyerHtml).not.toContain('Withdraw or relist this listing')

      // WHEN: Iris, the seller, opens the same page
      await page.context().clearCookies()
      await signIn({ email: SELLER.email, password: READER_PASSWORD })
      await page.goto('/listings/lamp')

      // THEN: the two answers are exchanged: one config, one record, three readers
      await expect(page.getByTestId('seller-controls')).toContainText(
        'Withdraw or relist this listing'
      )
      await expect(page.getByTestId('ask-the-seller')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-012: should keep matching a nested gate of a collection page against the page record, and a row template gate against its row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a nested badge gated `offer_count gt 5`, and a row template gated
      // `price gt 100`, on a page whose own record also holds a `price`
      await seedListings({ page, startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the listing with eight offers and a price of 50 is opened
      await page.goto('/listings/lamp')

      // THEN: the nested gate read the page record, and the row gate read each
      // row: the page's 50 would have dropped the offer of 150 too
      await expect(page.getByTestId('listing-facts')).toContainText('Asking price: 50')
      await expect(page.getByTestId('popular-badge')).toBeVisible()
      await expect(page.getByTestId('serious-offer')).toHaveCount(1)
      await expect(page.getByTestId('serious-offer')).toContainText('Camille Roy')

      // WHEN: the listing with no offers is opened
      await page.goto('/listings/chair')

      // THEN: the frame stays and the nested gate leaves its badge out of the bytes
      await expect(page.getByTestId('listing-facts')).toContainText('Asking price: 80')
      await expect(page.getByTestId('popular-badge')).toHaveCount(0)
      const html = await (await page.request.get('/listings/chair')).text()
      expect(html).not.toContain('Popular listing')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-013: should keep a dialog closed on a collection page when a record rule leaves out its only top-level trigger, and open it from that trigger where the rule shows it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a first-offer button gated `offer_count eq 0`, the only opener of
      // the dialog beside it
      await seedListings({ page, startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the listing that already holds offers is opened
      await page.goto('/listings/lamp')
      await expect(page.getByRole('heading', { name: 'Brass desk lamp' })).toBeVisible()
      await settleIslands(page)

      // THEN: the rule left the button out of this record's page
      await expect(page.getByRole('button', { name: 'Make the first offer' })).toHaveCount(0)

      // AND: the dialog it addresses waits closed rather than opening on its own
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText('Name your price below the asking one.')).toBeHidden()

      // WHEN: the listing with no offers is opened
      await page.goto('/listings/chair')
      await expect(page.getByRole('heading', { name: 'Oak dining chair' })).toBeVisible()
      await settleIslands(page)

      // THEN: the button is drawn, and the dialog still waits for it
      await expect(page.getByRole('button', { name: 'Make the first offer' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the reader presses it
      await page.getByRole('button', { name: 'Make the first offer' }).click()

      // THEN: the dialog opens
      await expect(page.getByRole('dialog', { name: 'Make the first offer' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-014: should hold the same gate on a tag page, leaving out a gated post list with its rows and gated curator tools for every reader but the curator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: tag pages whose post list is bound to its own table and gated on
      // the TAG being open, whose note is gated on it being retired, and whose
      // curator tools are gated on the reader; an open tag and a retired one
      await seedTags({ page, startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: an anonymous visitor opens the open tag
      await page.goto('/blog/tag/lighting')

      // THEN: its posts are drawn, which is what makes the absence below mean something
      await expect(page.getByRole('heading', { name: 'Tag: Lighting' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Restoring brass lamps' })).toBeVisible()
      await expect(page.getByTestId('retired-note')).toHaveCount(0)

      // WHEN: the same visitor opens the retired tag
      await page.goto('/blog/tag/seating')

      // THEN: the page answers with its note, and neither the list nor the post
      // the list would have read reaches the bytes
      await expect(page.getByRole('heading', { name: 'Tag: Seating' })).toBeVisible()
      await expect(page.getByTestId('retired-note')).toBeVisible()
      await expect(page.getByTestId('tag-posts')).toHaveCount(0)
      const retiredHtml = await (await page.request.get('/blog/tag/seating')).text()
      expect(retiredHtml).not.toContain('tag-posts')
      expect(retiredHtml).not.toContain('Reglueing a loose chair')

      // AND: the curator tools are absent for that visitor
      await expect(page.getByTestId('curator-tools')).toHaveCount(0)
      expect(retiredHtml).not.toContain('Merge or rename this tag')

      // WHEN: Noah, signed in and not the curator, opens the tag
      await signIn({ email: BUYER.email, password: READER_PASSWORD })
      await page.goto('/blog/tag/lighting')
      await expect(page.getByRole('heading', { name: 'Tag: Lighting' })).toBeVisible()

      // THEN: the tools are absent for him too
      await expect(page.getByTestId('curator-tools')).toHaveCount(0)
      const readerHtml = await (await page.request.get('/blog/tag/lighting')).text()
      expect(readerHtml).not.toContain('Merge or rename this tag')

      // WHEN: Iris, the curator, opens it
      await page.context().clearCookies()
      await signIn({ email: SELLER.email, password: READER_PASSWORD })
      await page.goto('/blog/tag/lighting')

      // THEN: they are drawn for her
      await expect(page.getByTestId('curator-tools')).toContainText('Merge or rename this tag')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-015: should read no system rows into a collection page for a gated-out top-level node, on the node itself or on a child of it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a runbook page holding system rows on a gated top-level node and
      // on a child of a gated container, read by an admin the endpoint answers
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)
      await createAuthenticatedAdmin()

      // WHEN: the runbook whose audience satisfies both gates is opened
      await page.goto('/runbooks/outage')
      await expect(page.getByRole('heading', { name: 'Database outage' })).toBeVisible()

      // THEN: both shapes draw their rows (positive control: the endpoint answers)
      await expect(page.getByTestId('on-call-roles')).toContainText('Paged role: admin')
      await expect(page.getByTestId('escalation-section')).toContainText('Escalate to: admin')

      // WHEN: the runbook failing both gates is opened by the same admin
      await page.goto('/runbooks/onboarding')
      await expect(page.getByRole('heading', { name: 'Laptop setup' })).toBeVisible()

      // THEN: neither node is drawn
      await expect(page.getByTestId('on-call-roles')).toHaveCount(0)
      await expect(page.getByTestId('escalation-section')).toHaveCount(0)

      // AND: no row either of them read reaches the bytes
      const html = await (await page.request.get('/runbooks/onboarding')).text()
      expect(html).toContain('Laptop setup')
      expect(html).not.toContain('Paged role')
      expect(html).not.toContain('Escalate to')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-016: should apply a gate inside a breakpoint’s children on a collection page, at any depth, and print the record there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a collection page whose `responsive.md.children` hold a kept title
      // and two gated nodes, one of them a level down, and two records
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: each record's page is opened
      // THEN: the record failing the gate has neither node in its bytes, the
      // record satisfying it draws both, and both print their own title
      await expectResponsiveGate(page, {
        passing: '/runbooks/outage',
        failing: '/runbooks/onboarding',
      })
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-017: should apply a gate inside a breakpoint’s children on a page bound with mode single',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same breakpoint children on a page bound by a page-level
      // `dataSource: { table, mode: single }`
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: each record's page is opened
      // THEN: one config, two records, two bodies at this width
      await expectResponsiveGate(page, {
        passing: '/on-call/outage',
        failing: '/on-call/onboarding',
      })
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-018: should apply a gate inside a breakpoint’s children on a page bound to a system detail endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same breakpoint children on a page bound by `dataSource: { system }`
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)
      const { outage, onboarding } = await runbookIds(executeQuery)

      // WHEN: each record's page is opened
      // THEN: the record the endpoint answers decides, as on the other arms
      await expectResponsiveGate(page, {
        passing: `/runbook-records/${outage}`,
        failing: `/runbook-records/${onboarding}`,
      })
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-019: should apply a gate inside a breakpoint’s children of a row template against each row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a list whose row template holds a breakpoint's children, one of
      // them gated on the row
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: the list is read
      const html = await (await page.request.get('/runbook-index')).text()

      // THEN: both rows drew their entry (positive control)
      expect(html).toContain('Entry for outage')
      expect(html).toContain('Entry for onboarding')

      // AND: the gated node is kept on the row satisfying it and left out of the other
      expect(html).toContain('Pager entry for outage')
      expect(html).not.toContain('Pager entry for onboarding')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-020: should draw an owner gate inside a breakpoint’s children for the record owner alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: a runbook Iris wrote, and a gate `author eq $currentUser.id`
      // inside a breakpoint's children
      await startServerWithSchema(runbookApp())
      await signUp({ ...BUYER, password: READER_PASSWORD })
      await page.context().clearCookies()
      const author = await signUp({ ...SELLER, password: READER_PASSWORD })
      const created = await page.request.post('/api/tables/runbooks/records', {
        data: {
          fields: {
            slug: 'failover',
            title: 'Region failover',
            audience: 'on-call',
            author: author.user.id,
          },
        },
      })
      expect(created.status(), await created.text()).toBe(201)
      await page.context().clearCookies()

      // WHEN: an anonymous visitor reads it
      const anonymous = await (await page.request.get('/runbooks/failover')).text()

      // THEN: the page drew (positive control), without the author's controls
      expect(anonymous).toContain('Region failover')
      expect(anonymous).not.toContain('Retire or reassign this runbook')
      expect(anonymous).not.toContain('$currentUser')

      // WHEN: Noah, signed in and not the author, reads it
      await signIn({ email: BUYER.email, password: READER_PASSWORD })
      const reader = await (await page.request.get('/runbooks/failover')).text()

      // THEN: he gets the page, and not the controls
      expect(reader).toContain('Region failover')
      expect(reader).not.toContain('Retire or reassign this runbook')

      // WHEN: Iris, the author, reads it
      await page.context().clearCookies()
      await signIn({ email: SELLER.email, password: READER_PASSWORD })
      await page.goto('/runbooks/failover')

      // THEN: they are drawn for her
      await expect(page.getByTestId('responsive-author')).toContainText(
        'Retire or reassign this runbook'
      )
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-021: should refuse at load a gate written on a page routed by contentDir, whose articles hand a component no record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a page routed by `contentDir`, holding a component gated on a record
      const directory = await guidesFolder()
      try {
        // WHEN: the app is started
        const starting = startServerWithSchema({
          name: 'content-dir-record-gate-app',
          pages: [
            {
              name: 'guide',
              path: '/guides/:slug',
              meta: { lang: 'en-US', title: 'Guide', description: 'One written guide' },
              contentDir: { directory: GUIDES_DIRECTORY, slugFrom: 'filename' as const },
              components: [
                {
                  type: 'text' as const,
                  visibility: { record: { field: 'audience', eq: 'on-call' } },
                  content: 'For the duty engineer',
                },
              ],
            },
          ],
        })

        // THEN: it is refused, naming the rule, rather than drawn for every reader
        await expect(starting).rejects.toThrow(/visibility\.record.*no record-binding ancestor/s)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-022: should leave out a template’s gated root on a contentDir page, and keep matching a row template there against its row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a named template whose root holds a record gate, placed on a
      // collection page and on a page routed by `contentDir`; the same template
      // is valid on the first, so the second cannot be refused at load
      const directory = await guidesFolder()
      try {
        await startServerWithSchema(runbookApp({ guides: true }), contentFrom(directory))
        await executeQuery(RUNBOOK_SEED)

        // WHEN: the template is drawn on a page with a record satisfying its gate
        const bound = await (await page.request.get('/runbooks/outage')).text()

        // THEN: it is drawn (positive control)
        expect(bound).toContain('Page the duty engineer first')

        // WHEN: the guide is read
        const guide = await (await page.request.get('/guides/backups')).text()

        // THEN: the article drew, and there is no record for the gate to pass
        expect(guide).toContain('Check the last backup before anything else.')
        expect(guide).not.toContain('Page the duty engineer first')

        // AND: a row template on that page has rows, so its gate still reads each
        expect(guide).toContain('Related runbook: Database outage')
        expect(guide).not.toContain('Related runbook: Laptop setup')
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-023: should leave out a template’s gated root on a page bound to nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same template, placed on a page that declares no binding
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: that page is read
      const html = await (await page.request.get('/handbook')).text()

      // THEN: the page drew, and the gate with no record to pass is left out
      expect(html).toContain('Operations handbook')
      expect(html).not.toContain('Page the duty engineer first')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-024: should leave out a top-level gate on a page bound to a list, which hands its components no single record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page whose page-level `dataSource` lists a table, and a gated
      // component at its top level
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: that page is read
      const html = await (await page.request.get('/directory')).text()

      // THEN: the page drew, and no record means no match
      expect(html).toContain('Runbook directory')
      expect(html).not.toContain('Directory pager note')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-025: should leave out every gated node of a custom 404 page bound to a system endpoint, which renders with no record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a custom `/404` page bound to a system detail endpoint, with a
      // gated node at its top level and another a level down
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: an anonymous visitor asks for an address that does not exist
      const response = await page.request.get('/no-such-runbook')
      const html = await response.text()

      // THEN: the custom page answers, with the status of a missing page
      expect(response.status()).toBe(404)
      expect(html).toContain('No runbook at this address')

      // AND: neither gated node is in the bytes
      expect(html).not.toContain('Escalation contacts for a lost page')
      expect(html).not.toContain('Nested duty contacts for a lost page')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-026: should expand a repeat in a breakpoint’s children or a slot under a component bound with mode single, and apply its item gate there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a component bound with `mode: single` holding the same repeat in
      // `responsive.md.children` and in a card's `footer`, over a JSON list of
      // two elements, one of them `failed`
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: the page is read
      const response = await page.request.get('/runbook-cards/outage')
      const html = await response.text()

      // THEN: the page answered, with the breakpoint's copies drawn on the server
      expect(response.status()).toBe(200)
      expectDrawnCopies(html, 'Drill')

      // AND: so are the slot's, each gated child in the `failed` copy only
      expectDrawnCopies(html, 'Footer')

      // AND: no element token reaches the document
      expect(html).not.toContain('$leg.')
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-027: should take a tab’s label out with a body a record gate drops, on every way of reaching it, and keep the labels aligned beside a role gate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: tabs whose second body is gated on the record and third on a role,
      // placed on a collection page, under `mode: single`, in a row template and
      // on a page with no record
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: an anonymous visitor opens the record failing the gate
      await page.goto('/runbooks/onboarding')
      const failing = await (await page.request.get('/runbooks/onboarding')).text()

      // THEN: the gated tab's label is nowhere in the bytes, island props included
      expect(failing).not.toContain('Internal notes')
      expect(failing).not.toContain('Audit trail')

      // AND: what remains sits under its own label
      await expectTabsNamingTheirBodies(page, ['Overview', 'History'])

      // WHEN: the same visitor opens the record passing the gate
      await page.goto('/runbooks/outage')

      // THEN: its tab is back, and the role gate still takes its own label out
      await expectTabsNamingTheirBodies(page, ['Overview', 'Internal notes', 'History'])

      // WHEN: the tabs are reached through a component bound with `mode: single`
      const boundFailing = await (await page.request.get('/runbook-cards/onboarding')).text()
      const boundPassing = await (await page.request.get('/runbook-cards/outage')).text()

      // THEN: the same answer on both records
      expect(boundFailing).toContain('History body')
      expect(boundFailing).not.toContain('Internal notes')
      expect(boundPassing).toContain('Internal notes')

      // WHEN: the tabs are drawn per row
      const rows = await (await page.request.get('/runbook-index')).text()

      // THEN: only the row passing the gate keeps its label
      expect(rows).toContain('Row notes outage')
      expect(rows).not.toContain('Row notes onboarding')
      expect(rows).toContain('Row history onboarding')

      // WHEN: the tabs are placed on a page with no record to read
      await page.goto('/handbook')

      // THEN: the gated tab is left out with its label
      await expectTabsNamingTheirBodies(page, ['Overview', 'History'])
      const recordless = await (await page.request.get('/handbook')).text()
      expect(recordless).not.toContain('Internal notes')

      // WHEN: an admin opens the record failing the gate
      await createAuthenticatedAdmin()
      await page.goto('/runbooks/onboarding')

      // THEN: only the record gate takes a label out, and the rest stay aligned
      await expectTabsNamingTheirBodies(page, ['Overview', 'Audit trail', 'History'])

      // WHEN: the same admin opens the record passing it
      await page.goto('/runbooks/outage')

      // THEN: all four are present
      await expectTabsNamingTheirBodies(page, TAB_LABELS)
    }
  )

  test(
    'APP-PAGES-PAGE-RECORD-GATE-028: should take a step’s label out with a body a record or role gate drops, so a stepper’s rail keeps naming its bodies',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a wizard whose second body is gated on the record and third on a
      // role, on a collection page and on a page with no record
      await startServerWithSchema(runbookApp())
      await executeQuery(RUNBOOK_SEED)

      // WHEN: an anonymous visitor opens the record failing the gate
      await page.goto('/runbooks/onboarding')
      const failing = await (await page.request.get('/runbooks/onboarding')).text()

      // THEN: neither gated step's label is in the bytes
      expect(failing).not.toContain('Notify the duty lead')
      expect(failing).not.toContain('Review the audit')

      // AND: the rail walks the two bodies left
      await expectStepsNamingTheirBodies(
        page,
        ['Check the alarm', 'Close the incident'],
        ['Alarm step body', 'Closing step body']
      )

      // WHEN: the same visitor reads the page with no record
      const recordless = await (await page.request.get('/handbook')).text()

      // THEN: the same two labels are gone
      expect(recordless).not.toContain('Notify the duty lead')
      expect(recordless).not.toContain('Review the audit')

      // WHEN: an admin opens the record passing the gate
      await createAuthenticatedAdmin()
      await page.goto('/runbooks/outage')

      // THEN: all four steps are present, each naming its own body
      await expectStepsNamingTheirBodies(page, WIZARD_STEPS, [
        'Alarm step body',
        'Escalation step body',
        'Audit step body',
        'Closing step body',
      ])
    }
  )
})
