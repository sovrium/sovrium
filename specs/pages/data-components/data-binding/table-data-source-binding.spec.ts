/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Table Data Source Binding
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-001
 */

/** Five upcoming events, soonest first by id. */
const EVENT_ROWS = [
  "INSERT INTO events (name, place) VALUES ('Open Office Hours', 'Online')",
  "INSERT INTO events (name, place) VALUES ('Migration Workshop', 'Verrière Saint-Aubry, Paris')",
  "INSERT INTO events (name, place) VALUES ('Design Review Jam', 'Atelier Nord, Lille')",
  "INSERT INTO events (name, place) VALUES ('Community Meetup', 'La Halle, Nantes')",
  "INSERT INTO events (name, place) VALUES ('Partner Breakfast', 'Lyon')",
]

/** A server-drawn section of event cards: one card per row, at most `limit`. */
const eventsSection = (limit?: number, pageSize?: number) => ({
  type: 'container' as const,
  props: { id: 'events-feed' },
  dataSource: {
    table: 'events',
    sort: [{ field: 'id', direction: 'asc' as const }],
    ...(limit === undefined ? {} : { limit }),
    ...(pageSize === undefined ? {} : { pagination: { pageSize } }),
  },
  children: [
    {
      type: 'card' as const,
      children: [
        { type: 'text' as const, element: 'h3' as const, content: '$record.name' },
        { type: 'text' as const, content: '$record.place' },
      ],
    },
  ],
})

