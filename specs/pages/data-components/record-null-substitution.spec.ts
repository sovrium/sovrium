/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `$record.*` substitution of a NULL field, and for the `|`
 * fallback chain that gives a page something to say instead.
 *
 * Source: src/domain/models/app/pages/substitute-record-vars.ts — the one substitutor
 * Source: src/presentation/render/resolve/record-substitution.ts — the page-render caller
 * Source: src/presentation/islands/kanban/card-template.ts — a caller
 * Source: src/presentation/islands/search/search-list-renderers.tsx — a caller
 *
 * ONE RULE FOR EVERY CALLER. `$record.*` on an explicit `null` renders nothing — never the literal
 * text `null`, which is what `String(null)` would give a heading over a nullable column.
 *
 * WHY THE CHAIN IS HERE TOO. A null rendered as nothing leaves a heading that says nothing. A page
 * whose title column is nullable needs to name itself from something else, and `title ?? slug` is a
 * DISPLAY decision, so it belongs in the config rather than in an endpoint field (DEC-117,
 * DEC-118).
 *
 * WHICH ASSERTIONS DISCRIMINATE. Every null case is paired with a POSITIVE
 * CONTROL on the same page: `-001` reads a populated title beside the null one,
 * `-003` reads a real `0` beside a null number (a zero is falsy and must still
 * render), and `-005` keeps the title when there is one. Without those pairs an
 * implementation could green the whole file by rendering nothing at all.
 */

/**
 * A links directory with two nullable columns, bound one record per page.
 *
 * `title` is nullable because a console-minted short link genuinely has none;
 * `clicks` is nullable AND numeric, which is the case that separates "coerce
 * nullish to empty" from "only substitute strings".
 */
const linksApp = {
  name: 'record-null-substitution-app',
  tables: [
    {
      name: 'links',
      fields: [
        { name: 'slug', type: 'single-line-text' },
        { name: 'title', type: 'single-line-text' },
        { name: 'clicks', type: 'number' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'link-detail',
      path: '/links/:slug',
      meta: { lang: 'en-US', title: 'Link', description: 'Link detail' },
      components: [
        {
          type: 'container',
          props: { id: 'link-detail' },
          dataSource: { table: 'links', mode: 'single', param: 'slug' },
          children: [
            // The HEADING — the placement where a null shows most, because a document named `null`
            // is worse than one named nothing.
            { type: 'text', element: 'h1', props: { id: 'raw-title' }, content: '$record.title' },
            // The same field through the FALLBACK CHAIN.
            {
              type: 'text',
              element: 'h2',
              props: { id: 'display-title' },
              content: '$record.title|$record.slug',
            },
            // A TYPED (numeric) column, which `String(null)` would also spell out.
            { type: 'text', props: { id: 'clicks' }, content: 'Clicks: $record.clicks' },
            // A PROPS value rather than content — a different substitution path
            // (`substituteRecordInProps`) under the same rule.
            { type: 'container', props: { id: 'note', 'data-note': '$record.title' } },
            // A literal pipe in an ordinary title template, which must NOT chain.
            {
              type: 'text',
              props: { id: 'page-title' },
              content: '$record.slug | Sovrium',
            },
          ],
        },
      ],
    },
  ],
} as const

/** Seed one populated row and one whose nullable columns are genuinely NULL. */
const seedLinks = [
  "INSERT INTO links (slug, title, clicks) VALUES ('docs', 'Documentation', 12)",
  "INSERT INTO links (slug, title, clicks) VALUES ('untitled', NULL, NULL)",
  "INSERT INTO links (slug, title, clicks) VALUES ('cold', 'Cold link', 0)",
]

/**
 * A deals list whose item footer shows the client's name through a lookup —
 * the shape `-006` boots, shared with the regression so the two cannot drift.
 */
const dealsListApp = {
  name: 'record-null-list-lookup-app',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'client_name',
          type: 'lookup',
          relationshipField: 'client',
          relatedField: 'name',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Open deals' },
      components: [
        {
          type: 'list',
          dataSource: { table: 'deals', sort: [{ field: 'title', direction: 'asc' }] },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              metadata: [{ field: 'client_name' }],
            },
          },
        },
      ],
    },
  ],
} as const

