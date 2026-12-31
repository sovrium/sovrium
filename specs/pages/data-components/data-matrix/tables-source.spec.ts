/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a `matrix` read from the app's own tables
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-MATRIX-TABLES-SOURCE
 * Source: src/domain/models/app/pages/components/graph-tables-source.ts
 *
 * A skills matrix: people down the side, skills across, and a link table of
 * assessments whose `level` names the cell. Rows are read from a view in the
 * second spec. Node ids are qualified by table (`people:100`), which is how
 * `[data-matrix-row]`, `[data-matrix-column]` and `[data-matrix-cell]` are
 * keyed.
 */

const SKILLS_SEED = [
  "INSERT INTO people (id, name, on_staff) VALUES (100, 'Inès Garnier', true)",
  "INSERT INTO people (id, name, on_staff) VALUES (101, 'Paul Morel', false)",
  "INSERT INTO skills (id, name) VALUES (100, 'Bookbinding')",
  "INSERT INTO skills (id, name) VALUES (101, 'Gilding')",
  "INSERT INTO assessments (id, person, skill, level) VALUES (100, 100, 100, 'CR')",
  "INSERT INTO assessments (id, person, skill, level) VALUES (101, 101, 101, 'R')",
]

const skillsApp = (peopleView?: string) => ({
  name: 'skills-matrix',
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'on_staff', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'staff',
          name: 'Staff',
          filters: { field: 'on_staff', operator: 'equals', value: true },
        },
      ],
    },
    {
      id: 2,
      name: 'skills',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'assessments',
      fields: [
        { id: 1, name: 'person', type: 'relationship' as const, relatedTable: 'people' },
        { id: 2, name: 'skill', type: 'relationship' as const, relatedTable: 'skills' },
        { id: 3, name: 'level', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'skills',
      path: '/skills',
      meta: { lang: 'en-GB', title: 'Skills', description: 'Who can do what' },
      components: [
        {
          type: 'matrix',
          label: 'Skills matrix',
          dataSource: {
            nodes: [
              {
                table: 'people',
                ...(peopleView === undefined ? {} : { view: peopleView }),
                kind: 'person',
                labelField: 'name',
              },
              { table: 'skills', kind: 'skill', labelField: 'name' },
            ],
            edges: [
              {
                table: 'assessments',
                fromField: 'person',
                toField: 'skill',
                kind: 'assessed',
                opsField: 'level',
              },
            ],
          },
          rows: { kinds: ['person'] },
          columns: { kinds: ['skill'] },
          cell: { from: 'edges', kind: 'assessed', glyph: 'ops-label' as const, opsField: 'ops' },
        },
      ],
    },
  ],
})

/**
 * Who does what to the order service: teams across, services down, and a link
 * table of ownerships whose `grants` is a multi-select. `lang` sets the page
 * language, whose list format joins the grants.
 */