/** The public "What's on" page, with the section at `/` directly or nested at `/nested`. */
const whatsOnApp = (limit?: number) => ({
  name: 'fieldday',
  tables: [
    {
      name: 'events',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'place', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'whats-on',
      path: '/',
      meta: { lang: 'en-US', title: "What's on", description: 'Upcoming events' },
      components: [eventsSection(limit)],
    },
    {
      name: 'nested',
      path: '/nested',
      meta: { lang: 'en-US', title: "What's on", description: 'Upcoming events' },
      components: [
        {
          type: 'container' as const,
          props: { id: 'column' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: "What's on" },
            eventsSection(limit),
          ],
        },
      ],
    },
    {
      name: 'paged',
      path: '/paged',
      meta: { lang: 'en-US', title: "What's on", description: 'Upcoming events' },
      components: [eventsSection(undefined, 3)],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-001: Table Data Source Binding', () => {
  test(
    'APP-PAGES-DATA-001: dataSource table binding renders records from the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with dataSource binding to a posts table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'author', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            meta: { lang: 'en-US', title: 'Blog', description: 'Blog posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: { table: 'posts' },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      })

      // Insert test records into the database
      await executeQuery([
        "INSERT INTO posts (title, author) VALUES ('First Post', 'Alice')",
        "INSERT INTO posts (title, author) VALUES ('Second Post', 'Bob')",
      ])

      // WHEN: navigating to the blog page
      await page.goto('/blog')

      // THEN: the list section should render records from the posts table
      await expect(page.locator('#posts-list')).toBeVisible()
      await expect(page.locator('#posts-list li')).toHaveCount(2)
      await expect(page.locator('#posts-list')).toContainText('First Post')
      await expect(page.locator('#posts-list')).toContainText('Second Post')
    }
  )

  test(
    'APP-PAGES-DATA-002: $record.* variable references resolve to field values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with dataSource and $record.title template variable
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            meta: { lang: 'en-US', title: 'Blog', description: 'Blog posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: { table: 'posts' },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      // Insert a test record
      await executeQuery("INSERT INTO posts (title) VALUES ('Hello World')")

      // WHEN: navigating to the blog page
      await page.goto('/blog')

      // THEN: the $record.title variable should be resolved to the actual field value
      await expect(page.locator('#post-title').first()).toContainText('Hello World')
    }
  )

  test(
    'APP-PAGES-DATA-003: fields array selects specific fields from the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a dataSource with fields: ['title', 'author'] selecting only specific fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'author', type: 'single-line-text' },
              { name: 'content', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            meta: { lang: 'en-US', title: 'Blog', description: 'Blog posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: { table: 'posts', fields: ['title', 'author'] },
                children: [
                  { type: 'text', props: { id: 'post-title' }, content: '$record.title' },
                  { type: 'text', props: { id: 'post-author' }, content: '$record.author' },
                ],
              },
            ],
          },
        ],
      })

      // Insert a test record with all fields
      await executeQuery(
        "INSERT INTO posts (title, author, content) VALUES ('My Post', 'Alice', 'Full body text')"
      )

      // WHEN: navigating to the blog page
      await page.goto('/blog')

      // THEN: only selected fields should be rendered
      await expect(page.locator('#post-title').first()).toContainText('My Post')
      await expect(page.locator('#post-author').first()).toContainText('Alice')
    }
  )

  test(
    'APP-PAGES-DATA-004: referencing a non-existent table is refused before the server starts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a dataSource naming a table no `app.tables[]` entry declares
      //
      // WHEN: the server is asked to boot it
      // THEN: it refuses, naming the offending table at the surface that bound it
      //
      // The table-name rule is uniform across every surface that binds one, and runs in the shared
      // decode pipeline, so the mistake is refused before a socket is bound and the message is
      // addressed to the author who can fix it rather than to the visitor who cannot. A KPI pointed
      // at `ordrs` would otherwise render `0`, indistinguishable from a real count of zero.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'broken',
              path: '/broken',
              meta: { lang: 'en-US', title: 'Broken', description: 'Broken page' },
              components: [
                {
                  type: 'list',
                  props: { id: 'broken-list' },
                  dataSource: { table: 'nonexistent' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/list\.dataSource\.table: Table 'nonexistent' not found/)
    }
  )

  test(
    'APP-PAGES-DATA-005: referencing non-existent fields shows error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a dataSource whose fetch projection names a column `posts` does
      // not declare
      //
      // WHEN: the server is asked to boot it
      // THEN: it refuses, naming the field and listing what the table does have
      //
      // The cross-field field-reference sweeps run in the shared decode pipeline (see
      // `US-CLI-CONFIG-CONTRACT`), so the mistake is refused before a socket is bound and the
      // message names the offending column, addressed to the author who can fix it rather than to
      // the visitor who cannot.
      //
      // Its sibling APP-PAGES-DATA-004 refuses at boot too: the two halves of "the binding names
      // something that does not exist" are one rule reported in one vocabulary.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [{ name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              name: 'broken',
              path: '/broken',
              meta: { lang: 'en-US', title: 'Broken', description: 'Broken page' },
              components: [
                {
                  type: 'list',
                  props: { id: 'broken-list' },
                  dataSource: { table: 'posts', fields: ['nonexistent_field'] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/nonexistent_field/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - covers: table binding, $record vars, field selection, error handling
  // ============================================================================

  test(
    'APP-PAGES-DATA-BINDING-REGRESSION: user can verify full table data binding workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // Group 1: Valid table bindings (specs 001-003)
      await test.step('Setup: Start server with table data source bindings', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'author', type: 'single-line-text' },
                { name: 'content', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'blog',
              path: '/blog',
              meta: { lang: 'en-US', title: 'Blog', description: 'Blog posts' },
              components: [
                {
                  type: 'list',
                  props: { id: 'posts-list' },
                  dataSource: { table: 'posts', fields: ['title', 'author'] },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                    {
                      type: 'text',
                      props: { id: 'post-author' },
                      content: '$record.author',
                    },
                  ],
                },
              ],
            },
          ],
        })

        // Insert test records
        await executeQuery([
          "INSERT INTO posts (title, author, content) VALUES ('First Post', 'Alice', 'Body 1')",
          "INSERT INTO posts (title, author, content) VALUES ('Second Post', 'Bob', 'Body 2')",
        ])
      })

      await test.step('APP-PAGES-DATA-001: Render records from bound table', async () => {
        await page.goto('/blog')
        await expect(page.locator('#posts-list')).toBeVisible()
        await expect(page.locator('#posts-list li')).toHaveCount(2)
        await expect(page.locator('#posts-list')).toContainText('First Post')
        await expect(page.locator('#posts-list')).toContainText('Second Post')
      })

      await test.step('APP-PAGES-DATA-002: Resolve $record variables to field values', async () => {
        await page.goto('/blog')
        await expect(page.locator('#post-title').first()).toContainText('First Post')
        await expect(page.locator('#post-author').first()).toContainText('Alice')
      })

      await test.step('APP-PAGES-DATA-003: Select specific fields with fields array', async () => {
        await page.goto('/blog')
        await expect(page.locator('#post-title').first()).toContainText('First Post')
        await expect(page.locator('#post-author').first()).toContainText('Alice')
      })

      // Group 2: Error handling (specs 004-005)
      await test.step('APP-PAGES-DATA-004: Refuse to boot on a non-existent table', async () => {
        // Refused in the shared decode pipeline, exactly like
        // the field rule below — see the @spec test above.
        await expect(
          startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                name: 'broken',
                path: '/broken',
                meta: {
                  lang: 'en-US',
                  title: 'Broken',
                  description: 'Broken page',
                },
                components: [
                  {
                    type: 'list',
                    props: { id: 'broken-list' },
                    dataSource: { table: 'nonexistent' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/list\.dataSource\.table: Table 'nonexistent' not found/)
      })

      await test.step('APP-PAGES-DATA-005: Refuse to boot on a non-existent field', async () => {
        // The field-reference sweeps run in the shared decode pipeline, so this
        // never reaches a page — see the @spec test above for why that is the
        // stronger assertion.
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                name: 'posts',
                fields: [{ name: 'title', type: 'single-line-text' }],
              },
            ],
            pages: [
              {
                name: 'broken',
                path: '/broken',
                meta: {
                  lang: 'en-US',
                  title: 'Broken',
                  description: 'Broken page',
                },
                components: [
                  {
                    type: 'list',
                    props: { id: 'broken-list' },
                    dataSource: {
                      table: 'posts',
                      fields: ['nonexistent_field'],
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/nonexistent_field/)
      })

      {
        await test.step('APP-PAGES-DATA-BINDING-REGRESSION-2: an organiser lists the next events anywhere on a page, as many as asked', async () => {
          await startServerWithSchema(whatsOnApp(3), { freshDatabase: true })
          await executeQuery(EVENT_ROWS)
        })

        await test.step('APP-PAGES-DATA-035: three cards and no internal attribute', async () => {
          const response = await page.goto('/')
          await expect(page.locator('#events-feed [data-component-type="card"]')).toHaveCount(3)
          expect((await response?.text()) ?? '').not.toMatch(/_pagination/)
        })

        await test.step('APP-PAGES-DATA-036: the nested section draws its rows', async () => {
          await page.goto('/nested')
          await expect(
            page.locator('#column #events-feed [data-component-type="card"]')
          ).toHaveCount(3)
          await expect(page.locator('body')).not.toContainText('$record.')
        })
      }

      {
        await test.step('APP-PAGES-DATA-BINDING-REGRESSION-3: a reader scans event cards and a season panel with no bullet beside any of them', async () => {
          await startServerWithSchema(statsPanelApp, { freshDatabase: true })
          await executeQuery(EVENT_ROWS)
        })

        await test.step('APP-PAGES-DATA-050: no row of a bound container paints a list marker', async () => {
          await page.goto('/')
          const rows = await page.locator('#events-feed').evaluate(ROW_MARKER_PROBE)
          expect(rows).toHaveLength(EVENT_ROWS.length)
          expect(rows.filter((row) => row.marker)).toEqual([])
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-035: a server-drawn section honours dataSource.limit and ships no internal attribute in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: five events and a section asking for the first three
      await startServerWithSchema(whatsOnApp(3))
      await executeQuery(EVENT_ROWS)

      // WHEN: a visitor opens the page
      const response = await page.goto('/')
      const html = (await response?.text()) ?? ''

      // THEN: three cards are drawn, the first three events
      const feed = page.locator('#events-feed')
      await expect(feed.locator('[data-component-type="card"]')).toHaveCount(3)
      await expect(feed).toContainText('Design Review Jam')
      await expect(feed).not.toContainText('Community Meetup')

      // AND: no engine-internal marker reaches the served HTML — neither here nor on a section
      // capped by a page size
      expect(html).not.toMatch(/_pagination/)
      const paged = (await (await page.goto('/paged'))?.text()) ?? ''
      await expect(page.locator('#events-feed [data-component-type="card"]')).toHaveCount(3)
      expect(paged).not.toMatch(/_pagination/)
    }
  )

  test(
    'APP-PAGES-DATA-036: a section bound to a table draws its rows wherever it sits on the page, nested in a container included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same section, nested one container down under a heading
      await startServerWithSchema(whatsOnApp())
      await executeQuery(EVENT_ROWS)

      // WHEN: a visitor opens the nested page
      await page.goto('/nested')

      // THEN: one card per event, each naming its event and its place
      const feed = page.locator('#column #events-feed')
      await expect(feed.locator('[data-component-type="card"]')).toHaveCount(5)
      await expect(feed).toContainText('Migration Workshop')
      await expect(feed).toContainText('Verrière Saint-Aubry, Paris')

      // AND: no unresolved token is shipped
      await expect(page.locator('body')).not.toContainText('$record.')
    }
  )
})

/**
 * A row-bound `container` is a LAYOUT primitive, not a bulleted list (`APP-PAGES-DATA-050`): no row
 * of a container bound to a table is drawn with the browser's default list marker before it,
 * neither beside an event card nor beside the one card of a single-row stats panel.
 *
 * "No visible marker" is read from the computed style of each row: a marker is
 * painted only for a box whose `display` is `list-item` and whose
 * `list-style-type` is not `none`. The spec does not pin which element a row
 * is, so a `div` row and a `list-none` list item both satisfy it.
 */
const ROW_MARKER_PROBE = (host: Element) =>
  Array.from(host.children).map((row) => {
    const style = getComputedStyle(row)
    return {
      tag: row.tagName.toLowerCase(),
      marker:
        style.display === 'list-item' &&
        style.listStyleType !== 'none' &&
        style.listStyleImage === 'none',
    }
  })

const statsPanelApp = {
  ...whatsOnApp(),
  name: 'fieldday-stats',
  tables: [
    ...whatsOnApp().tables,
    {
      name: 'season_stats',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'label', type: 'single-line-text' as const },
        { name: 'attendees', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    ...whatsOnApp().pages,
    {
      name: 'stats',
      path: '/stats',
      meta: { lang: 'en-US', title: 'Season stats', description: 'How the season went' },
      components: [
        {
          type: 'container' as const,
          props: { id: 'season-card' },
          dataSource: { table: 'season_stats', limit: 1 },
          children: [
            {
              type: 'card' as const,
              children: [
                { type: 'text' as const, element: 'h2' as const, content: '$record.label' },
                { type: 'text' as const, content: '$record.attendees attendees' },
              ],
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-001: a row-bound container draws no list marker', () => {
  test(
    'APP-PAGES-DATA-050: a container bound to a table draws one row per record with no list marker before any row, including a single-row container',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: five upcoming events drawn as cards by a row-bound container, and
      // a one-row season panel drawn the same way
      await startServerWithSchema(statsPanelApp)
      await executeQuery(EVENT_ROWS)
      await executeQuery(
        "INSERT INTO season_stats (label, attendees) VALUES ('Spring season', 412)"
      )

      // WHEN: a reader opens the "What's on" page
      await page.goto('/')

      // THEN: one row per event is drawn
      const feed = page.locator('#events-feed')
      await expect(feed.getByRole('heading', { level: 3 })).toHaveCount(EVENT_ROWS.length)
      const rows = await feed.evaluate(ROW_MARKER_PROBE)
      expect(rows).toHaveLength(EVENT_ROWS.length)

      // AND: no row paints a list marker before its card
      expect(
        rows.filter((row) => row.marker),
        JSON.stringify(rows)
      ).toEqual([])

      // WHEN: the reader opens the season panel, which holds a single row
      await page.goto('/stats')

      // THEN: its one card is drawn, with no marker before it either
      const card = page.locator('#season-card')
      await expect(card.getByRole('heading', { name: 'Spring season' })).toBeVisible()
      const single = await card.evaluate(ROW_MARKER_PROBE)
      expect(single).toHaveLength(1)
      expect(
        single.filter((row) => row.marker),
        JSON.stringify(single)
      ).toEqual([])
    }
  )
})
