/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `tree` component
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-TREE-TREE
 * Source: src/domain/models/app/pages/components/component-types/data/tree/fields.ts
 *
 * A tree nests the records of ONE table by a relationship to that same table.
 * The seed is a document library: Clients > Acme > Contracts, Clients > Borel,
 * and an Archive root, with one archived folder a view hides. Assertions read
 * the WAI tree pattern (`tree` / `treeitem` / `aria-expanded` / `aria-level`),
 * because that is the contract a keyboard and a screen reader hold the
 * component to, and it says more than any class name could.
 */

const FOLDERS_SEED = [
  "INSERT INTO folders (id, name, parent, archived, document_count) VALUES (100, 'Clients', NULL, false, 0)",
  "INSERT INTO folders (id, name, parent, archived, document_count) VALUES (101, 'Acme', 100, false, 4)",
  "INSERT INTO folders (id, name, parent, archived, document_count) VALUES (102, 'Contracts', 101, false, 12)",
  "INSERT INTO folders (id, name, parent, archived, document_count) VALUES (103, 'Borel', 100, false, 2)",
  "INSERT INTO folders (id, name, parent, archived, document_count) VALUES (104, 'Archive', NULL, true, 30)",
]

const foldersApp = (tree: Record<string, unknown>) => ({
  name: 'document-library',
  tables: [
    {
      id: 1,
      name: 'folders',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'parent', type: 'relationship' as const, relatedTable: 'folders' },
        { id: 3, name: 'archived', type: 'checkbox' as const },
        { id: 4, name: 'document_count', type: 'integer' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'live-folders',
          name: 'Live folders',
          filters: { field: 'archived', operator: 'equals', value: false },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'library',
      path: '/library',
      meta: { lang: 'en-GB', title: 'Library', description: 'Folders' },
      components: [
        {
          type: 'tree',
          props: { 'aria-label': 'Folders' },
          parentField: 'parent',
          labelField: 'name',
          countField: 'document_count',
          sortBy: { field: 'name' },
          ...tree,
        },
      ],
    },
    {
      name: 'folder',
      path: '/folders/:id',
      meta: { lang: 'en-GB', title: 'Folder', description: 'One folder' },
      components: [{ type: 'text', element: 'h1', content: 'Folder page' }],
    },
  ],
})

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const TREE_BORDER = ['--color-border', '--border'] as const
const TREE_ACCENT = ['--color-accent', '--accent'] as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TREE-TREE: Tree', () => {
  test(
    'APP-PAGES-DATA-TREE-001: should nest the records of a table under their parents with the first level open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: five folders nested three deep
      await startServerWithSchema(foldersApp({ dataSource: { table: 'folders' } }))
      for (const statement of FOLDERS_SEED) await executeQuery(statement)

      // WHEN: the library page loads
      await page.goto('/library')

      // THEN: the roots are Archive and Clients, sorted by name
      const tree = page.getByRole('tree', { name: 'Folders' })
      const roots = tree.locator('[role="treeitem"][aria-level="1"]')
      await expect(roots).toHaveCount(2)
      await expect(roots.first()).toContainText('Archive')

      // AND: Clients is open on its two children, Acme is closed on Contracts
      const clients = tree.getByRole('treeitem', { name: /^Clients/ })
      await expect(clients).toHaveAttribute('aria-expanded', 'true')
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toHaveAttribute('aria-level', '2')
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(tree.getByRole('treeitem', { name: /^Contracts/ })).toBeHidden()

      // AND: each node carries its count
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toContainText('4')
    }
  )

  test(
    'APP-PAGES-DATA-TREE-002: should nest only the records a view keeps when bound to that view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the tree bound to the view of live folders
      await startServerWithSchema(
        foldersApp({ dataSource: { table: 'folders', view: 'live-folders' } })
      )
      for (const statement of FOLDERS_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/library')

      // THEN: the archived root is gone and Clients is the only root
      const tree = page.getByRole('tree', { name: 'Folders' })
      await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveText([/^Clients/])
      await expect(tree.getByRole('treeitem', { name: /^Archive/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-TREE-003: should keep the ancestors of a match visible when the reader filters the tree',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the full tree with its filter box
      await startServerWithSchema(foldersApp({ dataSource: { table: 'folders' }, search: true }))
      for (const statement of FOLDERS_SEED) await executeQuery(statement)
      await page.goto('/library')

      // WHEN: the reader types "contr"
      await page.getByRole('searchbox', { name: 'Filter folders' }).fill('contr')

      // THEN: Contracts shows under Acme under Clients, and nothing else is listed
      const tree = page.getByRole('tree', { name: 'Folders' })
      await expect(tree.getByRole('treeitem')).toHaveText([/^Clients/, /^Acme/, /^Contracts/])
    }
  )

  test(
    'APP-PAGES-DATA-TREE-004: should move with the arrow keys, open a branch with Right and keep one node in the tab order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the full tree
      await startServerWithSchema(foldersApp({ dataSource: { table: 'folders' } }))
      for (const statement of FOLDERS_SEED) await executeQuery(statement)
      await page.goto('/library')
      const tree = page.getByRole('tree', { name: 'Folders' })

      // THEN: exactly one node is tabbable
      await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1)

      // WHEN: focus enters on Archive and moves down twice then right
      await tree.getByRole('treeitem', { name: /^Archive/ }).focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toBeFocused()
      await page.keyboard.press('ArrowRight')

      // THEN: Acme opens and shows Contracts
      await expect(tree.getByRole('treeitem', { name: /^Acme/ })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(tree.getByRole('treeitem', { name: /^Contracts/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TREE-005: should navigate to the selected record when selection is a navigate action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a tree whose selection opens the folder page
      await startServerWithSchema(
        foldersApp({
          dataSource: { table: 'folders' },
          onSelect: { type: 'navigate', path: '/folders/$record.id' },
        })
      )
      for (const statement of FOLDERS_SEED) await executeQuery(statement)
      await page.goto('/library')

      // WHEN: the reader selects Borel
      await page.getByRole('treeitem', { name: /^Borel/ }).click()

      // THEN: the browser is on Borel's page
      await expect(page).toHaveURL(/\/folders\/103$/)
      await expect(page.getByRole('heading', { name: 'Folder page' })).toBeVisible()
    }
  )

  test(
    "APP-PAGES-DATA-TREE-006: should name the tree's parts as the file tree of shadcn/ui's sidebar block does",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: five folders nested three deep, with a filter box
      await startServerWithSchema(foldersApp({ dataSource: { table: 'folders' }, search: true }))
      for (const statement of FOLDERS_SEED) await executeQuery(statement)

      // WHEN: the library page loads
      await page.goto('/library')
      const tree = page.getByRole('tree', { name: 'Folders' })
      await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(2)

      // THEN: the tree and each of its items carry their names
      await expect(tree).toHaveAttribute('data-slot', 'tree')
      const items = tree.locator('[role="treeitem"]')
      await expect(tree.locator('[role="treeitem"][data-slot="tree-item"]')).toHaveCount(
        await items.count()
      )

      // AND: a row is the item's button, and its count is the item's count
      const acme = tree.getByRole('treeitem', { name: /^Acme/ })
      await expect(acme.locator('[data-slot="tree-item-button"]').first()).toContainText('Acme')
      await expect(acme.locator('[data-slot="tree-item-count"]').first()).toHaveText('4')

      // AND: an open branch is an open collapsible, a closed one a closed one
      const clients = tree.getByRole('treeitem', { name: /^Clients/ })
      await expect(clients.locator('[data-slot="collapsible"]').first()).toHaveAttribute(
        'data-open',
        ''
      )
      await expect(acme.locator('[data-slot="collapsible"]').first()).toHaveAttribute(
        'data-closed',
        ''
      )

      // AND: the children of an open branch sit in an indented group ruled on
      // the left in the border colour
      const sub = clients.locator('[role="group"][data-slot="tree-sub"]').first()
      await expect(sub).toBeVisible()
      await expectTokenBound(sub, 'border-left-color', TREE_BORDER)

      // AND: the filter box is an input group
      await expect(
        page.locator('[data-slot="input-group"]').getByRole('searchbox', { name: 'Filter folders' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TREE-007: should paint the selected item and the item under the pointer on the accent surface, and no other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the library of five folders
      await startServerWithSchema(foldersApp({ dataSource: { table: 'folders' } }))
      for (const statement of FOLDERS_SEED) await executeQuery(statement)
      await page.goto('/library')
      const tree = page.getByRole('tree', { name: 'Folders' })
      const borel = tree.getByRole('treeitem', { name: /^Borel/ })
      const acme = tree.getByRole('treeitem', { name: /^Acme/ })
      const archive = tree.getByRole('treeitem', { name: /^Archive/ })

      // WHEN: the reader selects Borel
      await borel.locator('[data-slot="tree-item-button"]').first().click()
      await expect(borel).toHaveAttribute('aria-selected', 'true')

      // THEN: Borel's row is on the accent surface
      await expectTokenBound(
        borel.locator('[data-slot="tree-item-button"]').first(),
        'background-color',
        TREE_ACCENT
      )

      // WHEN: the pointer rests on Archive
      await archive.locator('[data-slot="tree-item-button"]').first().hover()

      // THEN: Archive's row is on the accent surface too, and Acme's is not
      await expectTokenBound(
        archive.locator('[data-slot="tree-item-button"]').first(),
        'background-color',
        TREE_ACCENT
      )
      await expectTokenNotBound(
        acme.locator('[data-slot="tree-item-button"]').first(),
        'background-color',
        TREE_ACCENT
      )
    }
  )

  test(
    'APP-PAGES-DATA-TREE-REGRESSION: a reader browses, filters and opens folders of a nested library',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      await test.step('APP-PAGES-DATA-TREE-001: records nest under their parents', async () => {
        await startServerWithSchema(
          foldersApp({
            dataSource: { table: 'folders' },
            search: true,
            onSelect: { type: 'navigate', path: '/folders/$record.id' },
          })
        )
        for (const statement of FOLDERS_SEED) await executeQuery(statement)
        await page.goto('/library')
        const tree = page.getByRole('tree', { name: 'Folders' })
        await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(2)
      })

      await test.step("APP-PAGES-DATA-TREE-006: the parts carry the file tree's names", async () => {
        const tree = page.getByRole('tree', { name: 'Folders' })
        await expect(tree).toHaveAttribute('data-slot', 'tree')
        const clients = tree.getByRole('treeitem', { name: /^Clients/ })
        await expect(clients.locator('[data-slot="tree-sub"]').first()).toBeVisible()
        await expect(
          tree
            .getByRole('treeitem', { name: /^Acme/ })
            .locator('[data-slot="tree-item-count"]')
            .first()
        ).toHaveText('4')
      })

      await test.step('APP-PAGES-DATA-TREE-007: the item under the pointer is on the accent surface', async () => {
        const archive = page.getByRole('treeitem', { name: /^Archive/ })
        await archive.locator('[data-slot="tree-item-button"]').first().hover()
        await expectTokenBound(
          archive.locator('[data-slot="tree-item-button"]').first(),
          'background-color',
          TREE_ACCENT
        )
      })

      await test.step('APP-PAGES-DATA-TREE-004: the arrow keys move and open', async () => {
        const tree = page.getByRole('tree', { name: 'Folders' })
        await tree.getByRole('treeitem', { name: /^Archive/ }).focus()
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowRight')
        await expect(tree.getByRole('treeitem', { name: /^Contracts/ })).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TREE-003: a filter keeps the ancestors', async () => {
        await page.getByRole('searchbox', { name: 'Filter folders' }).fill('contr')
        await expect(page.getByRole('tree', { name: 'Folders' }).getByRole('treeitem')).toHaveCount(
          3
        )
      })

      await test.step('APP-PAGES-DATA-TREE-005: selecting navigates', async () => {
        await page.getByRole('treeitem', { name: /^Contracts/ }).click()
        await expect(page).toHaveURL(/\/folders\/102$/)
      })

      await test.step('APP-PAGES-DATA-TREE-002: a view narrows the tree', async () => {
        await startServerWithSchema(
          foldersApp({ dataSource: { table: 'folders', view: 'live-folders' } })
        )
        // The restarted server keeps the database, so the seed from step 001 is still there
        await page.goto('/library')
        await expect(page.getByRole('treeitem', { name: /^Archive/ })).toHaveCount(0)
      })
    }
  )
})