const grantsApp = (lang: 'en' | 'fr') => ({
  name: `service-ownership-${lang}`,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: lang,
    supported: [
      lang === 'fr'
        ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
        : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
    ],
  },
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'services',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'ownerships',
      fields: [
        {
          id: 1,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
        {
          id: 2,
          name: 'service',
          type: 'relationship' as const,
          relatedTable: 'services',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'grants',
          type: 'multi-select' as const,
          options: ['Reads', 'Writes', 'Deletes'],
        },
      ],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'ownership',
      path: '/ownership',
      components: [
        {
          type: 'matrix',
          label: 'Who does what to orders',
          dataSource: {
            nodes: [
              { table: 'teams', kind: 'team', labelField: 'name' },
              { table: 'services', kind: 'service', labelField: 'name' },
            ],
            edges: [
              { table: 'ownerships', fromField: 'team', toField: 'service', opsField: 'grants' },
            ],
          },
          rows: { kinds: ['service'] },
          columns: { kinds: ['team'] },
          cell: { glyph: 'ops-label' as const, opsField: 'ops' },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-TABLES-SOURCE: Matrix read from tables', () => {
  test(
    'APP-PAGES-MATRIX-TABLES-001: should cross the rows of one table with the rows of another and fill cells from a link table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two people, two skills and two assessments
      await startServerWithSchema(skillsApp())
      for (const statement of SKILLS_SEED) await executeQuery(statement)

      // WHEN: the matrix loads
      await page.goto('/skills')

      // THEN: people are rows, skills are columns
      await expect(page.locator('[data-matrix-row="people:100"]')).toHaveText(/Inès Garnier/)
      await expect(page.locator('[data-matrix-column="skills:101"]')).toHaveText(/Gilding/)

      // AND: Inès's bookbinding cell carries her assessment
      await expect(page.locator('[data-matrix-cell="people:100:skills:100"]')).toHaveText(/CR/)
    }
  )

  test(
    'APP-PAGES-MATRIX-TABLES-002: should draw only the rows a view keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: people read through the staff view
      await startServerWithSchema(skillsApp('staff'))
      for (const statement of SKILLS_SEED) await executeQuery(statement)

      // WHEN: the matrix loads
      await page.goto('/skills')

      // THEN: Paul, not on staff, has no row; Inès does
      await expect(page.locator('[data-matrix-row="people:101"]')).toHaveCount(0)
      await expect(page.locator('[data-matrix-row="people:100"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MATRIX-TABLES-003: should list every filled cell in the accessible twin with both names and the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the full matrix
      await startServerWithSchema(skillsApp())
      for (const statement of SKILLS_SEED) await executeQuery(statement)

      // WHEN: the matrix loads
      await page.goto('/skills')

      // THEN: the twin names Paul, gilding and his level in one row
      const twin = page.locator('[data-matrix-twin]')
      await expect(twin.getByRole('row', { name: /Paul Morel.*Gilding.*R/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MATRIX-TABLES-004: should say the operations of a multi-select opsField as a list in words, joined as the page language joins a list, in the cell and in the twin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, page }) => {
      // Seeds Sales (reads and writes orders) and Support (reads, writes and
      // deletes them) through the records API, so the multi-select is stored
      // as each database stores it.
      const seedOwnerships = async (): Promise<void> => {
        await createAuthenticatedUser({ name: 'Camille Roux', email: 'camille@example.com' })
        await request.post('/api/tables/teams/records', { data: { name: 'Sales' } })
        await request.post('/api/tables/teams/records', { data: { name: 'Support' } })
        await request.post('/api/tables/services/records', { data: { name: 'Orders' } })
        const two = await request.post('/api/tables/ownerships/records', {
          data: { team: 1, service: 1, grants: ['Reads', 'Writes'] },
        })
        const three = await request.post('/api/tables/ownerships/records', {
          data: { team: 2, service: 1, grants: ['Reads', 'Writes', 'Deletes'] },
        })
        expect(two.ok() && three.ok()).toBe(true)
      }
      const salesCell = page.locator('[data-matrix-cell="services:1:teams:1"]')
      const supportCell = page.locator('[data-matrix-cell="services:1:teams:2"]')
      const twin = page.locator('[data-matrix-twin]')

      // GIVEN: an English page over two ownerships with multi-select grants
      await startServerWithSchema(grantsApp('en'))
      await seedOwnerships()

      // WHEN: the matrix loads
      await page.goto('/ownership')
      await expect(page.locator('[data-matrix-row="services:1"]')).toHaveText(/Orders/)

      // THEN: each crossing says its grants in words, the language's own way
      await expect(salesCell).toHaveText('Reads and Writes')
      await expect(supportCell).toHaveText('Reads, Writes and Deletes')

      // AND: the twin table says the same, and no raw array reaches the page
      await expect(twin.getByRole('row', { name: /Orders.*Sales.*Reads and Writes/ })).toBeVisible()
      await expect(
        twin.getByRole('row', { name: /Orders.*Support.*Reads, Writes and Deletes/ })
      ).toBeVisible()
      await expect(page.locator('[data-component-type="matrix"]')).not.toContainText('["')

      // GIVEN: the same ownerships on a French page
      await startServerWithSchema(grantsApp('fr'), { freshDatabase: true })
      await seedOwnerships()

      // WHEN: the matrix loads
      await page.goto('/ownership')
      await expect(page.locator('[data-matrix-row="services:1"]')).toHaveText(/Orders/)

      // THEN: the grants are joined as French joins a list, in both places
      await expect(salesCell).toHaveText('Reads et Writes')
      await expect(supportCell).toHaveText('Reads, Writes et Deletes')
      await expect(twin.getByRole('row', { name: /Orders.*Sales.*Reads et Writes/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MATRIX-TABLES-REGRESSION: a workshop lead reads a skills matrix built from the app’s own tables',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request, page }) => {
      await test.step('APP-PAGES-MATRIX-TABLES-001: rows, columns and cells from tables', async () => {
        await startServerWithSchema(skillsApp())
        for (const statement of SKILLS_SEED) await executeQuery(statement)
        await page.goto('/skills')
        await expect(page.locator('[data-matrix-cell="people:100:skills:100"]')).toHaveText(/CR/)
      })

      await test.step('APP-PAGES-MATRIX-TABLES-003: the twin lists the cell', async () => {
        await expect(
          page.locator('[data-matrix-twin]').getByRole('row', { name: /Paul Morel.*Gilding.*R/ })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MATRIX-TABLES-002: a view narrows the rows', async () => {
        await startServerWithSchema(skillsApp('staff'), { freshDatabase: true })
        for (const statement of SKILLS_SEED) await executeQuery(statement)
        await page.goto('/skills')
        await expect(page.locator('[data-matrix-row="people:101"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-TABLES-004: a multi-select opsField reads as a list in words', async () => {
        for (const [lang, sales, support] of [
          ['en', 'Reads and Writes', 'Reads, Writes and Deletes'],
          ['fr', 'Reads et Writes', 'Reads, Writes et Deletes'],
        ] as const) {
          await startServerWithSchema(grantsApp(lang), { freshDatabase: true })
          await createAuthenticatedUser({ name: 'Camille Roux', email: 'camille@example.com' })
          await request.post('/api/tables/teams/records', { data: { name: 'Sales' } })
          await request.post('/api/tables/teams/records', { data: { name: 'Support' } })
          await request.post('/api/tables/services/records', { data: { name: 'Orders' } })
          await request.post('/api/tables/ownerships/records', {
            data: { team: 1, service: 1, grants: ['Reads', 'Writes'] },
          })
          await request.post('/api/tables/ownerships/records', {
            data: { team: 2, service: 1, grants: ['Reads', 'Writes', 'Deletes'] },
          })
          await page.goto('/ownership')
          await expect(page.locator('[data-matrix-cell="services:1:teams:1"]')).toHaveText(sales)
          await expect(page.locator('[data-matrix-cell="services:1:teams:2"]')).toHaveText(support)
          await expect(
            page
              .locator('[data-matrix-twin]')
              .getByRole('row', { name: new RegExp(`Sales.*${sales}`) })
          ).toBeVisible()
        }
      })
    }
  )
})