/** One deal linked to a client, and one linked to none so its lookup reads NULL. */
const seedDeals = [
  "INSERT INTO clients (id, name) VALUES (1, 'Acme Industries')",
  "INSERT INTO deals (title, client) VALUES ('Annual renewal', 1)",
  "INSERT INTO deals (title, client) VALUES ('Walk-in enquiry', NULL)",
]

/**
 * Everything the record was substituted into, joined — the four leaves and
 * nothing else.
 *
 * Deliberately NOT the whole page: a rendered document also carries inline
 * runtime scripts whose JavaScript legitimately contains the token `null`, so a
 * page-wide search asserts something this key does not own.
 */
const boundText = async (page: Page): Promise<string> =>
  [
    await page.locator('#raw-title').textContent(),
    await page.locator('#display-title').textContent(),
    await page.locator('#clicks').textContent(),
    await page.locator('#note').getAttribute('data-note'),
  ].join('|')

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-NULL-SUBSTITUTION: record null substitution', () => {
  test(
    'APP-PAGES-RECORD-NULL-001: a null field renders as nothing in a heading, never the word "null"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a detail page whose heading is `$record.title`, and a record
      // whose title column is NULL
      await startServerWithSchema(linksApp)
      await executeQuery(seedLinks)

      // POSITIVE CONTROL: the populated record proves the binding works at all,
      // so the absence assertion below cannot pass vacuously.
      await page.goto('/links/docs')
      await expect(page.locator('#raw-title')).toHaveText('Documentation')

      // WHEN: the untitled record is opened
      await page.goto('/links/untitled')

      // THEN: the heading is empty — not the four characters `null`, which is a
      // JavaScript detail leaking into a document.
      await expect(page.locator('#raw-title')).toHaveText('')

      // ...and the word appears in NONE of the bound leaves. Scoped to the four substituted
      // positions rather than to the page: the document also ships inline runtime scripts that
      // legitimately contain the token `null`, and a page-wide assertion would fail on those.
      expect(await boundText(page)).not.toContain('null')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-002: a null field substituted into a PROP renders as nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same page, reading `$record.title` into an attribute rather than into content —
      // a different substitution path under the same rule
      await startServerWithSchema(linksApp)
      await executeQuery(seedLinks)

      // POSITIVE CONTROL: the attribute carries the value when there is one
      await page.goto('/links/docs')
      await expect(page.locator('#note')).toHaveAttribute('data-note', 'Documentation')

      // WHEN/THEN: with no title, the attribute is empty rather than the word
      await page.goto('/links/untitled')
      await expect(page.locator('#note')).toHaveAttribute('data-note', '')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-003: a null NUMERIC field renders as nothing, and a real zero still renders',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a numeric column that is NULL on one record and 0 on another
      await startServerWithSchema(linksApp)
      await executeQuery(seedLinks)

      // WHEN: the null-valued record is opened
      await page.goto('/links/untitled')

      // THEN: nothing is printed where the number would be — the rule is about
      // NULLISHNESS, not about the value being a string
      await expect(page.locator('#clicks')).toHaveText('Clicks:')

      // ...and a real 0 is NOT nullish. This is the discriminator against a
      // "drop anything falsy" implementation, which would erase a genuine
      // zero — the one number a counter most often holds.
      await page.goto('/links/cold')
      await expect(page.locator('#clicks')).toHaveText('Clicks: 0')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-004: a fallback chain names the page from the next field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a heading declared as `$record.title|$record.slug`
      await startServerWithSchema(linksApp)
      await executeQuery(seedLinks)

      // WHEN: the record has no title
      await page.goto('/links/untitled')

      // THEN: the page is named by its slug instead of by nothing. This is the whole reason the
      // chain exists: a deep dive needs a name.
      await expect(page.locator('#display-title')).toHaveText('untitled')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-005: the chain prefers the first field, and a spaced pipe stays literal',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same page, on a record that HAS a title
      await startServerWithSchema(linksApp)
      await executeQuery(seedLinks)

      // WHEN: the populated record is opened
      await page.goto('/links/docs')

      // THEN: the first candidate wins — the fallback is a fallback, not a
      // replacement
      await expect(page.locator('#display-title')).toHaveText('Documentation')

      // ...and an ordinary title template keeps its literal pipe. `'$record.slug
      // | Sovrium'` is the shape every page-title convention uses; a chain that
      // swallowed it would silently delete the site name from every such page.
      await expect(page.locator('#page-title')).toHaveText('docs | Sovrium')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-006: a list metadata slot bound to an empty lookup renders as nothing, never the word "null"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deals list whose item footer shows the client's name through a
      // lookup, and two deals — one linked to a client, one linked to none, so
      // its lookup reads NULL
      await startServerWithSchema(dealsListApp)
      await executeQuery(seedDeals)

      // WHEN: the list is opened
      await page.goto('/deals')

      // THEN: the linked deal shows its client — the POSITIVE CONTROL that
      // proves the metadata slot is wired, so the absence below cannot pass on
      // a slot that renders nothing at all
      const linked = page.locator('[data-list-item]', { hasText: 'Annual renewal' })
      await expect(linked.locator('[data-list-meta="client_name"]')).toHaveText('Acme Industries')

      // ...and the unlinked deal's footer is empty rather than the four characters `null`, as the
      // title, subtitle and badge slots are.
      const orphan = page.locator('[data-list-item]', { hasText: 'Walk-in enquiry' })
      await expect(orphan).toBeVisible()
      await expect(orphan.locator('[data-list-meta="client_name"]')).not.toHaveText('null')
      await expect(orphan).not.toContainText('null')
    }
  )

  test(
    'APP-PAGES-RECORD-NULL-REGRESSION: a deep dive names itself without printing "null" anywhere',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: ONE boot carrying both fixtures. Booting the deals app second
      // would re-key table id 1 from `links` to `clients` and be refused as a
      // destructive column drop, so the links table takes an id of its own.
      await startServerWithSchema({
        name: 'record-null-substitution-regression-app',
        tables: [
          {
            id: 3,
            ...linksApp.tables[0],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          ...dealsListApp.tables,
        ],
        pages: [...linksApp.pages, ...dealsListApp.pages],
      } as const)
      await executeQuery([...seedLinks, ...seedDeals])

      await test.step('APP-PAGES-RECORD-NULL-001 + APP-PAGES-RECORD-NULL-002 + APP-PAGES-RECORD-NULL-005: the populated record is the positive control', async () => {
        await page.goto('/links/docs')
        await expect(page.locator('#raw-title')).toHaveText('Documentation')
        await expect(page.locator('#display-title')).toHaveText('Documentation')
        await expect(page.locator('#note')).toHaveAttribute('data-note', 'Documentation')
        await expect(page.locator('#page-title')).toHaveText('docs | Sovrium')
      })

      await test.step('APP-PAGES-RECORD-NULL-003: a real zero survives', async () => {
        await page.goto('/links/cold')
        await expect(page.locator('#clicks')).toHaveText('Clicks: 0')
      })

      await test.step('APP-PAGES-RECORD-NULL-001 + APP-PAGES-RECORD-NULL-002 + APP-PAGES-RECORD-NULL-003 + APP-PAGES-RECORD-NULL-004: the untitled record prints nothing, and names itself', async () => {
        await page.goto('/links/untitled')
        await expect(page.locator('#raw-title')).toHaveText('')
        await expect(page.locator('#note')).toHaveAttribute('data-note', '')
        await expect(page.locator('#clicks')).toHaveText('Clicks:')
        await expect(page.locator('#display-title')).toHaveText('untitled')
        expect(await boundText(page)).not.toContain('null')
      })

      await test.step('APP-PAGES-RECORD-NULL-006: a list metadata slot bound to an empty lookup renders nothing', async () => {
        await page.goto('/deals')
        const linked = page.locator('[data-list-item]', { hasText: 'Annual renewal' })
        await expect(linked.locator('[data-list-meta="client_name"]')).toHaveText('Acme Industries')
        const orphan = page.locator('[data-list-item]', { hasText: 'Walk-in enquiry' })
        await expect(orphan).toBeVisible()
        await expect(orphan.locator('[data-list-meta="client_name"]')).not.toHaveText('null')
        await expect(orphan).not.toContainText('null')
      })
    }
  )
})
